/** Imitates the parts of the MangaDex API that Kuro uses, with replies in the real format. */

import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { startServer, type MockReply, type MockServer } from './server'

export const uuid = (seed: string): string => {
  const hex = createHash('sha1').update(seed).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const TAGS = [
  ['Romance', 'genre'],
  ['Comedy', 'genre'],
  ['Action', 'genre'],
  ['Fantasy', 'genre'],
  ['Horror', 'genre'],
  ['School Life', 'theme'],
  ['Supernatural', 'theme'],
  ['Long Strip', 'format'],
  ['Doujinshi', 'format'],
  ['Fan Colored', 'format'],
  ['Gore', 'content'],
  ['Sexual Violence', 'content'],
  ['Loli', 'theme'],
  ['Shota', 'theme'],
  ['Incest', 'genre']
].map(([name, group]) => ({ id: uuid(`tag/${name}`), type: 'tag', attributes: { name: { en: name! }, group: group! } }))

export const tagId = (name: string): string => TAGS.find((tag) => tag.attributes.name.en === name)!.id

/** The one group that Kuro knows by its real id. */
const groupId = (name: string): string => (name === 'MANGA Plus' ? '4f1de6a2-f0c5-4ac5-bce5-02c7dbb67deb' : uuid(name))

export interface MockChapter {
  id: string
  number: string | null
  volume?: string | null
  title?: string | null
  language: string
  group: string
  pages: number
  externalUrl?: string | null
  publishedAt: string
  /** Taken down. MangaDex goes on listing such chapters to whoever asks for them, and counts their languages. */
  unavailable?: boolean
}

export interface MockManga {
  id: string
  title: Record<string, string>
  altTitles: Record<string, string>[]
  description: string
  author: string
  artist: string
  year: number | null
  status: string
  rating: string
  tags: string[]
  links: Record<string, string>
  cover: string
  latest: string | null
  score: number
  follows: number
  chapters: MockChapter[]
  /** When MangaDex got it. */
  created?: string
}

export function mockChapter(manga: string, number: string | null, overrides: Partial<MockChapter> = {}): MockChapter {
  const language = overrides.language ?? 'en'
  const group = overrides.group ?? 'Moonlight Scans'
  return {
    id: uuid(`${manga}/${number}/${language}/${group}`),
    number,
    volume: null,
    title: null,
    language,
    group,
    pages: 4,
    publishedAt: new Date(Date.UTC(2025, 0, 1) + (Number(number) || 0) * 86_400_000).toISOString().replace('.000Z', '+00:00'),
    ...overrides
  }
}

export function mockManga(name: string, overrides: Partial<MockManga> = {}): MockManga {
  return {
    id: uuid(name),
    title: { 'ja-ro': `${name} no Hanashi` },
    altTitles: [{ en: name }, { ja: `${name}の話` }, { fr: `L'histoire de ${name}` }],
    description: `The story of ${name}, told slowly and with great care, over many chapters that nobody ever wants to end.\n\n---\n**Links:**\n- [Official](https://example.test)`,
    author: 'Kamiya Sora',
    artist: 'Aoki Ren',
    year: 2023,
    status: 'ongoing',
    rating: 'safe',
    tags: ['Romance', 'Comedy'],
    links: { al: '101', mal: '202' },
    cover: 'front.jpg',
    latest: uuid(`${name}/latest`),
    score: 8.2,
    follows: 4200,
    chapters: ['1', '2', '3', '3.5', '4'].map((number) => mockChapter(name, number)),
    ...overrides
  }
}

/** A page with its number encoded in its colour, so tests can tell pages apart. */
export function mockPage(index: number, width = 600, height = 900): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 40 + index * 12, g: 90, b: 140 } } })
    .jpeg({ quality: 80 })
    .toBuffer()
}

export interface MangaDexMock extends MockServer {
  library: MockManga[]
  /** Lets a test replace the reply to any request; return null to continue as normal. */
  intercept: ((path: string, query: URLSearchParams) => MockReply | null | Promise<MockReply | null>) | null
}

export async function startMangaDex(library: MockManga[]): Promise<MangaDexMock> {
  const pages = new Map<string, { name: string; bytes: Buffer }>()
  const pageOf = async (index: number) => {
    const known = pages.get(String(index))
    if (known) return known
    const bytes = await mockPage(index)
    const page = { name: `${index + 1}-${createHash('sha256').update(bytes).digest('hex')}.jpg`, bytes }
    pages.set(String(index), page)
    pages.set(page.name, page)
    return page
  }
  const cover = await sharp({ create: { width: 512, height: 728, channels: 3, background: '#6d3fd9' } }).jpeg().toBuffer()

  const entity = (manga: MockManga) => ({
    id: manga.id,
    type: 'manga',
    attributes: {
      title: manga.title,
      altTitles: manga.altTitles,
      description: { en: manga.description },
      isLocked: false,
      links: manga.links,
      originalLanguage: 'ja',
      lastVolume: '',
      lastChapter: '',
      publicationDemographic: 'shounen',
      status: manga.status,
      year: manga.year,
      contentRating: manga.rating,
      tags: manga.tags.map((name) => TAGS.find((tag) => tag.attributes.name.en === name)!),
      state: 'published',
      chapterNumbersResetOnNewVolume: false,
      availableTranslatedLanguages: [...new Set(manga.chapters.map((chapter) => chapter.language))],
      latestUploadedChapter: manga.latest,
      createdAt: manga.created ?? '2024-01-01T00:00:00+00:00'
    },
    relationships: [
      { id: uuid(manga.author), type: 'author', attributes: { name: manga.author } },
      { id: uuid(manga.artist), type: 'artist', attributes: { name: manga.artist } },
      { id: uuid(`${manga.id}/cover`), type: 'cover_art', attributes: { fileName: manga.cover } }
    ]
  })
  const chapterEntity = (manga: MockManga, chapter: MockChapter) => ({
    id: chapter.id,
    type: 'chapter',
    attributes: {
      volume: chapter.volume ?? null,
      chapter: chapter.number,
      title: chapter.title ?? null,
      translatedLanguage: chapter.language,
      externalUrl: chapter.externalUrl ?? null,
      isUnavailable: chapter.unavailable ?? false,
      publishAt: chapter.publishedAt,
      readableAt: chapter.publishedAt,
      pages: chapter.externalUrl ? 0 : chapter.pages
    },
    relationships: [
      { id: groupId(chapter.group), type: 'scanlation_group', attributes: { name: chapter.group } },
      { id: manga.id, type: 'manga' }
    ]
  })
  const listing = (data: object[], query: URLSearchParams, total = data.length): MockReply => {
    const [offset, limit] = [Number(query.get('offset') ?? 0), Number(query.get('limit') ?? 10)]
    return { body: { result: 'ok', response: 'collection', data: data.slice(offset, offset + limit), limit, offset, total } }
  }

  let mock: MangaDexMock | null = null
  const server = await startServer(async ({ method, path, query, body }) => {
    const intercepted = await mock?.intercept?.(path, query)
    if (intercepted) return intercepted
    const titles = mock?.library ?? library
    const parts = path.split('/').filter(Boolean)

    if (path === '/ping') return { body: 'pong', headers: { 'Content-Type': 'text/plain' } }
    if (path === '/report') return { body: {} }
    if (path === '/manga/tag') return { body: { result: 'ok', data: TAGS } }
    if (path === '/legacy/mapping' && method === 'POST') {
      const [legacy] = (JSON.parse(body) as { ids: number[] }).ids
      const manga = titles[legacy! - 1]
      return { body: { result: 'ok', data: manga ? [{ id: uuid('map'), type: 'mapping_id', attributes: { newId: manga.id } }] : [] } }
    }
    if (path === '/statistics/manga') {
      const wanted = query.getAll('manga[]')
      const statistics = Object.fromEntries(
        titles
          .filter((manga) => wanted.includes(manga.id))
          .map((manga) => [manga.id, { rating: { average: manga.score, bayesian: manga.score }, follows: manga.follows }])
      )
      return { body: { result: 'ok', statistics } }
    }
    if (path === '/manga') {
      const ids = query.getAll('ids[]')
      const text = query.get('title')?.toLowerCase()
      const included = query.getAll('includedTags[]')
      const excluded = query.getAll('excludedTags[]')
      const ratings = query.getAll('contentRating[]')
      const statuses = query.getAll('status[]')
      const group = query.get('group')
      const matches = titles.filter((manga) => {
        const tags = manga.tags.map(tagId)
        const names = [...Object.values(manga.title), ...manga.altTitles.flatMap((entry) => Object.values(entry))]
        const both = query.get('includedTagsMode') !== 'OR'
        return (
          (ids.length === 0 || ids.includes(manga.id)) &&
          (!text || names.some((name) => name.toLowerCase().includes(text))) &&
          (included.length === 0 || (both ? included.every((id) => tags.includes(id)) : included.some((id) => tags.includes(id)))) &&
          !excluded.some((id) => tags.includes(id)) &&
          (ratings.length === 0 || ratings.includes(manga.rating)) &&
          (statuses.length === 0 || statuses.includes(manga.status)) &&
          (!group || manga.chapters.some((chapter) => groupId(chapter.group) === group))
        )
      })
      const sorted = query.has('order[rating]')
        ? matches.toSorted((a, b) => b.score - a.score)
        : query.has('order[followedCount]')
          ? matches.toSorted((a, b) => b.follows - a.follows)
          : matches
      return listing(sorted.map(entity), query)
    }
    if (path === '/manga/random') return { body: { result: 'ok', data: entity(titles[0]!) } }
    if (parts[0] === 'manga') {
      const manga = titles.find((entry) => entry.id === parts[1])
      if (!manga) return null
      if (parts[2] === 'feed') {
        const languages = query.getAll('translatedLanguage[]')
        const chapters = manga.chapters.filter(
          (chapter) => (languages.length === 0 || languages.includes(chapter.language)) && (!chapter.unavailable || query.get('includeUnavailable') === '1')
        )
        return listing(chapters.map((chapter) => chapterEntity(manga, chapter)), query)
      }
      if (parts[2] === 'recommendation') {
        const others = titles.filter((entry) => entry !== manga)
        return {
          body: {
            result: 'ok',
            data: others.map((entry, index) => ({
              id: `${manga.id}_${entry.id}`,
              type: 'manga_recommendation',
              attributes: { score: 1 - index * 0.01 },
              relationships: [{ id: entry.id, type: 'manga' }]
            }))
          }
        }
      }
      return { body: { result: 'ok', data: entity(manga) } }
    }
    const findChapter = (id: string) =>
      titles.flatMap((manga) => manga.chapters.map((chapter) => ({ manga, chapter }))).find((entry) => entry.chapter.id === id)
    if (parts[0] === 'chapter') {
      const found = findChapter(parts[1]!)
      return found ? { body: { result: 'ok', data: chapterEntity(found.manga, found.chapter) } } : null
    }
    if (path.startsWith('/at-home/server/')) {
      const found = findChapter(parts[2]!)
      if (!found || found.chapter.unavailable) return null
      const names = (await Promise.all(Array.from({ length: found.chapter.pages }, (_, index) => pageOf(index)))).map((page) => page.name)
      return {
        body: { result: 'ok', baseUrl: `${server.url}/node`, chapter: { hash: found.chapter.id, data: names, dataSaver: names } }
      }
    }
    if (parts[0] === 'node') {
      const page = pages.get(parts.at(-1)!)
      return page ? { body: page.bytes, headers: { 'Content-Type': 'image/jpeg', 'X-Cache': 'HIT' } } : null
    }
    if (parts[0] === 'covers') return { body: cover, headers: { 'Content-Type': 'image/jpeg' } }
    return null
  })
  mock = Object.assign(server, { library, intercept: null })
  return mock
}
