/**
 * Keeps the sources in step with the list on GitHub. Whatever is added there is looked at, tried out and
 * taken on by itself, and whatever is removed goes away again. A list that can't be read changes nothing.
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { log } from '@main/core/log'
import type { FetchLike } from '@main/net/http'
import { hostKey, isSameSite } from '@main/web/address'
import { sourceIdFor } from '@main/web/format'
import { HTTP_USER_AGENT } from '@shared/app-info'
import { AppError, isAbort, toAppError } from '@shared/errors'
import type { Intake } from '../catalogue/intake'
import type { Indexer } from '../catalogue/indexer'
import { NO_CRAWL, type SourceRecord, type Store } from '../catalogue/store'
import type { Health } from '../sources/health'
import type { Hub } from '../sources/hub'
import { outcomeOf, refusalFor, type Examiner } from './examiner'
import { parseRegistry, RegistryError, type RegistryEntry, type RegistryProblem } from './format'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MAX_LIST = 600_000
const MAX_FILE = 300_000
/** For this long, GitHub may still show the list from before to those who don't ask for the newest by its number. */
const OLD_COPY = 15 * MINUTE
/** A website that Kuro couldn't make sense of may have changed by then. */
const SECOND_LOOK = 7 * DAY

export interface RegistryOptions {
  store: Store
  hub: Hub
  health: Health
  intake: Intake
  indexer: Indexer
  examiner: Examiner
  fetch: FetchLike
  /** The address of the list, or the path of a file while trying things out. */
  url: string
  minutes: number
  allowedHosts?: readonly string[]
  now?: () => number
}

/** What is known about the list itself. */
export interface RegistryStatus {
  url: string
  /** When it was read for the last time, and when it was different from before. */
  checkedAt: number | null
  changedAt: number | null
  error: string | null
  problems: RegistryProblem[]
}

interface Remembered {
  etag: string | null
  hash: string | null
  changedAt: number | null
  problems: RegistryProblem[]
}

const FACT = 'registry'
const NOTHING: Remembered = { etag: null, hash: null, changedAt: null, problems: [] }

export class Registry {
  private readonly now: () => number
  private timer: NodeJS.Timeout | null = null
  private examining: NodeJS.Timeout | null = null
  private readonly stopping = new AbortController()
  private checking: Promise<boolean> | null = null
  /** Websites are looked at one after the other. */
  private queue: Promise<void> = Promise.resolve()
  private readonly queued = new Set<string>()
  private checkedAt: number | null = null
  private error: string | null = null
  /** The list that was replaced a moment ago. */
  private replaced: { hash: string | null; until: number } | null = null
  /** Called when a source comes, goes or changes. */
  onChange?: () => void

  constructor(private readonly options: RegistryOptions) {
    this.now = options.now ?? Date.now
  }

  get status(): RegistryStatus {
    const { changedAt, problems } = this.remembered()
    return { url: this.options.url, checkedAt: this.checkedAt, changedAt, error: this.error, problems }
  }

  private remembered(): Remembered {
    return { ...NOTHING, ...this.options.store.fact<Partial<Remembered>>(FACT) }
  }

  // ─── Reading the list ─────────────────────────────────────────────────────

  start(): void {
    const { hub, indexer, minutes } = this.options
    hub.load()
    indexer.sync()
    void this.check()
    this.timer = setInterval(() => void this.check(), minutes * MINUTE)
    this.examining = setInterval(() => this.examineDue(), MINUTE)
    for (const timer of [this.timer, this.examining]) timer.unref()
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    if (this.examining) clearInterval(this.examining)
    this.stopping.abort()
    await this.checking?.catch(() => undefined)
    await this.queue
  }

  /** Reads the list, and says whether it has changed. `commit` is where to find the newest one before GitHub shows it to everyone. */
  check(commit?: string): Promise<boolean> {
    if (this.checking && !commit) return this.checking
    const task = this.run(commit).finally(() => {
      if (this.checking === task) this.checking = null
    })
    this.checking = task
    return task
  }

  private async run(commit?: string): Promise<boolean> {
    const { store, allowedHosts } = this.options
    try {
      const before = this.remembered()
      const { text, etag } = await this.read(atCommit(this.options.url, commit), MAX_LIST, commit ? null : before.etag)
      this.checkedAt = this.now()
      const hash = text === null ? before.hash : createHash('sha1').update(text).digest('hex')
      const isOld = !commit && this.replaced !== null && this.replaced.hash === hash && this.now() < this.replaced.until
      if (isOld) {
        this.error = null
        return false
      }
      if (text === null || hash === before.hash) {
        this.error = null
        if (etag && etag !== before.etag) store.saveFact(FACT, { ...before, etag })
        this.examineDue()
        return false
      }
      const { entries, problems } = parseRegistry(text, allowedHosts)
      if (commit) this.replaced = { hash: before.hash, until: this.now() + OLD_COPY }
      this.apply(entries, problems)
      store.saveFact(FACT, { etag, hash, changedAt: this.now(), problems })
      this.error = null
      log.info('registry', `the list has changed: ${entries.length} sources${problems.length ? `, ${problems.length} entries with a problem` : ''}`)
      this.examineDue()
      this.onChange?.()
      return true
    } catch (error) {
      if (isAbort(error)) return false
      this.error = error instanceof RegistryError ? error.message : `The list of sources could not be read. ${toAppError(error).message}`
      log.warn('registry', this.error)
      return false
    }
  }

  /** Text from the folder the list is in, or null if it hasn't changed. */
  private async read(url: string, maxBytes: number, etag: string | null): Promise<{ text: string | null; etag: string | null }> {
    if (!/^https?:/i.test(url)) return { text: await readFile(resolve(url.replace(/^file:\/\/\/?/, '')), 'utf8'), etag: null }
    const headers: Record<string, string> = { 'User-Agent': HTTP_USER_AGENT, Accept: 'application/json, text/plain', ...(etag ? { 'If-None-Match': etag } : {}) }
    const response = await this.options.fetch(url, { headers, signal: AbortSignal.any([this.stopping.signal, AbortSignal.timeout(20_000)]) })
    if (response.status === 304) return { text: null, etag }
    if (!response.ok) throw new AppError(response.status === 404 ? 'not-found' : 'unavailable', `${new URL(url).host} answered with error ${response.status}.`)
    const text = await response.text()
    if (text.length > maxBytes) throw new AppError('invalid', 'The file is too long.')
    return { text, etag: response.headers.get('etag') }
  }

  // ─── Applying it ──────────────────────────────────────────────────────────

  /** Makes the sources what the list says they should be. */
  apply(entries: readonly RegistryEntry[], problems: RegistryProblem[] = []): void {
    const { store, hub, intake, health, indexer } = this.options
    const wanted = new Map<string, { entry: RegistryEntry; position: number }>()
    for (const [position, entry] of entries.entries()) {
      const id = this.idFor(entry)
      const other = wanted.get(id)
      if (other) problems.push({ entry: position + 1, url: entry.url, message: `This is the same source as ${other.entry.url}.` })
      else wanted.set(id, { entry, position })
    }
    for (const source of store.sources()) {
      if (wanted.has(source.id)) continue
      log.info('registry', `${source.name} is no longer on the list`)
      hub.drop(source.id)
      intake.drop(source.id, true)
      health.forget(source.id)
    }
    for (const [id, { entry, position }] of wanted) this.place(id, entry, position)
    indexer.sync()
  }

  /** Where several sources share an adapter or a website, this tells them apart. It stays the same for as long as the address does. */
  private idFor(entry: RegistryEntry): string {
    const builtIn = this.options.hub.builtInFor(entry.url)
    return builtIn && !entry.adapter ? builtIn.id : `web-${sourceIdFor(entry.url, true)}`
  }

  private place(id: string, entry: RegistryEntry, position: number): void {
    const { store, hub, intake } = this.options
    const builtIn = entry.adapter ? null : hub.builtInFor(entry.url)
    const before = store.source(id)
    const now = this.now()
    const record: SourceRecord = before ?? {
      id,
      url: entry.url,
      name: entry.name ?? builtIn?.name ?? hostKey(new URL(entry.url)),
      adapter: null,
      state: 'pending',
      reason: null,
      entry,
      file: null,
      position,
      addedAt: now,
      examinedAt: null,
      examineAt: now,
      attempts: 0,
      succeededAt: null,
      failures: 0,
      outUntil: null,
      crawl: NO_CRAWL
    }
    const next: SourceRecord = { ...record, url: entry.url, entry, position, name: entry.name ?? builtIn?.name ?? record.file?.name ?? record.name }
    const refusal = builtIn ? null : refusalFor(entry.url)
    if (entry.enabled === false || refusal) {
      const state = refusal ? 'rejected' : 'disabled'
      if (before?.state !== state) log.info('registry', `${next.name} is ${state}`)
      // Its titles go, so its list has to be read from the start if it ever comes back.
      store.saveSource({ ...next, state, reason: refusal, examineAt: null, crawl: NO_CRAWL })
      hub.drop(id)
      if (before) intake.drop(id, false)
      return
    }
    if (builtIn) {
      store.saveSource({ ...next, adapter: builtIn.id, state: before?.state === 'failing' ? 'failing' : 'active', reason: before?.state === 'failing' ? before.reason : null, examineAt: null })
      hub.put(store.source(id)!)
      return
    }
    // Whatever decides how a website is read makes another look necessary. Until then, it goes on as it was.
    const isOther = !before || before.state === 'rejected' || before.state === 'disabled' || essence(before.entry) !== essence(entry)
    const state = before && before.file && before.state !== 'disabled' && before.state !== 'rejected' ? before.state : isOther ? 'pending' : next.state
    store.saveSource({ ...next, state, ...(isOther ? { examineAt: now, attempts: 0 } : {}), ...(state === 'pending' ? { reason: null } : {}) })
    hub.put(store.source(id)!)
  }

  // ─── Looking at websites ──────────────────────────────────────────────────

  private examineDue(): void {
    const now = this.now()
    for (const source of this.options.store.sources()) if (source.examineAt !== null && source.examineAt <= now) this.queueUp(source.id)
  }

  /** Looks at a source again, now. */
  examine(id: string): Promise<void> {
    const source = this.options.store.source(id)
    if (!source) return Promise.reject(new AppError('not-found', 'That source is no longer on the list.'))
    if (source.state === 'disabled' || (source.state === 'rejected' && refusalFor(source.url))) {
      return Promise.reject(new AppError('invalid', source.reason ?? `${source.name} is switched off in the list.`))
    }
    this.options.store.updateSource(id, { attempts: 0 })
    return this.queueUp(id)
  }

  private queueUp(id: string): Promise<void> {
    if (!this.queued.has(id)) {
      this.queued.add(id)
      this.queue = this.queue.then(async () => {
        if (!this.stopping.signal.aborted) await this.look(id).catch((error: unknown) => log.warn('registry', `could not look at ${id}`, error))
        this.queued.delete(id)
      })
    }
    return this.queue
  }

  private async look(id: string): Promise<void> {
    const { store, hub, health, examiner, indexer } = this.options
    const source = store.source(id)
    if (!source) return
    const builtIn = source.adapter !== null && source.adapter !== 'web'
    if (builtIn) return this.lookAtBuiltIn(source)
    try {
      const content = source.entry.adapter ? (await this.read(new URL(source.entry.adapter, baseOf(this.options.url)).href, MAX_FILE, null)).text : null
      const context = hub.context(id, (url) => isSameSite(url.href, source.url))
      const { file } = await examiner.examine(id, source.entry, content, context, this.stopping.signal)
      // The list may have changed in the meantime.
      const now = store.source(id)
      if (!now || essence(now.entry) !== essence(source.entry) || now.state === 'disabled') return
      const isChanged = JSON.stringify(now.file) !== JSON.stringify(file)
      const record = store.updateSource(id, { adapter: 'web', file, name: now.entry.name ?? file.name, state: 'active', reason: null, examinedAt: this.now(), examineAt: null, attempts: 0 })!
      hub.put(record)
      if (isChanged) indexer.refresh(id)
      indexer.sync()
      log.info('registry', `${record.name} can be read`)
    } catch (error) {
      if (this.stopping.signal.aborted) return
      this.refuse(id, error)
      health.problem(id, error)
    }
    this.onChange?.()
  }

  private refuse(id: string, error: unknown): void {
    const { store, hub } = this.options
    const source = store.source(id)
    if (!source) return
    const outcome = outcomeOf(error)
    const { message } = toAppError(error)
    const attempts = source.attempts + 1
    // A source that could be read before keeps what it had, for as long as some of it can still be opened.
    const state = source.file !== null ? 'failing' : outcome === 'later' ? 'pending' : outcome
    const wait = outcome === 'later' ? Math.min(DAY, 10 * MINUTE * 2 ** Math.min(attempts - 1, 8)) : source.file !== null ? DAY : SECOND_LOOK
    store.updateSource(id, { state, reason: message, attempts, examinedAt: this.now(), examineAt: this.now() + wait })
    hub.put(store.source(id)!)
    log.info('registry', `${source.name} is ${state}: ${message}`)
  }

  /** These can't be learnt again, but whether they work is soon found out. */
  private async lookAtBuiltIn(source: SourceRecord): Promise<void> {
    const { store, hub, health, indexer } = this.options
    const live = hub.get(source.id)
    if (!live) return
    const isUp = await health.probe(source.id, () => live.adapter.check(AbortSignal.any([this.stopping.signal, AbortSignal.timeout(20_000)])))
    store.updateSource(source.id, { state: isUp ? 'active' : source.state, reason: isUp ? null : source.reason, examinedAt: this.now(), examineAt: isUp ? null : this.now() + HOUR })
    hub.put(store.source(source.id)!)
    if (isUp) indexer.refresh(source.id)
    this.onChange?.()
  }

  /** A source answers, but Kuro can't make sense of it any more. Its website has probably been rebuilt. */
  confused(id: string, reason: string): void {
    const { store, hub } = this.options
    const source = store.source(id)
    if (!source || source.state !== 'active') return
    log.warn('registry', `${source.name} makes no sense any more: ${reason}`)
    store.updateSource(id, { state: 'failing', reason, examineAt: this.now() + 10 * MINUTE, attempts: 0 })
    hub.put(store.source(id)!)
    this.onChange?.()
  }
}

/** What decides how a website is read. The rest of an entry can change without another look at it. */
const essence = ({ url, adapter, rating, language, originalLanguage, requestsPerSecond }: RegistryEntry): string =>
  JSON.stringify([url, adapter, rating, language, originalLanguage, requestsPerSecond])

const baseOf = (url: string): string => (/^https?:/i.test(url) ? url : pathToFileURL(resolve(url.replace(/^file:\/\/\/?/, ''))).href)

/** GitHub shows a change to everyone only after a few minutes. Asked for by its number, it is there at once. */
function atCommit(url: string, commit?: string): string {
  if (!commit || !/^[0-9a-f]{40}$/.test(commit)) return url
  return url.replace(/^(https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+)\/(?:refs\/heads\/)?[^/]+\//, `$1/${commit}/`)
}
