/**
 * The sources that are in use, each with an adapter that reads it. An adapter only knows its own
 * website, so one that breaks can be repaired, replaced or switched off without touching the rest.
 */

import type { Media } from '@main/media/client'
import type { FetchLike } from '@main/net/http'
import { GaiaSource } from '@main/sources/gaia'
import { MangaDexSource, type MangaDexOptions } from '@main/sources/mangadex'
import { NdlSource } from '@main/sources/ndl'
import { PepperCarrotSource } from '@main/sources/peppercarrot'
import type { SourceAdapter, SourceContext } from '@main/sources/types'
import { WebSource } from '@main/sources/web'
import { isSameSite } from '@main/web/address'
import type { Web } from '@main/web/client'
import { checkSource } from '@main/web/format'
import { log } from '@main/core/log'
import { GAIA_SOURCE, MANGADEX_SOURCE, NDL_SOURCE, PEPPERCARROT_SOURCE } from '@shared/ids'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '@shared/settings'
import type { SourceRecord, Store } from '../catalogue/store'
import type { Health } from './health'

/** Addresses of stand-ins, used by the tests. */
export interface StandIns {
  mangadex?: MangaDexOptions
  peppercarrot?: string
  gaia?: string
  ndl?: string
}

interface BuiltIn {
  id: string
  name: string
  /** The websites it knows how to read. */
  hosts: readonly string[]
  /** Where its requests go, apart from pictures on other people's servers. */
  api: (standIns: StandIns) => string
  create: (context: SourceContext, standIns: StandIns) => SourceAdapter
}

/** Adapters that were written for one website. Everything else is read by `WebSource`. */
export const BUILT_IN: readonly BuiltIn[] = [
  {
    id: MANGADEX_SOURCE,
    name: 'MangaDex',
    hosts: ['mangadex.org'],
    api: ({ mangadex }) => mangadex?.api ?? 'https://api.mangadex.org',
    create: (context, { mangadex }) => new MangaDexSource(context, mangadex)
  },
  {
    id: PEPPERCARROT_SOURCE,
    name: 'Pepper&Carrot',
    hosts: ['peppercarrot.com'],
    api: ({ peppercarrot }) => peppercarrot ?? 'https://www.peppercarrot.com',
    create: (context, { peppercarrot }) => new PepperCarrotSource(context, peppercarrot)
  },
  {
    id: GAIA_SOURCE,
    name: 'Gaia and Scarlet',
    hosts: ['sandraandwoo.com', 'gaiacomic.com', 'scarletcomic.com'],
    api: ({ gaia }) => gaia ?? 'https://www.sandraandwoo.com',
    create: (context, { gaia }) => new GaiaSource(context, gaia)
  },
  {
    id: NDL_SOURCE,
    name: 'National Diet Library',
    hosts: ['dl.ndl.go.jp'],
    api: ({ ndl }) => ndl ?? 'https://dl.ndl.go.jp',
    create: (context, { ndl }) => new NdlSource(context, ndl)
  }
]

/** The adapter that was written for a website, if there is one. */
export function builtInFor(address: string): BuiltIn | null {
  const host = new URL(address).hostname.toLowerCase().replace(/^www\./, '')
  return BUILT_IN.find(({ hosts }) => hosts.some((own) => host === own || host === `api.${own}`)) ?? null
}

export interface Live {
  id: string
  name: string
  position: number
  adapter: SourceAdapter
  record: SourceRecord
}

export interface HubOptions {
  store: Store
  health: Health
  fetch: FetchLike
  web: Web
  media: Pick<Media, 'join'>
  /** Languages whose titles and chapters are kept ready. */
  languages: string[]
  standIns?: StandIns
  /** Another website that stands in for one of the above, used by the tests. */
  builtInFor?: (address: string) => BuiltIn | null
}

export class Hub {
  private readonly live = new Map<string, Live>()
  private readonly settings: Settings

  constructor(private readonly options: HubOptions) {
    // Everyone's own wishes come later. This is as much as anyone could be allowed to see.
    this.settings = mergeSettings(DEFAULT_SETTINGS, {
      general: { preferredLanguages: options.languages },
      sources: { contentFilter: 'teen' },
      advanced: { requestTimeoutSeconds: 20 }
    })
  }

  /** What a source needs to do its work. */
  context(id: string, isOwn: (url: URL) => boolean): SourceContext {
    return { fetch: this.options.health.watch(id, isOwn, this.options.fetch), settings: () => this.settings }
  }

  builtInFor(address: string): BuiltIn | null {
    return (this.options.builtInFor ?? builtInFor)(address)
  }

  load(): void {
    this.live.clear()
    for (const record of this.options.store.sources()) this.put(record)
  }

  /** Brings a source into use, or up to date. Takes it out of use if it isn't ready. */
  put(record: SourceRecord, before?: SourceAdapter): Live | null {
    const known = this.live.get(record.id)
    if (!record.adapter || (record.state !== 'active' && record.state !== 'failing')) {
      this.live.delete(record.id)
      return null
    }
    // What an adapter has learnt so far is worth keeping, unless something about it has changed.
    const isSame = known && known.record.adapter === record.adapter && known.name === record.name && JSON.stringify(known.record.file) === JSON.stringify(record.file)
    try {
      const live: Live = { id: record.id, name: record.name, position: record.position, record, adapter: isSame ? known.adapter : (before ?? this.create(record)) }
      this.live.set(record.id, live)
      return live
    } catch (error) {
      log.warn('sources', `${record.name} can't be used`, error)
      this.options.health.problem(record.id, error)
      this.live.delete(record.id)
      return null
    }
  }

  private create(record: SourceRecord): SourceAdapter {
    const { standIns = {}, web, media, store } = this.options
    const builtIn = BUILT_IN.find(({ id }) => id === record.adapter)
    if (builtIn) {
      const api = new URL(builtIn.api(standIns)).host
      return builtIn.create(this.context(record.id, (url) => url.host === api), standIns)
    }
    const file = checkSource(record.file)
    return new WebSource(this.context(record.id, (url) => isSameSite(url.href, file.site)), {
      id: record.id,
      name: record.name,
      file,
      web,
      media,
      memory: {
        read: async (name) => store.fact(name),
        write: async (name, value) => store.saveFact(name, value)
      }
    })
  }

  drop(id: string): void {
    this.live.delete(id)
  }

  get(id: string): Live | null {
    return this.live.get(id) ?? null
  }

  /** It doesn't answer, or Kuro can't make sense of it any more. Either way it may well be back soon. */
  isOut(id: string): boolean {
    return this.options.health.isOut(id) || this.live.get(id)?.record.state === 'failing'
  }

  all(): Live[] {
    return [...this.live.values()].toSorted((a, b) => a.position - b.position)
  }

  name(id: string): string {
    return this.live.get(id)?.name ?? this.options.store.source(id)?.name ?? id
  }
}
