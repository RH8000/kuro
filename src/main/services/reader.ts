/** Opens chapters wherever they are stored and records how reading them goes. */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isOfficial } from '@shared/chapters'
import { AppError } from '@shared/errors'
import { naturalCompare } from '@shared/filenames'
import { pageUrl, splitId } from '@shared/ids'
import { areOneStrip } from '@shared/page-layout'
import { publisherOf } from '@shared/publishers'
import type { PageSize } from '@shared/spreads'
import type { Chapter, GoalProgress, MangaDetails, ProgressUpdate, ReaderPayload, SessionTick, SourceType } from '@shared/types'
import type { DiskCache } from '../core/disk-cache'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { StoredChapter } from '../db/repos/chapters'
import type { Media } from '../media/client'
import { imageSize, sniffImage } from '../net/images'
import type { SourceRegistry } from '../sources/registry'
import type { ImageData, OpenChapter } from '../sources/types'
import type { SettingsService } from './settings'

interface Handle extends OpenChapter {
  origin: ReaderPayload['origin']
}

/** The website of the publisher shows the chapter, so Kuro never sees its pages. */
const OFFICIAL: Handle = {
  origin: 'official',
  pageCount: 0,
  page: () => Promise.reject(new AppError('not-found', 'That page does not exist.'))
}

/** Lets other services follow along without the reader knowing about them. */
export interface ReaderHooks {
  opened(payload: ReaderPayload): void
  closed(): void
  progressed(mangaId: string, finished: boolean): void
  goalsReached(goals: GoalProgress[]): void
  /** Chapters that were finished and are no longer on screen. */
  leftBehind(chapterIds: string[]): void
}

const MAX_HANDLES = 6
/** The interface reports every few seconds, so anything longer than this is a mistake. */
const MAX_TICK_MS = 5 * 60_000
/** These say which of their series are long strips. */
const KNOW_STRIPS: ReadonlySet<SourceType | undefined> = new Set<SourceType>(['mangadex', 'peppercarrot', 'gaia', 'ndl', 'kuro'])
/** How long opening a series for the first time may wait to see what its pages look like. */
const FIRST_LOOK_MS = 2500

export class ReaderService {
  private readonly handles = new Map<string, Promise<Handle>>()
  private readonly revisions = new Map<string, number>()
  private readonly finished = new Set<string>()
  private currentId: string | null = null
  /** Counts requests to open a chapter, because an earlier one can be answered later. */
  private openings = 0
  hooks: ReaderHooks | null = null

  constructor(
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly settings: SettingsService,
    private readonly media: Media,
    private readonly cache: DiskCache,
    private readonly events: EventHub
  ) {}

  get isReading(): boolean {
    return this.currentId !== null
  }

  // ─── Opening ──────────────────────────────────────────────────────────────

  /** `ahead` only looks at a chapter that will probably be opened next, which leaves no traces. */
  async open(chapterId: string, ahead = false): Promise<ReaderPayload> {
    const opening = ahead ? -1 : ++this.openings
    const stored = await this.db.chapters.get(chapterId)
    if (!stored) throw new AppError('not-found', 'That chapter is no longer in the list. Update the chapters and try again.')
    const { chapter } = stored
    let handle = await this.handle(chapterId, stored)
    if ((chapter.pageCount ?? 0) > handle.pageCount && this.grows(chapterId)) {
      // It has gained pages since it was last open.
      this.dropChapter(chapterId)
      handle = await this.handle(chapterId, stored)
    }
    let manga = (await this.db.manga.details(chapter.mangaId))!
    if (!ahead && this.settings.current.library.addOnRead && !manga.inLibrary && !this.settings.current.privacy.privateMode) {
      await this.db.manga.add(manga.id, this.settings.current.library.addStatus)
      manga = (await this.db.manga.details(chapter.mangaId))!
      this.events.changed(['library', 'manga'], [manga.id])
    }
    const official = handle.origin === 'official'
    if (!official && chapter.pageCount !== handle.pageCount) await this.db.chapters.setPageCount(chapterId, handle.pageCount)

    const longStrip = official ? manga.longStrip : await this.isLongStrip(manga, stored, handle)
    const addressOf = this.addresses(chapterId, handle)
    const payload: ReaderPayload = {
      manga: {
        id: manga.id,
        title: manga.title,
        sourceId: manga.sourceId,
        cover: manga.cover,
        url: manga.url,
        inLibrary: manga.inLibrary,
        favourite: manga.favourite,
        originalLanguage: manga.originalLanguage,
        longStrip,
        volumeOrder: manga.volumeOrder,
        canDownload: manga.canDownload,
        readerSettings: manga.readerSettings
      },
      chapter: official ? chapter : { ...chapter, pageCount: handle.pageCount, page: Math.min(chapter.page, Math.max(0, handle.pageCount - 1)) },
      chapters: await this.db.chapters.list(manga.id, [chapter.language], manga.volumeOrder),
      pages: Array.from({ length: handle.pageCount }, (_, index) => ({
        index,
        url: addressOf(index),
        width: (stored.pageSizes[index] ?? handle.sizes?.[index])?.[0] ?? null,
        height: (stored.pageSizes[index] ?? handle.sizes?.[index])?.[1] ?? null
      })),
      bookmarks: await this.db.activity.pageBookmarks(chapterId),
      origin: handle.origin,
      credit: handle.credit ?? this.credit(chapter, handle.origin)
    }
    // Someone who skips ahead quickly is reading the last chapter they asked for.
    if (opening !== this.openings) return payload
    this.currentId = chapterId
    this.sweepFinished()
    this.hooks?.opened(payload)
    return payload
  }

  /** Whether a series is drawn as one long strip. Where nobody says so, the shape of its pages does. */
  private async isLongStrip(manga: MangaDetails, stored: StoredChapter, handle: Handle): Promise<boolean> {
    if (manga.longStrip) return true
    let shapes = await this.db.chapters.pageShapes(manga.id)
    if (shapes.length === 0 && !manga.readerSettings?.mode && !KNOW_STRIPS.has(this.sources.find(manga.sourceId)?.type)) {
      shapes = await this.firstLook(stored, handle)
    }
    if (!areOneStrip(shapes)) return false
    // From then on it is one, whatever its next pages look like. Nobody wants to scroll today and turn pages tomorrow.
    await this.db.manga.noteLongStrip(manga.id)
    return true
  }

  /** What the first few pages look like, which the interface is about to ask for anyway. */
  private async firstLook(stored: StoredChapter, handle: Handle): Promise<PageSize[]> {
    const seen: PageSize[] = []
    const { id, page } = stored.chapter
    const first = Math.min(page, handle.pageCount - 1)
    const look = async (index: number) => {
      const size = imageSize((await this.page(id, index)).bytes)
      if (!size) return
      seen.push(size)
      stored.pageSizes[index] = [size.width, size.height]
    }
    const looks = [first, first + 1, first + 2].filter((index) => index < handle.pageCount).map(look)
    await Promise.race([Promise.allSettled(looks), delay(FIRST_LOOK_MS, undefined, { ref: false })])
    // The next chapter may be opened a moment later, and shouldn't have to look again.
    await this.flushSizes()
    return seen
  }

  private credit({ mangaId, groups, externalUrl }: Chapter, origin: Handle['origin']): string | null {
    if (origin === 'local') return null
    const publisher = origin === 'official' ? publisherOf(externalUrl) : null
    if (publisher) return `Published by ${publisher.company} · Read on ${publisher.name}`
    const { sourceId, key } = splitId(mangaId)
    const adapter = this.sources.find(sourceId)
    if (adapter?.type === 'mangadex') {
      return groups.length ? `Translated by ${groups.join(' & ')} · Read on MangaDex` : 'Read on MangaDex'
    }
    return adapter?.credit?.(key) ?? adapter?.attribution ?? null
  }

  private handle(chapterId: string, known?: StoredChapter): Promise<Handle> {
    const existing = this.handles.get(chapterId)
    if (existing) {
      // Most recently used goes last.
      this.handles.delete(chapterId)
      this.handles.set(chapterId, existing)
      return existing
    }
    const created = this.create(chapterId, known)
    this.handles.set(chapterId, created)
    created.catch(() => {
      if (this.handles.get(chapterId) === created) this.handles.delete(chapterId)
    })
    while (this.handles.size > MAX_HANDLES) this.handles.delete(this.handles.keys().next().value!)
    return created
  }

  private async create(chapterId: string, known?: StoredChapter): Promise<Handle> {
    const stored = known ?? (await this.db.chapters.get(chapterId))
    if (!stored) throw new AppError('not-found', 'That chapter is no longer in the list.')
    if (stored.file) return this.openLocal(stored.file.path, stored.file.innerPath, stored.file.format === 'pdf')
    if (stored.downloadDirectory) {
      const handle = await openDownload(stored.downloadDirectory, stored.downloadPages)
      const count = stored.chapter.pageCount ?? 0
      if (handle && count > handle.pageCount && this.grows(chapterId)) {
        // Pages that were published after the download are read online.
        const newer = this.onlinePages(chapterId, stored)
        return { ...handle, pageCount: count, page: (index, signal) => (index < handle.pageCount ? handle : newer).page(index, signal) }
      }
      if (handle) return handle
      // The files were deleted outside Kuro, so forget the download and read online instead.
      await this.db.downloads.remove([chapterId])
      await this.db.manga.recount([stored.chapter.mangaId])
      this.events.changed(['downloads', 'chapters', 'library'], [stored.chapter.mangaId])
    }
    if (isOfficial(stored.chapter)) return OFFICIAL
    const { sourceId } = splitId(chapterId)
    // A catalogue that many share may have found the pages since, and knows best why it hasn't.
    if (stored.chapter.access === 'gone' && !this.sources.find(sourceId)?.keepsPages) {
      throw new AppError('unavailable', `${this.sources.name(sourceId)} lists this chapter but doesn’t have its pages, and no other source offers it.`)
    }
    if (stored.chapter.externalUrl) {
      throw new AppError('blocked', 'This chapter can only be read on the publisher’s website.')
    }
    return this.openOnline(chapterId, stored)
  }

  private async openLocal(path: string, innerPath: string | null, cachePages: boolean): Promise<Handle> {
    const names = await this.media.names(path, innerPath)
    if (names.length === 0) throw new AppError('invalid', 'There are no pages Kuro can show in this file.')
    const { fingerprint } = cachePages ? await this.media.inspect(path) : { fingerprint: '' }
    const load = async (index: number): Promise<ImageData> => {
      const page = await this.media.page(path, innerPath, index)
      return { bytes: page.bytes, contentType: page.type }
    }
    return {
      origin: 'local',
      pageCount: names.length,
      // Drawing a PDF page takes a moment, so those are remembered.
      page: cachePages ? (index) => this.throughCache(`pdf/${fingerprint}/${index}`, () => load(index)) : load
    }
  }

  private async openOnline(chapterId: string, stored: StoredChapter): Promise<Handle> {
    const adapter = this.sources.get(splitId(chapterId).sourceId)
    if (adapter.keepsPages) return { ...(await adapter.openChapter(stored.key, this.settings.current.reader.quality)), origin: 'online' }
    const pages = this.onlinePages(chapterId, stored)
    // A chapter read before can start from the cache, even without a connection.
    let count = stored.chapter.pageCount ?? 0
    if (count === 0 || !(await pages.isCached(stored.chapter.page))) count = (await pages.connect()).pageCount
    if (count === 0) throw new AppError('not-found', 'This chapter has no pages at the moment.')
    return { origin: 'online', pageCount: count, page: pages.page }
  }

  /** Pages from the source or, when they have been seen before, from the cache. */
  private onlinePages(chapterId: string, stored: StoredChapter) {
    const { quality } = this.settings.current.reader
    const { sourceId } = splitId(chapterId)
    const keyOf = (index: number) => `page/${chapterId}/${quality}/${index}`
    let opening: Promise<OpenChapter> | null = null
    const connect = async (): Promise<OpenChapter> => {
      const chapter = (opening ??= this.sources.get(sourceId).openChapter(stored.key, quality))
      chapter.catch(() => (opening = null))
      return chapter
    }
    return {
      connect,
      isCached: async (index: number) => (await this.cache.get(keyOf(index))) !== null,
      page: (index: number, signal?: AbortSignal) => this.throughCache(keyOf(index), async () => (await connect()).page(index, signal))
    }
  }

  private grows(chapterId: string): boolean {
    const { sourceId, key } = splitId(chapterId)
    return this.sources.find(sourceId)?.grows?.(key) ?? false
  }

  private async throughCache(key: string, load: () => Promise<ImageData>): Promise<ImageData> {
    const known = await this.cache.get(key)
    if (known) return known
    const image = await load()
    if (!sniffImage(image.bytes)) throw new AppError('invalid', 'That page arrived damaged.')
    await this.cache.put(key, image)
    return image
  }

  // ─── Pages ────────────────────────────────────────────────────────────────

  async page(chapterId: string, index: number, signal?: AbortSignal): Promise<ImageData> {
    const handle = await this.handle(chapterId)
    if (index < 0 || index >= handle.pageCount) throw new AppError('not-found', 'That page does not exist.')
    const image = await handle.page(index, signal)
    const size = imageSize(image.bytes)
    if (size) this.rememberSize(chapterId, index, size.width, size.height)
    return image
  }

  private sizes = new Map<string, [number, number, number][]>()
  private sizeTimer: NodeJS.Timeout | null = null

  /** Page shapes let the reader lay out a chapter before its images arrive. */
  private rememberSize(chapterId: string, index: number, width: number, height: number): void {
    const list = this.sizes.get(chapterId) ?? []
    list.push([index, width, height])
    this.sizes.set(chapterId, list)
    this.sizeTimer ??= setTimeout(() => {
      this.flushSizes().catch((error: unknown) => log.warn('reader', 'could not store page sizes', error))
    }, 1500)
  }

  private async flushSizes(): Promise<void> {
    if (this.sizeTimer) clearTimeout(this.sizeTimer)
    this.sizeTimer = null
    const waiting = [...this.sizes]
    this.sizes.clear()
    for (const [chapterId, sizes] of waiting) await this.db.chapters.setPageSizes(chapterId, sizes)
  }

  /** Forgets what is known about some pages, so the next request for them starts from scratch. */
  async retryPages(chapterId: string, indexes: number[]): Promise<string[]> {
    const { quality } = this.settings.current.reader
    const before = await this.handles.get(chapterId)?.catch(() => null)
    if (before?.forget) await before.forget(indexes)
    else for (const index of indexes) await this.cache.delete(`page/${chapterId}/${quality}/${index}`)
    this.handles.delete(chapterId)
    this.revisions.set(chapterId, (this.revisions.get(chapterId) ?? 0) + 1)
    return indexes.map(this.addresses(chapterId, before?.version ? await this.handle(chapterId) : null))
  }

  /** Where the interface finds the pages. The same address never stands for two different pictures. */
  private addresses(chapterId: string, handle: Handle | null): (index: number) => string {
    const revision = this.revisions.get(chapterId) ?? 0
    return (index) => pageUrl(chapterId, index, handle?.version ? `${revision}-${handle.version}` : revision)
  }

  /** Gives up open chapters, for example when the picture quality changes or files are deleted. */
  dropHandles(): void {
    this.handles.clear()
  }

  dropChapter(id: string): void {
    this.handles.delete(id)
  }

  // ─── Progress ─────────────────────────────────────────────────────────────

  async progress(update: ProgressUpdate): Promise<void> {
    const { privacy, library } = this.settings.current
    if (privacy.privateMode) return
    const mangaId = await this.db.chapters.saveProgress(update, privacy.saveHistory)
    if (!mangaId) return
    await this.db.manga.recount([mangaId])
    if (update.finished) this.finished.add(update.chapterId)

    const manga = await this.db.manga.details(mangaId)
    if (manga?.inLibrary) {
      // Without pages of its own, a chapter only says that it has been opened.
      const started = update.page > 0 || update.finished || (update.pageCount === 0 && update.offset > 0)
      const done = update.finished && manga.unreadCount === 0 && manga.status === 'completed'
      if (done && library.completeWhenFinished) {
        if (manga.libraryStatus !== 'completed') await this.db.manga.setStatus([mangaId], 'completed')
      } else if (started && manga.libraryStatus === 'plan_to_read') {
        await this.db.manga.setStatus([mangaId], 'reading')
      }
    }
    this.events.changed(['library', 'manga', 'chapters', 'history'], [mangaId])
    this.hooks?.progressed(mangaId, update.finished)
    // The last words about a chapter can arrive after it was closed.
    if (update.finished && this.currentId !== update.chapterId) this.sweepFinished()
  }

  async tick(tick: SessionTick): Promise<void> {
    const { privacy } = this.settings.current
    if (privacy.privateMode || !privacy.trackStatistics) return
    if (tick.activeMs < 0 || tick.activeMs > MAX_TICK_MS) throw new AppError('invalid', 'That reading time is not possible.')
    if (tick.activeMs === 0 && tick.pages === 0 && !tick.finishedChapter) return
    await this.db.activity.recordTick(tick)
    const goals = await this.db.activity.awardGoals(this.settings.profile.goals)
    if (goals.length) this.hooks?.goalsReached(goals)
    this.events.changed(['stats'])
  }

  close(chapterId: string | null): void {
    if (chapterId !== null && this.currentId !== chapterId) return
    this.openings += 1
    this.currentId = null
    this.sweepFinished()
    this.hooks?.closed()
  }

  private sweepFinished(): void {
    const done = [...this.finished].filter((id) => id !== this.currentId)
    for (const id of done) this.finished.delete(id)
    if (done.length) this.hooks?.leftBehind(done)
  }

  async dispose(): Promise<void> {
    await this.flushSizes()
  }
}

async function openDownload(directory: string, expected: number): Promise<Handle | null> {
  const files = (await readdir(directory, { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isFile() && /^\d{3,5}\.(?:jpg|png|webp|avif|gif|bmp)$/.test(entry.name))
    .map((entry) => entry.name).sort(naturalCompare)
  if (files.length === 0 || files.length !== expected || files.some((name, i) => Number.parseInt(name, 10) !== i + 1)) return null
  return {
    origin: 'download',
    pageCount: files.length,
    async page(index) {
      const bytes = await readFile(join(directory, files[index]!)).catch((error: unknown) => {
        throw new AppError('not-found', 'That page is missing from the download.', { cause: error })
      })
      return { bytes: new Uint8Array(bytes), contentType: sniffImage(bytes) ?? 'image/jpeg' }
    }
  }
}
