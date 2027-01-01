/** Every provider Kuro can talk to, together with what the person has configured for each. */

import { randomBytes } from 'node:crypto'
import { AppError, isAbort, toAppError } from '@shared/errors'
import { makeId } from '@shared/ids'
import { KEY_PLACE, separateKey, withScheme } from '@shared/opds-servers'
import type { SourceInfo, SourceStatus } from '@shared/types'
import type { EventHub } from '../core/events'
import type { DbClient } from '../db/database'
import type { StoredSource } from '../db/repos/system'
import type { Media } from '../media/client'
import type { CredentialStore } from '../services/credentials'
import { log } from '../core/log'
import { isSameSite } from '../web/address'
import type { Web } from '../web/client'
import { checkSource, renamed, type SourceFile } from '../web/format'
import type { Visitor } from '../web/visitor'
import { GaiaSource } from './gaia'
import { LocalSource } from './local'
import { MangaDexSource, type MangaDexOptions } from './mangadex'
import { NdlSource } from './ndl'
import { OpdsSource } from './opds'
import { PepperCarrotSource } from './peppercarrot'
import type { SourceAdapter, SourceContext, UrlMatch } from './types'
import { WebSource } from './web'

export interface RegistryOptions {
  db: DbClient
  events: EventHub
  context: SourceContext
  credentials: CredentialStore
  media: Media
  web: Web
  /** Folder for catalogue files that cannot be streamed. */
  files: string
  /** Takes the place of the sources that come with Kuro. */
  adapters?: SourceAdapter[]
  mangadex?: MangaDexOptions
  peppercarrotBase?: string
  gaiaBase?: string
  ndlBase?: string
}

/** A website someone has added, together with where it came from. */
export interface WebEntry {
  id: string
  name: string
  file: SourceFile
  origin: 'website' | 'file'
  link: string | null
}

/** Sources that someone has added and can remove again. */
const isAdded = ({ type }: Pick<StoredSource, 'type'>): boolean => type === 'opds' || type === 'web'

const passwordName = (sourceId: string): string => `source:${sourceId}`
const keyName = (sourceId: string): string => `source-key:${sourceId}`

export class SourceRegistry {
  onConfigurationChanged?: () => void
  /** A source that is being tried out. Its pictures can be shown, but nothing else knows about it. */
  trial: SourceAdapter | null = null
  private readonly adapters = new Map<string, SourceAdapter>()
  private readonly statuses = new Map<string, SourceStatus>()
  /** What each added website was built from, so that it is only built again when that changes. */
  private readonly blueprints = new Map<string, string>()
  private stored: StoredSource[] = []

  private constructor(private readonly options: RegistryOptions) {}

  /** Whoever runs the server decides which sources there are. */
  get isShared(): boolean {
    return this.options.adapters !== undefined
  }

  static async create(options: RegistryOptions): Promise<SourceRegistry> {
    const registry = new SourceRegistry(options)
    const builtIn: SourceAdapter[] = options.adapters ?? [
      new MangaDexSource(options.context, options.mangadex),
      new PepperCarrotSource(options.context, options.peppercarrotBase),
      new GaiaSource(options.context, options.gaiaBase),
      new NdlSource(options.context, options.ndlBase),
      new LocalSource()
    ]
    for (const adapter of builtIn) {
      registry.adapters.set(adapter.id, adapter)
      await options.db.system.ensureSource(adapter.id, adapter.type, adapter.name, adapter === builtIn[0])
    }
    await registry.reload()
    return registry
  }

  /** `before` has just been to the website of a source that is new. */
  private async reload(before?: { id: string; visitor: Visitor }): Promise<void> {
    this.onConfigurationChanged?.()
    this.stored = await this.options.db.system.sources()
    for (const source of this.stored) {
      if (source.type === 'opds' && source.config.url) this.adapters.set(source.id, await this.createOpds(source, source.config.url))
      if (source.type === 'web') this.createWeb(source, before?.id === source.id ? before.visitor : undefined)
    }
  }

  /** Keeps what a website has told Kuro already, unless something about the source has changed. */
  private createWeb({ id, name, config }: StoredSource, before?: Visitor): void {
    const blueprint = JSON.stringify([name, config.file])
    if (this.blueprints.get(id) === blueprint) return
    const { context, web, media, db } = this.options
    try {
      const memory = {
        read: async (entry: string) => (await db.system.cached(entry))?.body ?? null,
        write: (entry: string, value: unknown) => db.system.cache(entry, value)
      }
      this.adapters.set(id, new WebSource(context, { id, name, file: renamed(checkSource(config.file), name), web, media, memory, before }))
      this.blueprints.set(id, blueprint)
    } catch (error) {
      log.warn('sources', `${name} can't be used`, error)
    }
  }

  private async createOpds(source: StoredSource, url: string): Promise<OpdsSource> {
    const { credentials, db } = this.options
    return new OpdsSource(this.options.context, {
      id: source.id,
      name: source.name,
      url,
      key: url.includes(KEY_PLACE) ? await credentials.get(keyName(source.id)) : null,
      username: source.config.username ?? '',
      password: () => credentials.get(passwordName(source.id)),
      storedTitle: async (key) => (await db.manga.row(makeId(source.id, key)))?.title ?? null,
      files: this.options.files,
      media: this.options.media
    })
  }

  // ─── Looking up ───────────────────────────────────────────────────────────

  /** The adapter for a source, or a clear error when it is switched off or gone. */
  get(id: string): SourceAdapter {
    if (this.trial?.id === id) return this.trial
    const adapter = this.adapters.get(id)
    const stored = this.stored.find((source) => source.id === id)
    if (!adapter || !stored) {
      // A website keeps its id, so adding it again brings everything back to life.
      throw new AppError('not-found', `The source this came from has been removed.${id.startsWith('web-') ? ' Add it again in Sources to keep reading.' : ''}`)
    }
    if (!stored.enabled) throw new AppError('unavailable', `${stored.name} is switched off. You can turn it on again in Sources.`)
    return adapter
  }

  opds(id: string): OpdsSource {
    const adapter = this.get(id)
    if (!(adapter instanceof OpdsSource)) throw new AppError('invalid', 'That source is not a catalogue.')
    return adapter
  }

  find(id: string): SourceAdapter | null {
    return this.adapters.get(id) ?? null
  }

  name(id: string): string {
    return this.stored.find((source) => source.id === id)?.name ?? 'Unknown source'
  }

  languagesOf(id: string): string[] {
    return this.stored.find((source) => source.id === id)?.languages ?? []
  }

  private enabled(): SourceAdapter[] {
    return this.stored
      .filter((source) => source.enabled)
      .toSorted((a, b) => Number(b.preferred) - Number(a.preferred) || a.position - b.position)
      .map((source) => this.adapters.get(source.id))
      .filter((adapter): adapter is SourceAdapter => adapter !== undefined)
  }

  /** The source that fills Home and Discover: the preferred one if it can, else the first that can. */
  discovery(): SourceAdapter | null {
    return this.enabled().find((adapter) => adapter.shelf && adapter.search) ?? null
  }

  match(address: string): { adapter: SourceAdapter; match: UrlMatch } | null {
    let url: URL
    try {
      url = new URL(address)
    } catch {
      return null
    }
    let loose: { adapter: SourceAdapter; match: UrlMatch } | null = null
    for (const adapter of this.adapters.values()) {
      const match = adapter.matchUrl(url)
      if (match && !match.loose) return { adapter: this.get(adapter.id), match }
      if (match) loose ??= { adapter, match }
    }
    return loose && { adapter: this.get(loose.adapter.id), match: loose.match }
  }

  /** The source whose website an address belongs to, whether or not it leads to a series there. */
  owner(address: string): { id: string; name: string; type: SourceAdapter['type'] } | null {
    const path = URL.parse(address)?.pathname ?? '/'
    for (const { id, type, homepage } of this.adapters.values()) {
      if (!homepage || type === 'opds' || !isSameSite(homepage, address)) continue
      // One website can hold several comics, and not all of them have to be known.
      if (path.startsWith(new URL(homepage).pathname)) return { id, type, name: this.name(id) }
    }
    return null
  }

  // ─── Managing ─────────────────────────────────────────────────────────────

  async list(): Promise<SourceInfo[]> {
    const names = new Set(await this.options.db.system.credentialNames())
    return this.stored.flatMap((source) => {
      const adapter = this.adapters.get(source.id)
      if (!adapter) return []
      return [
        {
          id: source.id,
          type: source.type,
          name: source.name,
          description: adapter.description,
          homepage: adapter.homepage,
          attribution: adapter.attribution,
          builtIn: !isAdded(source),
          enabled: source.enabled,
          preferred: source.preferred,
          position: source.position,
          capabilities: adapter.capabilities,
          languages: source.languages,
          availableLanguages: adapter.languages,
          config: {
            url: source.config.url,
            username: source.config.username,
            hasPassword: names.has(passwordName(source.id)),
            hasKey: names.has(keyName(source.id))
          },
          onlySeries: adapter instanceof WebSource ? adapter.onlySeries : null,
          status: this.statuses.get(source.id) ?? null
        }
      ]
    })
  }

  async update(
    id: string,
    patch: { enabled?: boolean; preferred?: boolean; languages?: string[]; name?: string }
  ): Promise<SourceInfo[]> {
    const source = this.require(id)
    const adapter = this.adapters.get(id)
    if (patch.preferred && !adapter?.search) {
      throw new AppError('invalid', `${source.name} can't be searched, so it can't be the preferred source.`)
    }
    await this.options.db.system.saveSource({ ...source, ...patch, name: patch.name?.trim() || source.name })
    return this.refresh()
  }

  async reorder(ids: string[]): Promise<SourceInfo[]> {
    const order = new Map(ids.map((id, index) => [id, index]))
    for (const source of this.stored) {
      await this.options.db.system.saveSource({ ...source, position: order.get(source.id) ?? ids.length + source.position })
    }
    return this.refresh()
  }

  async test(id: string): Promise<SourceStatus> {
    const adapter = this.adapters.get(id)
    if (!adapter) throw new AppError('not-found', 'That source has been removed.')
    const status = await probe(adapter)
    this.statuses.set(id, status)
    this.options.events.changed(['sources'])
    return status
  }

  async saveOpds(input: {
    id: string | null
    name: string
    url: string
    username: string
    /** Null keeps the stored one, as long as the server and username are the same. */
    password: string | null
    /** Null keeps the stored one, as long as the server is the same. */
    key: string | null
  }): Promise<{ sources: SourceInfo[]; status: SourceStatus }> {
    const { credentials } = this.options
    const existing = input.id ? this.require(input.id) : null
    if (existing && existing.type !== 'opds') throw new AppError('invalid', 'Choose an OPDS catalogue to edit.')
    let url: URL
    let username: string
    let password: string | null
    try {
      url = new URL(withScheme(input.url.trim()))
      if (!/^https?:$/.test(url.protocol)) throw new Error()
      username = input.username.trim() || decodeURIComponent(url.username)
      password = input.password || (url.password ? decodeURIComponent(url.password) : input.password)
    } catch {
      throw new AppError('invalid', 'That is not a valid catalogue address.')
    }
    // Credentials belong in the protected store, not in an address that shows up on screen.
    url.username = ''
    url.password = ''
    url.hash = ''
    const { address, key: pasted } = separateKey(url.toString())
    const key = pasted ?? (input.key?.trim() || null)
    const needsKey = address.includes(KEY_PLACE)
    const sameServer = !!existing?.config.url && new URL(existing.config.url).origin === url.origin
    if (password && !username) throw new AppError('invalid', 'Enter the username for this password.')
    if (username.includes(':')) throw new AppError('invalid', 'A catalogue username cannot contain a colon.')
    if (password === null && username && existing && (await credentials.has(passwordName(existing.id)))) {
      if (!sameServer || existing.config.username !== username) {
        throw new AppError('invalid', 'The server or username changed. Enter the password again for this connection.')
      }
    }
    if (needsKey && !key && !(existing && sameServer && (await credentials.has(keyName(existing.id))))) {
      throw new AppError('invalid', 'Enter the API key of this server.')
    }

    const source: StoredSource = {
      id: existing?.id ?? `opds-${randomBytes(4).toString('hex')}`,
      type: 'opds',
      name: input.name.trim() || url.hostname,
      enabled: existing?.enabled ?? true,
      preferred: existing?.preferred ?? false,
      position: existing?.position ?? this.stored.length,
      languages: existing?.languages ?? [],
      config: { url: address, username }
    }
    if (password) await credentials.set(passwordName(source.id), password)
    else if (password === '' || !username) await credentials.delete(passwordName(source.id))
    if (needsKey && key) await credentials.set(keyName(source.id), key)
    else if (!needsKey) await credentials.delete(keyName(source.id))
    await this.options.db.system.saveSource(source)
    await this.reload()
    const status = await this.test(source.id)
    return { sources: await this.list(), status }
  }

  // ─── Websites someone has added ───────────────────────────────────────────

  webEntries(): WebEntry[] {
    return this.stored.flatMap(({ id, name, type, config }) =>
      type === 'web' && config.file ? [{ id, name, file: renamed(config.file, name), origin: config.origin ?? 'file', link: config.link ?? null }] : []
    )
  }

  webEntry(id: string): WebEntry {
    const entry = this.webEntries().find((candidate) => candidate.id === id)
    if (!entry) throw new AppError('not-found', 'That source has been removed.')
    return entry
  }

  /** Adds a website, or brings the one it is a newer description of up to date. `works` says that `visitor` has just read from it. */
  async saveWeb({ file, origin, link, works, visitor }: Omit<WebEntry, 'id' | 'name'> & { works: boolean; visitor: Visitor }): Promise<{ id: string; sources: SourceInfo[] }> {
    const id = `web-${file.id}`
    const existing = this.stored.find((source) => source.id === id)
    await this.options.db.system.saveSource({
      id,
      type: 'web',
      name: file.name,
      enabled: true,
      preferred: false,
      position: existing?.position ?? Math.max(0, ...this.stored.map(({ position }) => position + 1)),
      languages: [],
      config: { file, origin, link }
    })
    if (works) this.statuses.set(id, { ok: true, latencyMs: null, message: 'Connected', checkedAt: Date.now() })
    else this.statuses.delete(id)
    const sources = await this.refresh({ id, visitor })
    if (!this.adapters.has(id)) throw new AppError('invalid', 'Kuro could not use that source.')
    return { id, sources }
  }

  /** Removes a source someone has added. The series that came from it stay in the library. */
  async remove(id: string): Promise<SourceInfo[]> {
    if (!isAdded(this.require(id))) throw new AppError('invalid', 'Built-in sources can be switched off but not removed.')
    await this.options.db.system.removeSource(id)
    await this.options.credentials.delete(passwordName(id))
    await this.options.credentials.delete(keyName(id))
    this.adapters.delete(id)
    this.blueprints.delete(id)
    this.statuses.delete(id)
    return this.refresh()
  }

  private require(id: string): StoredSource {
    const source = this.stored.find((entry) => entry.id === id)
    if (!source) throw new AppError('not-found', 'That source has been removed.')
    return source
  }

  private async refresh(before?: { id: string; visitor: Visitor }): Promise<SourceInfo[]> {
    await this.reload(before)
    this.options.events.changed(['sources'])
    return this.list()
  }
}

async function probe(adapter: SourceAdapter): Promise<SourceStatus> {
  const started = performance.now()
  try {
    await adapter.check(AbortSignal.timeout(15_000))
    const latencyMs = Math.round(performance.now() - started)
    return {
      ok: true,
      latencyMs: adapter.type === 'local' ? null : latencyMs,
      message: adapter.type === 'local' ? 'Ready' : 'Connected',
      checkedAt: Date.now()
    }
  } catch (error) {
    const message = isAbort(error) ? `${adapter.name} took too long to answer.` : toAppError(error).message
    return { ok: false, latencyMs: null, message, checkedAt: Date.now() }
  }
}
