/**
 * Gaia and Scarlet, two fantasy webcomics by Oliver Knörzer. Both licences (CC BY-NC-ND) allow
 * sharing the unaltered pages with the creators and the website named, which every page already
 * does at the bottom. The lists come from the public WordPress interface of their websites.
 */

import { HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { GAIA_SOURCE } from '@shared/ids'
import type { Capability, DiscoverQuery, SourceChapter, SourceManga } from '@shared/types'
import { HttpClient } from '../net/http'
import { RateLimiter, Semaphore } from '../net/limiter'
import { Remembered, searchCollection } from './collection'
import type { ImageData, MangaPage, OpenChapter, SourceAdapter, SourceContext, UrlMatch } from './types'

type Comic = 'gaia' | 'scarlet'
const COMICS: readonly Comic[] = ['gaia', 'scarlet']
const isComic = (key: string): key is Comic => (COMICS as readonly string[]).includes(key)

interface Post {
  date_gmt: string
  link: string
  title: { rendered: string }
  content?: { rendered: string }
}

interface Page {
  /** The page's own address on the website. */
  link: string
  /** The picture, when the list already says where it is. */
  image: string | null
  at: number | null
}

interface Section {
  slug: string
  title: string
  pages: Page[]
}

const LISTS: Record<Comic, string> = {
  gaia: '/gaia/wp-json/wp/v2/posts?categories=3&order=asc&_fields=date_gmt,link,title',
  scarlet: '/scarlet/wp-json/wp/v2/comic?order=asc&_fields=date_gmt,link,title,content'
}

const CREDITS: Record<Comic, string> = {
  gaia: 'Gaia by Oliver Knörzer and Puri Andini, www.gaiacomic.com, CC BY-NC-ND 3.0.',
  scarlet: 'The Adventurous Scarlet Carolus by Oliver Knörzer and Elli Puukangas, www.scarletcomic.com, CC BY-NC-ND 4.0.'
}

export class GaiaSource implements SourceAdapter {
  readonly id = GAIA_SOURCE
  readonly type = 'gaia' as const
  readonly name = 'Gaia and Scarlet'
  readonly description = 'Two free fantasy webcomics written by Oliver Knörzer: the finished epic Gaia, and Scarlet, which is still running.'
  readonly homepage = 'https://www.sandraandwoo.com/gaia/'
  readonly attribution = 'By Oliver Knörzer with Puri Andini (Gaia) and Elli Puukangas (Scarlet), shared under CC BY-NC-ND.'
  readonly capabilities: Capability[] = ['search', 'metadata', 'covers', 'chapters', 'pages', 'url', 'downloads']
  readonly languages = ['en']

  private readonly client: HttpClient
  private readonly slots = new Semaphore(3)
  private readonly pictures = new Map<string, string>()

  constructor(
    context: SourceContext,
    private readonly base = 'https://www.sandraandwoo.com'
  ) {
    this.client = new HttpClient({
      name: 'The Gaia website',
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
      // One person's website: be gentle with it.
      limiter: new RateLimiter(6, 1000)
    })
  }

  async check(signal?: AbortSignal): Promise<void> {
    await this.client.json(`${this.base}${LISTS.scarlet}&per_page=1`, { signal, retries: 0 })
  }

  matchUrl(url: URL): UrlMatch | null {
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'gaiacomic.com') return { kind: 'manga', key: 'gaia' }
    if (host === 'scarletcomic.com') return { kind: 'manga', key: 'scarlet' }
    const comic = /^\/(gaia|scarlet)(?:\/|$)/i.exec(url.pathname)?.[1]?.toLowerCase()
    return host === 'sandraandwoo.com' && comic ? { kind: 'manga', key: comic } : null
  }

  credit(key: string): string | null {
    return isComic(key) ? CREDITS[key] : null
  }

  async getManga(key: string): Promise<SourceManga> {
    if (!isComic(key)) throw new AppError('not-found', 'That comic is not part of this source.')
    return { ...this.describe(key), latestKey: (await this.sections[key].latest()).at(-1)?.pages.at(-1)?.link ?? null }
  }

  private describe(comic: Comic): SourceManga {
    const shared = {
      sourceId: this.id,
      key: comic,
      originalTitle: null,
      demographic: null,
      originalLanguage: 'en',
      availableLanguages: ['en'],
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: null,
      volumeOrder: false,
      longStrip: false
    }
    if (comic === 'gaia') {
      return {
        ...shared,
        title: 'Gaia',
        altTitles: [{ lang: 'en', title: 'Gaia' }],
        description:
          'Ilias Oter is far more interested in his classmate Lilith, a gifted young wizard, than in the rising tension ' +
          'between Midgard and Cania. Then their final exams at the academy pull a group of friends into an intrigue ' +
          'that could end in war. An epic fantasy told in full colour. Suitable for children who can handle some violence.',
        authors: ['Oliver Knörzer'],
        artists: ['Puri Andini'],
        year: 2011,
        status: 'completed',
        contentRating: 'safe',
        tags: [
          { id: 'fantasy', name: 'Fantasy', group: 'genre' },
          { id: 'adventure', name: 'Adventure', group: 'genre' },
          { id: 'drama', name: 'Drama', group: 'genre' },
          { id: 'magic', name: 'Magic', group: 'theme' },
          { id: 'web-comic', name: 'Web Comic', group: 'format' },
          { id: 'full-color', name: 'Full Color', group: 'format' }
        ],
        coverUrl: `${this.base}/gaia/comics/2023-04-01-cover.jpg`,
        url: 'https://www.sandraandwoo.com/gaia/'
      }
    }
    return {
      ...shared,
      title: 'The Adventurous Scarlet Carolus and the Machine of Eternal Summer',
      altTitles: [{ lang: 'en', title: 'Scarlet' }],
      description:
        'The planet Lavarel grows colder every year, and soon the last crops will fail. War refugee Scarlet Carolus ' +
        'believes a giant machine deep inside the planet can bring the summer back, and sets out to find it. ' +
        'Contains some violence and adult language.',
      authors: ['Oliver Knörzer'],
      artists: ['Elli Puukangas'],
      year: 2024,
      status: 'ongoing',
      // The author's own note: fine for children who can handle some violence and adult language.
      contentRating: 'suggestive',
      tags: [
        { id: 'sci-fi', name: 'Sci-Fi', group: 'genre' },
        { id: 'fantasy', name: 'Fantasy', group: 'genre' },
        { id: 'adventure', name: 'Adventure', group: 'genre' },
        { id: 'web-comic', name: 'Web Comic', group: 'format' },
        { id: 'full-color', name: 'Full Color', group: 'format' }
      ],
      coverUrl: `${this.base}/scarlet/wp-content/uploads/2024/01/2024-02-05-cover.jpg`,
      url: 'https://www.sandraandwoo.com/scarlet/'
    }
  }

  async getChapters(key: string): Promise<SourceChapter[]> {
    if (!isComic(key)) return []
    const { authors, artists } = this.describe(key)
    return (await this.sections[key].get()).map((section, index) => ({
      key: `${key}/${section.slug}`,
      number: String(index + 1),
      volume: null,
      title: section.title,
      language: 'en',
      groups: [...authors, ...artists],
      pageCount: section.pages.length,
      externalUrl: null,
      uploadedAt: section.pages.at(-1)!.at
    }))
  }

  grows(chapterKey: string): boolean {
    return chapterKey.startsWith('scarlet/')
  }

  async openChapter(key: string): Promise<OpenChapter> {
    const [comic = '', slug] = key.split('/')
    const section = isComic(comic) ? (await this.sections[comic].get()).find((entry) => entry.slug === slug) : undefined
    if (!section) throw new AppError('not-found', 'That chapter is no longer listed.')
    return {
      pageCount: section.pages.length,
      page: async (index, signal) => {
        const page = section.pages[index]
        if (!page) throw new AppError('not-found', 'That page does not exist.')
        return this.fetchImage(page.image ?? (await this.findPicture(page.link, signal)), signal)
      }
    }
  }

  getImage(url: string, _size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData> {
    return this.fetchImage(url, signal)
  }

  ownsImage(url: string): boolean {
    return url.startsWith(`${this.base}/`)
  }

  async search(query: DiscoverQuery): Promise<MangaPage> {
    return searchCollection(COMICS.map((comic) => this.describe(comic)), query)
  }

  /** The newest page of each comic. Gaia is finished, but costs no more to ask about. */
  async latestKeys(keys: string[]): Promise<Map<string, string | null>> {
    const latest = new Map<string, string | null>()
    for (const key of keys.filter(isComic)) {
      const newest = await this.client.json<Post[]>(`${this.base}${LISTS[key].replace('order=asc', 'order=desc')}&per_page=1`)
      latest.set(key, newest[0]?.link ?? null)
    }
    return latest
  }

  private async fetchImage(url: string, signal?: AbortSignal): Promise<ImageData> {
    const { bytes, contentType } = await this.slots.run(() => this.client.bytes(url, { signal }))
    return { bytes, contentType }
  }

  /** Gaia's list names each page but not its picture, which is on the page itself. */
  private async findPicture(link: string, signal?: AbortSignal): Promise<string> {
    const known = this.pictures.get(link)
    if (known) return known
    const { text } = await this.slots.run(() => this.client.text(link, { signal }))
    // Some pages have a notice of their own above the picture, in a box inside this one.
    const picture = this.ownPicture(/<div id="comic">[\s\S]*?<div id="comic-foot">/.exec(text)?.[0] ?? '', link)
    if (!picture) throw new AppError('unavailable', 'This page could not be found on the Gaia website.')
    this.pictures.set(link, picture)
    return picture
  }

  /** The first picture in a piece of the website, as long as the website itself holds it. */
  private ownPicture(html: string, base: string): string | null {
    const source = /<img\b[^>]*?\ssrc="([^"]+)"/.exec(html)?.[1]
    if (!source) return null
    try {
      const url = new URL(plainText(source), base).toString()
      return this.ownsImage(url) ? url : null
    } catch {
      return null
    }
  }

  private readonly sections: Record<Comic, Remembered<Section[]>> = {
    gaia: new Remembered(() => this.loadSections('gaia')),
    scarlet: new Remembered(() => this.loadSections('scarlet'))
  }

  private async loadSections(comic: Comic): Promise<Section[]> {
    const read = async (page: number) => {
      const reply = await this.client.text(`${this.base}${LISTS[comic]}&per_page=100&page=${page}`, { headers: { Accept: 'application/json' } })
      return { posts: JSON.parse(reply.text) as Post[], pages: Number(reply.headers.get('x-wp-totalpages')) || 1 }
    }
    const first = await read(1)
    const rest = await Promise.all(Array.from({ length: Math.min(first.pages, 40) - 1 }, (_, index) => read(index + 2)))
    const posts = [first, ...rest].flatMap((entry) => entry.posts).filter((post) => post.link?.startsWith(`${this.base}/`))
    if (posts.length === 0) throw new AppError('unavailable', 'The Gaia website sent an empty list of pages.')
    return groupPages(
      posts.map((post) => ({
        title: plainText(post.title.rendered),
        link: post.link,
        image: post.content ? this.ownPicture(post.content.rendered, post.link) : null,
        at: Date.parse(`${post.date_gmt}Z`) || null
      }))
    )
  }
}

/**
 * The websites list single pages called "The Red Hall 001". Those with the same name make a chapter,
 * together with the cover that announces it.
 */
function groupPages(pages: (Page & { title: string })[]): Section[] {
  const sections = new Map<string, Section>()
  /** A cover of the whole comic belongs to whatever comes next. */
  let waiting: Page[] = []
  let current: Section | null = null
  for (const { title, ...page } of pages) {
    const cover = /^(.*?)\s*\bcover$/i.exec(title)
    const name = (cover ? cover[1]! : title.replace(/\s*\d{1,4}[a-z]?(?:\s*[+&]\s*\d{1,4})?$/i, '')).trim()
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
    if (cover && (slug === '' || slug === 'gaia' || slug === 'scarlet')) {
      if (current) current.pages.push(page)
      else waiting.push(page)
      continue
    }
    current = sections.get(slug || 'pages') ?? { slug: slug || 'pages', title: name || 'Pages', pages: [] }
    current.pages.push(...waiting, page)
    waiting = []
    sections.set(current.slug, current)
  }
  return [...sections.values()]
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const plainText = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal: string, hex: string, name: string) =>
      decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (NAMED[name] ?? whole)
    )
    .trim()
