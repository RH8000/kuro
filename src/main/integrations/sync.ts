/**
 * Keeps AniList and MyAnimeList in step with the library.
 *
 * Two rules protect what is already there: progress is only ever moved forward, and nothing is
 * sent for a series until its current state on the service has been read once.
 */

import { groupChapters, numeric } from '@shared/chapters'
import { AppError, toAppError } from '@shared/errors'
import { titleKey } from '@shared/filenames'
import type { MangaDetails, SourceManga, TrackerId, TrackerImportReport, TrackerStatus } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { TrackerLinkRecord } from '../db/repos/system'
import type { CatalogueService } from '../services/catalogue'
import type { SettingsService } from '../services/settings'
import type { SourceRegistry } from '../sources/registry'
import type { RemoteChange, RemoteEntry, TrackerClient } from './tracker'

const PENDING = 'trackers.pending'
const SYNC_DELAY = 8000

type Snapshot = NonNullable<TrackerLinkRecord['snapshot']>

export class TrackerSync {
  private readonly errors = new Map<TrackerId, string>()
  private readonly lastSync = new Map<TrackerId, number>()
  private readonly pending = new Set<string>()
  private timer: NodeJS.Timeout | null = null
  private signIn: AbortController | null = null
  isOnline: () => boolean = () => true

  constructor(
    private readonly clients: TrackerClient[],
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly catalogue: CatalogueService,
    private readonly settings: SettingsService,
    private readonly events: EventHub
  ) {
    settings.onChange((next, previous) => {
      if (previous.privacy.privateMode && !next.privacy.privateMode && this.pending.size) this.schedule(SYNC_DELAY)
    })
  }

  /** Sends anything that was read while offline during the last session. */
  async start(): Promise<void> {
    const waiting = await this.db.system.read(PENDING)
    if (!Array.isArray(waiting) || waiting.length === 0) return
    for (const id of waiting as string[]) this.pending.add(id)
    this.schedule(30_000)
  }

  private client(id: TrackerId): TrackerClient {
    return this.clients.find((client) => client.id === id)!
  }

  // ─── Accounts ─────────────────────────────────────────────────────────────

  async status(): Promise<TrackerStatus[]> {
    return Promise.all(
      this.clients.map(async (client) => {
        const account = await client.account()
        return {
          id: client.id,
          configured: client.isConfigured(),
          connected: account !== null,
          username: account?.username ?? null,
          avatar: account?.avatar ?? null,
          expiresAt: account?.expiresAt ?? null,
          lastSyncAt: this.lastSync.get(client.id) ?? null,
          lastError: this.errors.get(client.id) ?? null,
          redirectUrl: client.redirectUrl
        }
      })
    )
  }

  async connect(id: TrackerId, clientSecret: string | null): Promise<void> {
    const client = this.client(id)
    if (!client.isConfigured()) throw new AppError('invalid', `Enter your ${client.name} client ID first.`)
    this.signIn?.abort()
    const controller = new AbortController()
    this.signIn = controller
    try {
      await client.connect(clientSecret, controller.signal)
      this.errors.delete(id)
    } finally {
      if (this.signIn === controller) this.signIn = null
      this.events.changed(['integrations'])
    }
  }

  cancelConnect(): void {
    this.signIn?.abort()
  }

  async disconnect(id: TrackerId): Promise<void> {
    await this.client(id).disconnect()
    this.errors.delete(id)
    this.events.changed(['integrations'])
  }

  // ─── Sending progress ─────────────────────────────────────────────────────

  /** Remembers that a series changed and sends it once things settle down. */
  queue(mangaId: string): void {
    void this.enqueue(mangaId).catch((error: unknown) => log.warn('trackers', 'could not queue', error))
  }

  private async enqueue(mangaId: string): Promise<void> {
    if (this.settings.current.privacy.privateMode) return
    if ((await this.connected()).length === 0) return
    this.pending.add(mangaId)
    await this.savePending()
    this.schedule(SYNC_DELAY)
  }

  private savePending(): Promise<void> {
    return this.db.system.write(PENDING, [...this.pending])
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delay)
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.signIn?.abort()
  }

  private async connected(): Promise<TrackerClient[]> {
    const accounts = await Promise.all(this.clients.map(async (client) => ((await client.account()) ? client : null)))
    return accounts.filter((client): client is TrackerClient => client !== null)
  }

  private async flush(): Promise<void> {
    if (this.settings.current.privacy.privateMode) return
    if (!this.isOnline()) {
      this.schedule(5 * 60_000)
      return
    }
    const clients = await this.connected()
    for (const mangaId of this.pending) {
      let offline = false
      for (const client of clients) {
        if (this.settings.current.privacy.privateMode) return
        try {
          await this.push(client, mangaId)
          this.errors.delete(client.id)
        } catch (error) {
          const failure = toAppError(error)
          offline ||= failure.code === 'offline'
          this.errors.set(client.id, failure.message)
          log.warn('trackers', `${client.id} sync failed`, error)
        }
      }
      if (offline) {
        this.schedule(5 * 60_000)
        break
      }
      this.pending.delete(mangaId)
    }
    await this.savePending()
    this.events.changed(['integrations'])
  }

  async syncAll(id: TrackerId): Promise<{ synced: number; failed: number }> {
    if (this.settings.current.privacy.privateMode) throw new AppError('blocked', 'Turn off private reading before syncing.')
    const client = this.client(id)
    let synced = 0
    let failed = 0
    const library = await this.db.manga.library()
    for (const [index, item] of library.entries()) {
      this.progress(index, library.length, item.title)
      try {
        if (await this.push(client, item.id)) synced += 1
      } catch (error) {
        const failure = toAppError(error)
        this.errors.set(id, failure.message)
        if (failure.code === 'offline' || failure.code === 'unauthorised') {
          this.progress(library.length, library.length, '', true)
          throw failure
        }
        failed += 1
      }
    }
    this.progress(library.length, library.length, '', true)
    if (failed === 0) this.errors.delete(id)
    this.lastSync.set(id, Date.now())
    this.events.changed(['integrations'])
    return { synced, failed }
  }

  /** Sends what is new about a series. Returns false when there was nothing to say. */
  private async push(client: TrackerClient, mangaId: string): Promise<boolean> {
    if (this.settings.current.privacy.privateMode) return false
    const details = await this.db.manga.details(mangaId)
    if (!details?.inLibrary) return false
    const [link] = await this.db.system.trackerLinks(client.id, mangaId)
    const remoteId = link?.remoteId ?? details.externalIds[client.id === 'anilist' ? 'anilist' : 'mal']
    if (!remoteId) return false

    const options = this.settings.current.integrations[client.id]
    const remote: Snapshot = link?.snapshot ?? toSnapshot(await client.entry(remoteId))
    const change = planChange(details, await this.highestRead(details), remote, options)
    if (this.settings.current.privacy.privateMode) return false
    if (change) {
      await client.update(remoteId, change)
      this.lastSync.set(client.id, Date.now())
    }
    await this.db.system.saveTrackerLink({
      mangaId,
      tracker: client.id,
      remoteId,
      snapshot: {
        progress: change?.progress ?? remote.progress,
        status: change?.status ?? remote.status,
        score: change?.score ?? remote.score
      }
    })
    return change !== null
  }

  private async highestRead(details: MangaDetails): Promise<number> {
    const chapters = await this.db.chapters.list(details.id, [], details.volumeOrder)
    const read = groupChapters(chapters, details.volumeOrder).filter((group) => group.versions.some((chapter) => chapter.read))
    // When numbering restarts each volume, the number alone says little; the count is fairer.
    if (details.volumeOrder) return read.length
    return Math.floor(Math.max(0, ...read.map((group) => numeric(group.number) ?? 0)))
  }

  // ─── Importing a list ─────────────────────────────────────────────────────

  async importList(id: TrackerId): Promise<TrackerImportReport> {
    const client = this.client(id)
    const entries = await client.list()
    const links = new Map((await this.db.system.trackerLinks(id)).map((link) => [link.remoteId, link.mangaId]))
    const report: TrackerImportReport = { total: entries.length, imported: 0, updated: 0, unmatched: [], failed: [] }
    for (const [index, entry] of entries.entries()) {
      const title = entry.titles[0] ?? `#${entry.remoteId}`
      this.progress(index, entries.length, title)
      try {
        const outcome = await this.importEntry(client, entry, links.get(entry.remoteId))
        if (outcome === null) report.unmatched.push(title)
        else report[outcome] += 1
      } catch (error) {
        const failure = toAppError(error)
        if (failure.code === 'offline') {
          this.progress(entries.length, entries.length, '', true)
          throw failure
        }
        log.warn('trackers', 'could not import an entry', error)
        report.failed.push(title)
      }
    }
    this.progress(entries.length, entries.length, '', true)
    this.lastSync.set(id, Date.now())
    this.events.changed(['library', 'manga', 'chapters', 'integrations'])
    return report
  }

  private async importEntry(
    client: TrackerClient,
    entry: RemoteEntry,
    linked: string | undefined
  ): Promise<'imported' | 'updated' | null> {
    if (entry.adult) return null
    let mangaId = linked ?? (await this.db.manga.findByExternalId(client.id, entry.remoteId))
    if (!mangaId) {
      const match = await this.search(client, entry)
      if (!match) return null
      mangaId = await this.catalogue.store(match)
    }
    const before = await this.db.manga.details(mangaId)
    const wasInLibrary = before?.inLibrary === true
    if (!wasInLibrary) {
      await this.db.manga.add(mangaId, entry.status)
      if (entry.status === 'completed') await this.db.manga.setStatus([mangaId], 'completed')
    }
    if (entry.score !== null && before?.personalRating == null) await this.db.manga.setRating(mangaId, entry.score)
    if (!wasInLibrary || entry.progress > 0) await this.catalogue.syncChapters(mangaId)
    if (entry.progress > 0) await this.db.chapters.setReadBelow(mangaId, String(entry.progress + 0.01))
    await this.db.manga.recount([mangaId])
    await this.db.system.saveTrackerLink({
      mangaId,
      tracker: client.id,
      remoteId: entry.remoteId,
      snapshot: { progress: entry.progress, status: entry.status, score: entry.score }
    })
    return wasInLibrary ? 'updated' : 'imported'
  }

  /** Finds a list entry at the online source, trusting shared ids over similar names. */
  private async search(client: TrackerClient, entry: RemoteEntry): Promise<SourceManga | null> {
    const adapter = this.sources.discovery()
    if (!adapter?.search) return null
    const field = client.id === 'anilist' ? 'anilist' : 'mal'
    const names = new Set(entry.titles.map(titleKey))
    for (const title of [...new Set(entry.titles)].slice(0, 2)) {
      const { items } = await adapter.search({
        text: title,
        includedTags: [],
        excludedTags: [],
        tagMode: 'AND',
        status: [],
        demographics: [],
        year: null,
        originalLanguages: [],
        onlyReadable: false,
        sort: 'relevance',
        offset: 0,
        limit: 12
      })
      const match =
        items.find((item) => item.externalIds[field] === entry.remoteId) ??
        items.find((item) => item.externalIds[field] === undefined && item.altTitles.some((name) => names.has(titleKey(name.title))))
      if (match) return match
    }
    return null
  }

  private progress(done: number, total: number, label: string, finished = false): void {
    this.events.emit('task:progress', { task: 'tracker-import', done, total, label, finished })
  }
}

const toSnapshot = (entry: Awaited<ReturnType<TrackerClient['entry']>>): Snapshot =>
  entry ?? { progress: 0, status: null, score: null }

/** Decides what to send, or null when the service is already up to date. */
export function planChange(
  local: Pick<MangaDetails, 'libraryStatus' | 'personalRating'>,
  highestRead: number,
  remote: Snapshot,
  options: { syncProgress: boolean; syncRatings: boolean; syncStatus: boolean }
): RemoteChange | null {
  const change: RemoteChange = {}
  if (options.syncProgress && highestRead > remote.progress) change.progress = highestRead
  if (options.syncStatus && local.libraryStatus && local.libraryStatus !== remote.status) change.status = local.libraryStatus
  if (options.syncRatings && local.personalRating !== null && local.personalRating !== remote.score) {
    change.score = local.personalRating
  }
  // Progress without a status would leave the entry off every list.
  if (change.progress !== undefined && remote.status === null) change.status ??= local.libraryStatus ?? 'reading'
  return Object.keys(change).length ? change : null
}
