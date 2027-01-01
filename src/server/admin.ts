/** What whoever runs the website gets to see and do. */

import { memoryUsage } from 'node:process'
import type { DiskCache } from '@main/core/disk-cache'
import { APP_VERSION } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { splitId } from '@shared/ids'
import type { AdminOverview, AdminSource, CatalogueOverview, HiddenTitle, PublicSource } from '@shared/web-api'
import type { Accounts } from './accounts'
import type { SourceRecord } from './catalogue/store'
import type { Engine } from './engine'
import type { Libraries } from './libraries'

const HOUR = 3_600_000
const MAX_PROBLEMS = 20
/** Counting everything takes a moment, so visitors get an answer that was right a moment ago. */
const OVERVIEW_AGE = 30_000

export interface AdminOptions {
  engine: Engine
  accounts: Accounts
  libraries: Libraries
  cache: DiskCache
  cacheLimit: number
  startedAt: number
}

export class Admin {
  private shown: { at: number; overview: CatalogueOverview } | null = null

  constructor(private readonly options: AdminOptions) {}

  // ─── For everyone ─────────────────────────────────────────────────────────

  catalogue(): CatalogueOverview {
    if (this.shown && Date.now() - this.shown.at < OVERVIEW_AGE) return this.shown.overview
    const { store } = this.options.engine
    const { editions, readable, chapters } = store.totals()
    const overview: CatalogueOverview = { sources: store.sources().flatMap((source) => this.publicSource(source) ?? []), titles: editions, readable, chapters }
    this.shown = { at: Date.now(), overview }
    return overview
  }

  /** Websites that can't be read are of no use to readers, so only whoever runs Kuro hears about them. */
  private publicSource(source: SourceRecord): PublicSource | null {
    if (source.state !== 'active' && source.state !== 'failing' && source.state !== 'pending') return null
    const { hub, store } = this.options.engine
    const adapter = hub.get(source.id)?.adapter
    const { titles, open } = store.counts(source.id)
    return {
      id: source.id,
      name: source.name,
      url: source.url,
      description: adapter?.description ?? '',
      attribution: adapter?.attribution ?? null,
      permission: source.entry.permission ?? null,
      state: source.state === 'pending' ? 'waiting' : hub.isOut(source.id) ? 'down' : 'ready',
      titles,
      readable: open
    }
  }

  // ─── For whoever runs it ──────────────────────────────────────────────────

  overview(): AdminOverview {
    const { engine, accounts, libraries, cache, cacheLimit, startedAt } = this.options
    // What was counted a moment ago may not have been written down yet.
    engine.health.flush()
    return {
      version: APP_VERSION,
      startedAt,
      registry: engine.registry.status,
      sources: engine.store.sources().map((source) => this.source(source)),
      titles: engine.store.totals(),
      people: { ...accounts.counts(), openLibraries: libraries.openCount },
      cache: { bytes: cache.bytes, limitBytes: cacheLimit },
      memoryBytes: memoryUsage.rss()
    }
  }

  source(source: SourceRecord): AdminSource {
    const { store, health } = this.options.engine
    const counts = store.counts(source.id)
    return {
      id: source.id,
      name: source.name,
      url: source.url,
      adapter: source.adapter === null ? null : source.adapter !== 'web' ? 'built-in' : source.entry.adapter ? 'file' : 'found',
      state: source.state,
      reason: source.reason,
      permission: source.entry.permission ?? null,
      isOut: health.isOut(source.id),
      outUntil: health.until(source.id),
      failuresInARow: health.failures(source.id),
      addedAt: source.addedAt,
      examinedAt: source.examinedAt,
      examineAt: source.examineAt,
      succeededAt: health.succeededAt(source.id),
      titles: { known: counts.titles, checked: counts.looked, cut: source.crawl.cut, readAt: source.crawl.doneAt },
      chapters: { listed: counts.listed, validated: counts.readable, opened: counts.opened },
      traffic: store.traffic(source.id, Math.floor(Date.now() / HOUR) - 23),
      problems: store.errors(source.id, MAX_PROBLEMS)
    }
  }

  async examine(id: string): Promise<AdminSource> {
    const { registry, store } = this.options.engine
    await registry.examine(id)
    const source = store.source(id)
    if (!source) throw new AppError('not-found', 'That source is no longer on the list.')
    this.shown = null
    return this.source(source)
  }

  async checkRegistry(): Promise<AdminOverview['registry']> {
    const { registry } = this.options.engine
    await registry.check()
    this.shown = null
    return registry.status
  }

  /** Takes a title out of the catalogue, for when somebody who has a say in it asks for that. */
  hide(id: string, reason: string): HiddenTitle[] {
    const { intake, store } = this.options.engine
    const key = splitId(id).key || id
    if (!store.edition(key)) throw new AppError('not-found', 'That title isn’t in the catalogue.')
    intake.hide(key, reason.trim())
    this.shown = null
    return intake.hiddenTitles()
  }

  show(sourceId: string, key: string): HiddenTitle[] {
    const { intake } = this.options.engine
    intake.show(sourceId, key)
    return intake.hiddenTitles()
  }
}
