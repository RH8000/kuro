/** Runs what readers share on a server in a temporary folder, with a list of sources that tests can change. */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DiskCache } from '@main/core/disk-cache'
import { openFile } from '@main/db/database'
import { Sql } from '@main/db/sql'
import { MediaEngine } from '@main/media/engine'
import type { FetchLike } from '@main/net/http'
import { webHere } from '@main/web/client'
import { WebEngine } from '@main/web/engine'
import type { Reader } from '@server/catalogue/catalogue'
import type { Edition } from '@server/catalogue/store'
import { CATALOGUE } from '@server/db/migrations'
import { createEngine, type Engine, type EngineOptions } from '@server/engine'
import { onCleanup, tempDir } from '../helpers'
import { startKernel, until, type TestKernel } from './kernel'
import type { MangaDexMock } from './mangadex'

export interface TestEngine extends Engine {
  folder: string
  cache: DiskCache
  sql: Sql
  /** Changes the list of sources, and waits until it has been read. */
  publish(sources: unknown): Promise<void>
  /** Waits until every title has been looked at and tried out. */
  settled(): Promise<void>
  /** An edition by one of its titles. */
  titled(title: string): Edition
  network: { online: boolean; down: Set<string> }
  /** Makes time pass for the catalogue, but not for its readers. */
  later(minutes: number): void
  /** The library of one more reader. */
  kernel(options?: KernelGiven): Promise<TestKernel>
}

type KernelGiven = NonNullable<Parameters<typeof startKernel>[1]>

/** Waits until every title has been looked at and tried out. */
export async function settle({ store, hub, registry }: Engine): Promise<void> {
  const open = () => store.sql.all<Record<string, unknown>>('SELECT source_id, key, looked_at, proof, prove_at, failures, problem FROM listings WHERE looked_at IS NULL OR (prove_at IS NOT NULL AND proof IS NULL)')
  const isDone = () => store.sources().every(({ state, crawl }) => state !== 'pending' && (state !== 'active' || crawl.doneAt !== null)) && hub.all().length > 0 && open().length === 0
  await until(isDone, 'every title to be looked at', 15_000).catch((error: Error) => {
    const sources = store.sources().map(({ id, state, reason, crawl }) => ({ id, state, reason, crawl, errors: store.errors(id, 5) }))
    throw new Error(`${error.message}\n${JSON.stringify({ list: registry.status, sources, open: open().slice(0, 10) }, null, 2)}`)
  })
}

/** Sends requests to the stand-ins instead of the internet. `github` is where one for GitHub runs. */
export function fetchHere(mangadex: MangaDexMock | null, network: TestEngine['network'], github?: string): FetchLike {
  return (url, init) => {
    const direct = github ? url.replace('https://raw.githubusercontent.com', github) : url
    const target = mangadex ? direct.replace('https://uploads.mangadex.org', mangadex.url) : direct
    if (!network.online || [...network.down].some((start) => target.startsWith(start))) return Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
    if (!target.startsWith('http://127.0.0.1')) return Promise.reject(new Error(`A test tried to reach the internet: ${url}`))
    return fetch(target, init)
  }
}

export const standInsFor = (mangadex: MangaDexMock | null): EngineOptions['standIns'] => ({
  mangadex: mangadex ? { api: mangadex.url, reportUrl: `${mangadex.url}/report`, requestsPerSecond: 500 } : { api: 'http://127.0.0.1:9' }
})

export const READER: Reader = { languages: ['en'], titles: 'english', filter: 'teen', hideGore: false, blockedGroups: [] }

export async function startEngine(
  mangadex: MangaDexMock | null,
  sources: unknown = mangadex ? ['https://mangadex.org'] : [],
  /** `github` is where a stand-in for GitHub runs, for a list that is read from there. */
  { github, ...options }: Partial<EngineOptions> & { folder?: string; waits?: boolean; github?: string } = {}
): Promise<TestEngine> {
  const folder = options.folder ?? tempDir()
  const list = join(folder, 'sources.json')
  const write = (content: unknown) => writeFileSync(list, typeof content === 'string' ? content : JSON.stringify({ version: 1, sources: content }))
  write(sources)
  const sql = new Sql(openFile(join(folder, 'catalogue.db'), CATALOGUE))
  const cache = new DiskCache(join(folder, 'cache'), () => 200 * 1024 * 1024)
  const network: TestEngine['network'] = { online: true, down: new Set() }
  let ahead = 0
  const engine = createEngine({
    sql,
    cache,
    media: new MediaEngine(join(folder, 'scratch')),
    web: webHere(new WebEngine()),
    fetch: fetchHere(mangadex, network, github),
    languages: ['en'],
    indexSize: 500,
    registry: { url: github ? 'https://raw.githubusercontent.com/RH8000/kuro/main/sources.json' : list, minutes: 60, allowedHosts: ['127.0.0.1'] },
    standIns: standInsFor(mangadex),
    haste: 400,
    now: () => Date.now() + ahead,
    ...options
  })
  let stopped = false
  const shutDown = engine.stop
  const stop = async () => {
    if (stopped) return
    stopped = true
    await shutDown()
    sql.db.close()
  }
  onCleanup(stop)
  const settled = () => settle(engine)
  const test: TestEngine = Object.assign(engine, {
    folder,
    cache,
    sql,
    network,
    stop,
    settled,
    later: (minutes: number) => {
      ahead += minutes * 60_000
    },
    publish: async (content: unknown) => {
      write(content)
      await engine.registry.check()
    },
    titled: (title: string) => {
      const [edition] = engine.store.find({ ratings: ['safe', 'suggestive', 'unknown'], limit: 1000 }).filter(({ details }) => details.title === title || details.altTitles.some((other) => other.title === title))
      if (!edition) throw new Error(`There is no ${title} in the catalogue.`)
      return edition
    },
    kernel: (given: KernelGiven = {}) =>
      startKernel(null, {
        ...given,
        shared: {
          sources: (context) => [engine.source(context)],
          cache,
          banners: { banners: async () => new Map() },
          fixed: {},
          ...given.shared
        }
      })
  })
  engine.start()
  if (options.waits !== false) await settled()
  return test
}
