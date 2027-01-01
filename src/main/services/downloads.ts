/**
 * The download queue. Chapters are stored as plain folders of images, so they stay useful
 * outside Kuro, and an interrupted chapter continues from the last page it saved.
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { AppError, isAbort, toAppError } from '@shared/errors'
import { safeFileName } from '@shared/filenames'
import { formatBytes, plural } from '@shared/format'
import { LOCAL_SOURCE, splitId } from '@shared/ids'
import type { DownloadOverview, DownloadProgress, DownloadStatus } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import { diskSpace, type AppPaths } from '../core/paths'
import type { DbClient } from '../db/database'
import type { DownloadJob } from '../db/repos/organise'
import { extensionFor, sniffImage } from '../net/images'
import type { SourceRegistry } from '../sources/registry'
import type { NotificationService } from './notifications'
import type { SettingsService } from './settings'

/** Pages fetched side by side within one chapter. Sources add their own limits on top. */
const PAGES_AT_ONCE = 3
const MIN_FREE_BYTES = 200 * 1024 * 1024
const PAGE_FILE = /^\d{3,5}\.(?:jpg|png|webp|avif|gif|bmp)(?:\.part)?$/
const folderSuffix = (id: string) => ` ${createHash('sha1').update(id).digest('hex').slice(0, 6)}`

type Ending = 'paused' | 'cancelled'

interface Active {
  job: DownloadJob
  controller: AbortController
  ending: Ending | null
  pagesDone: number
  pagesTotal: number
  bytes: number
  samples: [time: number, bytes: number][]
}

export class DownloadManager {
  onStorageChanged?: (chapterId: string) => void
  private readonly active = new Map<string, Active>()
  private readonly finishedTitles = new Map<string, { title: string; count: number; mangaId: string }>()
  private paused = false
  private pumping = false
  private stopped = false
  private ticker: NodeJS.Timeout | null = null

  constructor(
    private readonly db: DbClient,
    private readonly paths: AppPaths,
    private readonly sources: SourceRegistry,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly events: EventHub
  ) {}

  get directory(): string {
    return this.settings.current.downloads.directory ?? this.paths.downloads
  }

  /** Picks up where the last session stopped. */
  async start(): Promise<void> {
    this.paused = (await this.db.system.read('downloads.paused')) === true
    await this.db.downloads.moveAll(['downloading'], 'queued')
    this.settings.onChange((next, previous) => {
      if (next.downloads.simultaneous > previous.downloads.simultaneous) void this.pump()
    })
    void this.pump()
  }

  /** Stops without losing anything; unfinished chapters go back in the queue. */
  async stop(): Promise<void> {
    this.stopped = true
    const running = [...this.active.keys()]
    for (const entry of this.active.values()) entry.controller.abort()
    if (running.length) await this.db.downloads.setStatus(running, 'queued')
    if (this.ticker) clearInterval(this.ticker)
  }

  async overview(): Promise<DownloadOverview> {
    const [items, usedBytes, space] = await Promise.all([
      this.db.downloads.list(),
      this.db.downloads.totalBytes(),
      diskSpace(this.directory)
    ])
    return {
      items,
      paused: this.paused,
      directory: this.directory,
      usedBytes,
      freeBytes: space.free,
      totalBytes: space.total
    }
  }

  // ─── Controls ─────────────────────────────────────────────────────────────

  async add(chapterIds: string[]): Promise<{ added: number; skipped: number; message: string | null }> {
    const chapters = await this.db.chapters.getMany(chapterIds)
    const allowed = new Set<string>()
    let message: string | null = null
    for (const chapter of chapters) {
      const { sourceId } = splitId(chapter.id)
      if (chapter.externalUrl) message ??= 'Some chapters are only available on the publisher’s website, so they were skipped.'
      else if (chapter.access === 'gone') message ??= 'Some chapters can’t be read at the moment, so they were skipped.'
      else if (sourceId === LOCAL_SOURCE) message ??= 'Local files are already on this computer.'
      else if (!this.sources.get(sourceId).capabilities.includes('downloads')) {
        message ??= `${this.sources.name(sourceId)} does not allow downloads.`
      } else allowed.add(chapter.id)
    }
    // Keep the order they were asked for in.
    const wanted = chapterIds.filter((id) => allowed.has(id))
    const added = await this.db.downloads.enqueue(wanted)
    const growing = wanted.filter((id) => {
      const { sourceId, key } = splitId(id)
      return this.sources.get(sourceId).grows?.(key)
    })
    const outgrown = growing.length ? await this.db.downloads.outgrown(growing) : []
    // The pages that are there already are kept, so this only fetches the new ones.
    if (outgrown.length) await this.db.downloads.setStatus(outgrown, 'queued')
    added.push(...outgrown)
    this.announce(chapters.map((chapter) => chapter.mangaId))
    void this.pump()
    return { added: added.length, skipped: chapterIds.length - added.length, message }
  }

  async pause(chapterIds: string[] | null): Promise<void> {
    if (chapterIds === null) {
      this.paused = true
      await this.db.system.write('downloads.paused', true)
      this.interrupt([...this.active.keys()], 'paused')
      await this.db.downloads.moveAll(['downloading'], 'paused')
    } else {
      this.interrupt(chapterIds, 'paused')
      await this.db.downloads.setStatus(chapterIds, 'paused')
    }
    this.announce()
    void this.pump()
  }

  async resume(chapterIds: string[] | null): Promise<void> {
    this.paused = false
    await this.db.system.write('downloads.paused', false)
    if (chapterIds === null) await this.db.downloads.moveAll(['paused'], 'queued')
    else await this.db.downloads.setStatus(chapterIds, 'queued')
    this.announce()
    void this.pump()
  }

  async retry(chapterIds: string[] | null): Promise<void> {
    if (chapterIds === null) await this.db.downloads.moveAll(['failed'], 'queued')
    else await this.db.downloads.setStatus(chapterIds, 'queued')
    this.paused = false
    await this.db.system.write('downloads.paused', false)
    this.announce()
    void this.pump()
  }

  /** Removes chapters from the queue or from disk; both leave nothing behind. */
  async remove(chapterIds: string[]): Promise<void> {
    if (chapterIds.length === 0) return
    const running = chapterIds.filter((id) => this.active.has(id))
    this.interrupt(running, 'cancelled')
    await this.settled(running)
    const mangaIds = await this.db.chapters.mangaIdsOf(chapterIds)
    const folders = await this.db.downloads.remove(chapterIds)
    const suffixes = new Set(chapterIds.map(folderSuffix))
    for (const folder of folders) if (suffixes.has(folder.slice(-7))) await removeChapterFolder(folder)
    for (const id of chapterIds) this.onStorageChanged?.(id)
    await this.db.manga.recount(mangaIds)
    this.announce(mangaIds)
    void this.pump()
  }

  async removeRead(): Promise<number> {
    const ids = await this.db.downloads.finishedAndRead()
    await this.remove(ids)
    return ids.length
  }

  private interrupt(chapterIds: string[], ending: Ending): void {
    for (const id of chapterIds) {
      const entry = this.active.get(id)
      if (!entry) continue
      entry.ending = ending
      entry.controller.abort()
    }
  }

  private async settled(chapterIds: string[]): Promise<void> {
    for (let i = 0; i < 100 && chapterIds.some((id) => this.active.has(id)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  // ─── Working through the queue ────────────────────────────────────────────

  private async pump(): Promise<void> {
    if (this.pumping || this.stopped) return
    this.pumping = true
    try {
      while (!this.paused && !this.stopped && this.active.size < this.settings.current.downloads.simultaneous) {
        const job = await this.db.downloads.nextQueued([...this.active.keys()])
        if (!job || this.stopped || this.paused) break
        const entry: Active = {
          job,
          controller: new AbortController(),
          ending: null,
          pagesDone: 0,
          pagesTotal: 0,
          bytes: 0,
          samples: []
        }
        this.active.set(job.chapterId, entry)
        await this.db.downloads.setStatus([job.chapterId], 'downloading')
        this.startTicker()
        this.announce([job.mangaId])
        void this.run(entry)
      }
    } finally {
      this.pumping = false
    }
  }

  private async run(entry: Active): Promise<void> {
    const { job } = entry
    try {
      await this.download(entry)
      this.active.delete(job.chapterId)
      await this.db.manga.recount([job.mangaId])
      const done = this.finishedTitles.get(job.mangaId) ?? { title: job.mangaTitle, count: 0, mangaId: job.mangaId }
      done.count += 1
      this.finishedTitles.set(job.mangaId, done)
    } catch (error) {
      this.active.delete(job.chapterId)
      if (this.stopped) return
      if (entry.ending === null) await this.fail(entry, error)
    }
    this.report([this.snapshot(entry, entry.ending === 'paused' ? 'paused' : undefined)])
    this.announce([job.mangaId])
    await this.pump()
    if (this.active.size === 0) await this.celebrate()
  }

  private async fail(entry: Active, error: unknown): Promise<void> {
    const failure = isAbort(error) ? new AppError('unavailable', 'The download was interrupted.') : toAppError(error)
    log.warn('downloads', 'chapter failed', error)
    await this.db.downloads.setStatus([entry.job.chapterId], 'failed', failure.message)
    await this.notifications.push(
      'download_failed',
      entry.job.mangaTitle,
      `${entry.job.label} could not be downloaded. ${failure.message}`,
      entry.job.mangaId,
      null
    )
  }

  private async celebrate(): Promise<void> {
    const finished = [...this.finishedTitles.values()]
    this.finishedTitles.clear()
    for (const { title, count, mangaId } of finished) {
      await this.notifications.push('download_complete', title, `${plural(count, 'chapter')} ready to read offline.`, mangaId, null)
    }
  }

  private async download(entry: Active): Promise<void> {
    const { job, controller } = entry
    const { signal } = controller
    const space = await diskSpace(this.directory)
    if (space.total > 0 && space.free < MIN_FREE_BYTES) {
      throw new AppError('invalid', `Only ${formatBytes(space.free)} is free on the download drive. Make some room and try again.`)
    }
    const chapter = await this.sources.get(job.sourceId).openChapter(job.sourceKey, this.settings.current.downloads.quality)
    signal.throwIfAborted()
    if (chapter.pageCount === 0) throw new AppError('not-found', 'This chapter has no pages at the moment.')

    const folder = join(this.directory, ...this.folderFor(job))
    await mkdir(folder, { recursive: true })
    const saved = await savedPages(folder)
    entry.pagesTotal = chapter.pageCount
    entry.pagesDone = saved.size
    entry.bytes = [...saved.values()].reduce((sum, size) => sum + size, 0)
    await this.db.downloads.progress(job.chapterId, entry.pagesDone, entry.pagesTotal, entry.bytes, folder)

    const waiting = Array.from({ length: chapter.pageCount }, (_, index) => index).filter((index) => !saved.has(index))
    const worker = async () => {
      for (let index = waiting.shift(); index !== undefined; index = waiting.shift()) {
        signal.throwIfAborted()
        const { bytes } = await chapter.page(index, signal)
        const type = sniffImage(bytes)
        if (!type) throw new AppError('invalid', `Page ${index + 1} arrived damaged.`)
        const file = join(folder, `${String(index + 1).padStart(3, '0')}.${extensionFor(type)}`)
        await writeFile(`${file}.part`, bytes)
        await rename(`${file}.part`, file)
        entry.pagesDone += 1
        entry.bytes += bytes.byteLength
        entry.samples.push([Date.now(), bytes.byteLength])
        await this.db.downloads.progress(job.chapterId, entry.pagesDone, entry.pagesTotal, entry.bytes, folder)
      }
    }
    const workers = Array.from({ length: PAGES_AT_ONCE }, () => worker())
    try {
      await Promise.all(workers)
    } catch (error) {
      // One failed page stops its neighbours too, and they must finish before the files are touched.
      waiting.length = 0
      if (!signal.aborted) controller.abort()
      await Promise.allSettled(workers)
      throw error
    }
    signal.throwIfAborted()
    await this.db.downloads.complete(job.chapterId, entry.pagesTotal, entry.bytes, folder)
    this.onStorageChanged?.(job.chapterId)
  }

  /** `Source / Series / Vol. 2 Ch. 12 [Group] a1b2c3`, readable but always unique. */
  private folderFor(job: DownloadJob): string[] {
    const volume = job.volume && job.number ? `Vol. ${job.volume} ` : ''
    const group = job.groups[0] ? ` [${job.groups[0].slice(0, 40)}]` : ''
    return [
      safeFileName(this.sources.name(job.sourceId)),
      safeFileName(job.mangaTitle),
      `${safeFileName(`${volume}${job.label}${group}`)}${folderSuffix(job.chapterId)}`
    ]
  }

  // ─── Reporting ────────────────────────────────────────────────────────────

  private startTicker(): void {
    this.ticker ??= setInterval(() => {
      if (this.active.size === 0) {
        clearInterval(this.ticker!)
        this.ticker = null
        return
      }
      this.report([...this.active.values()].map((entry) => this.snapshot(entry)))
    }, 500)
  }

  private snapshot(entry: Active, status: DownloadStatus = 'downloading'): DownloadProgress {
    const now = Date.now()
    entry.samples = entry.samples.filter(([time]) => now - time < 6000)
    const received = entry.samples.reduce((sum, [, bytes]) => sum + bytes, 0)
    const since = entry.samples[0] ? Math.max(1000, now - entry.samples[0][0]) : 1000
    const speed = (received / since) * 1000
    const average = entry.pagesDone ? entry.bytes / entry.pagesDone : 0
    const left = (entry.pagesTotal - entry.pagesDone) * average
    return {
      chapterId: entry.job.chapterId,
      status,
      pagesDone: entry.pagesDone,
      pagesTotal: entry.pagesTotal,
      bytes: entry.bytes,
      speed,
      eta: speed > 0 && average > 0 ? Math.ceil(left / speed) : null,
      error: null
    }
  }

  private report(progress: DownloadProgress[]): void {
    this.events.emit('downloads:progress', progress)
  }

  private announce(mangaIds?: string[]): void {
    this.events.changed(['downloads', 'chapters', 'library', 'manga'], mangaIds && [...new Set(mangaIds)])
  }
}

async function savedPages(folder: string): Promise<Map<number, number>> {
  const pages = new Map<number, number>()
  for (const name of await readdir(folder)) {
    if (!PAGE_FILE.test(name) || name.endsWith('.part')) continue
    pages.set(Number.parseInt(name, 10) - 1, (await stat(join(folder, name))).size)
  }
  return pages
}

/** Deletes only files Kuro wrote, then the folders above them if nothing else is left inside. */
export async function removeChapterFolder(folder: string): Promise<void> {
  const names = await readdir(folder).catch(() => [])
  for (const name of names) {
    if (PAGE_FILE.test(name)) await rm(join(folder, name), { force: true }).catch(() => undefined)
  }
  let current = folder
  for (let level = 0; level < 3; level++) {
    try {
      await rmdir(current)
    } catch {
      break
    }
    current = dirname(current)
  }
}
