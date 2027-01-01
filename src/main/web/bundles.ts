/** Puts the single web pages of a comic together to chapters that can be read in one go. */

import { addressKey } from './address'
import { readChapterName, type ChapterEntry } from './finders'
import type { ChapterPlaces } from './format'
import type { Listed } from './order'

export interface Bundle extends Listed {
  /** Stays the same while a comic grows. */
  id: string
  /** The web pages, each with one page of the comic. */
  pages: string[]
  at: number | null
}

type WebPage = Pick<ChapterEntry, 'address' | 'name' | 'at'>

export function bundlePages(listed: WebPage[], places: ChapterPlaces, starts: { address: string; name: string }[], site: string): Bundle[] {
  const numbers = places.address ? numbering(places.address, site) : null
  const pages = numbers ? inNumberOrder(listed, numbers) : listed
  if (places.starts) return fromStarts(pages, starts, numbers)
  if (places.together === 'name') return byName(pages)
  const size = places.together ?? 1
  return Array.from({ length: Math.ceil(pages.length / size) }, (_, index) => {
    const part = pages.slice(index * size, (index + 1) * size)
    const first = index * size + 1
    const title = part.length > 1 ? `Pages ${first}–${first + part.length - 1}` : (part[0]!.name || `Page ${first}`)
    return {
      id: String(index + 1),
      name: title,
      number: String(index + 1),
      volume: null,
      title,
      pages: part.map(({ address }) => address),
      at: part.at(-1)!.at
    }
  })
}

// ─── Numbered addresses ─────────────────────────────────────────────────────

interface Numbering {
  read(address: string): number | null
  write(number: number): string
}

/** For comics whose web pages differ in nothing but a number. */
function numbering(pattern: string, site: string): Numbering | null {
  const place = '{number}'
  if (pattern.split(place).length !== 2 || /\*|\{(?!number\})/.test(pattern)) return null
  const [before, after] = new URL(pattern.replace(place, '0kuro0'), site).href.split('0kuro0') as [string, string]
  // The slash in front of the number has to stay, unlike the one at the end of an address.
  const [start, end] = [addressKey(`${before}0`).slice(0, -1), after.replace(/\/$/, '')]
  return {
    read: (address) => {
      const key = addressKey(address)
      const middle = key.startsWith(start) && key.endsWith(end) ? key.slice(start.length, end ? -end.length : undefined) : ''
      return /^\d{1,7}$/.test(middle) ? Number(middle) : null
    },
    write: (number) => `${before}${number}${after}`
  }
}

function inNumberOrder(pages: WebPage[], numbers: Numbering): WebPage[] {
  const read = pages.map((page) => ({ page, number: numbers.read(page.address) }))
  if (read.some(({ number }) => number === null)) return pages
  return read.toSorted((a, b) => a.number! - b.number!).map(({ page }) => page)
}

/** Pages that belong to no chapter yet, such as a cover or a word of welcome. */
const BEGINNING = 'Before the first chapter'

// ─── Lists that say where chapters begin ────────────────────────────────────

/** Where a web page is on its website, which may all be in the part behind the question mark. */
function placeOf(address: string): string {
  const { pathname, search } = new URL(address)
  return (pathname.replace(/^\/|\/$/g, '') + search) || 'start'
}

function fromStarts(pages: WebPage[], starts: { address: string; name: string }[], numbers: Numbering | null): Bundle[] {
  const names = new Map(starts.map(({ address, name }) => [addressKey(address), name]))
  const bundles: (Bundle & { first: WebPage })[] = []
  for (const page of pages) {
    const name = names.get(addressKey(page.address))
    const last = bundles.at(-1)
    if (name === undefined && last) {
      last.pages.push(page.address)
      last.at = page.at ?? last.at
      continue
    }
    const read = name === undefined ? { number: null, volume: null, title: BEGINNING } : readChapterName(name, null, '')
    bundles.push({ ...read, id: placeOf(page.address), name: name ?? BEGINNING, pages: [page.address], at: page.at, first: page })
  }
  // Menus like to forget a page here and there. Where nearly every number is a page, the rest are too.
  const listed = numbers ? pages.map(({ address }) => numbers.read(address)).filter((number): number is number => number !== null) : []
  const [low, high] = [listed[0] ?? 0, listed.at(-1) ?? 0]
  if (numbers && listed.length === pages.length && listed.length >= (high - low + 1) * 0.8) {
    for (const [index, bundle] of bundles.entries()) {
      const from = numbers.read(bundle.first.address)!
      const to = index + 1 < bundles.length ? numbers.read(bundles[index + 1]!.first.address)! - 1 : high
      bundle.pages = Array.from({ length: to - from + 1 }, (_, step) => numbers.write(from + step))
    }
  }
  return bundles.map(({ first: _first, ...bundle }) => bundle)
}

// ─── Pages with names like “The Red Hall 12” ────────────────────────────────

const PAGE_NUMBER = /[\s:–—-]*(?:(?<!\p{L})(?:page|pg|p|part)\.?\s*)?#?\s*\d{1,4}[a-z]?(?:\s*[+&–-]\s*\d{1,4})?\s*$/iu
const COVER = /[\s:–—-]*\bcover\s*$/i

export const chapterPart = (name: string): string => name.replace(COVER, '').replace(PAGE_NUMBER, '').trim()

const slug = (text: string): string =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

function byName(pages: WebPage[]): Bundle[] {
  const bundles = new Map<string, Bundle>()
  let current: Bundle | null = null
  for (const page of pages) {
    const name = chapterPart(page.name)
    const id: string = slug(name) || current?.id || 'pages'
    // Names often bring their own number, as in “Chapter 3”.
    current = bundles.get(id) ?? { ...readChapterName(name, null, ''), id, name, pages: [], at: page.at }
    current.pages.push(page.address)
    current.at = page.at ?? current.at
    bundles.set(id, current)
  }
  return [...bundles.values()].map((bundle) => (bundle.name ? bundle : { ...bundle, name: bundles.size > 1 ? BEGINNING : 'All pages', title: bundles.size > 1 ? BEGINNING : 'All pages' }))
}
