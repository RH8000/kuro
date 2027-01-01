/**
 * MangaDex, through its public API (https://api.mangadex.org/docs/).
 *
 * The API's rules that shape this file: at most five requests a second, forty page-server lookups
 * a minute, an honest User-Agent, no hotlinking (images are fetched here, never by the window),
 * a delivery report for every image that comes from a volunteer server, and credit for both
 * MangaDex and the scanlation groups.
 *
 * MangaDex links to many chapters on their publishers' websites. The ones on MANGA MILLION it
 * doesn't know, so those are added here.
 */

import { createHash } from 'node:crypto'
import { HTTP_USER_AGENT } from '@shared/app-info'
import { allowedRatings, isHiddenTag } from '@shared/content-filter'
import { AppError, isAbort } from '@shared/errors'
import { MANGADEX_SOURCE } from '@shared/ids'
import { publisherOf } from '@shared/publishers'
import type { ImageQuality } from '@shared/settings'
import { beginnings, chooseTitle, isFamous, originalTitleOf, plainTitle, wholeTitle } from '@shared/titles'
import type {
  Capability,
  ContentRating,
  Demographic,
  DiscoverQuery,
  HiddenTitles,
  LocalizedTitle,
  MangaStatus,
  SourceChapter,
  SourceManga,
  Tag,
  TagGroup
} from '@shared/types'
import { HttpClient, type BytesResponse } from '../net/http'
import { RateLimiter, Semaphore } from '../net/limiter'
import { findSeries, MILLION_LANGUAGE, MILLION_SERIES, millionChapters, seriesAt } from './mangamillion'
import type { ImageData, MangaPage, OpenChapter, ProviderShelf, SourceAdapter, SourceContext, UrlMatch } from './types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UPLOADS = 'https://uploads.mangadex.org'
/** The group that MangaDex lists the chapters on MANGA Plus under. */
const MANGA_PLUS_GROUP = '4f1de6a2-f0c5-4ac5-bce5-02c7dbb67deb'
const FEED_PAGE = 500
/** The documentation guarantees fifteen minutes; refresh a little earlier. */
const SERVER_LIFETIME = 12 * 60_000
const DAY = 86_400_000
/** How many of the most followed series with a text in a title are asked for. */
const KNOWN_PAGE = 30
/** Drawn or coloured by fans. MangaDex likes to list the name of the original as another title of these. */
const FAN_MADE = new Set(['Doujinshi', 'Fan Colored'])

const ORDER: Record<DiscoverQuery['sort'], [field: string, direction: string]> = {
  relevance: ['relevance', 'desc'],
  popular: ['followedCount', 'desc'],
  rating: ['rating', 'desc'],
  latest: ['latestUploadedChapter', 'desc'],
  newest: ['createdAt', 'desc'],
  title: ['title', 'asc'],
  year: ['year', 'desc']
}

type Localized = Record<string, string>

interface Entity<A = Record<string, unknown>> {
  id: string
  type: string
  attributes?: A
  relationships?: Entity[]
}

interface MangaAttributes {
  title: Localized
  altTitles: Localized[]
  description: Localized | []
  links: Record<string, string> | null
  originalLanguage: string
  publicationDemographic: Demographic | null
  status: MangaStatus
  year: number | null
  contentRating: ContentRating
  chapterNumbersResetOnNewVolume: boolean
  availableTranslatedLanguages: (string | null)[]
  latestUploadedChapter: string | null
  createdAt?: string
  tags: Entity<{ name: Localized; group: TagGroup }>[]
}

interface ChapterAttributes {
  title: string | null
  volume: string | null
  chapter: string | null
  pages: number
  translatedLanguage: string
  externalUrl: string | null
  isUnavailable?: boolean
  publishAt: string
  readableAt: string
}

interface ListResponse<A> {
  data: Entity<A>[]
  total: number
}

interface ServerResponse {
  baseUrl: string
  chapter: { hash: string; data: string[]; dataSaver: string[] }
}

export interface MangaDexOptions {
  api?: string
  reportUrl?: string
  /** MangaDex allows five. One less leaves room for clocks that disagree. */
  requestsPerSecond?: number
}

export class MangaDexSource implements SourceAdapter {
  readonly id = MANGADEX_SOURCE
  readonly type = 'mangadex' as const
  readonly name = 'MangaDex'
  readonly description = 'Community library of translated manga, hosted by scanlation groups and readers.'
  readonly homepage = 'https://mangadex.org'
  readonly attribution = 'Titles, covers and chapters are provided by MangaDex and its scanlation groups.'
  readonly capabilities: Capability[] = [
    'search',
    'metadata',
    'covers',
    'chapters',
    'pages',
    'languages',
    'latest',
    'popular',
    'tags',
    'pagination',
    'url',
    'downloads',
    'official'
  ]
  readonly languages = [
    'en', 'ja', 'es', 'es-la', 'fr', 'de', 'it', 'pt', 'pt-br', 'ru', 'uk', 'pl', 'tr', 'ar', 'id', 'vi', 'th',
    'tl', 'ko', 'zh', 'zh-hk', 'nl', 'cs', 'hu', 'ro', 'bg', 'sv', 'da', 'no', 'fi', 'el', 'he', 'fa', 'hi', 'bn',
    'ms', 'my', 'mn', 'ca', 'hr', 'sr', 'sk', 'sl', 'lt', 'et', 'ka', 'kk', 'la'
  ]

  private readonly api: string
  private readonly reportUrl: string
  private readonly client: HttpClient
  private readonly files: HttpClient
  private readonly serverLimiter = new RateLimiter(38, 60_000)
  private readonly imageSlots = new Semaphore(8)
  private tagList: Promise<Tag[]> | null = null
  private lastKnown: { name: string; at: number; page: Promise<MangaPage> } | null = null

  constructor(
    private readonly context: SourceContext,
    options: MangaDexOptions = {}
  ) {
    this.api = options.api ?? 'https://api.mangadex.org'
    this.reportUrl = options.reportUrl ?? 'https://api.mangadex.network/report'
    const shared = {
      name: 'MangaDex',
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000
    }
    // Spread starts across the second. Two batches sent a second apart can arrive together
    // when the first batch has to establish a connection.
    const rate = options.requestsPerSecond ?? 4
    this.client = new HttpClient({ ...shared, limiter: new RateLimiter(rate, 1000, undefined, Math.floor(1000 / rate)) })
    this.files = new HttpClient(shared)
  }

  async check(signal?: AbortSignal): Promise<void> {
    await this.client.text(`${this.api}/ping`, { signal, retries: 0 })
  }

  matchUrl(url: URL): UrlMatch | null {
    const series = seriesAt(url)
    if (series) return { kind: 'manga', key: series }
    if (!/^(?:www\.)?mangadex\.org$/i.test(url.hostname)) return null
    const [section, key] = url.pathname.split('/').filter(Boolean)
    if (!section || !key) return null
    if (section === 'title' || section === 'manga') {
      if (UUID.test(key)) return { kind: 'manga', key: key.toLowerCase() }
      // Addresses from before 2021 used plain numbers; getManga translates them.
      if (/^\d+$/.test(key)) return { kind: 'manga', key: `legacy-${key}` }
    }
    if (section === 'chapter' && UUID.test(key)) return { kind: 'chapter', key: key.toLowerCase() }
    return null
  }

  async getManga(key: string, signal?: AbortSignal): Promise<SourceManga> {
    const id = key.startsWith('legacy-') ? await this.fromLegacyId(key.slice(7), signal) : key
    if (!UUID.test(id)) throw new AppError('invalid', 'That is not a MangaDex title.')
    const { data } = await this.client.json<{ data: Entity<MangaAttributes> }>(
      this.url(`/manga/${id}`, { 'includes[]': ['cover_art', 'author', 'artist'] }),
      { signal }
    )
    const [manga] = await this.rate([this.toManga(data)], signal)
    return manga!
  }

  private async fromLegacyId(id: string, signal?: AbortSignal): Promise<string> {
    const reply = await this.client.json<{ data: Entity<{ newId: string }>[] }>(`${this.api}/legacy/mapping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'manga', ids: [Number(id)] }),
      signal
    })
    const mapped = reply.data[0]?.attributes?.newId
    if (!mapped) throw new AppError('not-found', 'MangaDex no longer has that title.')
    return mapped
  }

  async mangaOfChapter(chapterKey: string, signal?: AbortSignal): Promise<string> {
    const { data } = await this.client.json<{ data: Entity<ChapterAttributes> }>(`${this.api}/chapter/${chapterKey}`, { signal })
    const manga = data.relationships?.find((entity) => entity.type === 'manga')
    if (!manga) throw new AppError('not-found', 'That chapter is not attached to a title.')
    return manga.id
  }

  async getChapters(key: string, languages: string[], signal?: AbortSignal): Promise<SourceChapter[]> {
    const blocked = new Set(this.context.settings().sources.blockedGroups.map((group) => group.trim().toLowerCase()))
    // These come first, because of two websites with the same chapter the earlier one is opened: this one has more of them.
    const chapters = languages.length === 0 || languages.includes(MILLION_LANGUAGE)
      ? millionChapters(key).filter(({ groups }) => !groups.some((name) => blocked.has(name.toLowerCase())))
      : []
    for (let offset = 0; offset < 10_000; offset += FEED_PAGE) {
      const page = await this.client.json<ListResponse<ChapterAttributes>>(
        this.url(`/manga/${key}/feed`, {
          limit: String(Math.min(FEED_PAGE, 10_000 - offset)),
          offset: String(offset),
          'translatedLanguage[]': languages,
          'contentRating[]': this.ratings(),
          'includes[]': ['scanlation_group'],
          'order[volume]': 'asc',
          'order[chapter]': 'asc',
          includeFutureUpdates: '0',
          // Chapters that MangaDex had to take down. Without them, a series would look complete, or as if it had never been there.
          includeUnavailable: '1'
        }),
        { signal }
      )
      for (const entity of page.data) {
        const chapter = this.toChapter(entity, blocked)
        if (chapter) chapters.push(chapter)
      }
      if (offset + FEED_PAGE >= page.total) break
    }
    return chapters
  }

  private toChapter(entity: Entity<ChapterAttributes>, blocked: Set<string>): SourceChapter | null {
    const attributes = entity.attributes!
    const groups = (entity.relationships ?? []).filter((related) => related.type === 'scanlation_group')
    const names = groups.map((group) => String(group.attributes?.name ?? '')).filter(Boolean)
    // MangaDex writes the names of some publishers' websites differently.
    const publisher = publisherOf(attributes.externalUrl)
    const credits = publisher ? [publisher.name] : names
    if (groups.some((group) => blocked.has(group.id.toLowerCase())) || [...names, ...credits].some((name) => blocked.has(name.toLowerCase()))) {
      return null
    }
    const unavailable = attributes.isUnavailable === true || (attributes.pages === 0 && !attributes.externalUrl)
    return {
      key: entity.id,
      number: attributes.chapter,
      volume: attributes.volume,
      title: attributes.title?.trim() || null,
      language: attributes.translatedLanguage,
      groups: credits,
      pageCount: attributes.externalUrl || unavailable ? null : attributes.pages,
      externalUrl: attributes.externalUrl,
      uploadedAt: Date.parse(attributes.readableAt ?? attributes.publishAt) || null,
      ...(unavailable ? { unavailable } : {})
    }
  }

  // ─── Pages ────────────────────────────────────────────────────────────────

  async openChapter(key: string, quality: ImageQuality): Promise<OpenChapter> {
    let server = await this.pageServer(key)
    let fetchedAt = Date.now()
    let refreshing: Promise<void> | null = null
    const refresh = () => {
      refreshing ??= this.pageServer(key)
        .then((next) => {
          server = next
          fetchedAt = Date.now()
        })
        .finally(() => {
          refreshing = null
        })
      return refreshing
    }

    const files = () => (quality === 'saver' ? server.chapter.dataSaver : server.chapter.data)
    const page = async (index: number, signal?: AbortSignal): Promise<ImageData> => {
      let failure: unknown
      for (let attempt = 0; attempt < 3; attempt++) {
        if (Date.now() - fetchedAt > SERVER_LIFETIME) await refresh()
        const file = files()[index]
        if (!file) throw new AppError('not-found', 'That page does not exist.')
        const usedAt = fetchedAt
        const url = `${server.baseUrl}/${quality === 'saver' ? 'data-saver' : 'data'}/${server.chapter.hash}/${file}`
        try {
          return await this.fetchPage(url, file, signal)
        } catch (error) {
          if (isAbort(error)) throw error
          failure = error
          // Another page may have moved everyone to a new server already.
          if (usedAt === fetchedAt) await refresh()
        }
      }
      throw failure
    }
    return { pageCount: files().length, page }
  }

  private pageServer(key: string): Promise<ServerResponse> {
    return this.client.json<ServerResponse>(`${this.api}/at-home/server/${key}`, { limiter: this.serverLimiter })
  }

  private async fetchPage(url: string, file: string, signal?: AbortSignal): Promise<ImageData> {
    const started = Date.now()
    let reply: BytesResponse | null = null
    try {
      reply = await this.imageSlots.run(() => this.files.bytes(url, { signal, retries: 0 }))
      // File names carry the SHA-256 of their contents, so a damaged or altered page is caught here.
      const expected = /-([0-9a-f]{64})\.\w+$/i.exec(file)?.[1]
      if (expected && createHash('sha256').update(reply.bytes).digest('hex') !== expected.toLowerCase()) {
        throw new AppError('unavailable', 'A page arrived damaged.')
      }
      this.report(url, true, reply, Date.now() - started)
      return { bytes: reply.bytes, contentType: reply.contentType }
    } catch (error) {
      if (!isAbort(error)) this.report(url, false, reply, Date.now() - started)
      throw error
    }
  }

  /** Tells MangaDex@Home how a volunteer server performed. Required for every image it delivers. */
  private report(url: string, success: boolean, reply: BytesResponse | null, duration: number): void {
    if (new URL(url).hostname.endsWith('mangadex.org')) return
    const body = JSON.stringify({
      url,
      success,
      bytes: reply?.bytes.byteLength ?? 0,
      duration,
      cached: reply?.headers.get('x-cache')?.toUpperCase().startsWith('HIT') ?? false
    })
    void this.files
      .text(this.reportUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, retries: 0 })
      .catch(() => undefined)
  }

  async getImage(url: string, size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData> {
    const suffix = size === 'small' ? '.256.jpg' : size === 'medium' ? '.512.jpg' : ''
    const { bytes, contentType } = await this.imageSlots.run(() => this.files.bytes(url + suffix, { signal }))
    return { bytes, contentType }
  }

  ownsImage(url: string): boolean {
    return url.startsWith(`${UPLOADS}/covers/`)
  }

  // ─── Discovery ────────────────────────────────────────────────────────────

  async search(query: DiscoverQuery, signal?: AbortSignal): Promise<MangaPage> {
    const text = wholeTitle(query.text ?? '')
    const ratings = this.ratings()
    // Only the beginning is put in another order. The next pages go on where MangaDex is.
    if (!text || query.sort !== 'relevance' || query.offset > 0) return this.find(query, text, ratings, signal)
    const [known, page] = await Promise.all([this.wellKnown(query, text), this.find(query, text, ratings, signal)])
    const followed = known.items.filter(({ contentRating }) => ratings.includes(contentRating!))
    const inPage = new Set(page.items.map(({ key }) => key))
    const items = this.rank([...page.items, ...followed.filter(({ key }) => !inPage.has(key))], followed, text)
      .filter(({ manga, fit }) => fit > 0 || inPage.has(manga.key))
      .map(({ manga }) => manga)
    return { items, total: Math.max(page.total, items.length) }
  }

  async hidden(query: DiscoverQuery, signal?: AbortSignal): Promise<HiddenTitles | null> {
    const shown = this.ratings()
    const others = allowedRatings('teen').filter((rating) => !shown.includes(rating))
    if (others.length === 0) return null
    const text = wholeTitle(query.text ?? '')
    if (!text) {
      const { items, total } = await this.find({ ...query, offset: 0, limit: 10 }, text, others, signal)
      const famous = query.publisher ? items.filter(({ key }) => MILLION_SERIES.includes(key)) : []
      return total === 0 ? null : { count: total, titles: famous.slice(0, 3).map(({ title }) => title) }
    }
    const known = await this.wellKnown(query, text)
    const items = known.items.filter(({ contentRating }) => others.includes(contentRating!))
    // With more than fit in one answer, only MangaDex knows how many of them there are.
    const count = known.total > known.items.length ? (await this.find({ ...query, offset: 0, limit: 1 }, text, others, signal)).total : items.length
    if (count === 0) return null
    // Only the ones someone most likely means are named, and not just anything that is rated for older readers.
    const named = this.rank(items, items, text).filter(({ fit }) => fit >= 3)
    return { count, titles: named.slice(0, 3).map(({ manga }) => manga.title) }
  }

  private find(query: DiscoverQuery, text: string, ratings: ContentRating[], signal?: AbortSignal): Promise<MangaPage> {
    const [field, direction] = ORDER[query.sort === 'relevance' && !text ? 'popular' : query.sort]
    const place = { limit: String(query.limit), offset: String(query.offset), [`order[${field}]`]: direction }
    return this.list({ ...this.filters(query), ...place, ...(text ? { title: text } : {}) }, ratings, signal)
  }

  /**
   * The most followed series with a text in one of their titles. By relevance, MangaDex likes to put what fans
   * have drawn before the original, and leaves out Attack on Titan when someone searches for "titan".
   *
   * The ones for teens are always among them, because what a search shows and what the content filter keeps
   * out of it are asked for one after the other. That way, one answer does for both.
   */
  private wellKnown(query: DiscoverQuery, text: string): Promise<MangaPage> {
    const filters = { ...this.filters(query), 'order[followedCount]': 'desc' }
    const ratings = [...new Set([...this.ratings(), ...allowedRatings('teen')])]
    const name = JSON.stringify([text, filters, ratings, this.context.settings().sources.hideGore])
    if (this.lastKnown?.name === name && Date.now() - this.lastKnown.at < 60_000) return this.lastKnown.page
    const ask = async (): Promise<MangaPage> => {
      const { items, total } = await this.list({ ...filters, title: text, limit: String(KNOWN_PAGE) }, ratings)
      // MangaDex needs whole words. The famous series that Kuro has a list of are found with half a title, too.
      const missing = items.length < KNOWN_PAGE ? findSeries(text).filter((key) => !items.some((manga) => manga.key === key)) : []
      if (missing.length) items.unshift(...(await this.list({ ...filters, 'ids[]': missing, limit: String(missing.length) }, ratings)).items)
      return { items, total: Math.max(total, items.length) }
    }
    const page = ask()
    this.lastKnown = { name, at: Date.now(), page }
    page.catch(() => {
      if (this.lastKnown?.page === page) this.lastKnown = null
    })
    return page
  }

  /**
   * Puts the series someone most likely means by a text first. `followed` are the most followed ones, in that
   * order, and where neither says anything the order stays. `fit` is how likely it is:
   *
   * 6. That very title, of a famous series or the most followed one.
   * 5. A famous series with the text in the title on its card.
   * 4. The same with another of its titles.
   * 3. That very title, but there are others by that name or ones that more people know.
   * 2. The text is in the title on the card, 1. or in another title.
   *
   * It has to be at the start of a word.
   */
  private rank(items: SourceManga[], followed: SourceManga[], text: string): { manga: SourceManga; fit: number }[] {
    const { preferredLanguages } = this.context.settings().general
    const wanted = plainTitle(text)
    const listed = findSeries(text)
    const isThat = (name: string) => plainTitle(name) === wanted
    const has = (name: string) => beginnings(name).some((part) => part.startsWith(wanted))
    const fitOf = (manga: SourceManga): number => {
      if (!wanted) return 0
      // In languages someone doesn't read, a word can turn up anywhere: "komi" begins the Indonesian word for a cartoonist.
      const isRead = (lang: string) => lang === 'en' || lang.endsWith('-ro') || lang === manga.originalLanguage || preferredLanguages.includes(lang)
      const isFanMade = manga.tags.some(({ name }) => FAN_MADE.has(name))
      const others = isFanMade ? [] : manga.altTitles.filter(({ lang }) => isRead(lang)).map(({ title }) => title)
      const names = [manga.title, ...others]
      const famous = MILLION_SERIES.includes(manga.key) || names.some(isFamous)
      if (names.some(isThat) && (famous || manga.key === followed[0]?.key)) return 6
      if (famous && (has(manga.title) || listed.includes(manga.key))) return 5
      if (famous && others.some(has)) return 4
      if (isThat(manga.title)) return 3
      return has(manga.title) ? 2 : others.some(has) ? 1 : 0
    }
    const places = new Map(followed.map(({ key }, index) => [key, index]))
    const placeOf = ({ key }: SourceManga) => places.get(key) ?? followed.length
    return items
      .map((manga) => ({ manga, fit: fitOf(manga) }))
      .toSorted((a, b) => b.fit - a.fit || (a.fit > 0 ? placeOf(a.manga) - placeOf(b.manga) : 0))
  }

  private filters(query: DiscoverQuery): Record<string, string | string[]> {
    return {
      'includedTags[]': query.includedTags,
      includedTagsMode: query.tagMode,
      'excludedTags[]': query.excludedTags,
      'status[]': query.status.filter((status) => status !== 'unknown'),
      'publicationDemographic[]': query.demographics,
      'originalLanguage[]': query.originalLanguages,
      ...(query.year ? { year: String(query.year) } : {}),
      // MangaDex doesn't know what can be read on MANGA MILLION.
      ...(query.onlyReadable && query.publisher !== 'mangamillion' ? this.readable() : {}),
      ...(query.publisher === 'mangaplus' ? { group: MANGA_PLUS_GROUP } : {}),
      ...(query.publisher === 'mangamillion' ? { 'ids[]': [...MILLION_SERIES] } : {})
    }
  }

  async shelf(shelf: ProviderShelf, limit: number, signal?: AbortSignal): Promise<SourceManga[]> {
    const since = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 19)
    const queries: Record<ProviderShelf, Record<string, string | string[]>> = {
      trending: { createdAtSince: since(45), 'order[followedCount]': 'desc' },
      popularWeek: { updatedAtSince: since(7), 'order[followedCount]': 'desc' },
      latest: { 'order[latestUploadedChapter]': 'desc' },
      newReleases: { 'order[createdAt]': 'desc' },
      completed: { 'status[]': ['completed'], 'order[rating]': 'desc' }
    }
    const { items } = await this.list({ limit: String(limit), ...this.readable(), ...queries[shelf] }, this.ratings(), signal)
    return this.rate(items, signal)
  }

  async random(signal?: AbortSignal): Promise<SourceManga> {
    const { data } = await this.client.json<{ data: Entity<MangaAttributes> }>(
      this.url('/manga/random', {
        'includes[]': ['cover_art', 'author', 'artist'],
        'contentRating[]': this.ratings(),
        'excludedTags[]': await this.excludedTags(),
        excludedTagsMode: 'OR'
      }),
      { signal }
    )
    const [manga] = await this.rate([this.toManga(data)], signal)
    return manga!
  }

  async related(key: string, limit: number, signal?: AbortSignal): Promise<SourceManga[]> {
    const { data } = await this.client.json<{ data: Entity<{ score: number }>[] }>(
      `${this.api}/manga/${key}/recommendation`,
      { signal }
    )
    const ids = data
      .toSorted((a, b) => (b.attributes?.score ?? 0) - (a.attributes?.score ?? 0))
      .map((entry) => entry.relationships?.find((entity) => entity.type === 'manga' && entity.id !== key)?.id)
      .filter((id): id is string => id !== undefined)
      .slice(0, 60)
    if (ids.length === 0) return []
    const { items } = await this.list({ limit: '60', 'ids[]': ids }, this.ratings(), signal)
    await this.rate(items, signal)
    const rank = new Map(ids.map((id, index) => [id, index]))
    return items.sort((a, b) => rank.get(a.key)! - rank.get(b.key)!).slice(0, limit)
  }

  tags(): Promise<Tag[]> {
    this.tagList ??= this.client
      .json<{ data: Entity<{ name: Localized; group: TagGroup }>[] }>(`${this.api}/manga/tag`)
      .then(({ data }) =>
        data
          .map((tag) => ({ id: tag.id, name: tag.attributes!.name.en ?? tag.id, group: tag.attributes!.group }))
          .sort((a, b) => a.name.localeCompare(b.name))
      )
      .catch((error: unknown) => {
        this.tagList = null
        throw error
      })
    return this.tagList
  }

  async latestKeys(keys: string[], signal?: AbortSignal): Promise<Map<string, string | null>> {
    const latest = new Map<string, string | null>()
    for (let start = 0; start < keys.length; start += 100) {
      const ids = keys.slice(start, start + 100)
      const { data } = await this.client.json<ListResponse<MangaAttributes>>(
        this.url('/manga', {
          limit: '100',
          'ids[]': ids,
          'contentRating[]': ['safe', 'suggestive', 'erotica', 'pornographic']
        }),
        { signal }
      )
      for (const entity of data) latest.set(entity.id, entity.attributes?.latestUploadedChapter ?? null)
    }
    return latest
  }

  /** Only list series that have something to read in the preferred languages. */
  private readable(): Record<string, string | string[]> {
    return {
      hasAvailableChapters: 'true',
      'availableTranslatedLanguage[]': this.context.settings().general.preferredLanguages
    }
  }

  private ratings(): ContentRating[] {
    return allowedRatings(this.context.settings().sources.contentFilter)
  }

  private async list(params: Record<string, string | string[]>, ratings: ContentRating[], signal?: AbortSignal): Promise<MangaPage> {
    const requested = (params['excludedTags[]'] as string[] | undefined) ?? []
    const reply = await this.client.json<ListResponse<MangaAttributes>>(
      this.url('/manga', {
        ...params,
        'includes[]': ['cover_art', 'author', 'artist'],
        'contentRating[]': ratings,
        'excludedTags[]': [...new Set([...requested, ...(await this.excludedTags())])],
        excludedTagsMode: 'OR'
      }),
      { signal }
    )
    return { items: reply.data.map((entity) => this.toManga(entity)), total: reply.total }
  }

  private async excludedTags(): Promise<string[]> {
    const { hideGore } = this.context.settings().sources
    return (await this.tags()).filter((tag) => isHiddenTag(tag.name, hideGore)).map((tag) => tag.id)
  }

  async rate(items: SourceManga[], signal?: AbortSignal): Promise<SourceManga[]> {
    if (items.length === 0) return items
    try {
      const { statistics } = await this.client.json<{
        statistics: Record<string, { rating: { bayesian: number | null }; follows: number }>
      }>(this.url('/statistics/manga', { 'manga[]': items.map((item) => item.key) }), { signal, retries: 0 })
      for (const item of items) {
        const entry = statistics[item.key]
        if (!entry) continue
        item.rating = entry.rating.bayesian
        item.follows = entry.follows
      }
    } catch (error) {
      // Ratings are a nicety; a list without them is still useful.
      if (isAbort(error)) throw error
    }
    return items
  }

  // ─── Mapping ──────────────────────────────────────────────────────────────

  private toManga(entity: Entity<MangaAttributes>): SourceManga {
    const attributes = entity.attributes!
    const settings = this.context.settings().general
    const flatten = (localized: Localized): LocalizedTitle[] =>
      Object.entries(localized).map(([lang, title]) => ({ lang, title }))
    const titles = [...flatten(attributes.title), ...(attributes.altTitles ?? []).flatMap(flatten)]
    const people = (role: string) =>
      (entity.relationships ?? [])
        .filter((related) => related.type === role)
        .map((related) => String(related.attributes?.name ?? ''))
        .filter(Boolean)
    const cover = entity.relationships?.find((related) => related.type === 'cover_art')?.attributes?.fileName
    const links = attributes.links ?? {}
    const tags = attributes.tags.map((tag) => ({
      id: tag.id,
      name: tag.attributes?.name.en ?? tag.id,
      group: tag.attributes?.group ?? 'theme'
    }))
    return {
      sourceId: this.id,
      key: entity.id,
      title: chooseTitle(titles, settings.titlePreference, attributes.originalLanguage),
      altTitles: titles,
      originalTitle: originalTitleOf(titles, attributes.originalLanguage),
      description: cleanDescription(pickLanguage(attributes.description, settings.preferredLanguages)),
      authors: people('author'),
      artists: people('artist'),
      year: attributes.year,
      status: attributes.status ?? 'unknown',
      demographic: attributes.publicationDemographic,
      contentRating: attributes.contentRating,
      originalLanguage: attributes.originalLanguage,
      availableLanguages: [
        ...new Set([
          ...(attributes.availableTranslatedLanguages ?? []).filter((code): code is string => !!code),
          ...(MILLION_SERIES.includes(entity.id) ? [MILLION_LANGUAGE] : [])
        ])
      ],
      tags,
      coverUrl: cover ? `${UPLOADS}/covers/${entity.id}/${String(cover)}` : null,
      url: `https://mangadex.org/title/${entity.id}`,
      externalIds: { ...numericLink('anilist', links.al), ...numericLink('mal', links.mal) },
      rating: null,
      follows: null,
      createdAt: Date.parse(attributes.createdAt ?? '') || null,
      latestKey: attributes.latestUploadedChapter ?? null,
      volumeOrder: attributes.chapterNumbersResetOnNewVolume,
      longStrip: tags.some((tag) => tag.name === 'Long Strip')
    }
  }

  private url(path: string, params: Record<string, string | string[]>): string {
    const url = new URL(this.api + path)
    for (const [name, value] of Object.entries(params)) {
      for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, item)
    }
    return url.toString()
  }
}

function numericLink(name: 'anilist' | 'mal', value: string | undefined): Record<string, number> {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? { [name]: id } : {}
}

function pickLanguage(text: Localized | [], preferred: string[]): string {
  // An empty object arrives as an empty array.
  if (Array.isArray(text)) return ''
  for (const language of [...preferred, 'en']) if (text[language]) return text[language]
  return Object.values(text)[0] ?? ''
}

/** Turns MangaDex's Markdown descriptions into plain text and drops the link lists under them. */
export function cleanDescription(text: string): string {
  return text
    .replace(/\r/g, '')
    .split(/\n\s*(?:-{3,}|_{3,}|\*{3,})\s*(?:\n|$)/)[0]!
    .replace(/\n+\s*\**\s*(?:links?|official links?|raws?)\s*:?\s*\**\s*:?[\s\S]*$/i, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\/?(?:b|i|u|s|spoiler|url|center|hr|\*)(?:=[^\]]*)?\]/gi, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
