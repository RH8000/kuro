/**
 * Makes one list of chapters out of what several sources have of the same edition, and keeps track of
 * who offers what. A chapter keeps its key for as long as its number and the people behind it stay the
 * same, whichever sources come and go, because that is what the progress of readers hangs on.
 */

import { createHash } from 'node:crypto'
import { coverageOf, groupKey, numeric } from '@shared/chapters'
import { accessOf, closedChapters, publisherOf } from '@shared/publishers'
import { plainTitle } from '@shared/titles'
import type { ChapterAccess, Coverage, LocalizedTitle, MangaStatus, SourceChapter, SourceManga, Tag } from '@shared/types'

/** What one source has of an edition, best source first. */
export interface Part {
  sourceId: string
  key: string
  chapters: readonly SourceChapter[]
  /** Chapters that turned out not to open. */
  broken: ReadonlySet<string>
  /** Chapters that still gain pages. */
  growing?: ReadonlySet<string>
}

/** Where a chapter can come from. */
export interface Offer {
  sourceId: string
  /** The title and the chapter, in the words of the source. */
  listing: string
  key: string
  pageCount: number | null
  externalUrl: string | null
  /** The source lists it, but doesn't have its pages. */
  gone: boolean
}

export interface MergedChapter extends SourceChapter {
  /** Best one first. */
  offers: Offer[]
  grows: boolean
}

const hash = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 8)

/** Ranks an offer: pages that Kuro can show, then the website of a publisher, then nothing at all. */
const rank = ({ gone, externalUrl }: Offer): number => (gone ? 2 : externalUrl === null ? 0 : 1)

function placeOf(chapter: SourceChapter, volumeOrder: boolean): string {
  const [number, volume] = [numeric(chapter.number), numeric(chapter.volume)]
  if (number !== null) return volumeOrder ? `${volume ?? ''}.${number}` : String(number)
  return volume !== null ? `v${volume}` : 'x'
}

/** Who stands behind a chapter. Two sources with the same answer have the same thing. */
const makersOf = ({ groups }: SourceChapter): string => groups.map(plainTitle).filter(Boolean).toSorted().join('+')

export function mergeChapters(editionId: string, parts: readonly Part[], volumeOrder: boolean): MergedChapter[] {
  const merged = new Map<string, MergedChapter>()
  for (const { sourceId, key: listing, chapters, broken, growing } of parts) {
    const own = new Set<string>()
    // The oldest upload comes first, so that a second one of the same chapter doesn't change the key of the first.
    const byAge = chapters.toSorted((a, b) => (a.uploadedAt ?? 0) - (b.uploadedAt ?? 0))
    const keys = new Map<SourceChapter, string>()
    for (const chapter of byAge) {
      const makers = makersOf(chapter)
      // Without a number, only the name says which one it is.
      const name = numeric(chapter.number) === null ? plainTitle(chapter.title ?? '') || `${sourceId}/${chapter.key}` : ''
      const place = `${editionId}/${chapter.language}-${placeOf(chapter, volumeOrder)}`
      let key = `${place}-${makers || name ? hash(`${makers}\n${name}`) : '0'}`
      // A source that has the same thing twice has two different things.
      if (own.has(key)) key = `${place}-${hash(`${makers}\n${sourceId}/${chapter.key}`)}`
      own.add(key)
      keys.set(chapter, key)
    }
    for (const chapter of chapters) {
      const key = keys.get(chapter)!
      const offer: Offer = {
        sourceId,
        listing,
        key: chapter.key,
        pageCount: chapter.pageCount,
        externalUrl: chapter.externalUrl,
        gone: chapter.unavailable === true || (chapter.externalUrl === null && broken.has(chapter.key))
      }
      const known = merged.get(key)
      if (known) {
        known.offers.push(offer)
        known.title ??= chapter.title
        known.volume ??= chapter.volume
        known.uploadedAt ??= chapter.uploadedAt
      } else {
        merged.set(key, { ...chapter, key, offers: [offer], grows: false })
      }
      if (growing?.has(chapter.key)) merged.get(key)!.grows = true
    }
  }
  for (const chapter of merged.values()) {
    chapter.offers = chapter.offers.map((offer, index) => ({ offer, index })).toSorted((a, b) => rank(a.offer) - rank(b.offer) || a.index - b.index).map(({ offer }) => offer)
    const [best] = chapter.offers
    chapter.pageCount = best!.gone ? null : best!.pageCount
    chapter.externalUrl = best!.externalUrl
    if (best!.gone) chapter.unavailable = true
    else delete chapter.unavailable
  }
  return [...merged.values()]
}

// ─── How much of it can be read ─────────────────────────────────────────────

/** Where each chapter can be read. It is worked out just like in the libraries, so both always agree. */
export function accessesOf(chapters: readonly MergedChapter[], status: MangaStatus): Map<string, ChapterAccess> {
  const closed = closedChapters(
    chapters.map(({ key, number, language, externalUrl }) => ({ id: key, number, language, externalUrl })),
    status === 'completed' || status === 'cancelled'
  )
  return new Map(chapters.map(({ key, externalUrl, unavailable }) => [key, accessOf(externalUrl, closed.has(key), unavailable)]))
}

export interface LanguageCoverage extends Coverage {
  language: string
  /** When the latest chapter that can be read came out. */
  latestAt: number | null
  /** How many chapters each source has that can be read. */
  sources: Map<string, number>
  /** Publishers that some of the chapters are read at. */
  publishers: Set<string>
}

/** What can be read in each language, and thanks to whom. */
export function coverageByLanguage(chapters: readonly MergedChapter[], status: MangaStatus, volumeOrder: boolean): LanguageCoverage[] {
  const accesses = accessesOf(chapters, status)
  return [...Map.groupBy(chapters, ({ language }) => language)].map(([language, own]) => {
    const known = own.map((chapter, position) => ({ ...chapter, id: chapter.key, access: accesses.get(chapter.key)!, position }))
    const readable = known.filter(({ access }) => access === 'pages' || access === 'site')
    const sources = new Map<string, Set<string>>()
    const publishers = new Set<string>()
    for (const chapter of readable) {
      for (const offer of chapter.offers) {
        if (offer.gone) continue
        const numbers = sources.get(offer.sourceId) ?? new Set()
        sources.set(offer.sourceId, numbers.add(groupKey(chapter, volumeOrder)))
      }
      const publisher = publisherOf(chapter.externalUrl)
      if (publisher) publishers.add(publisher.id)
    }
    // Chapters on websites of publishers don't always say when they came out, and then nobody knows.
    const latestAt = readable.reduce((latest, { uploadedAt }) => Math.max(latest, uploadedAt ?? 0), 0)
    return {
      ...coverageOf(known, volumeOrder),
      language,
      latestAt: latestAt || null,
      sources: new Map([...sources].map(([sourceId, numbers]) => [sourceId, numbers.size])),
      publishers
    }
  })
}

// ─── What it is about ───────────────────────────────────────────────────────

/** A tag goes by its name, because every source has numbers of its own. */
export const tagId = (name: string): string =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

const sameTag = (tag: Tag): Tag => ({ ...tag, id: tagId(tag.name) })

/** One description out of several. The first one has the say, and the others fill in what it leaves open. */
export function mergeDetails(editionId: string, sourceId: string, parts: readonly SourceManga[]): SourceManga {
  const [main, ...others] = parts
  if (!main) throw new Error('An edition needs at least one description.')
  const all = [main, ...others]
  const first = <T>(pick: (manga: SourceManga) => T | null | undefined | ''): T | null => {
    for (const manga of all) {
      const value = pick(manga)
      if (value !== null && value !== undefined && value !== '') return value
    }
    return null
  }
  const titles = new Map<string, LocalizedTitle>()
  for (const entry of all.flatMap((manga) => (manga.altTitles.length ? manga.altTitles : [{ lang: 'en', title: manga.title }]))) {
    const name = `${entry.lang}\n${entry.title}`
    if (!titles.has(name)) titles.set(name, entry)
  }
  const tags = new Map<string, Tag>()
  for (const tag of all.flatMap((manga) => manga.tags).map(sameTag)) if (tag.id && !tags.has(tag.id)) tags.set(tag.id, tag)
  const people = (role: 'authors' | 'artists') => all.find((manga) => manga[role].length)?.[role] ?? []
  return {
    ...main,
    sourceId,
    key: editionId,
    altTitles: [...titles.values()],
    originalTitle: first((manga) => manga.originalTitle),
    description: first((manga) => manga.description) ?? '',
    authors: people('authors'),
    artists: people('artists'),
    year: first((manga) => manga.year),
    status: all.find((manga) => manga.status !== 'unknown')?.status ?? 'unknown',
    demographic: first((manga) => manga.demographic),
    // Whoever thinks it is for older readers is right.
    contentRating: strictest(all),
    originalLanguage: first((manga) => manga.originalLanguage),
    availableLanguages: [...new Set(all.flatMap((manga) => manga.availableLanguages))],
    tags: [...tags.values()],
    url: first((manga) => manga.url),
    externalIds: Object.assign({}, ...all.toReversed().map((manga) => manga.externalIds)),
    rating: first((manga) => manga.rating),
    follows: first((manga) => manga.follows),
    latestKey: null,
    longStrip: main.longStrip
  }
}

const STRICTNESS = ['unknown', 'safe', 'suggestive', 'erotica', 'pornographic'] as const

const strictest = (all: readonly SourceManga[]): SourceManga['contentRating'] =>
  all.map((manga) => manga.contentRating).reduce((a, b) => (STRICTNESS.indexOf(b) > STRICTNESS.indexOf(a) ? b : a))
