/**
 * Early children's manga from the National Diet Library of Japan, which lets anyone use its
 * digitised books freely once their copyright has expired. The scans come from its public IIIF
 * service: https://dl.ndl.go.jp/ja/help_iiif
 *
 * The library also holds books that are neither for children nor easy to look at today, and some
 * that are only free in Japan. That is why this is a short list and not a search: every page of a
 * book is looked at before it is added, and its creators have to be out of copyright elsewhere too.
 */

import { HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { NDL_SOURCE } from '@shared/ids'
import type { ImageQuality } from '@shared/settings'
import { chooseTitle } from '@shared/titles'
import type { Capability, DiscoverQuery, SourceChapter, SourceManga, Tag } from '@shared/types'
import { HttpClient } from '../net/http'
import { RateLimiter, Semaphore } from '../net/limiter'
import { Remembered, searchCollection } from './collection'
import type { ImageData, MangaPage, OpenChapter, SourceAdapter, SourceContext, UrlMatch } from './types'

/** Part of a scan in percent: left, top, width and height. */
type Region = readonly [number, number, number, number]

interface Book {
  pid: string
  title: string
  romaji: string
  original: string
  authors: string[]
  artists: string[]
  year: number
  description: string
  tags: Tag[]
  /** The front cover on the first scan, without the colour chart next to it. */
  cover: Region
  /** The open book on every other scan, without the desk around it. */
  spread: Region
  /** Scans of each part. Neighbours share one where a part starts on the left-hand page. */
  parts: { title: string; original: string; from: number; to: number }[]
}

const COMMON_TAGS: Tag[] = [
  { id: 'comedy', name: 'Comedy', group: 'genre' },
  { id: 'adventure', name: 'Adventure', group: 'genre' },
  { id: 'historical', name: 'Historical', group: 'genre' },
  { id: 'full-color', name: 'Full Color', group: 'format' }
]

const BOOKS: readonly Book[] = [
  {
    pid: '1169003',
    title: 'Korosuke the Bear Cub: The Good Friends Club',
    romaji: 'Koguma no Korosuke: Nakayoshi Kurabu',
    original: 'こぐまのコロスケなかよしクラブ',
    authors: ['Yoshimoto Sanpei'],
    artists: ['Yoshimoto Sanpei'],
    year: 1949,
    description:
      'A clumsy bear cub in striped trousers learns to swim, runs a marathon, wrestles, plays detective and opens a ' +
      'circus with his animal friends. One of the best-loved children’s manga of its time, first drawn in the 1930s. ' +
      'In Japanese, written almost entirely in simple kana.',
    tags: [...COMMON_TAGS, { id: 'animals', name: 'Animals', group: 'theme' }],
    cover: [5, 3.6, 44.7, 91.8],
    spread: [1, 2.5, 95.5, 94.5],
    parts: [
      { title: 'Swimming', original: 'およぎのまき', from: 1, to: 16 },
      { title: 'Playing Trains', original: 'きしゃごっこのまき', from: 16, to: 24 },
      { title: 'The Marathon', original: 'マラソンのまき', from: 24, to: 32 },
      { title: 'Sumo', original: 'すもうのまき', from: 32, to: 40 },
      { title: 'The Detective', original: 'たんていのまき', from: 40, to: 48 },
      { title: 'The Circus', original: 'サーカスのまき', from: 48, to: 56 },
      { title: 'The Smile Party', original: 'にこにこかいのまき', from: 56, to: 63 }
    ]
  },
  {
    pid: '1717943',
    title: 'What Happened Next to Shō-chan',
    romaji: 'Shō-chan no Sonogo',
    original: '正チャンの其後',
    authors: ['Oda Shōsei'],
    artists: ['Kabashima Katsuichi'],
    year: 1926,
    description:
      'Shō-chan and his squirrel meet Donkichi, a tiny sprite who leads them to three enchanted castles. A later book ' +
      'of the newspaper strip that helped bring speech balloons to Japanese comics, printed in colour in 1926. ' +
      'In Japanese, with the story told beside each picture.',
    tags: [...COMMON_TAGS, { id: 'fantasy', name: 'Fantasy', group: 'genre' }],
    cover: [4.4, 4.6, 44.6, 88.9],
    spread: [4, 4, 91.5, 91],
    parts: [
      { title: 'Donkichi', original: 'ドンキチ', from: 1, to: 9 },
      { title: 'The Three Castles', original: '三ツノシロ', from: 10, to: 13 },
      { title: 'The Red Castle', original: '赤イシロ', from: 14, to: 17 },
      { title: 'The Blue Castle', original: '青イシロ', from: 18, to: 21 },
      { title: 'The Yellow Castle', original: '黄イシロ', from: 22, to: 27 },
      { title: 'The Three Colours', original: '三ツノイロ', from: 27, to: 28 },
      { title: 'Waking Up', original: 'ネムケザマシ', from: 29, to: 34 }
    ]
  }
]

interface Manifest {
  metadata?: { label?: string; value?: string }[]
}

export class NdlSource implements SourceAdapter {
  readonly id = NDL_SOURCE
  readonly type = 'ndl' as const
  readonly name = 'National Diet Library'
  readonly description = 'Early children’s manga in full colour from Japan’s national library. In Japanese, and free of copyright.'
  readonly homepage = 'https://dl.ndl.go.jp/'
  readonly attribution = 'Digitised by the National Diet Library, Japan (国立国会図書館デジタルコレクション). Public domain.'
  readonly capabilities: Capability[] = ['search', 'metadata', 'covers', 'chapters', 'pages', 'url', 'downloads']
  readonly languages = ['ja']

  private readonly client: HttpClient
  private readonly slots = new Semaphore(3)
  private readonly permissions = new Map(BOOKS.map((book) => [book.pid, new Remembered(() => this.confirmFree(book), 24 * 3_600_000)]))

  constructor(
    private readonly context: SourceContext,
    private readonly base = 'https://dl.ndl.go.jp/api/iiif'
  ) {
    this.client = new HttpClient({
      name: 'The National Diet Library',
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
      limiter: new RateLimiter(4, 1000)
    })
  }

  async check(signal?: AbortSignal): Promise<void> {
    await this.client.json(`${this.base}/${BOOKS[0]!.pid}/manifest.json`, { signal, retries: 0 })
  }

  matchUrl(url: URL): UrlMatch | null {
    if (url.hostname.toLowerCase() !== 'dl.ndl.go.jp') return null
    const pid = /\/pid\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]
    return pid && BOOKS.some((book) => book.pid === pid) ? { kind: 'manga', key: pid } : null
  }

  async getManga(key: string): Promise<SourceManga> {
    return this.describe(this.book(key))
  }

  private book(key: string): Book {
    const book = BOOKS.find((entry) => entry.pid === key)
    if (!book) throw new AppError('not-found', 'That book is not in Kuro’s selection from the library.')
    return book
  }

  private describe(book: Book): SourceManga {
    const titles = [
      { lang: 'en', title: book.title },
      { lang: 'ja-ro', title: book.romaji },
      { lang: 'ja', title: book.original }
    ]
    return {
      sourceId: this.id,
      key: book.pid,
      title: chooseTitle(titles, this.context.settings().general.titlePreference, 'ja'),
      altTitles: titles,
      originalTitle: book.original,
      description: book.description,
      authors: book.authors,
      artists: book.artists,
      year: book.year,
      status: 'completed',
      demographic: null,
      contentRating: 'safe',
      originalLanguage: 'ja',
      availableLanguages: ['ja'],
      tags: book.tags,
      coverUrl: this.scan(book, 1, 700),
      url: `https://dl.ndl.go.jp/pid/${book.pid}`,
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: book.pid,
      volumeOrder: false,
      longStrip: false
    }
  }

  async getChapters(key: string): Promise<SourceChapter[]> {
    const book = this.book(key)
    return book.parts.map((part, index) => ({
      key: `${book.pid}/${index + 1}`,
      number: String(index + 1),
      volume: null,
      title: `${part.title} · ${part.original}`,
      language: 'ja',
      groups: [...new Set([...book.authors, ...book.artists])],
      pageCount: part.to - part.from + 1,
      externalUrl: null,
      uploadedAt: null
    }))
  }

  async openChapter(key: string, quality: ImageQuality): Promise<OpenChapter> {
    const [pid = '', number] = key.split('/')
    const book = this.book(pid)
    const part = book.parts[Number(number) - 1]
    if (!part) throw new AppError('not-found', 'That part of the book does not exist.')
    await this.permissions.get(pid)!.get()
    const pageCount = part.to - part.from + 1
    return {
      pageCount,
      page: async (index, signal) => {
        if (index < 0 || index >= pageCount) throw new AppError('not-found', 'That page does not exist.')
        const scan = part.from + index
        const width = (quality === 'saver' ? 1400 : 2200) / (scan === 1 ? 2 : 1)
        return this.fetchImage(this.scan(book, scan, width), signal)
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
    return searchCollection(BOOKS.map((book) => this.describe(book)), query)
  }

  /** Books that were printed long ago don't change, so there is never anything to look for. */
  async latestKeys(keys: string[]): Promise<Map<string, string | null>> {
    return new Map(keys.map((key) => [key, key]))
  }

  private scan(book: Book, number: number, width: number): string {
    const region = (number === 1 ? book.cover : book.spread).join(',')
    return `${this.base}/${book.pid}/R${String(number).padStart(7, '0')}/pct:${region}/${width},/0/default.jpg`
  }

  /** The library marks each book with its rights, and what is free today may not stay that way. */
  private async confirmFree(book: Book): Promise<void> {
    const manifest = await this.client.json<Manifest>(`${this.base}/${book.pid}/manifest.json`)
    if (manifest.metadata?.find((entry) => entry.label === 'Access Restrictions')?.value !== 'PDM') {
      throw new AppError('blocked', 'The library no longer lists this book as free to use, so Kuro will not open it.')
    }
  }

  private async fetchImage(url: string, signal?: AbortSignal): Promise<ImageData> {
    const { bytes, contentType } = await this.slots.run(() => this.client.bytes(url, { signal }))
    return { bytes, contentType }
  }
}
