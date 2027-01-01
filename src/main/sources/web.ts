/**
 * A website someone has added themselves. What is known about it comes from its source file; see
 * web/format.ts for what such a file can say. Everything here only ever reads what the website
 * shows to any visitor.
 */

import { ratingOf } from '@shared/content-filter'
import { AppError } from '@shared/errors'
import { languageName } from '@shared/format'
import { makeId } from '@shared/ids'
import type { Capability, DiscoverQuery, SourceChapter, SourceManga } from '@shared/types'
import type { Media } from '../media/client'
import { Semaphore } from '../net/limiter'
import { addressKey, AddressPattern, fillSeries, hostKey, idOf, isSameSite, seriesOfChapter, tidyAddress } from '../web/address'
import { bundlePages } from '../web/bundles'
import type { Web } from '../web/client'
import type { ListEntry, ListResult, PagesResult } from '../web/engine'
import { inReadingOrder, type ChapterEntry } from '../web/finders'
import { chapterShape, type FixedTitle, type ListPlaces, type SourceFile } from '../web/format'
import { settleNumbers, type Listed } from '../web/order'
import { Visitor } from '../web/visitor'
import { searchCollection } from './collection'
import type { ImageData, MangaPage, OpenChapter, SourceAdapter, SourceContext, UrlMatch } from './types'

/** Lists change, but not between looking at a series and at its chapters. */
const LIST_AGE = 20_000
/** The pages of a chapter hardly ever do. */
const PAGE_AGE = 30 * 60_000
const PLAN_AGE = 60 * 60_000
const MAX_LIST_PAGES = 40
const MAX_WEB_PAGES = 400
const MAX_PICTURES_JOINED = 12
/** What was found while turning the pages of a long chapter is written down this often. */
const PAGES_PER_NOTE = 20
/** Enough to see that a source works without asking for all it has. */
const GLANCE = { listPages: 8, webPages: 5 }

/** Keeps something for later sessions. It may be gone when it is needed. */
export interface Memory {
  read(name: string): Promise<unknown>
  write(name: string, value: unknown): Promise<void>
}

export interface WebSourceOptions {
  id: string
  name: string
  file: SourceFile
  web: Web
  media: Pick<Media, 'join'>
  memory: Memory
  visitor?: Visitor
  /** Has been to the website a moment ago, so not everything has to be asked for again. */
  before?: Visitor
  /** Only the start of long lists and chapters is read, to see whether they can be. */
  glance?: boolean
}

/** A chapter together with what it takes to open it. */
interface Planned {
  chapter: SourceChapter
  /** The web pages that hold one page each, or null when the chapter is a web page itself. */
  pages: string[] | null
  /** Where the chapter begins, when its other pages have to be found by turning them. */
  start: string | null
}

interface Plan {
  chapters: Planned[]
  at: number
}

interface KnownList {
  pages: ListResult[]
  at: number
  /** One page is read at a time, because each leaves out what was on those before it. */
  turn: Semaphore
}

/** The pages found by turning them, one after the other. */
interface Walk {
  pages: string[]
  /** The next chapter has begun, so there won't be any more. */
  ended: boolean
}

export class WebSource implements SourceAdapter {
  readonly id: string
  readonly type = 'web' as const
  readonly name: string
  readonly description: string
  readonly homepage: string
  readonly attribution: string | null
  readonly capabilities: Capability[]
  readonly languages: string[]
  readonly file: SourceFile

  /** There was more than a glance could take in. */
  isCut = false

  private readonly visitor: Visitor
  private readonly web: Web
  private readonly seriesPattern: AddressPattern | null
  private readonly chapterPattern: AddressPattern | null
  /** Picture hosts named by the website's own pages. */
  private readonly imageOrigins = new Set<string>()
  private readonly plans = new Map<string, Promise<Plan>>()
  private readonly lists = new Map<string, KnownList>()

  constructor(
    private readonly context: SourceContext,
    private readonly options: WebSourceOptions
  ) {
    const { file } = options
    const host = hostKey(new URL(file.site))
    this.id = options.id
    this.name = options.name
    this.file = file
    this.web = options.web
    this.homepage = file.site
    this.description = file.description ?? `${file.titles?.length === 1 ? 'One comic' : 'Comics'}${file.language ? ` in ${languageName(file.language)}` : ''} from ${host}.`
    this.attribution = file.credit ?? null
    this.languages = file.language ? [file.language.toLowerCase()] : []
    this.seriesPattern = file.series?.address ? new AddressPattern(file.series.address, file.site) : null
    const shape = chapterShape(file)
    this.chapterPattern = shape ? new AddressPattern(shape, file.site) : null
    this.capabilities = [
      ...(file.browse || file.titles ? (['browse'] as const) : []),
      ...(file.search || file.titles || isComplete(file.browse) ? (['search'] as const) : []),
      'metadata',
      'covers',
      'chapters',
      'pages',
      'url',
      'downloads'
    ]
    this.visitor =
      options.visitor ??
      new Visitor({
        name: options.name,
        site: file.site,
        fetch: context.fetch,
        timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
        requestsPerSecond: file.requestsPerSecond
      })
    if (options.before) this.visitor.learnFrom(options.before)
    for (const title of file.titles ?? []) this.remember(title.cover ?? null)
  }

  /** Set when there is only one series to open. */
  get onlySeries(): string | null {
    const { titles } = this.file
    return titles?.length === 1 ? makeId(this.id, this.shorten(titles[0]!.address)) : null
  }

  /** Shown at the end of a chapter. */
  credit(): string {
    return this.attribution ?? `Read on ${hostKey(new URL(this.file.site))}`
  }

  async check(signal?: AbortSignal): Promise<void> {
    const { browse, titles, site } = this.file
    const address = browse ? this.fill(browse, '', 0) : (titles?.[0]?.address ?? site)
    await this.visitor.page(address, 0, signal)
  }

  // ─── Addresses ────────────────────────────────────────────────────────────

  /** What identifies a page of this website: its address without the website, which may move one day. */
  private shorten(address: string): string {
    const url = new URL(address)
    return hostKey(url) === hostKey(new URL(this.file.site)) ? url.pathname + url.search : address
  }

  private expand(key: string): string {
    const address = tidyAddress(key, this.file.site)
    if (!address || !(isSameSite(address, this.file.site) || this.seriesPattern?.match(address) || this.chapterPattern?.match(address))) {
      throw new AppError('not-found', `That does not belong to ${this.name}.`)
    }
    return address
  }

  private titleFor(key: string): FixedTitle | undefined {
    return this.file.titles?.find((title) => addressKey(title.address) === addressKey(this.expand(key)))
  }

  matchUrl(url: URL): UrlMatch | null {
    const address = tidyAddress(url.href)
    if (!address) return null
    const { titles = [], chapters, pages } = this.file
    const fixed = titles.find((title) => addressKey(title.address) === addressKey(address))
    if (fixed) return { kind: 'manga', key: this.shorten(fixed.address) }
    const series = this.seriesPattern?.match(address)
    const chapter = this.chapterPattern?.match(address)
    // A website about a single comic has nothing else to offer.
    if (titles.length === 1) {
      return chapter || hostKey(url) === hostKey(new URL(this.file.site)) ? { kind: 'manga', key: this.shorten(titles[0]!.address), loose: !chapter } : null
    }
    if (series && !(chapter && this.chapterPattern!.exactness > this.seriesPattern!.exactness)) return { kind: 'manga', key: this.shorten(series) }
    const isWhole = !chapters?.together && !chapters?.starts && !pages?.continues
    return chapter && isWhole ? { kind: 'chapter', key: this.shorten(chapter) } : null
  }

  async mangaOfChapter(chapterKey: string, signal?: AbortSignal): Promise<string> {
    const { chapters, series, site } = this.file
    const address = this.expand(chapterKey)
    const known = chapters?.address && series?.address ? seriesOfChapter(address, chapters.address, series.address, site) : null
    const parent = known ?? (await this.web.parent(await this.visitor.page(address, PAGE_AGE, signal), this.file, address))
    if (!parent) throw new AppError('invalid', `Kuro can’t tell which series that chapter of ${this.name} belongs to. Paste the address of the series instead.`)
    return this.shorten(parent)
  }

  // ─── Lists ────────────────────────────────────────────────────────────────

  async search(query: DiscoverQuery, signal?: AbortSignal): Promise<MangaPage> {
    const { titles, browse } = this.file
    if (titles) return searchCollection(titles.map((title) => this.describeFixed(title)), query)
    const text = query.text?.trim() ?? ''
    const index = Math.floor(query.offset / query.limit)
    if (text && !this.file.search && isComplete(browse)) {
      // Everything is on one page, so looking through it is all the searching there is.
      const { entries } = await this.listPage(browse, '', 0, signal)
      return searchCollection(entries.map((entry) => this.describeEntry(entry)), query)
    }
    const places = text ? this.file.search : browse
    if (!places) return { items: [], total: 0 }
    const { entries, next } = await this.listPage(places, text, index, signal)
    return {
      items: entries.map((entry) => this.describeEntry(entry)),
      // Websites hardly ever say how many there are, only whether there are more.
      total: next ? query.offset + query.limit + 1 : query.offset + Math.min(entries.length, query.limit)
    }
  }

  private fill(places: ListPlaces, text: string, index: number): string {
    const address = places.url.replaceAll('{query}', () => encodeURIComponent(text)).replaceAll('{page}', String((places.firstPage ?? 1) + index))
    return new URL(address, this.file.site).href
  }

  /** One page of a list. Titles that were on an earlier one are left out, and a page with no others is the end. */
  private async listPage(places: ListPlaces, text: string, index: number, signal?: AbortSignal): Promise<ListResult> {
    const name = `${places.url}\n${text}`
    let list = this.lists.get(name)
    if (!list || Date.now() - list.at > 10 * 60_000 || (index === 0 && Date.now() - list.at > LIST_AGE)) {
      list = { pages: [], at: Date.now(), turn: new Semaphore(1) }
      this.lists.set(name, list)
      while (this.lists.size > 20) this.lists.delete(this.lists.keys().next().value!)
    }
    const { pages, turn } = list
    const numbered = places.url.includes('{page}')
    return turn.run(async () => {
      while (pages.length <= index) {
        const position = pages.length
        const before = pages.at(-1)
        if (before && !before.next) return { entries: [], next: null }
        const address = position === 0 || numbered ? this.fill(places, text, position) : before!.next!
        const page = await this.fetchList(places, address, position, signal)
        const seen = new Set(pages.flatMap(({ entries }) => entries.map((entry) => entry.address)))
        const entries = page.entries.filter((entry) => !seen.has(entry.address))
        for (const entry of entries) this.remember(entry.cover)
        pages.push({ entries, next: entries.length === 0 ? null : numbered ? address : page.next })
      }
      return pages[index]!
    })
  }

  private async fetchList(places: ListPlaces, address: string, position: number, signal?: AbortSignal): Promise<ListResult> {
    try {
      return await this.web.list(await this.visitor.page(address, LIST_AGE, signal), this.file, places)
    } catch (error) {
      // Asking for a page after the last one is an error on some websites.
      if (position > 0 && error instanceof AppError && error.code === 'not-found') return { entries: [], next: null }
      throw error
    }
  }

  // ─── Series ───────────────────────────────────────────────────────────────

  private blank(key: string, title: string): SourceManga {
    return {
      sourceId: this.id,
      key,
      title,
      altTitles: [{ lang: this.languages[0] ?? 'en', title }],
      originalTitle: null,
      description: '',
      authors: [],
      artists: [],
      year: null,
      status: 'unknown',
      demographic: null,
      contentRating: ratingOf([], this.file.rating ?? null),
      originalLanguage: this.file.originalLanguage?.toLowerCase() ?? null,
      availableLanguages: this.languages,
      tags: [],
      coverUrl: null,
      url: this.expand(key),
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: null,
      volumeOrder: false,
      longStrip: this.file.longStrip ?? false
    }
  }

  private describeEntry({ address, title, cover }: ListEntry): SourceManga {
    return { ...this.blank(this.shorten(address), title), coverUrl: cover }
  }

  private describeFixed({ address, title, cover, description, authors }: FixedTitle): SourceManga {
    return { ...this.blank(this.shorten(address), title), coverUrl: cover ?? null, description: description ?? '', authors: authors ?? [] }
  }

  async getManga(key: string, signal?: AbortSignal): Promise<SourceManga> {
    const fixed = this.titleFor(key)
    if (fixed) return this.describeFixed(fixed)
    const address = this.expand(key)
    const facts = await this.web.series(await this.visitor.page(address, LIST_AGE, signal), this.file)
    if (!facts.title) throw new AppError('not-found', `${this.name} has no series at that address.`)
    this.remember(facts.cover)
    const language = this.languages[0] ?? 'en'
    return {
      ...this.blank(key, facts.title),
      altTitles: [facts.title, ...facts.otherTitles].map((title) => ({ lang: language, title })),
      description: facts.description.slice(0, 6000),
      authors: facts.authors,
      artists: facts.artists,
      year: facts.year,
      status: facts.status,
      contentRating: facts.adult ? 'pornographic' : ratingOf(facts.tags, this.file.rating ?? null),
      originalLanguage: facts.originalLanguage,
      longStrip: facts.longStrip,
      tags: [...new Set(facts.tags)].map((name) => ({ id: name.toLowerCase(), name, group: 'genre' })),
      coverUrl: facts.cover,
      url: facts.page ?? address
    }
  }

  // ─── Chapters ─────────────────────────────────────────────────────────────

  async getChapters(key: string, _languages: string[], signal?: AbortSignal): Promise<SourceChapter[]> {
    const plan = this.plan(key, signal)
    this.plans.set(key, plan)
    plan.catch(() => {
      if (this.plans.get(key) === plan) this.plans.delete(key)
    })
    while (this.plans.size > 40) this.plans.delete(this.plans.keys().next().value!)
    return (await plan).chapters.map(({ chapter }) => chapter)
  }

  /** Reads the whole list of chapters, however many pages it has. */
  private async plan(key: string, signal?: AbortSignal): Promise<Plan> {
    const { file } = this
    const places = file.chapters ?? {}
    const address = this.expand(key)
    const title = this.titleFor(key)?.title ?? ''
    const found = new Map<string, ChapterEntry>()
    const starts = new Map<string, string>()
    const visited = new Set<string>()
    let next: string | null = places.url ? new URL(fillSeries(places.url, address), file.site).href : address
    while (next && !visited.has(next) && visited.size < MAX_LIST_PAGES) {
      if (this.options.glance && visited.size >= GLANCE.listPages) {
        this.isCut = true
        break
      }
      visited.add(next)
      const result = await this.web.chapters(await this.visitor.page(next, LIST_AGE, signal), file, { address, title })
      const before = found.size
      for (const chapter of result.chapters) if (!found.has(chapter.address)) found.set(chapter.address, chapter)
      for (const start of result.starts) starts.set(start.address, start.name)
      if (found.size === before) break
      next = result.next
    }
    const listed = inReadingOrder([...found.values()], places.order)
    const at = Date.now()

    if (places.together || places.starts) {
      const marks = [...starts].map(([startAddress, name]) => ({ address: startAddress, name }))
      const chapters = settleNumbers(bundlePages(listed, places, marks, file.site)).map((bundle): Planned => ({
        chapter: { ...this.toChapter(`${key}#${bundle.id}`, bundle), pageCount: bundle.pages.length },
        pages: bundle.pages,
        start: null
      }))
      return { chapters, at }
    }
    const entries = settleNumbers(listed)
    if (file.pages?.continues) {
      const chapters = entries.map((entry): Planned => ({ chapter: this.toChapter(`${key}#${this.shorten(entry.address)}`, entry), pages: null, start: entry.address }))
      const begins = new Set(entries.map((entry) => addressKey(entry.address)))
      for (const planned of chapters) {
        // Only a chapter that was opened while it was still running can have more pages by now.
        const known = await this.walked(planned.chapter.key)
        if (known) planned.chapter.pageCount = (known.ended ? known : await this.walk(planned, begins, signal)).pages.length
      }
      return { chapters, at }
    }
    return { chapters: entries.map((entry) => ({ chapter: this.toChapter(this.shorten(entry.address), entry), pages: null, start: null })), at }
  }

  private toChapter(key: string, { number, volume, title, at }: Listed & { at: number | null }): SourceChapter {
    return { key, number, volume, title, language: this.languages[0] ?? 'und', groups: [], pageCount: null, externalUrl: null, uploadedAt: at }
  }

  grows(chapterKey: string): boolean {
    return chapterKey.includes('#')
  }

  // ─── Pages ────────────────────────────────────────────────────────────────

  async openChapter(key: string): Promise<OpenChapter> {
    if (key.includes('#')) return this.openBundle(key)
    const { file } = this
    const address = this.expand(key)
    const holder = file.pages?.url ? new URL(file.pages.url.replaceAll('{chapter}', () => address.replace(/\/$/, '')).replaceAll('{id}', () => idOf(address)), file.site).href : address
    const first = await this.read(holder, address)
    const parts = await this.allParts(first, address)
    // One picture to a web page.
    if (parts.length > 1 && first.pictures.length <= 2) return this.pageByPage(parts, false)

    const pages = first.pictures.map((picture) => ({ picture, from: holder }))
    const visited = new Set([addressKey(holder)])
    const queue = parts.filter((part) => addressKey(part) !== addressKey(holder))
    let next = queue.shift() ?? first.next
    while (next && !visited.has(addressKey(next)) && visited.size < MAX_WEB_PAGES) {
      visited.add(addressKey(next))
      const from: string = next
      const more = await this.read(from, address)
      const known = new Set(pages.map(({ picture }) => picture))
      pages.push(...more.pictures.filter((picture) => !known.has(picture)).map((picture) => ({ picture, from })))
      next = queue.shift() ?? (parts.length > 1 ? null : more.next)
    }
    if (pages.length === 0) {
      throw new AppError('not-found', `Kuro found no pages there. The chapter may not be out yet, or ${this.name} may only show it in a browser.`)
    }
    return { pageCount: pages.length, page: (index, signal) => this.picture(pages[index]?.picture, pages[index]?.from ?? holder, signal) }
  }

  private async read(webPage: string, chapter: string, signal?: AbortSignal, maxAge = PAGE_AGE): Promise<PagesResult> {
    return this.web.pages(await this.visitor.page(webPage, maxAge, signal), this.file, chapter)
  }

  /** Rows of numbers often stop after the first few, so the last web page is asked whether there are more. */
  private async allParts(first: PagesResult, chapter: string): Promise<string[]> {
    let { parts, complete } = first
    while (parts.length > 1 && !complete && parts.length < MAX_WEB_PAGES) {
      const end = await this.read(parts.at(-1)!, chapter)
      if (end.parts.length <= parts.length) break
      ;({ parts, complete } = end)
    }
    return parts
  }

  private async openBundle(key: string): Promise<OpenChapter> {
    const series = key.slice(0, key.indexOf('#'))
    let plan = await this.plans.get(series)?.catch(() => undefined)
    if (!plan || Date.now() - plan.at > PLAN_AGE || !plan.chapters.some(({ chapter }) => chapter.key === key)) {
      await this.getChapters(series, [])
      plan = await this.plans.get(series)
    }
    const planned = plan?.chapters.find(({ chapter }) => chapter.key === key)
    if (!planned) throw new AppError('not-found', `${this.name} no longer lists that chapter.`)
    if (planned.pages) return this.pageByPage(planned.pages, true)
    const begins = new Set(plan!.chapters.flatMap(({ start }) => (start ? [addressKey(start)] : [])))
    const known = await this.walked(key)
    return this.pageByPage((known?.ended ? known : await this.walk(planned, begins)).pages, true)
  }

  /** Chapters whose pages are web pages of their own, each fetched when it is about to be read. */
  private pageByPage(addresses: string[], whole: boolean): OpenChapter {
    return {
      pageCount: addresses.length,
      page: async (index, signal) => {
        const address = addresses[index]
        if (!address) throw new AppError('not-found', 'That page does not exist.')
        const { pictures } = await this.read(address, address, signal)
        if (!whole || pictures.length <= 1) return this.picture(pictures[0], address, signal)
        // Some comics cut a page into several pictures.
        const parts = await Promise.all(pictures.slice(0, MAX_PICTURES_JOINED).map((picture) => this.picture(picture, address, signal)))
        const joined = await this.options.media.join(parts.map(({ bytes }) => bytes))
        return { bytes: joined.bytes, contentType: joined.type }
      }
    }
  }

  private walkName(key: string): string {
    return `web-pages/${this.id}/${key}`
  }

  private async walked(key: string): Promise<Walk | null> {
    const known = (await this.options.memory.read(this.walkName(key))) as Walk | null
    return known && Array.isArray(known.pages) && known.pages.length > 0 ? known : null
  }

  /** Turns the pages of a chapter until the next one begins, continuing where that was left off. */
  private async walk({ chapter, start }: Planned, begins: Set<string>, signal?: AbortSignal): Promise<Walk> {
    const known = await this.walked(chapter.key)
    const pages = known?.pages ?? [start!]
    const visited = new Set(pages.map(addressKey))
    let current = pages.at(-1)!
    let ended = false
    let age = known ? 0 : PAGE_AGE
    for (;;) {
      const { next } = await this.read(current, current, signal, age)
      age = PAGE_AGE
      if (!next || visited.has(addressKey(next)) || !isSameSite(next, this.file.site)) break
      if (begins.has(addressKey(next))) {
        ended = true
        break
      }
      if (pages.length >= (this.options.glance ? GLANCE.webPages : MAX_WEB_PAGES)) break
      visited.add(addressKey(next))
      pages.push(next)
      current = next
      this.context.finding?.(makeId(this.id, chapter.key), pages.length)
      if (pages.length % PAGES_PER_NOTE === 0) await this.options.memory.write(this.walkName(chapter.key), { pages, ended })
    }
    const walk = { pages, ended }
    await this.options.memory.write(this.walkName(chapter.key), walk)
    return walk
  }

  // ─── Pictures ─────────────────────────────────────────────────────────────

  /** Lets pictures through that are only shown for choosing between them. */
  trust(pictures: string[]): void {
    for (const picture of pictures) this.remember(picture)
  }

  private remember(picture: string | null): void {
    const origin = picture && URL.parse(picture)?.origin
    if (origin) this.imageOrigins.add(origin)
  }

  private picture(address: string | undefined, from: string, signal?: AbortSignal): Promise<ImageData> {
    if (!address) throw new AppError('not-found', 'Kuro found no picture on that page.')
    return this.visitor.picture(address, from, signal)
  }

  getImage(address: string, _size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData> {
    return this.visitor.picture(address, this.file.site, signal)
  }

  ownsImage(address: string): boolean {
    const url = URL.parse(address)
    return url !== null && /^https?:$/.test(url.protocol) && (this.imageOrigins.has(url.origin) || isSameSite(address, this.file.site))
  }
}

/** Whether a list has everything on a single page, so that Kuro can search it without the website's help. */
const isComplete = (places: ListPlaces | undefined): places is ListPlaces => places !== undefined && !places.url.includes('{page}') && !places.next
