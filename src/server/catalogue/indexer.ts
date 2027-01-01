/**
 * Keeps the catalogue up to date in the background: reads the sources' lists of titles, looks at the
 * chapters of each, and opens one of them to be sure. Every source has its own pace and its own turn, so
 * a slow one holds up nobody else. Readers always come first, which is why all of this takes its time.
 */

import { setTimeout as delay } from 'node:timers/promises'
import { log } from '@main/core/log'
import type { ProviderShelf } from '@main/sources/types'
import { isAbort } from '@shared/errors'
import type { SourceManga } from '@shared/types'
import type { Health } from '../sources/health'
import type { Hub, Live } from '../sources/hub'
import { EVERYTHING } from './catalogue'
import type { Intake } from './intake'
import type { Looker } from './looker'
import { NO_CRAWL, type Crawl, type Store } from './store'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const PAGE = 100
/** How many titles of a website are kept ready, unless its entry says otherwise. */
const WEBSITE_TITLES = 500
/** How long to wait before looking whether there is something to do. */
const IDLE = 15 * SECOND

/** Lists of a large source that change faster than anyone could go through all of it. */
const SHELVES: [shelf: ProviderShelf, every: number][] = [
  ['popularWeek', 6 * HOUR],
  ['trending', 6 * HOUR],
  ['latest', 10 * MINUTE],
  ['newReleases', HOUR],
  ['completed', 12 * HOUR]
]

/** How long to wait after a look and after opening a chapter. MangaDex hands out forty page servers a minute, and most of them are for readers. */
const PACE = {
  mangadex: { look: SECOND, prove: 4 * SECOND },
  other: { look: 1.5 * SECOND, prove: 3 * SECOND }
}

export interface IndexerOptions {
  store: Store
  hub: Hub
  health: Health
  intake: Intake
  looker: Looker
  /** How many of the most followed titles of a large source are kept ready. */
  size: number
  now?: () => number
  /** Makes the waiting shorter. Only for tests, against sources that are made up. */
  haste?: number
}

export class Indexer {
  private readonly lanes = new Map<string, { stop: AbortController; done: Promise<unknown> }>()
  private readonly now: () => number
  /** Called when a source answers, but makes no sense any more. */
  onConfusion?: (sourceId: string, reason: string) => void

  constructor(private readonly options: IndexerOptions) {
    this.now = options.now ?? Date.now
  }

  /** Starts on sources that are new, and stops with those that are gone. */
  sync(): void {
    const wanted = new Set(this.options.hub.all().map(({ id }) => id))
    for (const [id, lane] of this.lanes) {
      if (wanted.has(id)) continue
      lane.stop.abort()
      this.lanes.delete(id)
    }
    for (const id of wanted) {
      if (this.lanes.has(id)) continue
      const stop = new AbortController()
      const done = Promise.all([this.loop(id, stop.signal, this.lists), this.loop(id, stop.signal, this.looks), this.loop(id, stop.signal, this.proofs)])
      this.lanes.set(id, { stop, done })
    }
  }

  async stop(): Promise<void> {
    const lanes = [...this.lanes.values()]
    this.lanes.clear()
    for (const { stop } of lanes) stop.abort()
    await Promise.allSettled(lanes.map(({ done }) => done))
  }

  /** Does one kind of work over and over. Each round says how long to wait for the next. */
  private async loop(id: string, signal: AbortSignal, work: (live: Live, signal: AbortSignal) => Promise<number>): Promise<void> {
    while (!signal.aborted) {
      const live = this.options.hub.get(id)
      let wait = IDLE
      // Going on with what makes no sense would only throw away what is known. Someone is looking into it.
      if (live && live.record.state !== 'failing') {
        try {
          wait = await work.call(this, live, signal)
        } catch (error) {
          if (signal.aborted) return
          if (!isAbort(error)) log.info('indexer', `${live.name}: ${error instanceof Error ? error.message : String(error)}`)
          wait = MINUTE
        }
      }
      await delay(Math.max(1, wait / (this.options.haste ?? 1)), undefined, { signal, ref: false }).catch(() => undefined)
    }
  }

  // ─── Lists ────────────────────────────────────────────────────────────────

  private async lists(live: Live, signal: AbortSignal): Promise<number> {
    const { store, health } = this.options
    const { id, adapter } = live
    if (health.isOut(id)) {
      if (health.isDue(id)) await health.probe(id, () => adapter.check(AbortSignal.any([signal, AbortSignal.timeout(20 * SECOND)])))
      return health.isOut(id) ? Math.min(MINUTE, Math.max(SECOND, (health.until(id) ?? 0) - this.now())) : SECOND
    }
    const { crawl } = store.source(id) ?? { crawl: NO_CRAWL }
    const isDue = (name: string, every: number) => this.now() - (crawl.lists[name] ?? 0) >= every
    if (adapter.shelf) {
      for (const [shelf, every] of SHELVES) {
        if (!isDue(shelf, every)) continue
        await this.takeAll(live, await adapter.shelf(shelf, 48, signal))
        this.note(id, { lists: { [shelf]: this.now() } })
        return SECOND
      }
    }
    if (adapter.capabilities.includes('official') && isDue('official', DAY)) {
      // What publishers give away, which no list of the source itself knows about.
      const { items } = await adapter.search!({ ...EVERYTHING, publisher: 'mangamillion', sort: 'popular', limit: PAGE }, signal)
      await this.takeAll(live, (await adapter.rate?.(items, signal)) ?? items)
      this.note(id, { lists: { official: this.now() } })
      return SECOND
    }
    if (adapter.search && (crawl.startedAt !== null || crawl.doneAt === null || this.now() - crawl.doneAt >= DAY)) return this.crawl(live, crawl, signal)
    return IDLE
  }

  /** Goes through the whole list of titles, or as much of it as is kept here, one page at a time. */
  private async crawl(live: Live, before: Crawl, signal: AbortSignal): Promise<number> {
    const { store, intake } = this.options
    const { id, adapter } = live
    const isLarge = adapter.shelf !== undefined
    const limit = isLarge ? PAGE : 50
    const most = isLarge ? this.options.size : (store.source(id)?.entry.maxTitles ?? WEBSITE_TITLES)
    // A website only remembers for a while what was on its earlier pages, so a run that was interrupted starts again.
    const canResume = before.startedAt !== null && this.now() - before.startedAt < 6 * HOUR
    const run = canResume ? before : { ...before, startedAt: this.now(), offset: 0 }
    if (!canResume) this.note(id, run)

    let { offset } = run
    let count = canResume ? store.listed(id, run.startedAt!) : 0
    for (;;) {
      if (most === 0) break
      const { items, total } = await adapter.search!({ ...EVERYTHING, onlyReadable: isLarge, sort: isLarge ? 'popular' : 'relevance', offset, limit }, signal)
      await this.takeAll(live, (await adapter.rate?.(items, signal)) ?? items)
      count += items.length
      offset += limit
      const isOver = items.length === 0 || offset >= total
      if (isOver || count >= most) {
        const known = before.doneAt === null ? 0 : before.titles
        // A list that has lost most of what was on it has more likely changed its looks.
        if (isOver && known >= 6 && count < known / 2) {
          this.note(id, { startedAt: null, offset: 0, doneAt: this.now() })
          this.onConfusion?.(id, `Its list of titles has ${count} entries left out of ${known}.`)
          return MINUTE
        }
        if (isOver) for (const key of store.vanished(id, run.startedAt!)) intake.forget(id, key)
        this.note(id, { startedAt: null, offset: 0, doneAt: this.now(), titles: count, cut: !isOver })
        log.info('indexer', `${live.name} lists ${count} titles${isOver ? '' : ' and more'}`)
        return SECOND
      }
      this.note(id, { offset })
      await delay((isLarge ? SECOND : 2 * SECOND) / (this.options.haste ?? 1), undefined, { signal })
      if (this.options.health.isOut(id)) return SECOND
    }
    this.note(id, { startedAt: null, offset: 0, doneAt: this.now(), titles: 0, cut: true })
    return IDLE
  }

  private note(id: string, patch: Partial<Crawl>): void {
    const { store } = this.options
    const source = store.source(id)
    if (source) store.updateSource(id, { crawl: { ...source.crawl, ...patch, lists: { ...source.crawl.lists, ...patch.lists } } })
  }

  private takeAll({ adapter }: Live, items: readonly SourceManga[]): Promise<void> {
    // The list of a website only has names, and the rest is on the page of each title.
    return this.options.intake.takeAll(items, adapter.type !== 'web')
  }

  // ─── Titles ───────────────────────────────────────────────────────────────

  private paceOf({ adapter }: Live): (typeof PACE)['other'] {
    return adapter.type === 'mangadex' ? PACE.mangadex : PACE.other
  }

  private async looks(live: Live, signal: AbortSignal): Promise<number> {
    const { store, health, looker } = this.options
    if (health.isOut(live.id)) return IDLE
    const due = store.dueLooks(live.id, 10)
    for (const { key } of due) {
      if (signal.aborted || health.isOut(live.id)) return IDLE
      // What went wrong has been written down, and the next one may well work.
      await looker.look(live.id, key).catch(() => undefined)
      await delay(this.paceOf(live).look / (this.options.haste ?? 1), undefined, { signal })
    }
    return due.length ? 1 : IDLE
  }

  private async proofs(live: Live, signal: AbortSignal): Promise<number> {
    const { store, health, looker } = this.options
    if (health.isOut(live.id)) return IDLE
    const due = store.dueProofs(live.id, 5)
    for (const { key } of due) {
      if (signal.aborted || health.isOut(live.id)) return IDLE
      await looker.prove(live.id, key).catch(() => undefined)
      await delay(this.paceOf(live).prove / (this.options.haste ?? 1), undefined, { signal })
    }
    return due.length ? 1 : IDLE
  }

  /** Looks at everything of a source again, as soon as it can. */
  refresh(id: string): void {
    this.note(id, { doneAt: null, startedAt: null, offset: 0 })
    const source = this.options.store.source(id)
    if (source) this.options.store.updateSource(id, { crawl: { ...source.crawl, lists: {} } })
    this.options.store.lookAgain(id)
  }
}
