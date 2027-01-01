/**
 * OPDS catalogues: an open standard that personal comic servers such as Komga, Kavita and
 * Calibre-Web use to publish a library. One feed becomes one series and its entries become
 * chapters. Pages are streamed when the server offers it (OPDS-PSE); otherwise the whole file
 * is fetched once and read from disk.
 *
 * Only links a catalogue offers for direct reading are used. Entries that have to be bought,
 * borrowed or subscribed to are listed but cannot be opened.
 */

import { createHash } from 'node:crypto'
import { mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { parseChapterName } from '@shared/filenames'
import { remoteImageUrl } from '@shared/ids'
import { KEY_PLACE } from '@shared/opds-servers'
import type { Capability, OpdsEntry, OpdsFeed, SourceChapter, SourceManga } from '@shared/types'
import type { Media } from '../media/client'
import { HttpClient, type RequestOptions } from '../net/http'
import { sniffImage } from '../net/images'
import { RateLimiter, Semaphore } from '../net/limiter'
import { PasswordSignIn } from '../net/sign-in'
import { parseFeed, parseSearch, type Entry, type Feed } from './opds-feed'
import type { ImageData, OpenChapter, SourceAdapter, SourceContext, UrlMatch } from './types'

const MAX_FEED_PAGES = 60
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024 - 1
/** Stands in for the server in everything that is stored, so a library survives its server moving. */
const SERVER_PLACE = '{server}'

export interface OpdsOptions {
  id: string
  name: string
  /** Address of the catalogue, with `{key}` where the API key goes. */
  url: string
  key: string | null
  username: string
  password: () => Promise<string | null>
  /** What a series is called in the library, for lists that don't have a name of their own. */
  storedTitle?: (key: string) => Promise<string | null>
  /** Folder for files that can only be fetched whole. */
  files: string
  media: Media
}

/** A list together with the first page of it, which is what identifies it. */
interface LoadedFeed extends Feed {
  first: string
}

export class OpdsSource implements SourceAdapter {
  readonly id: string
  readonly type = 'opds' as const
  readonly name: string
  readonly description: string
  readonly homepage: string
  readonly attribution = null
  readonly capabilities: Capability[] = ['browse', 'search', 'metadata', 'covers', 'chapters', 'pages', 'pagination', 'downloads']
  readonly languages: string[] = []

  private readonly client: HttpClient
  private readonly slots = new Semaphore(4)
  private readonly entries = new Map<string, Entry>()
  /** Where a list starts, for the further pages of it that have been seen. */
  private readonly firstPages = new Map<string, string>()
  /** What a list was called in the one above it. */
  private readonly folders = new Map<string, string>()
  /** Picture hosts named by the catalogue's own feeds. */
  private readonly imageOrigins = new Set<string>()
  private readonly origin: string
  private serverTitle: string | null = null

  constructor(
    context: SourceContext,
    private readonly options: OpdsOptions
  ) {
    const { origin, host } = new URL(options.url)
    this.id = options.id
    this.name = options.name
    this.homepage = origin
    this.origin = origin
    this.description = `Your catalogue at ${host}.`
    const signIn = new PasswordSignIn({
      address: options.url.includes(KEY_PLACE) ? origin : options.url,
      username: options.username,
      password: options.password,
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT
    })
    this.client = new HttpClient({
      name: options.name,
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
      limiter: new RateLimiter(10, 1000),
      signIn: (request, refused) => signIn.headers(request, refused)
    })
  }

  async check(signal?: AbortSignal): Promise<void> {
    await this.load(this.root(), { signal, retries: 0 })
  }

  matchUrl(): UrlMatch | null {
    return null
  }

  // ─── Addresses ────────────────────────────────────────────────────────────

  private root(): string {
    return this.expand(this.options.url)
  }

  /** The form in which an address is stored and shown: without the server's name or its key. */
  private shorten(address: string): string {
    const { key } = this.options
    const own = address === this.origin || address.startsWith(`${this.origin}/`) ? SERVER_PLACE + address.slice(this.origin.length) : address
    return key ? own.replaceAll(encodeURIComponent(key), KEY_PLACE) : own
  }

  private expand(address: string): string {
    const { key } = this.options
    if (address.includes(KEY_PLACE) && !key) {
      throw new AppError('unauthorised', `${this.name} needs its API key again. Choose Edit in Sources to enter it.`)
    }
    const full = address.startsWith(SERVER_PLACE) ? this.origin + address.slice(SERVER_PLACE.length) : address
    return key ? full.replaceAll(KEY_PLACE, () => encodeURIComponent(key)) : full
  }

  /** Identifies a whole list, or one publication inside it. */
  static key(feedUrl: string, entryId: string | null): string {
    const address = feedUrl.replace(/#.*$/s, '')
    return entryId === null ? address : `${address}#${encodeURIComponent(entryId)}`
  }

  // ─── Browsing ─────────────────────────────────────────────────────────────

  async browse(address: string | null, search: string | null, signal?: AbortSignal): Promise<OpdsFeed> {
    let target = address === null ? this.root() : this.expand(address)
    if (search?.trim()) target = await this.searchUrl(target, search.trim(), signal)
    const feed = await this.load(target, { signal })
    const readable = feed.entries.filter(isReadable)
    return {
      sourceId: this.id,
      url: this.shorten(feed.first),
      title: await this.titleOf(feed, null),
      entries: feed.entries.map(
        (entry): OpdsEntry => ({
          id: entry.id,
          title: entry.title,
          summary: entry.summary,
          authors: entry.authors,
          cover: entry.cover ? remoteImageUrl(this.id, this.shorten(entry.cover)) : null,
          feed: entry.feed ? this.shorten(entry.feed) : null,
          readable: isReadable(entry),
          format: entry.stream ? 'Streamed' : (entry.file?.format ?? null),
          pageCount: entry.stream?.count ?? null
        })
      ),
      next: feed.next ? this.shorten(feed.next) : null,
      searchable: feed.search !== null,
      isSeries: readable.length > 1 && readable.length * 2 >= feed.entries.length,
      mangaId: null
    }
  }

  private async searchUrl(from: string, text: string, signal?: AbortSignal): Promise<string> {
    let { search } = await this.load(from, { signal })
    search ??= (await this.load(this.root(), { signal })).search
    if (!search) throw new AppError('invalid', `${this.name} does not offer a search.`)
    let template: string | null = search.url
    if (search.description) {
      const reply = await this.request(() => this.client.text(search.url, { signal }))
      template = parseSearch(reply.text, reply.url)
      if (!template) throw new AppError('invalid', `${this.name} describes its search in a way Kuro can't use.`)
    }
    return template.replace(/\{searchTerms\??\}/g, () => encodeURIComponent(text)).replace(/\{[^}]*\}/g, '')
  }

  // ─── Series ───────────────────────────────────────────────────────────────

  async getManga(key: string, signal?: AbortSignal): Promise<SourceManga> {
    const { feedUrl, entryId } = splitKey(key)
    let title: string
    let description: string
    let first: Entry | undefined
    if (entryId === null) {
      const feed = await this.load(this.expand(feedUrl), { signal })
      const readable = feed.entries.filter(isReadable)
      first = readable[0]
      if (!first) throw new AppError('not-found', 'There is nothing to read in this part of the catalogue.')
      title = await this.titleOf(feed, key, first)
      description = feed.subtitle || (readable.length === 1 ? first.summary : '')
    } else {
      first = await this.findEntry(key, signal)
      title = first.title
      description = first.summary
    }
    return {
      sourceId: this.id,
      key,
      title,
      altTitles: [{ lang: 'en', title }],
      originalTitle: null,
      description,
      authors: first.authors,
      artists: [],
      year: null,
      status: 'unknown',
      demographic: null,
      contentRating: 'unknown',
      originalLanguage: null,
      availableLanguages: [],
      tags: [...new Set(first.categories)].slice(0, 12).map((name) => ({ id: name, name, group: 'genre' })),
      coverUrl: first.cover ? this.shorten(first.cover) : null,
      // What is at the address is meant for apps, not for a browser.
      url: null,
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: null,
      volumeOrder: false,
      longStrip: false
    }
  }

  /**
   * What a list is called. Calibre and others give every list the name of the whole library, so
   * the name it had in the list above is used, then the one it was stored under.
   */
  private async titleOf(feed: LoadedFeed, key: string | null, first?: Entry): Promise<string> {
    if (feed.first === this.root()) return this.name
    if (feed.title && feed.title !== this.serverTitle) {
      if (this.serverTitle !== null) return feed.title
      this.serverTitle = (await this.load(this.root()).catch(() => null))?.title ?? null
      if (feed.title !== this.serverTitle) return feed.title
    }
    const known = this.folders.get(feed.first) ?? (key === null ? null : await this.options.storedTitle?.(key))
    return known || (first && (parseChapterName(first.title).series || first.title)) || feed.title || this.name
  }

  async getChapters(key: string, _languages: string[], signal?: AbortSignal): Promise<SourceChapter[]> {
    const { feedUrl, entryId } = splitKey(key)
    if (entryId !== null) return [toChapter(key, await this.findEntry(key, signal))]
    const chapters: SourceChapter[] = []
    for await (const feed of this.pagesOf(this.expand(feedUrl), signal)) {
      for (const entry of feed.entries) if (isReadable(entry)) chapters.push(toChapter(OpdsSource.key(feedUrl, entry.id), entry))
    }
    return chapters
  }

  /** A list and everything on the pages after it. */
  private async *pagesOf(first: string, signal?: AbortSignal): AsyncGenerator<LoadedFeed> {
    const visited = new Set<string>()
    let next: string | null = first
    while (next && !visited.has(next) && visited.size < MAX_FEED_PAGES) {
      visited.add(next)
      const feed: LoadedFeed = await this.load(next, { signal, first })
      yield feed
      next = feed.next
    }
  }

  // ─── Reading ──────────────────────────────────────────────────────────────

  async openChapter(key: string): Promise<OpenChapter> {
    const entry = await this.complete(await this.findEntry(key))
    if (entry.stream) {
      const { template, count, first } = entry.stream
      return {
        pageCount: count,
        page: (index, signal) =>
          this.fetchImage(
            template.replace(/\{pageNumber\}/g, String(index + first)).replace(/\{maxWidth\}/g, '2400').replace(/\{[^}]*\}/g, ''),
            signal
          )
      }
    }
    if (!entry.file) throw new AppError('blocked', `${this.name} does not offer this for direct reading.`)
    const path = await this.fetchFile(entry.file)
    const names = await this.options.media.names(path, null)
    return {
      pageCount: names.length,
      page: async (index) => {
        const page = await this.options.media.page(path, null, index)
        return { bytes: page.bytes, contentType: page.type }
      }
    }
  }

  /** New entries push the older ones on to later pages, so all of them may have to be looked at. */
  private async findEntry(key: string, signal?: AbortSignal): Promise<Entry> {
    const known = this.entries.get(key)
    if (known) return known
    const { feedUrl, entryId } = splitKey(key)
    for await (const feed of this.pagesOf(this.expand(feedUrl), signal)) {
      const entry = feed.entries.find((candidate) => candidate.id === entryId)
      if (entry) return entry
    }
    throw new AppError('not-found', `${this.name} has moved or removed this. Update the chapter list and try again.`)
  }

  /** Looks up how to read an entry that was only listed in brief. */
  private async complete(entry: Entry): Promise<Entry> {
    if (entry.stream || entry.file || !entry.details) return entry
    const feed = await this.load(entry.details)
    return feed.entries.find((candidate) => candidate.stream || candidate.file) ?? entry
  }

  private async fetchFile(file: { url: string; format: string }): Promise<string> {
    const name = createHash('sha1').update(this.shorten(file.url)).digest('hex')
    const path = join(this.options.files, `${this.id}-${name}.${file.format.toLowerCase()}`)
    if (await stat(path).then((info) => info.size > 0, () => false)) return path
    await mkdir(this.options.files, { recursive: true })
    await this.slots.run(() => this.request(() => this.client.save(file.url, `${path}.part`, { maxBytes: MAX_FILE_BYTES })))
    await rename(`${path}.part`, path)
    return path
  }

  getImage(address: string, _size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData> {
    return this.fetchImage(this.expand(address), signal)
  }

  ownsImage(address: string): boolean {
    if (address.startsWith(`${SERVER_PLACE}/`)) return true
    const url = URL.parse(address)
    return url !== null && (url.origin === this.origin || this.imageOrigins.has(url.origin))
  }

  private async fetchImage(url: string, signal?: AbortSignal): Promise<ImageData> {
    const { bytes, contentType } = await this.slots.run(() => this.request(() => this.client.bytes(url, { signal })))
    return { bytes, contentType: sniffImage(bytes) ?? contentType }
  }

  // ─── Feeds ────────────────────────────────────────────────────────────────

  private async request<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      const { username, key } = this.options
      if (error instanceof AppError && error.code === 'unauthorised' && !username) {
        throw new AppError('unauthorised', key ? `${this.name} did not accept the API key.` : `${this.name} asks for a username and password. Choose Edit in Sources to enter them.`)
      }
      throw error
    }
  }

  /** `first` is the page the list starts with, when that is already known. */
  private async load(url: string, options: Pick<RequestOptions, 'signal' | 'retries'> & { first?: string } = {}): Promise<LoadedFeed> {
    if (!/^https?:$/.test(new URL(url).protocol)) throw new AppError('invalid', 'That catalogue address is not valid.')
    const { signal, retries } = options
    const headers = { Accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1' }
    const reply = await this.request(() => this.client.text(url, { signal, retries, headers }))
    const parsed = parseFeed(reply.text, reply.url)
    if (!parsed) {
      throw new AppError(
        'invalid',
        /^\s*\{/.test(reply.text)
          ? 'That address is an OPDS 2 catalogue. Use the OPDS 1.2 address of your server instead.'
          : 'That address is not an OPDS catalogue. Check that it is the full catalogue address.'
      )
    }
    const feed: LoadedFeed = { ...parsed, first: options.first ?? this.firstPages.get(url) ?? url }
    if (feed.first === this.root()) this.serverTitle = feed.title
    if (feed.next) this.firstPages.set(feed.next, feed.first)
    const list = this.shorten(feed.first)
    for (const entry of feed.entries) {
      if (entry.cover) this.imageOrigins.add(new URL(entry.cover).origin)
      if (entry.feed) this.folders.set(entry.feed, entry.title)
      this.entries.set(OpdsSource.key(list, entry.id), entry)
    }
    // Large catalogues should not pile up in memory for the whole session.
    for (const memory of [this.entries, this.firstPages, this.folders]) {
      while (memory.size > 5000) memory.delete(memory.keys().next().value!)
    }
    return feed
  }
}

const isReadable = (entry: Entry): boolean => entry.stream !== null || entry.file !== null || (entry.details !== null && entry.feed === null)

function toChapter(key: string, entry: Entry): SourceChapter {
  const name = parseChapterName(entry.title)
  const named = name.number !== null || name.volume !== null
  return {
    key,
    number: name.number,
    volume: name.volume,
    title: named ? name.title : entry.title,
    language: entry.language ?? 'und',
    groups: [],
    pageCount: entry.stream?.count ?? null,
    externalUrl: null,
    uploadedAt: entry.updatedAt
  }
}

function splitKey(key: string): { feedUrl: string; entryId: string | null } {
  const hash = key.indexOf('#')
  return hash < 0
    ? { feedUrl: key, entryId: null }
    : { feedUrl: key.slice(0, hash), entryId: decodeURIComponent(key.slice(hash + 1)) }
}
