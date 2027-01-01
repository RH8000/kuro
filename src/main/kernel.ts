/**
 * Builds every service and connects them. Nothing in here knows about Electron, which is what
 * lets the tests run the whole back end against local mock servers.
 */

import { join } from 'node:path'
import { formatDuration } from '@shared/format'
import type { Settings, SettingsPatch } from '@shared/settings'
import type { GoalKind, GoalProgress } from '@shared/types'
import { DiskCache } from './core/disk-cache'
import { EventHub } from './core/events'
import { log } from './core/log'
import type { AppPaths } from './core/paths'
import type { DbClient } from './db/database'
import { AniListClient, type AniListOptions } from './integrations/anilist'
import { DiscordPresence } from './integrations/discord'
import { MyAnimeListClient, type MyAnimeListOptions } from './integrations/myanimelist'
import { TrackerSync } from './integrations/sync'
import type { Media } from './media/client'
import type { FetchLike } from './net/http'
import { RecentAnswers } from './services/answers'
import { BackupService } from './services/backups'
import { CatalogueService } from './services/catalogue'
import { CredentialStore, type Cipher } from './services/credentials'
import { DiscoveryService, type BannerProvider } from './services/discovery'
import { DownloadManager } from './services/downloads'
import { ImageService } from './services/images'
import { ImportService } from './services/importing'
import { LocalLibraryService } from './services/local'
import { NotificationService } from './services/notifications'
import { ReaderService } from './services/reader'
import { SettingsService } from './services/settings'
import { SourceMaker } from './services/source-maker'
import { StorageService } from './services/storage'
import { UpdateService } from './services/updates'
import { SourceRegistry, type RegistryOptions } from './sources/registry'
import type { SourceAdapter, SourceContext } from './sources/types'
import type { Web } from './web/client'

/** What the libraries on a server have in common. Each of them only keeps what belongs to one person. */
export interface SharedParts {
  /** The sources they all read from, looked at with the settings of one of them. */
  sources: (context: SourceContext) => SourceAdapter[]
  cache: DiskCache
  banners: BannerProvider
  /** Settings nobody can change, because they are about the computer Kuro runs on. */
  fixed: SettingsPatch
  /** Settings that begin differently there. */
  defaults?: SettingsPatch
}

export interface KernelOptions {
  paths: AppPaths
  db: DbClient
  media: Media
  web: Web
  fetch: FetchLike
  cipher: Cipher
  openBrowser: (url: string) => Promise<void>
  isOnline: () => boolean
  /** Set on a server. On someone's own computer, Kuro has everything to itself. */
  shared?: SharedParts
  /** Addresses of stand-in servers, used by the tests. */
  endpoints?: {
    mangadex?: RegistryOptions['mangadex']
    peppercarrot?: string
    gaia?: string
    ndl?: string
    anilist?: Pick<AniListOptions, 'api' | 'authorize' | 'port'>
    myanimelist?: Pick<MyAnimeListOptions, 'api' | 'auth' | 'port'>
    discordPipe?: string
  }
}

export type Kernel = Awaited<ReturnType<typeof createKernel>>

export async function createKernel(options: KernelOptions) {
  const { paths, db, media, web, shared, endpoints = {} } = options
  const events = new EventHub()
  const settings = await SettingsService.load(db, events, shared?.fixed, shared?.defaults)
  const credentials = new CredentialStore(db, options.cipher)
  const context = {
    fetch: options.fetch,
    settings: () => settings.current,
    finding: (chapterId: string, pages: number) => events.emit('reader:finding', { chapterId, pages })
  }
  const fetchedFiles = join(paths.data, 'fetched')
  const sources = await SourceRegistry.create({
    db,
    events,
    context,
    credentials,
    media,
    web,
    files: fetchedFiles,
    adapters: shared?.sources(context),
    mangadex: endpoints.mangadex,
    peppercarrotBase: endpoints.peppercarrot,
    gaiaBase: endpoints.gaia,
    ndlBase: endpoints.ndl
  })

  const cache = shared?.cache ?? new DiskCache(paths.cache, () => settings.current.storage.cacheLimitMb * 1024 * 1024)
  const images = new ImageService(db, paths, cache, media, sources, !shared)
  // What everyone shares is quick to ask for again, and would only make each library larger.
  const answers = shared ? new RecentAnswers() : db.system
  const catalogue = new CatalogueService(db, sources, settings, events, answers)
  const notifications = new NotificationService(db, settings, events)
  const reader = new ReaderService(db, sources, settings, media, cache, events)
  const downloads = new DownloadManager(db, paths, sources, settings, notifications, events)
  const updates = new UpdateService(db, sources, catalogue, settings, downloads, notifications, events)
  const importing = new ImportService(db, sources, catalogue, images, events)
  const sourceMaker = new SourceMaker({ sources, context, web, media, events })
  const local = new LocalLibraryService(db, paths, media, images, settings, notifications, events)
  const backups = new BackupService(db, paths, settings, events)
  const storage = new StorageService(db, paths, cache, fetchedFiles, downloads, local, settings)

  const accounts = {
    fetch: options.fetch,
    timeoutMs: () => settings.current.advanced.requestTimeoutSeconds * 1000,
    credentials,
    openBrowser: options.openBrowser
  }
  const anilist = new AniListClient({
    ...accounts,
    clientId: () => settings.current.integrations.anilist.clientId,
    ...endpoints.anilist
  })
  const myanimelist = new MyAnimeListClient({
    ...accounts,
    clientId: () => settings.current.integrations.myanimelist.clientId,
    ...endpoints.myanimelist
  })
  const trackers = new TrackerSync([anilist, myanimelist], db, sources, catalogue, settings, events)
  const discord = new DiscordPresence(settings, events, endpoints.discordPipe)
  const discovery = new DiscoveryService(db, sources, catalogue, settings, shared?.banners ?? anilist, answers)

  updates.isOnline = options.isOnline
  trackers.isOnline = options.isOnline
  notifications.isReading = () => reader.isReading
  downloads.onStorageChanged = (id) => reader.dropChapter(id)
  sources.onConfigurationChanged = () => reader.dropHandles()

  reader.hooks = {
    opened: (payload) => {
      if (settings.current.integrations.discord.enabled) discord.show(payload)
    },
    closed: () => discord.clear(),
    progressed: (mangaId, finished) => {
      if (finished) trackers.queue(mangaId)
    },
    goalsReached: (goals) => {
      for (const goal of goals) void notifications.push('goal', 'Goal reached', goalMessage(goal))
    },
    leftBehind: (chapterIds) => {
      if (settings.current.downloads.removeAfterReading) void removeRead(chapterIds)
    }
  }

  const removeRead = async (chapterIds: string[]) => {
    const stored = await db.chapters.getMany(chapterIds)
    await downloads.remove(stored.filter((chapter) => chapter.download === 'completed').map((chapter) => chapter.id))
  }

  settings.onChange((next, previous) => {
    if (next.general.titlePreference !== previous.general.titlePreference) {
      void db.manga
        .retitle(next.general.titlePreference)
        .then(() => events.changed(['library', 'manga', 'history']))
        .catch((error: unknown) => log.error('settings', 'could not rename titles', error))
    }
    if (selectionOf(next) !== selectionOf(previous)) events.changed(['sources'])
    if (next.reader.quality !== previous.reader.quality) reader.dropHandles()
    const artwork = previous.appearance.artwork.asset
    if (artwork && artwork !== next.appearance.artwork.asset) void images.deleteAsset(ImageService.assetNameOf(artwork))
  })

  return {
    paths,
    db,
    media,
    events,
    settings,
    credentials,
    sources,
    cache,
    images,
    catalogue,
    notifications,
    reader,
    downloads,
    updates,
    importing,
    sourceMaker,
    local,
    backups,
    storage,
    trackers,
    discord,
    discovery,
    anilist,

    /** Background work, started once the window is up so it doesn't slow the launch. */
    async start(): Promise<void> {
      if (!shared) await downloads.start()
      updates.start(shared ? 4000 : undefined)
      if (!shared) {
        backups.start()
        await trackers.start()
        await local.start()
      }
      // Series that were only browsed are forgotten after a month.
      await db.manga.prune(Date.now() - 30 * 86_400_000)
    },

    async stop(): Promise<void> {
      updates.stop()
      backups.stop()
      trackers.stop()
      local.stop()
      discord.stop()
      sourceMaker.cancel()
      await downloads.stop()
      await reader.dispose()
      if (shared) return
      await media.dispose()
      await web.dispose()
    }
  }
}

/** The settings that decide which titles a source offers, and what they are called. */
const selectionOf = ({ sources, general }: Settings): string =>
  JSON.stringify([sources.contentFilter, sources.hideGore, general.preferredLanguages, general.titlePreference])

function goalMessage(goal: GoalProgress): string {
  const messages: Record<GoalKind, string> = {
    dailyMinutes: `${formatDuration(goal.target * 60_000)} of reading today. Nicely done.`,
    weeklyChapters: `${goal.target} chapters this week.`,
    monthlyChapters: `${goal.target} chapters this month.`,
    yearlyCompleted: `${goal.target} series completed this year.`
  }
  return messages[goal.kind]
}
