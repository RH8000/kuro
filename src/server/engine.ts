/** Everything that readers share: the sources, the catalogue made out of them, and the work that keeps it up to date. */

import type { DiskCache } from '@main/core/disk-cache'
import type { Sql } from '@main/db/sql'
import type { Media } from '@main/media/client'
import type { FetchLike } from '@main/net/http'
import type { SourceContext } from '@main/sources/types'
import type { Web } from '@main/web/client'
import { Catalogue } from './catalogue/catalogue'
import { Indexer } from './catalogue/indexer'
import { Intake } from './catalogue/intake'
import { Looker } from './catalogue/looker'
import { Pages } from './catalogue/pages'
import { KuroSource } from './catalogue/source'
import { Store } from './catalogue/store'
import { Examiner } from './registry/examiner'
import { Registry } from './registry/registry'
import { Health } from './sources/health'
import { Hub, type HubOptions, type StandIns } from './sources/hub'

export interface EngineOptions {
  /** The database of the catalogue. */
  sql: Sql
  cache: DiskCache
  media: Pick<Media, 'join' | 'resize'>
  web: Web
  /** Requests to the outside, which don't get into the server's own network. */
  fetch: FetchLike
  languages: string[]
  indexSize: number
  registry: { url: string; minutes: number; hasWebhook?: boolean; allowedHosts?: readonly string[] }
  standIns?: StandIns
  builtInFor?: HubOptions['builtInFor']
  now?: () => number
  haste?: number
}

export type Engine = ReturnType<typeof createEngine>

export function createEngine({ sql, cache, media, web, fetch, languages, indexSize, standIns, builtInFor, now, haste, ...options }: EngineOptions) {
  const store = new Store(sql, now)
  const health = new Health(store, now)
  const hub = new Hub({ store, health, fetch, web, media, languages, standIns, ...(builtInFor ? { builtInFor } : {}) })
  const intake = new Intake(store, now)
  const looker = new Looker({ store, hub, health, intake, languages, now })
  const catalogue = new Catalogue({ store, hub, health, intake, looker, now })
  const pages = new Pages({ store, hub, health, intake, looker, catalogue, cache, media, now })
  const indexer = new Indexer({ store, hub, health, intake, looker, size: indexSize, now, haste })
  const examiner = new Examiner({ web, media })
  const registry = new Registry({ store, hub, health, intake, indexer, examiner, fetch, now, ...options.registry })

  looker.onConfusion = (id, reason) => registry.confused(id, reason)
  indexer.onConfusion = (id, reason) => registry.confused(id, reason)

  return {
    store,
    health,
    hub,
    intake,
    looker,
    catalogue,
    pages,
    indexer,
    registry,

    /** The catalogue for one reader. */
    source: (context: SourceContext) => new KuroSource(context, { hub, health, catalogue, pages }),

    start(): void {
      health.start()
      registry.start()
    },

    async stop(): Promise<void> {
      await registry.stop()
      await indexer.stop()
      pages.flush()
      health.stop()
    }
  }
}
