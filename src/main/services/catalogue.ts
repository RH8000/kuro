/** Finding series at a provider, opening them, and keeping their chapter lists fresh. */

import { checkTitle, isHiddenTag, verdictMessage } from '@shared/content-filter'
import { AppError, isAbort } from '@shared/errors'
import { LOCAL_SOURCE, makeId, remoteImageUrl, splitId } from '@shared/ids'
import type { Chapter, DiscoverQuery, HiddenTitles, MangaCard, MangaDetails, PagedCards, SourceManga, Tag } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { ChapterNews } from '../db/repos/chapters'
import type { SourceRegistry } from '../sources/registry'
import { lifeOf, type Answers } from './answers'
import type { SettingsService } from './settings'

const HOUR = 3_600_000
/** The source is at fault, and neither the connection nor the series. */
const isOutage = (error: unknown): boolean => error instanceof AppError && (error.code === 'unavailable' || error.code === 'blocked')
/** Opening a series this long after its last check quietly looks for new chapters. */
const STALE_AFTER = 2 * HOUR

export class CatalogueService {
  private readonly refreshing = new Map<string, Promise<ChapterNews>>()

  constructor(
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly settings: SettingsService,
    private readonly events: EventHub,
    private readonly answers: Answers = db.system
  ) {}

  // ─── Cards ────────────────────────────────────────────────────────────────

  /** Turns provider results into cards that already show what the library knows about them. */
  async toCards(items: SourceManga[]): Promise<MangaCard[]> {
    const overlays = new Map(
      (await this.db.manga.overlays(items.map((item) => makeId(item.sourceId, item.key)))).map((entry) => [entry.id, entry])
    )
    return items.map((item) => {
      const id = makeId(item.sourceId, item.key)
      return {
        id,
        sourceId: item.sourceId,
        title: item.title,
        cover: item.coverUrl ? remoteImageUrl(item.sourceId, item.coverUrl) : null,
        description: item.description,
        authors: item.authors,
        year: item.year,
        status: item.status,
        contentRating: item.contentRating,
        demographic: item.demographic,
        tags: item.tags.map((tag) => tag.name),
        rating: item.rating,
        follows: item.follows,
        url: item.url,
        inLibrary: false,
        favourite: false,
        libraryStatus: null,
        availability: item.coverage?.state ?? null,
        totalCount: item.coverage?.readable ?? 0,
        missingCount: item.coverage?.missing ?? 0,
        readCount: 0,
        unreadCount: item.coverage?.readable ?? 0,
        continueChapterId: null,
        continueLabel: null,
        continueProgress: 0,
        continueGap: 0,
        lastReadAt: null,
        addedAt: null,
        lastChapterAt: null,
        ...overlays.get(id),
        // What a source has just said is newer than what the library remembers.
        ...(item.coverage ? { availability: item.coverage.state } : {})
      }
    })
  }

  // ─── Discovery ────────────────────────────────────────────────────────────

  private searchable(sourceId?: string | null) {
    const adapter = sourceId ? this.sources.get(sourceId) : this.sources.discovery()
    if (!adapter?.search) {
      throw new AppError('unavailable', 'No online source is switched on. Turn one on in Sources to discover manga.')
    }
    return adapter as typeof adapter & { search: NonNullable<typeof adapter.search> }
  }

  async search(query: DiscoverQuery): Promise<PagedCards> {
    const adapter = this.searchable(query.sourceId)
    const { items, total } = await adapter.search(query)
    const allowed = items.filter((item) => this.permitted(item))
    return { items: await this.toCards(allowed), total, offset: query.offset, limit: query.limit }
  }

  /** What the content filter keeps out of a search, for sources that can tell. */
  async hidden(query: DiscoverQuery): Promise<HiddenTitles | null> {
    return (await this.searchable(query.sourceId).hidden?.(query)) ?? null
  }

  /** The genres and themes that can be filtered on, without the ones the content filter keeps out. */
  async tags(sourceId: string | null): Promise<Tag[]> {
    const { hideGore } = this.settings.current.sources
    return (await this.allTags(sourceId)).filter((tag) => !isHiddenTag(tag.name, hideGore))
  }

  private async allTags(sourceId: string | null): Promise<Tag[]> {
    const adapter = this.searchable(sourceId)
    if (!adapter.tags) return []
    const name = `tags/${adapter.id}`
    const stored = await this.answers.cached(name)
    if (stored && Date.now() - stored.fetchedAt < lifeOf(7 * 24 * HOUR, adapter)) return stored.body as Tag[]
    try {
      const tags = await adapter.tags()
      await this.answers.cache(name, tags)
      return tags
    } catch (error) {
      if (stored) return stored.body as Tag[]
      throw error
    }
  }

  async random(): Promise<MangaCard> {
    const adapter = this.sources.discovery()
    if (!adapter?.random) throw new AppError('unavailable', 'No online source is switched on.')
    for (let attempt = 0; attempt < 4; attempt++) {
      const manga = await adapter.random()
      // A random title nobody can read here isn't much of a suggestion.
      if (!this.permitted(manga) || this.chooseLanguages(manga).length === 0) continue
      const [card] = await this.toCards([manga])
      return card!
    }
    throw new AppError('not-found', 'Nothing suitable came up this time. Try again.')
  }

  private permitted(manga: SourceManga): boolean {
    return checkTitle(manga, this.settings.current.sources.contentFilter) === 'allowed'
  }

  assertPermitted(manga: SourceManga): void {
    const message = verdictMessage(checkTitle(manga, this.settings.current.sources.contentFilter))
    if (message) throw new AppError('blocked', message)
  }

  // ─── A single series ──────────────────────────────────────────────────────

  /** Chapter languages to follow: the person's choice for the source, narrowed to what exists. */
  chooseLanguages(manga: Pick<SourceManga, 'sourceId' | 'availableLanguages'>): string[] {
    return this.languagesFor(manga.sourceId).filter((language) => manga.availableLanguages.includes(language))
  }

  /** The languages someone reads in, unless they have chosen others for a source. */
  languagesFor(sourceId: string): string[] {
    const chosen = this.sources.languagesOf(sourceId)
    return chosen.length ? chosen : this.settings.current.general.preferredLanguages
  }

  /** Looks a series up and stores it, without adding it to the library. */
  async fetch(sourceId: string, key: string, signal?: AbortSignal): Promise<{ id: string; manga: SourceManga }> {
    const manga = await this.sources.get(sourceId).getManga(key, signal)
    return { id: await this.store(manga), manga }
  }

  /** Keeps a series a source has just described. Refuses ones the content filter leaves out. */
  async store(manga: SourceManga): Promise<string> {
    const id = makeId(manga.sourceId, manga.key)
    const known = await this.db.manga.row(id)
    // Titles that are already in the library stay reachable whatever the filter says.
    if (known?.in_library !== 1) this.assertPermitted(manga)
    const languages = this.chooseLanguages(manga)
    return this.db.manga.upsert(manga, languages.length ? languages : manga.availableLanguages.slice(0, 1))
  }

  async open(id: string): Promise<MangaDetails> {
    const known = await this.db.manga.details(id)
    if (known) {
      this.refreshSoon(known)
      return known
    }
    const { sourceId, key } = splitId(id)
    if (sourceId === LOCAL_SOURCE) throw new AppError('not-found', 'That series has been removed from your library.')
    const { id: stored } = await this.fetch(sourceId, key)
    try {
      await this.syncChapters(stored)
    } catch (error) {
      if (isAbort(error)) throw error
      // The page is still worth showing; the chapter list has its own retry button.
      log.warn('catalogue', 'chapter list unavailable', error)
    }
    return (await this.db.manga.details(stored))!
  }

  private refreshSoon(details: MangaDetails): void {
    if (details.isLocal) return
    if (Date.now() - (details.chaptersCheckedAt ?? 0) < (this.sources.find(details.sourceId)?.staleAfter ?? STALE_AFTER)) return
    this.refresh(details.id).catch((error: unknown) => log.warn('catalogue', 'background refresh failed', error))
  }

  /** Fetches the description and the chapter list again. */
  async refresh(id: string): Promise<MangaDetails> {
    const { sourceId, key } = splitId(id)
    if (sourceId !== LOCAL_SOURCE) {
      const manga = await this.sources.get(sourceId).getManga(key)
      await this.db.manga.upsert(manga)
      await this.syncChapters(id)
      await this.db.manga.setChecked(id, manga.latestKey)
      this.events.changed(['manga', 'chapters', 'library'], [id])
    }
    const details = await this.db.manga.details(id)
    if (!details) throw new AppError('not-found', 'That series is no longer stored.')
    return details
  }

  /** Brings the stored chapter list up to date and says what is new. */
  syncChapters(id: string, languages?: string[]): Promise<ChapterNews> {
    const running = this.refreshing.get(id)
    if (running && !languages) return running
    const task = this.sync(id, languages).finally(() => {
      if (this.refreshing.get(id) === task) this.refreshing.delete(id)
    })
    this.refreshing.set(id, task)
    return task
  }

  private async sync(id: string, languages?: string[]): Promise<ChapterNews> {
    const { sourceId, key } = splitId(id)
    const details = await this.db.manga.details(id)
    if (!details || details.isLocal) return { added: [], grown: [] }
    const wanted = languages ?? details.selectedLanguages
    if (details.availableLanguages.length > 0 && wanted.length === 0) {
      await this.db.manga.setChecked(id, null)
      return { added: [], grown: [] }
    }
    const adapter = this.sources.get(sourceId)
    const chapters = await adapter.getChapters(key, wanted).catch(async (error: unknown) => {
      if (isOutage(error)) {
        await this.db.manga.setDown(id)
        this.events.changed(['manga', 'library'], [id])
      }
      throw error
    })
    const row = await this.db.manga.row(id)
    const growing = chapters.map((chapter) => chapter.key).filter((chapterKey) => adapter.grows?.(chapterKey))
    const news = await this.db.chapters.sync(id, sourceId, wanted, chapters, growing)
    await this.db.manga.recount([id], true)
    await this.db.manga.setChecked(id, row?.latest_key ?? null)
    return news
  }

  async chapters(id: string): Promise<Chapter[]> {
    const details = await this.db.manga.details(id)
    if (!details) throw new AppError('not-found', 'That series is no longer stored.')
    if (!details.isLocal && details.chaptersCheckedAt === null) await this.syncChapters(id)
    return this.db.chapters.list(id, details.selectedLanguages, details.volumeOrder)
  }

  async setLanguages(id: string, languages: string[]): Promise<void> {
    const details = await this.db.manga.details(id)
    if (!details) return
    const next = languages.filter((language) => details.availableLanguages.includes(language))
    if (next.length === 0) throw new AppError('invalid', 'Choose at least one language.')
    const missing = next.filter((language) => !details.selectedLanguages.includes(language))
    if (missing.length) await this.syncChapters(id, missing)
    await this.db.manga.setLanguages(id, next)
    await this.db.manga.recount([id])
    this.events.changed(['manga', 'chapters', 'library'], [id])
  }

  async related(id: string): Promise<MangaCard[]> {
    const { sourceId, key } = splitId(id)
    const adapter = this.sources.find(sourceId)
    if (!adapter?.related) return []
    const { contentFilter, hideGore } = this.settings.current.sources
    const name = `related/${id}/${contentFilter}/${hideGore ? 'nogore' : 'all'}`
    const stored = await this.answers.cached(name)
    if (stored && Date.now() - stored.fetchedAt < lifeOf(24 * HOUR, adapter)) return this.toCards(stored.body as SourceManga[])
    try {
      const items = (await this.sources.get(sourceId).related!(key, 18)).filter((item) => this.permitted(item))
      await this.answers.cache(name, items)
      return await this.toCards(items)
    } catch (error) {
      if (stored) return this.toCards(stored.body as SourceManga[])
      throw error
    }
  }
}
