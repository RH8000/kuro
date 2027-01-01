/** Importing comics from this computer and keeping watched folders in step with the library. */

import { randomUUID } from 'node:crypto'
import { constants, watch, type FSWatcher } from 'node:fs'
import { copyFile, mkdir, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { AppError, toAppError } from '@shared/errors'
import { isArchivePath, isImagePath, naturalCompare, parseChapterName, safeFileName } from '@shared/filenames'
import { plural } from '@shared/format'
import { LOCAL_SOURCE, makeId, previewUrl } from '@shared/ids'
import type {
  ImportOutcome,
  LocalCandidate,
  LocalChapterCandidate,
  LocalImportRequest,
  SourceManga,
  WatchedFolder
} from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import { isInside, type AppPaths } from '../core/paths'
import type { DbClient } from '../db/database'
import type { LocalChapterInput } from '../db/repos/chapters'
import type { Media } from '../media/client'
import type { MediaInspection } from '../media/engine'
import type { ImageData } from '../sources/types'
import type { ImageService } from './images'
import { exploreFolder, groupFiles, type ScanGroup } from './local-scan'
import type { NotificationService } from './notifications'
import type { SettingsService } from './settings'

type FoundChapter = LocalChapterInput & { known: boolean }

interface Found {
  candidate: LocalCandidate
  chapters: FoundChapter[]
  root: string
  /** Single images dropped on the window; they are gathered into a folder of Kuro's own. */
  loose: string[]
  genres: string[]
}

const WATCH_DELAY = 4000
const IGNORED = 'local.ignored'

export class LocalLibraryService {
  private readonly found = new Map<string, Found>()
  private readonly watchers = new Map<number, FSWatcher>()
  private readonly timers = new Map<number, NodeJS.Timeout>()
  private scanning: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly db: DbClient,
    private readonly paths: AppPaths,
    private readonly media: Media,
    private readonly images: ImageService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly events: EventHub
  ) {}

  get directory(): string {
    return this.settings.current.local.directory ?? this.paths.library
  }

  // ─── Looking at files ─────────────────────────────────────────────────────

  async scan(paths: string[]): Promise<LocalCandidate[]> {
    this.found.clear()
    const groups: ScanGroup[] = []
    const archives: string[] = []
    const loose: string[] = []
    for (const path of new Set(paths)) {
      const info = await stat(path).catch(() => null)
      if (!info) continue
      if (info.isDirectory()) groups.push(...(await exploreFolder(path)))
      else if (isArchivePath(path)) archives.push(path)
      else if (isImagePath(path)) loose.push(path)
    }
    groups.push(...groupFiles(archives, null, null))
    if (groups.length === 0 && loose.length === 0) {
      throw new AppError('invalid', 'Kuro found no comics there. It reads CBZ, CBR, ZIP, RAR and PDF files, and folders of images.')
    }

    const total = groups.reduce((sum, group) => sum + group.items.length, 0)
    let done = 0
    const report = (label: string, finished = false) =>
      this.events.emit('task:progress', { task: 'local-scan', done, total, label, finished })
    const results: Found[] = []
    for (const group of groups) {
      const found = await this.examine(group, (name) => {
        report(name)
        done += 1
      })
      if (found) results.push(found)
    }
    if (loose.length) results.push(await this.examineLoose(loose.sort(naturalCompare)))
    report('', true)
    for (const entry of results) this.found.set(entry.candidate.token, entry)
    return results.map((entry) => entry.candidate)
  }

  private async examine(group: ScanGroup, onItem: (name: string) => void): Promise<Found | null> {
    const chapters: FoundChapter[] = []
    const warnings: string[] = []
    let info: MediaInspection['comicInfo'] = null
    let author: string | null = null

    for (const item of group.items) {
      onItem(item.name)
      let inspection: MediaInspection
      try {
        inspection = await this.media.inspect(item.path)
      } catch (error) {
        warnings.push(`${item.name}: ${toAppError(error).message}`)
        continue
      }
      warnings.push(...inspection.warnings.map((warning) => `${item.name}: ${warning}`))
      info ??= inspection.comicInfo
      author ??= inspection.documentInfo?.author ?? null
      const sections = inspection.sections.filter((section) => item.innerPath === null || section.innerPath === item.innerPath)
      const parts = splitIntoChapters(item.name, sections)
      if (parts.length === 0) warnings.push(`${item.name}: there are no images inside.`)
      for (const part of parts) {
        const innerPath = part.innerPath ?? item.innerPath
        const single = parts.length === 1
        const known = await this.db.chapters.findLocal(item.path, innerPath, inspection.fingerprint)
        chapters.push({
          key: randomUUID(),
          number: (single ? inspection.comicInfo?.number : null) ?? part.number,
          volume: (single ? inspection.comicInfo?.volume : null) ?? part.volume,
          title: (single ? inspection.comicInfo?.title : null) ?? part.title,
          path: item.path,
          innerPath,
          format: inspection.format,
          pageCount: part.pages,
          size: single ? inspection.size : part.size,
          fingerprint: inspection.fingerprint,
          modifiedAt: inspection.modifiedAt,
          known: known.length > 0
        })
      }
      // Scanning a large collection should not leave every file open.
      await this.media.release(item.path)
    }
    if (chapters.length === 0 && warnings.length === 0) return null

    const title = info?.series ?? group.title
    const token = randomUUID()
    const fresh = chapters.filter((chapter) => !chapter.known).length
    if (chapters.length > 0 && fresh === 0) warnings.unshift('Everything here is already in your library.')
    else if (fresh < chapters.length) {
      warnings.unshift(`${plural(chapters.length - fresh, 'chapter')} already in your library will be skipped.`)
    }
    return {
      root: group.root,
      loose: [],
      genres: info?.genres ?? [],
      chapters,
      candidate: {
        token,
        path: group.items.length === 1 ? group.items[0]!.path : dirname(group.items[0]!.path),
        title,
        description: info?.summary ?? '',
        authors: info?.writers.length ? info.writers : author ? [author] : [],
        artists: info?.artists ?? [],
        year: info?.year ?? null,
        tags: info?.genres ?? [],
        language: info?.language ?? null,
        direction: info?.direction ?? null,
        cover: chapters.length ? previewUrl(token) : null,
        chapters: chapters.map(toCandidateChapter),
        duplicates: await this.db.manga.duplicates(null, [title]),
        warnings
      }
    }
  }

  private async examineLoose(files: string[]): Promise<Found> {
    const token = randomUUID()
    const parent = dirname(files[0]!)
    const title = parseChapterName(basename(parent)).series || basename(parent) || 'Images'
    const sizes = await Promise.all(files.map((file) => stat(file).then((info) => info.size)))
    const chapter: FoundChapter = {
      key: randomUUID(),
      number: null,
      volume: null,
      title: null,
      path: parent,
      innerPath: null,
      format: 'folder',
      pageCount: files.length,
      size: sizes.reduce((sum, size) => sum + size, 0),
      fingerprint: `loose-${token}`,
      modifiedAt: Date.now(),
      known: false
    }
    return {
      root: `loose|${token}`,
      loose: files,
      genres: [],
      chapters: [chapter],
      candidate: {
        token,
        path: parent,
        title,
        description: '',
        authors: [],
        artists: [],
        year: null,
        tags: [],
        language: null,
        direction: null,
        cover: previewUrl(token),
        chapters: [toCandidateChapter(chapter)],
        duplicates: await this.db.manga.duplicates(null, [title]),
        warnings: ['Single images are copied into Kuro’s library folder and read as one chapter.']
      }
    }
  }

  async preview(token: string): Promise<ImageData> {
    const found = this.found.get(token)
    if (!found?.chapters[0]) throw new AppError('not-found', 'There is no preview for that file.')
    const image = await this.firstPage(found)
    const small = await this.media.resize(image.bytes, 512)
    return { bytes: small.bytes, contentType: small.type }
  }

  private async firstPage(found: Found): Promise<{ bytes: Uint8Array }> {
    if (found.loose.length) return this.media.prepare(found.loose[0]!, 'cover')
    const first = found.chapters[0]!
    return this.media.page(first.path, first.innerPath, 0)
  }

  // ─── Adding to the library ────────────────────────────────────────────────

  async commit(items: LocalImportRequest[]): Promise<ImportOutcome[]> {
    const outcomes: ImportOutcome[] = []
    for (const [index, item] of items.entries()) {
      const found = this.found.get(item.token)
      this.events.emit('task:progress', {
        task: 'local-import',
        done: index,
        total: items.length,
        label: item.title,
        finished: false
      })
      try {
        if (!found) throw new AppError('not-found', 'Those files need to be scanned again.')
        outcomes.push(await this.add(found, item))
        this.found.delete(item.token)
      } catch (error) {
        log.warn('local', 'could not import', error)
        const { message } = toAppError(error)
        outcomes.push({ input: item.token, ok: false, mangaId: null, title: item.title, chapterId: null, message })
      }
    }
    this.events.emit('task:progress', { task: 'local-import', done: items.length, total: items.length, label: '', finished: true })
    this.events.changed(['library', 'manga', 'chapters', 'collections'])
    return outcomes
  }

  private async add(found: Found, item: Omit<LocalImportRequest, 'token'>): Promise<ImportOutcome> {
    let chapters = found.chapters.filter((chapter) => !chapter.known)
    if (chapters.length === 0) throw new AppError('invalid', 'Everything here is already in your library.')
    const title = item.title.trim() || found.candidate.title
    if (found.loose.length) chapters = [await this.gather(found, title)]
    else if (item.copyFiles) chapters = await this.copyIn(chapters, title)

    const mangaId = item.mergeInto ?? (await this.createSeries(found, title))
    const ids = await this.db.chapters.addLocal(mangaId, LOCAL_SOURCE, chapters, found.candidate.language ?? 'und')
    if (!item.mergeInto) await this.setCover(mangaId, found)
    if (!item.mergeInto || item.status) await this.db.manga.add(mangaId, item.status)
    for (const collection of item.collectionIds) await this.db.collections.setMembers(collection, [mangaId], [])
    await this.db.manga.recount([mangaId])
    await this.unignore(found.root)
    const details = await this.db.manga.details(mangaId)
    return {
      input: found.candidate.path,
      ok: true,
      mangaId,
      title: details?.title ?? title,
      chapterId: details?.continueChapterId ?? ids[0] ?? null,
      message: `${plural(chapters.length, 'chapter')} added.`
    }
  }

  private async createSeries(found: Found, title: string): Promise<string> {
    const { candidate } = found
    const key = randomUUID()
    const manga: SourceManga = {
      sourceId: LOCAL_SOURCE,
      key,
      title,
      altTitles: [{ lang: 'en', title }],
      originalTitle: null,
      description: candidate.description,
      authors: candidate.authors,
      artists: candidate.artists,
      year: candidate.year,
      status: 'unknown',
      demographic: null,
      contentRating: 'unknown',
      originalLanguage: null,
      availableLanguages: [],
      tags: found.genres.map((name) => ({ id: name, name, group: 'genre' })),
      coverUrl: null,
      url: null,
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: null,
      volumeOrder: false,
      longStrip: false
    }
    const id = await this.db.manga.upsert(manga, [], found.root)
    if (candidate.direction && candidate.direction !== this.settings.current.reader.mode) {
      await this.db.manga.setReader(id, { mode: candidate.direction })
    }
    return id
  }

  private async setCover(mangaId: string, found: Found): Promise<void> {
    try {
      const page = await this.firstPage(found)
      const cover = await this.media.resize(page.bytes, 1000, 86)
      await this.db.manga.setCustomCover(mangaId, await this.images.saveAsset('cover', { bytes: cover.bytes, contentType: cover.type }))
    } catch (error) {
      log.warn('local', 'no cover could be made', error)
    }
  }

  private async copyIn(chapters: FoundChapter[], title: string): Promise<FoundChapter[]> {
    const folder = join(this.directory, safeFileName(title))
    const moved = new Map<string, string>()
    for (const { path } of chapters) {
      if (moved.has(path) || isInside(this.directory, path)) continue
      const target = await freeName(folder, basename(path))
      await mkdir(folder, { recursive: true })
      if ((await stat(path)).isDirectory()) {
        await mkdir(target)
        for (const entry of await readdir(path, { withFileTypes: true })) {
          if (entry.isFile() && isImagePath(entry.name)) await this.copyPageOrBook(join(path, entry.name), join(target, entry.name))
        }
      } else await this.copyPageOrBook(path, target)
      moved.set(path, target)
    }
    return chapters.map((chapter) => ({ ...chapter, path: moved.get(chapter.path) ?? chapter.path }))
  }

  private async gather(found: Found, title: string): Promise<FoundChapter> {
    const folder = await freeName(join(this.directory, safeFileName(title)), 'Images')
    await mkdir(folder, { recursive: true })
    for (const [index, file] of found.loose.entries()) {
      await this.copyPageOrBook(file, join(folder, `${String(index + 1).padStart(3, '0')}${extname(file).toLowerCase()}`))
    }
    const { fingerprint } = await this.media.inspect(folder)
    return { ...found.chapters[0]!, path: folder, fingerprint }
  }

  private async copyPageOrBook(source: string, target: string): Promise<void> {
    await copyFile(source, target, constants.COPYFILE_EXCL)
    const info = await stat(target)
    await this.db.system.write(`copy:${target}`, `${info.size}:${info.mtimeMs}:${await realpath(target)}`)
  }

  private async removeCopy(path: string, root: string): Promise<boolean> {
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return false
    const resolved = await realpath(path)
    if (!isInside(root, resolved) || await this.db.system.read(`copy:${path}`) !== `${info.size}:${info.mtimeMs}:${resolved}`) return false
    await rm(path)
    await this.db.system.write(`copy:${path}`, null)
    return true
  }

  /** Folder membership alone doesn't mean Kuro created the files in it. */
  async forget(mangaIds: string[], deleteCopies: boolean): Promise<void> {
    const local = mangaIds.filter((id) => id.startsWith(makeId(LOCAL_SOURCE, '')))
    if (local.length === 0) return
    const all = await this.db.chapters.localFiles()
    const files = all.filter((file) => local.includes(file.mangaId))
    const removed = await this.db.manga.deleteSeries(local)
    for (const { localPath, customCover } of removed) {
      await this.images.deleteAsset(customCover)
      if (localPath) await this.ignore(localPath)
    }
    if (!deleteCopies) return
    const root = await realpath(this.directory).catch(() => null)
    if (!root) return
    for (const path of new Set(files.map((file) => file.path))) {
      if (!isInside(this.directory, path) || isInside(path, this.directory)) continue
      if (all.some((file) => !local.includes(file.mangaId) && isInside(path, file.path))) continue
      await this.media.release(path)
      try {
        if ((await stat(path)).isDirectory()) {
          let removedPage = false
          for (const entry of await readdir(path, { withFileTypes: true })) {
            if (entry.isFile() && isImagePath(entry.name) && await this.removeCopy(join(path, entry.name), root)) removedPage = true
          }
          if (removedPage) await rmdir(path).catch(() => undefined)
        } else await this.removeCopy(path, root)
      } catch (error) {
        log.warn('local', 'could not delete a copy', error)
      }
    }
  }

  // Series removed by hand must not come back the next time their folder is scanned.

  private async ignored(): Promise<string[]> {
    const stored = await this.db.system.read(IGNORED)
    return Array.isArray(stored) ? (stored as string[]) : []
  }

  private async ignore(root: string): Promise<void> {
    await this.db.system.write(IGNORED, [...new Set([...(await this.ignored()), root])].slice(-2000))
  }

  private async unignore(root: string): Promise<void> {
    const list = await this.ignored()
    if (list.includes(root)) await this.db.system.write(IGNORED, list.filter((entry) => entry !== root))
  }

  // ─── Watched folders ──────────────────────────────────────────────────────

  async folders(): Promise<WatchedFolder[]> {
    const folders = await this.db.system.folders()
    return Promise.all(
      folders.map(async (folder) => ({
        ...folder,
        exists: await stat(folder.path).then((info) => info.isDirectory(), () => false)
      }))
    )
  }

  async addFolder(path: string): Promise<WatchedFolder[]> {
    const info = await stat(path).catch(() => null)
    if (!info?.isDirectory()) throw new AppError('invalid', 'That is not a folder.')
    const existing = await this.db.system.folders()
    if (existing.some((folder) => isInside(folder.path, path))) {
      throw new AppError('invalid', 'That folder is already being watched.')
    }
    if (isInside(path, this.paths.data) || isInside(this.paths.downloads, path)) {
      throw new AppError('invalid', 'Kuro keeps its own files there. Choose a folder with your comics instead.')
    }
    await this.db.system.addFolder(path)
    await this.watchAll()
    void this.rescan().catch((error: unknown) => log.warn('local', 'scan failed', error))
    return this.folders()
  }

  async removeFolder(id: number): Promise<WatchedFolder[]> {
    await this.db.system.removeFolder(id)
    await this.watchAll()
    this.events.changed(['folders'])
    return this.folders()
  }

  async toggleFolder(id: number, enabled: boolean): Promise<WatchedFolder[]> {
    await this.db.system.setFolder(id, enabled)
    await this.watchAll()
    this.events.changed(['folders'])
    return this.folders()
  }

  async start(): Promise<void> {
    await this.watchAll()
    if ((await this.db.system.folders()).some((folder) => folder.enabled)) {
      await this.rescan().catch((error: unknown) => log.warn('local', 'scan failed', error))
    }
  }

  stop(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.watchers.clear()
    this.timers.clear()
  }

  private async watchAll(): Promise<void> {
    const folders = (await this.db.system.folders()).filter((folder) => folder.enabled)
    for (const [id, watcher] of this.watchers) {
      if (folders.some((folder) => folder.id === id)) continue
      watcher.close()
      this.watchers.delete(id)
    }
    for (const folder of folders) {
      if (this.watchers.has(folder.id)) continue
      try {
        const watcher = watch(folder.path, { recursive: true, persistent: false }, () => this.rescanSoon(folder.id))
        // Unplugging a drive ends the watch; the next launch picks it up again.
        watcher.on('error', () => {
          watcher.close()
          this.watchers.delete(folder.id)
        })
        this.watchers.set(folder.id, watcher)
      } catch (error) {
        log.warn('local', 'could not watch a folder', error)
      }
    }
  }

  /** Waits for a copy to finish instead of reacting to every file. */
  private rescanSoon(id: number): void {
    clearTimeout(this.timers.get(id))
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id)
        void this.rescan().catch((error: unknown) => log.warn('local', 'scan failed', error))
      }, WATCH_DELAY)
    )
  }

  /** Brings the library in line with what is on disk. Scans run one at a time. */
  rescan(): Promise<{ added: number; missing: number }> {
    const task = this.scanning.then(() => this.runRescan())
    this.scanning = task.catch(() => undefined)
    return task
  }

  private async runRescan(): Promise<{ added: number; missing: number }> {
    const changed = new Set<string>()
    const stored = await this.db.chapters.localFiles()
    const onDisk = new Map<string, boolean>()
    for (const { path } of stored) {
      if (!onDisk.has(path)) onDisk.set(path, await stat(path).then(() => true, () => false))
    }

    let added = 0
    const relocated = new Set<string>()
    const ignored = new Set(await this.ignored())
    for (const folder of (await this.db.system.folders()).filter((entry) => entry.enabled)) {
      const known = new Set(stored.map((file) => file.path.toLowerCase()))
      for (const group of await exploreFolder(folder.path)) {
        const items = group.items.filter((item) => !known.has(item.path.toLowerCase()))
        if (items.length === 0 || ignored.has(group.root)) continue
        const found = await this.examine({ ...group, items }, () => undefined)
        if (!found?.chapters.length) continue

        // A file that turns up under a new name or folder keeps its reading progress.
        for (const chapter of found.chapters) {
          if (!chapter.known) continue
          const matches = await this.db.chapters.findLocal(chapter.path, chapter.innerPath, chapter.fingerprint)
          const lost = matches.find((match) => onDisk.get(match.path) === false && !relocated.has(match.id))
          if (!lost) continue
          await this.db.chapters.relocate(lost.id, chapter.path)
          relocated.add(lost.id)
          changed.add(lost.mangaId)
        }
        const fresh = found.chapters.filter((chapter) => !chapter.known)
        if (fresh.length === 0) continue
        const existing = await this.db.manga.localByPath(group.root)
        const outcome = await this.add(found, {
          title: found.candidate.title,
          status: null,
          collectionIds: [],
          mergeInto: existing,
          copyFiles: false
        })
        added += fresh.length
        if (outcome.mangaId) {
          changed.add(outcome.mangaId)
          await this.notifications.push(
            existing ? 'new_chapters' : 'manga_update',
            outcome.title,
            existing ? `${plural(fresh.length, 'new chapter')} found in your folder.` : 'Added from your watched folder.',
            outcome.mangaId,
            outcome.chapterId
          )
        }
      }
      await this.db.system.folderScanned(folder.id)
    }

    const gone = stored.filter((file) => onDisk.get(file.path) === false && !file.missing && !relocated.has(file.id))
    const back = stored.filter((file) => onDisk.get(file.path) === true && file.missing)
    if (gone.length) await this.db.chapters.setMissing(gone.map((file) => file.id), true)
    if (back.length) await this.db.chapters.setMissing(back.map((file) => file.id), false)
    for (const file of [...gone, ...back]) changed.add(file.mangaId)

    if (changed.size) {
      await this.db.manga.recount([...changed])
      this.events.changed(['library', 'manga', 'chapters', 'history'], [...changed])
    }
    this.events.changed(['folders'])
    return { added, missing: gone.length }
  }
}

const toCandidateChapter = (chapter: FoundChapter): LocalChapterCandidate => ({
  name: chapter.innerPath ? `${basename(chapter.path)} / ${basename(chapter.innerPath)}` : basename(chapter.path),
  number: chapter.number,
  volume: chapter.volume,
  title: chapter.title,
  path: chapter.path,
  innerPath: chapter.innerPath,
  format: chapter.format,
  pageCount: chapter.pageCount,
  size: chapter.size
})

interface Part {
  innerPath: string | null
  number: string | null
  volume: string | null
  title: string | null
  pages: number
  size: number
}

/** An archive holding several chapter folders becomes several chapters; anything else is one. */
export function splitIntoChapters(name: string, sections: MediaInspection['sections']): Part[] {
  const own = parseChapterName(name)
  const pages = sections.reduce((sum, section) => sum + section.pages, 0)
  if (pages === 0) return []
  const parsed = sections.map((section) => {
    const parts = section.innerPath.split('/').filter(Boolean)
    const last = parseChapterName(parts.at(-1) ?? '')
    const volume = last.volume ?? parts.slice(0, -1).map((part) => parseChapterName(part).volume).findLast((value) => value !== null)
    return { section, number: last.number, volume: volume ?? own.volume, title: last.title }
  })
  if (sections.length > 1 && parsed.filter((part) => part.number !== null || part.volume !== own.volume).length > 1) {
    return parsed.map(({ section, number, volume, title }) => ({
      innerPath: section.innerPath,
      number,
      volume,
      title: title ?? (number === null ? section.innerPath.split('/').at(-1) || null : null),
      pages: section.pages,
      size: section.size
    }))
  }
  return [
    {
      innerPath: null,
      number: own.number,
      volume: own.volume,
      title: own.title,
      pages,
      size: sections.reduce((sum, section) => sum + section.size, 0)
    }
  ]
}

async function freeName(folder: string, name: string): Promise<string> {
  const extension = extname(name)
  const stem = safeFileName(name.slice(0, name.length - extension.length))
  for (let attempt = 1; ; attempt++) {
    const candidate = join(folder, attempt === 1 ? `${stem}${extension}` : `${stem} (${attempt})${extension}`)
    if (!(await stat(candidate).then(() => true, () => false))) return candidate
  }
}
