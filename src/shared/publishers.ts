/**
 * Publishers that give chapters away on websites of their own, which Kuro shows inside its window.
 * A website is shown the way it is. All that Kuro takes from it are its address and the title of
 * the page, which say what chapter is open.
 */

import { numeric } from './chapters'
import type { Chapter, ChapterAccess } from './types'

export type PublisherId = 'mangaplus' | 'mangamillion'

export interface Publisher {
  id: PublisherId
  name: string
  /** Who runs it. */
  company: string
  home: string
  /** What it gives away, for people who don't know it. */
  offer: string
  /** Something its terms ask of readers, if they should hear about it before they go there. */
  terms?: string
  /** The website's own title search: where it is, and the field that takes the title. */
  search: { path: string; field: string }
  /** Finds the website's own number of a chapter in the path of its page. */
  chapter: RegExp
  /** What the page of a chapter is called while the chapter can be read. Holds the name of its series. */
  title: RegExp
}

export const PUBLISHERS: readonly Publisher[] = [
  {
    id: 'mangaplus',
    name: 'MANGA Plus',
    company: 'Shueisha',
    home: 'https://mangaplus.shueisha.co.jp/updates',
    offer: 'New chapters of One Piece, Dandadan and many others, on the day they come out in Japan. The first three and the latest three of a series are free.',
    terms: 'Its terms ask readers who are minors to have a parent’s consent.',
    search: { path: '/search_result', field: 'keyword' },
    chapter: /^\/viewer\/(\d+)\/?$/,
    title: /^(?:\[[^\]]*\]\s*)?(\S.*?) \| MANGA Plus$/
  },
  {
    id: 'mangamillion',
    name: 'MANGA MILLION',
    company: 'Shueisha',
    home: 'https://mangamillion.shueisha.co.jp/en',
    offer: 'The beginning of famous series, from One Piece and Naruto to Demon Slayer and Death Note. Usually around twenty chapters each, and more than a hundred of One Piece.',
    search: { path: '/en/search', field: 'text' },
    chapter: /^\/[\w-]+\/title\/\d+\/chapter\/(\d+)\/?$/,
    title: /^#\S+ of (\S.*?) \| MANGA MILLION$/
  }
]

export const publisher = (id: PublisherId): Publisher => PUBLISHERS.find((entry) => entry.id === id)!

/** The publisher an address belongs to. Only its exact, encrypted website counts. */
export function publisherOf(address: string | null): Publisher | null {
  const url = address === null ? null : URL.parse(address)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) return null
  return PUBLISHERS.find(({ home }) => new URL(home).host === url.host) ?? null
}

/** Says which chapter a page belongs to, whatever language it is in. Null for every other page. */
export function chapterPage(address: string | null): string | null {
  const publisher = publisherOf(address)
  const number = publisher && publisher.chapter.exec(new URL(address!).pathname)?.[1]
  return number ? `${publisher.id}/${number}` : null
}

/** The series that a page shows a chapter of. Chapters keep their page after they are no longer free, and only its title tells. */
export function seriesOnPage(address: string, title: string): string | null {
  return chapterPage(address) === null ? null : (publisherOf(address)!.title.exec(title.trim())?.[1] ?? null)
}

export const showsChapter = (address: string, title: string): boolean => seriesOnPage(address, title) !== null

/** Chapters of a series that stay free on MANGA Plus, counted from either end. */
const OPEN_CHAPTERS = 3

/**
 * MANGA Plus keeps the first three and the latest three chapters of a series open, and only the first
 * three once it has ended. MangaDex goes on listing the ones in between; this finds them.
 */
export function closedChapters(chapters: readonly Pick<Chapter, 'id' | 'number' | 'language' | 'externalUrl'>[], ended: boolean): Set<string> {
  const closed = new Set<string>()
  const own = chapters.filter(({ externalUrl }) => publisherOf(externalUrl)?.id === 'mangaplus')
  for (const translation of Map.groupBy(own, ({ language }) => language).values()) {
    const numbers = translation.map(({ number }) => numeric(number)).filter((number): number is number => Number.isInteger(number))
    const latest = [...new Set(numbers)].toSorted((a, b) => b - a).slice(0, OPEN_CHAPTERS)
    // Specials, such as 1202.5, are open for as long as the chapters around them.
    const from = ended ? Infinity : latest.length < OPEN_CHAPTERS ? -Infinity : latest.at(-1)!
    for (const { id, number } of translation) {
      const value = numeric(number)
      if (value !== null && value > OPEN_CHAPTERS && value < from) closed.add(id)
    }
  }
  return closed
}

/** Where a chapter can be read, given whether its publisher has closed it and whether its source has lost it. */
export function accessOf(externalUrl: string | null, closed: boolean, unavailable = false): ChapterAccess {
  if (unavailable) return 'gone'
  if (externalUrl === null) return 'pages'
  // Of some chapters MangaDex only knows the website, not the page.
  if (closed) return 'closed'
  return chapterPage(externalUrl) === null ? 'browser' : 'site'
}
