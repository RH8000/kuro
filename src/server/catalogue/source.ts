/**
 * The shared catalogue as one more source, seen with the settings of one reader. Libraries, Home, search
 * and the reader only know sources, so all of them work on the website just as they do on the desktop.
 */

import type { ImageData, MangaPage, OpenChapter, ProviderShelf, SourceAdapter, SourceContext, UrlMatch } from '@main/sources/types'
import { APP_NAME } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { KURO_SOURCE, type CoverSize } from '@shared/ids'
import type { ImageQuality, Settings } from '@shared/settings'
import type { Capability, DiscoverQuery, HiddenTitles, SourceChapter, SourceManga, Tag } from '@shared/types'
import type { Health } from '../sources/health'
import type { Hub } from '../sources/hub'
import type { Catalogue, Reader } from './catalogue'
import type { MergedChapter } from './merge'
import type { Pages } from './pages'
import { readCoverRef } from './refs'

export interface SharedCatalogue {
  hub: Hub
  health: Health
  catalogue: Catalogue
  pages: Pages
}

/** What somebody wants to see, going by their settings. */
export const readerOf = ({ general, sources }: Settings): Reader => ({
  languages: general.preferredLanguages,
  titles: general.titlePreference,
  filter: sources.contentFilter,
  hideGore: sources.hideGore,
  blockedGroups: sources.blockedGroups.map((group) => group.trim().toLowerCase())
})

export class KuroSource implements SourceAdapter {
  readonly id = KURO_SOURCE
  readonly type = 'kuro' as const
  readonly name = APP_NAME
  readonly description = 'The titles of every source this website reads from, in one catalogue.'
  readonly homepage = null
  readonly attribution = null
  readonly capabilities: Capability[] = ['search', 'metadata', 'covers', 'chapters', 'pages', 'languages', 'latest', 'popular', 'tags', 'pagination', 'url', 'official']
  /** Pages are kept for everyone, so nobody needs a copy of their own. */
  readonly keepsPages = true
  /** Asking costs nothing, because the answer is here already. */
  readonly staleAfter = 10 * 60_000
  /** Chapters that still gain pages, out of the lists that were handed out last. */
  private readonly growing = new Set<string>()

  constructor(
    private readonly context: SourceContext,
    private readonly shared: SharedCatalogue
  ) {}

  get languages(): string[] {
    return [...new Set(this.shared.hub.all().flatMap(({ adapter }) => adapter.languages))]
  }

  private reader(): Reader {
    return readerOf(this.context.settings())
  }

  async check(): Promise<void> {
    const { hub, health } = this.shared
    if (!hub.all().some(({ id }) => !health.isOut(id))) throw new AppError('unavailable', 'None of the sources answers at the moment.')
  }

  // ─── Titles ───────────────────────────────────────────────────────────────

  matchUrl(url: URL): UrlMatch | null {
    return this.shared.catalogue.matchUrl(url)
  }

  getManga(key: string): Promise<SourceManga> {
    return this.shared.catalogue.manga(key, this.reader())
  }

  mangaOfChapter(chapterKey: string): Promise<string> {
    return this.shared.catalogue.titleOfChapter(chapterKey)
  }

  search(query: DiscoverQuery): Promise<MangaPage> {
    return this.shared.catalogue.search(query, this.reader())
  }

  async hidden(query: DiscoverQuery): Promise<HiddenTitles | null> {
    return this.shared.catalogue.hidden(query, this.reader())
  }

  async shelf(shelf: ProviderShelf, limit: number): Promise<SourceManga[]> {
    return this.shared.catalogue.shelf(shelf, limit, this.reader())
  }

  async random(): Promise<SourceManga> {
    return this.shared.catalogue.random(this.reader())
  }

  async tags(): Promise<Tag[]> {
    return this.shared.catalogue.tags()
  }

  related(key: string, limit: number): Promise<SourceManga[]> {
    return this.shared.catalogue.related(key, limit, this.reader())
  }

  async latestKeys(keys: string[]): Promise<Map<string, string | null>> {
    return this.shared.catalogue.latest(keys)
  }

  // ─── Chapters ─────────────────────────────────────────────────────────────

  async getChapters(key: string, languages: string[]): Promise<SourceChapter[]> {
    const chapters = await this.shared.catalogue.chapters(key, languages, this.reader())
    for (const chapter of chapters) {
      if (chapter.grows) this.growing.add(chapter.key)
      else this.growing.delete(chapter.key)
    }
    return chapters.map(toSourceChapter)
  }

  grows(chapterKey: string): boolean {
    return this.growing.has(chapterKey)
  }

  openChapter(key: string, quality: ImageQuality): Promise<OpenChapter> {
    return this.shared.pages.open(key, quality, this.reader())
  }

  // ─── Covers ───────────────────────────────────────────────────────────────

  getImage(ref: string, size: CoverSize, signal?: AbortSignal): Promise<ImageData> {
    return this.shared.pages.cover(ref, size, signal)
  }

  ownsImage(ref: string): boolean {
    return readCoverRef(ref) !== null
  }
}

/** Who offers a chapter is nobody's business but the server's. */
const toSourceChapter = ({ offers: _offers, grows: _grows, ...chapter }: MergedChapter): SourceChapter => chapter
