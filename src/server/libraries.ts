/**
 * The libraries of the people who use a server. Each of them is a folder with a database of its own, so
 * nothing in one can ever turn up in another. They are only open while somebody is there.
 */

import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DiskCache } from '@main/core/disk-cache'
import { log } from '@main/core/log'
import { createPaths } from '@main/core/paths'
import { wrapDatabase } from '@main/db/client'
import { KuroDatabase } from '@main/db/database'
import { createHandlers, type Handlers } from '@main/ipc/handlers'
import { createKernel, type Kernel } from '@main/kernel'
import { readExport } from '@main/services/backups'
import type { Media } from '@main/media/client'
import type { FetchLike } from '@main/net/http'
import type { Cipher } from '@main/services/credentials'
import type { Web } from '@main/web/client'
import { AppError, toAppError } from '@shared/errors'
import { plural } from '@shared/format'
import { KURO_SOURCE, splitId } from '@shared/ids'
import type { SettingsPatch } from '@shared/settings'
import { WEB_SHORTCUTS } from '@shared/shortcuts'
import type { MangaCard } from '@shared/types'
import { readerOf } from './catalogue/source'
import type { Engine } from './engine'
import type { Files } from './files'
import { describeMove, moveLibrary } from './moving'
import { createShell } from './shell'

const MINUTE = 60_000
/** How long somebody waits for a library to come over, before it goes on by itself. */
const PATIENCE = 5000
/** How long a library stays open after somebody has left. Most of them come right back. */
const IDLE = 10 * MINUTE

/** Settings about somebody's own computer, which don't mean anything on a server. */
const FIXED: SettingsPatch = {
  general: { launchOnStartup: false, startMinimized: false, minimizeToTray: false, closeToTray: false, hardwareAcceleration: true, checkForUpdates: false },
  // The shared catalogue knows about new chapters already, so looking for them costs nothing.
  updates: { intervalHours: 1 },
  // AniList doesn't want its data in services that keep lists of their own.
  sources: { bannerArtwork: false },
  downloads: { directory: null, removeAfterReading: false, downloadNewChapters: false },
  local: { copyFiles: false, directory: null },
  notifications: { desktop: false, appUpdates: false },
  integrations: { discord: { enabled: false, clientId: '', showTitle: true, showChapter: true, showElapsed: true } },
  backup: { automatic: false, directory: null }
}

/** Browsers need some of the usual keys for themselves. */
const DEFAULTS: SettingsPatch = { shortcuts: WEB_SHORTCUTS }

/** There is nothing on a server that would have to be kept in this way. */
const NO_CIPHER: Cipher = {
  available: async () => false,
  encrypt: () => Promise.reject(new Error('Nothing is encrypted here.')),
  decrypt: () => Promise.reject(new Error('Nothing is encrypted here.'))
}

export interface Library {
  kernel: Kernel
  handlers: Handlers
}

interface Entry {
  userId: string
  library: Promise<Library & { close: () => Promise<void> }>
  /** How many requests are being answered, and how many pages are listening. */
  busy: number
  usedAt: number
  /** Told when the library is closed while somebody is still listening. */
  listeners: Set<() => void>
}

export interface LibrariesOptions {
  folder: string
  scratch: string
  engine: Engine
  cache: DiskCache
  media: Media
  web: Web
  fetch: FetchLike
  files: Files
  /** How many can be open at the same time. */
  most: number
  /** How large each of them may get, and its pictures as well. */
  maxBytes: number
  /** Whether there still is somebody it belongs to. */
  isKnown: (userId: string) => boolean
}

/**
 * Somebody followed a link to a chapter of a title their library has never seen, or that came out since it
 * last looked. Says whether the chapter is there now.
 */
async function bring({ catalogue, db }: Kernel, chapterId: string): Promise<boolean> {
  const end = chapterId.lastIndexOf('/')
  if (end < 0 || splitId(chapterId).sourceId !== KURO_SOURCE || (await db.chapters.get(chapterId))) return false
  const id = chapterId.slice(0, end)
  const { availableLanguages, selectedLanguages } = await catalogue.open(id)
  if (await db.chapters.get(chapterId)) return true
  const [language] = availableLanguages.filter((entry) => chapterId.startsWith(`${entry}-`, end + 1)).toSorted((a, b) => b.length - a.length)
  if (!language) return false
  // Whoever sent the link may read in another language.
  if (selectedLanguages.includes(language)) await catalogue.syncChapters(id)
  else await catalogue.setLanguages(id, [...selectedLanguages, language])
  return (await db.chapters.get(chapterId)) !== null
}

export class Libraries {
  private readonly entries = new Map<string, Entry>()
  private readonly closing = new Map<string, Promise<void>>()
  /** Whose library is being brought over from somewhere else. */
  private readonly moving = new Set<string>()
  private isStopping = false

  constructor(private readonly options: LibrariesOptions) {}

  get openCount(): number {
    return this.entries.size
  }

  private folderOf(userId: string): string {
    if (!/^[0-9a-f]{24}$/.test(userId)) throw new Error('That is not the name of a library.')
    return join(this.options.folder, userId)
  }

  // ─── Opening and closing ──────────────────────────────────────────────────

  private async enter(userId: string): Promise<Entry> {
    // One that is being closed can only be opened again once that is done.
    for (let busy = this.closing.get(userId); busy; busy = this.closing.get(userId)) await busy
    if (this.isStopping) throw new AppError('unavailable', 'Kuro is being restarted. Try again in a moment.')
    let entry = this.entries.get(userId)
    if (!entry) {
      this.makeRoom()
      const created: Entry = { userId, library: this.open(userId), busy: 0, usedAt: Date.now(), listeners: new Set() }
      created.library.catch((error: unknown) => {
        log.error('libraries', 'one could not be opened', error)
        if (this.entries.get(userId) === created) this.entries.delete(userId)
      })
      this.entries.set(userId, created)
      entry = created
    }
    entry.busy += 1
    return entry
  }

  private leave(entry: Entry): void {
    entry.busy -= 1
    entry.usedAt = Date.now()
  }

  private async open(userId: string): Promise<Library & { close: () => Promise<void> }> {
    const { engine, cache, media, web, fetch, files, maxBytes, isKnown } = this.options
    if (!isKnown(userId)) throw new AppError('unauthorised', 'This library is gone.')
    const paths = { ...createPaths(this.folderOf(userId)), scratch: this.options.scratch }
    await mkdir(paths.data, { recursive: true })
    const database = new KuroDatabase(paths.database, undefined, { cacheKb: 1000, maxBytes })
    try {
      const kernel = await createKernel({
        paths,
        db: wrapDatabase(database),
        media,
        web,
        fetch,
        cipher: NO_CIPHER,
        openBrowser: () => Promise.reject(new Error('There is no browser on a server.')),
        isOnline: () => true,
        shared: { sources: (context) => [engine.source(context)], cache, banners: { banners: async () => new Map() }, fixed: FIXED, defaults: DEFAULTS }
      })
      await kernel.start()
      const shell = createShell(files)
      const handlers = this.adapt(kernel, createHandlers(kernel, shell))
      return {
        kernel,
        handlers: {
          ...handlers,
          'import.library': async () => {
            const [file] = await shell.pickFiles({ title: '' })
            if (!file) return { ok: true, message: null }
            try {
              return { ok: true, message: await this.move(userId, await shell.readText(file)) }
            } catch (error) {
              return { ok: false, message: toAppError(error).message }
            }
          }
        },
        close: async () => {
          await kernel.stop().catch((error: unknown) => log.error('libraries', 'one did not stop properly', error))
          database.maintenance.close()
        }
      }
    } catch (error) {
      database.maintenance.close()
      throw error
    }
  }

  private close(entry: Entry): Promise<void> {
    if (this.entries.get(entry.userId) === entry) this.entries.delete(entry.userId)
    for (const listener of entry.listeners) listener()
    const task = entry.library
      .then((library) => library.close())
      .catch((error: unknown) => log.error('libraries', 'one could not be closed', error))
      .finally(() => {
        if (this.closing.get(entry.userId) === task) this.closing.delete(entry.userId)
      })
    this.closing.set(entry.userId, task)
    return task
  }

  /** Closes the one nobody has used for the longest time, when there are as many as there may be. */
  private makeRoom(): void {
    while (this.entries.size >= this.options.most) {
      const [oldest] = [...this.entries.values()].filter(({ busy }) => busy === 0).toSorted((a, b) => a.usedAt - b.usedAt)
      if (!oldest) throw new AppError('unavailable', 'Too many people are reading at the moment. Try again in a few minutes.')
      void this.close(oldest)
    }
  }

  // ─── Using them ───────────────────────────────────────────────────────────

  async use<T>(userId: string, work: (library: Library) => T | Promise<T>): Promise<T> {
    const entry = await this.enter(userId)
    try {
      return await work(await entry.library)
    } finally {
      this.leave(entry)
    }
  }

  /** Keeps a library open until it is given back, or until it has to go. */
  async hold(userId: string, onClose: () => void): Promise<Library & { release: () => void }> {
    const entry = await this.enter(userId)
    try {
      const library = await entry.library
      entry.listeners.add(onClose)
      let isHeld = true
      return {
        ...library,
        release: () => {
          if (!isHeld) return
          isHeld = false
          entry.listeners.delete(onClose)
          this.leave(entry)
        }
      }
    } catch (error) {
      this.leave(entry)
      throw error
    }
  }

  /**
   * Adds what is in an exported library. A large one takes its time, because each of its series is looked up,
   * so that goes on after the answer, and a notification says when it is done.
   */
  private async move(userId: string, text: string): Promise<string> {
    if (this.moving.has(userId)) throw new AppError('unavailable', 'Another library is still being brought over. Wait until that is done.')
    const data = readExport(text)
    this.moving.add(userId)
    let isWaiting = true
    const job = this.use(userId, async ({ kernel }) => {
      const message = describeMove(await moveLibrary(kernel, data))
      if (!isWaiting) await kernel.notifications.push('info', 'Your library is here', message)
      return message
    }).finally(() => this.moving.delete(userId))
    let timer: NodeJS.Timeout | undefined
    const patience = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), PATIENCE)))
    try {
      const message = await Promise.race([job, patience])
      if (message !== null) return message
      isWaiting = false
      job.catch((error: unknown) => log.warn('libraries', 'a library could not be brought over', error))
      return `${plural(data.manga.length, 'series', 'series')} are being brought over. That goes on by itself, and a notification tells you when it is done.`
    } finally {
      clearTimeout(timer)
    }
  }

  /** Whether there is room for one more picture in a library. */
  async hasRoom(userId: string, bytes: number): Promise<boolean> {
    const { assets } = createPaths(this.folderOf(userId))
    const sizes = await Promise.all((await readdir(assets).catch(() => [])).map(async (name) => (await stat(join(assets, name)).catch(() => null))?.size ?? 0))
    return sizes.reduce((sum, size) => sum + size, bytes) <= this.options.maxBytes
  }

  /** Deletes a library for good. */
  async remove(userId: string): Promise<void> {
    const folder = this.folderOf(userId)
    const entry = this.entries.get(userId)
    if (entry) await this.close(entry)
    await this.closing.get(userId)
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }

  sweep(): void {
    const now = Date.now()
    for (const entry of this.entries.values()) if (entry.busy === 0 && now - entry.usedAt > IDLE) void this.close(entry)
  }

  async stop(): Promise<void> {
    this.isStopping = true
    await Promise.all([...[...this.entries.values()].map((entry) => this.close(entry)), ...this.closing.values()])
  }

  // ─── What is different on the website ─────────────────────────────────────

  /** A library only remembers what its titles had when it last looked. Whether that can be read right now is known here. */
  private adapt(kernel: Kernel, handlers: Handlers): Handlers {
    const { catalogue } = this.options.engine
    const current = <T extends MangaCard>(cards: T[]): T[] => {
      const keys = cards.flatMap(({ id }) => splitId(id)).filter(({ sourceId }) => sourceId === KURO_SOURCE)
      const down = catalogue.down(keys.map(({ key }) => key), readerOf(kernel.settings.current))
      if (down.size === 0) return cards
      return cards.map((card) => (down.has(splitId(card.id).key) ? { ...card, availability: 'down' } : card))
    }
    return {
      ...handlers,
      'library.list': async () => current(await handlers['library.list']()),
      'home.library': async () => {
        const home = await handlers['home.library']()
        const news = current(home.newChapters.map(({ manga }) => manga))
        return {
          ...home,
          continueReading: current(home.continueReading),
          recentlyUpdated: current(home.recentlyUpdated),
          recentlyAdded: current(home.recentlyAdded),
          favourites: current(home.favourites),
          newChapters: home.newChapters.map((entry, index) => ({ ...entry, manga: news[index]! }))
        }
      },
      'reader.open': async (input) => {
        try {
          return await handlers['reader.open'](input)
        } catch (error) {
          if (!(error instanceof AppError) || error.code !== 'not-found' || !(await bring(kernel, input.chapterId))) throw error
          return handlers['reader.open'](input)
        }
      },
      'manga.get': async (input) => current([await handlers['manga.get'](input)])[0]!,
      'manga.refresh': async (input) => current([await handlers['manga.refresh'](input)])[0]!
    }
  }
}
