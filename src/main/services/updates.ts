/** Looks for new chapters of library series, politely and in the background. */

import { canOpen, chapterLabel, groupChapters, isReadable, pickVersion } from '@shared/chapters'
import { isAbort, toAppError } from '@shared/errors'
import { plural } from '@shared/format'
import type { Chapter, MangaStatus, UpdateResult } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { UpdateCandidate } from '../db/repos/manga'
import type { SourceRegistry } from '../sources/registry'
import type { CatalogueService } from './catalogue'
import type { DownloadManager } from './downloads'
import type { NotificationService } from './notifications'
import type { SettingsService } from './settings'

const HOUR = 3_600_000
const LAST_CHECK = 'updates.lastCheck'

export class UpdateService {
  private timers: NodeJS.Timeout[] = []
  private running: Promise<UpdateResult> | null = null
  isOnline: () => boolean = () => true

  constructor(
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly catalogue: CatalogueService,
    private readonly settings: SettingsService,
    private readonly downloads: DownloadManager,
    private readonly notifications: NotificationService,
    private readonly events: EventHub
  ) {}

  /** Checks shortly after launch if one is due, then looks at the clock every few minutes. */
  start(delay = 20_000): void {
    this.timers = [
      setTimeout(() => void this.checkIfDue(), delay),
      setInterval(() => void this.checkIfDue(), 10 * 60_000)
    ]
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
  }

  private async checkIfDue(): Promise<void> {
    const { automatic, intervalHours } = this.settings.current.updates
    if (!automatic || this.running || !this.isOnline()) return
    const last = Number(await this.db.system.read(LAST_CHECK)) || 0
    if (Date.now() - last < intervalHours * HOUR) return
    await this.check(null).catch((error: unknown) => log.warn('updates', 'automatic check failed', error))
  }

  /** Checks the given series, or everything the update settings cover. */
  check(ids: string[] | null): Promise<UpdateResult> {
    if (this.running && ids === null) return this.running
    const task = this.run(ids).finally(() => {
      if (this.running === task) this.running = null
    })
    if (ids === null) this.running = task
    return task
  }

  private async run(ids: string[] | null): Promise<UpdateResult> {
    const { statuses, skipFinishedSeries } = this.settings.current.updates
    const candidates = await this.db.manga.updateCandidates(ids, statuses, skipFinishedSeries)
    const due: { series: UpdateCandidate; latestKey: string | null }[] = []
    let failure: unknown = null

    for (const [sourceId, group] of Map.groupBy(candidates, (series) => series.sourceId)) {
      try {
        const adapter = this.sources.get(sourceId)
        const latest = adapter.latestKeys ? await adapter.latestKeys(group.map((series) => series.key)) : null
        for (const series of group) {
          const latestKey = latest?.get(series.key) ?? null
          // Series that were asked for by hand are always looked at properly.
          if (ids !== null || latestKey === null || latestKey !== series.latestKey || series.checkedAt === null) {
            due.push({ series, latestKey })
          }
        }
      } catch (error) {
        failure = error
        log.warn('updates', `could not check ${sourceId}`, error)
      }
    }

    let chapters = 0
    let grown = 0
    for (const [index, { series, latestKey }] of due.entries()) {
      this.events.emit('task:progress', {
        task: 'updates',
        done: index,
        total: due.length,
        label: series.title,
        finished: false
      })
      try {
        const news = await this.update(series, latestKey)
        chapters += news.chapters
        grown += news.grown
      } catch (error) {
        if (isAbort(error)) break
        failure = error
        log.warn('updates', 'could not update a series', error)
        // There is no point in asking for the rest while the connection is down.
        if (toAppError(error).code === 'offline') break
      }
    }
    this.events.emit('task:progress', { task: 'updates', done: due.length, total: due.length, label: '', finished: true })
    // A failed connection is worth another try in a few minutes rather than in a few hours.
    const offline = failure !== null && toAppError(failure).code === 'offline'
    if (ids === null && !offline) await this.db.system.write(LAST_CHECK, Date.now())
    if (due.length) this.events.changed(['library', 'manga', 'chapters'])
    if (ids !== null && failure) throw toAppError(failure)
    return { checked: candidates.length, chapters, grown }
  }

  private async update(series: UpdateCandidate, latestKey: string | null): Promise<Omit<UpdateResult, 'checked'>> {
    const adapter = this.sources.get(series.sourceId)
    const manga = await adapter.getManga(series.key)
    await this.db.manga.upsert(manga)
    const { added, grown } = await this.catalogue.syncChapters(series.id)
    // What was just read counts, in case the short answer and the full one disagree.
    await this.db.manga.setChecked(series.id, manga.latestKey ?? latestKey)

    const { selectedLanguages } = (await this.db.manga.details(series.id))!
    const fresh = groupChapters(
      added.filter(
        (chapter) => isFresh(chapter) && !chapter.read && (!selectedLanguages.length || selectedLanguages.includes(chapter.language))
      )
    )
    // A series that is being checked for the first time has a backlog, not news.
    const isNews = series.checkedAt !== null
    const best = fresh.map((group) => pickVersion(group.versions.filter(isReadable))).filter((chapter): chapter is Chapter => chapter !== null)
    // What is saved already stays complete, whether or not new chapters are fetched by themselves.
    const wanted = this.settings.current.downloads.downloadNewChapters ? [...best, ...grown] : grown.filter((chapter) => chapter.download === 'completed')
    if (isNews && wanted.length) await this.downloads.add(wanted.map((chapter) => chapter.id))
    if (series.notify && isNews) {
      const newest = fresh.map((group) => group.versions[0]!)
      const news = [
        newest.length && `${plural(newest.length, 'new chapter')}: ${nameSome(newest)}`,
        grown.length && `New pages in ${nameSome(grown)}`
      ].filter(Boolean)
      if (news.length) await this.notifications.push('new_chapters', series.title, news.join('. '), series.id, (newest[0] ?? grown[0])!.id)
      const change = statusNews(series.status as MangaStatus, manga.status)
      if (change) await this.notifications.push('manga_update', series.title, change, series.id)
    }
    return { chapters: fresh.length, grown: grown.length }
  }
}

/** Something new to read. A publisher's website that doesn't say when a chapter came out has had it for years. */
const isFresh = (chapter: Chapter): boolean => canOpen(chapter) && (isReadable(chapter) || chapter.uploadedAt !== null)

function nameSome(chapters: Chapter[]): string {
  const labels = chapters.map(chapterLabel)
  return labels.length > 3 ? `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more` : labels.join(', ')
}

export function statusNews(before: MangaStatus, after: MangaStatus): string | null {
  if (before === after || before === 'unknown') return null
  switch (after) {
    case 'completed':
      return 'The story is complete.'
    case 'hiatus':
      return 'The series has gone on hiatus.'
    case 'cancelled':
      return 'The series has been cancelled.'
    case 'ongoing':
      return before === 'hiatus' ? 'The series is back from hiatus.' : 'The series is running again.'
    default:
      return null
  }
}
