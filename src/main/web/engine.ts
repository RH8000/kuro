/**
 * Turns web pages into lists, series, chapters and pages. It follows the source file where that
 * says where to look, and Kuro's own finders everywhere else. It only ever sees text that has been
 * fetched already, and runs on a thread of its own: see worker.ts.
 */

import type { Element } from 'domhandler'
import { AppError } from '@shared/errors'
import type { MangaStatus } from '@shared/types'
import { AddressPattern, addressKey, isImageAddress, tidyAddress } from './address'
import { parseDate } from './dates'
import { isAside, linkOf, linksIn, readPage, select, type HtmlPage, type Page, type WebReply } from './document'
import {
  chapterEntry,
  entriesOf,
  factsOf,
  listKey,
  nameOf,
  nextOf,
  nextOfList,
  originOf,
  parentOf,
  partsOf,
  pictureFor,
  pictureGroups,
  readChapterName,
  statusOf,
  type ChapterEntry,
  type Entry,
  type Facts
} from './finders'
import { chapterShape, type ListPlaces, type SourceFile } from './format'
import { spots, valueOf, valuesOf, whole, type Spot } from './rules'
import { isForAdults, surveyPage, type Survey } from './survey'

export interface ListEntry {
  address: string
  title: string
  cover: string | null
}

export interface ListResult {
  entries: ListEntry[]
  /** Where the list goes on. */
  next: string | null
}

export interface SeriesResult extends Facts {
  /** The page for people, when the series was read from something else. */
  page: string | null
  adult: boolean
}

export interface ChaptersResult {
  /** In the order of the page. */
  chapters: ChapterEntry[]
  /** The first page of each chapter, where the list is one of single pages. */
  starts: { address: string; name: string }[]
  next: string | null
}

export interface PagesResult {
  pictures: string[]
  /** Every web page of the chapter, when it is spread over several. */
  parts: string[]
  /** There can't be more parts than these. */
  complete: boolean
  /** The web page to turn to, where a source file says that chapters go on that way. */
  next: string | null
}

const MIN_SCORE = 1

export class WebEngine {
  constructor(private readonly now: () => number = Date.now) {}

  list(reply: WebReply, file: SourceFile, places: ListPlaces): ListResult {
    const page = readPage(reply)
    const area = areaOf(page, places.within)
    if (!area) return { entries: [], next: null }
    const pattern = file.series?.address ? new AddressPattern(file.series.address, file.site) : null
    const entries = new Map<string, ListEntry>()
    const add = (address: string | null, title: string, cover: string | null) => {
      if (!address || !title) return
      const known = entries.get(address)
      entries.set(address, { address, title: known?.title ?? title, cover: known?.cover ?? cover })
    }
    if (places.items || page.kind === 'json') {
      for (const spot of spots(page, places.items ?? '*', area)) {
        const link = valueOf(page, places.link ?? '', spot, 'link')
        const entry = link && 'element' in spot && page.kind === 'html' ? entryFor(page, spot.element as Element, link) : null
        add(
          link && (pattern?.match(link) ?? link),
          (places.title ? valueOf(page, places.title, spot, 'text') : null) ?? (entry ? nameOf(entry) : ''),
          places.cover ? valueOf(page, places.cover, spot, 'picture') : page.kind === 'html' && entry ? pictureFor(page, entry) : null
        )
      }
    } else if (pattern && 'element' in area) {
      const own = listKey(page.url)
      const links = linksIn(page, area.element, (address) => pattern.match(address) !== null).flatMap(({ address, element }) => {
        const match = pattern.match(address)
        // The other parts of this list are no series, even if their addresses look like it.
        return match && element.name !== 'option' && listKey(match) !== own ? [{ address: match, element }] : []
      })
      // What is popular is often shown beside a list, and beside a search that found nothing.
      for (const entry of entriesOf(links)) {
        if (!places.within && entry.elements.every(isAside)) continue
        add(entry.address, (places.title && entry.card && valueOf(page, places.title, { element: entry.card }, 'text')) || nameOf(entry), pictureFor(page, entry))
      }
    }
    const next = places.next ? valueOf(page, places.next, whole(page), 'link') : page.kind === 'html' ? nextOfList(page) : null
    return { entries: [...entries.values()], next }
  }

  series(reply: WebReply, file: SourceFile): SeriesResult {
    const page = readPage(reply)
    const places = file.series ?? {}
    const all = whole(page)
    const facts = page.kind === 'html' ? factsOf(page) : factsIn(page.value, page.base)
    const text = (rule: typeof places.title) => (rule ? valueOf(page, rule, all, 'text') : null)
    const texts = (rule: typeof places.title, fallback: string[]) => (rule ? valuesOf(page, rule, all, 'text').flatMap((value) => value.split(/\s*[,;]\s*/)).filter(Boolean).slice(0, 30) : fallback)
    const status = text(places.status)
    const year = /\d{4}/.exec(text(places.year) ?? '')
    const tags = texts(places.tags, facts.tags)
    const origin = places.tags ? originOf(tags) : { language: facts.originalLanguage, longStrip: facts.longStrip }
    return {
      ...facts,
      title: text(places.title) ?? facts.title,
      cover: places.cover ? valueOf(page, places.cover, all, 'picture') : facts.cover,
      description: (places.description ? valueOf(page, places.description, all, 'prose') : null) ?? facts.description,
      authors: texts(places.authors, facts.authors),
      artists: texts(places.artists, facts.artists),
      tags,
      status: status === null ? facts.status : statusOf(status),
      year: year ? Number(year[0]) : facts.year,
      originalLanguage: file.originalLanguage ?? origin.language,
      longStrip: file.longStrip ?? origin.longStrip,
      page: places.page ? valueOf(page, places.page, all, 'link') : page.kind === 'json' ? null : page.url,
      adult: page.kind === 'html' && isForAdults(page)
    }
  }

  chapters(reply: WebReply, file: SourceFile, series: { address: string; title: string }): ChaptersResult {
    const page = readPage(reply)
    const places = file.chapters ?? {}
    const area = areaOf(page, places.within)
    if (!area) return { chapters: [], starts: [], next: null }
    const language = file.language ?? null
    let { address: shape } = places
    if (!shape && !places.items && page.kind === 'html') shape = likeliest(page, file.site, series.address, this.now())
    const pattern = shape ? new AddressPattern(shape, file.site, series.address) : null
    const fits = (address: string): string | null => {
      const found = pattern ? pattern.match(address) : address
      return found !== null && addressKey(found) !== addressKey(series.address) ? found : null
    }
    const chapters = new Map<string, ChapterEntry>()
    const add = (address: string, given: { name: string; at: number | null; number?: string | null; volume?: string | null }) => {
      if (chapters.has(address)) return
      const read = readChapterName(given.name, address, series.title)
      const number = given.number ? (/\d+(?:\.\d+)?/.exec(given.number)?.[0] ?? null) : null
      const volume = given.volume ? (/\d+(?:\.\d+)?/.exec(given.volume)?.[0] ?? null) : null
      chapters.set(address, {
        address,
        name: given.name,
        at: given.at,
        number: number === null ? read.number : String(Number(number)),
        volume: volume === null ? read.volume : String(Number(volume)),
        title: read.title && read.title === number ? null : read.title
      })
    }

    if (places.items) {
      for (const spot of spots(page, places.items, area)) {
        const link = 'element' in spot && spot.element.type === 'tag' && spot.element.name === 'option' && !places.link ? null : valueOf(page, places.link ?? '', spot, 'link')
        const address = link && (fits(link) ?? (places.address ? null : link))
        if (!address) continue
        const entry = 'element' in spot && page.kind === 'html' ? entryFor(page, spot.element as Element, link) : null
        const found = entry ? chapterEntry(entry, this.now(), language) : { name: '', at: null }
        const text = (rule: typeof places.name) => (rule ? valueOf(page, rule, spot, 'text') : null)
        const date = text(places.date)
        add(address, {
          name: places.name ? (text(places.name) ?? '') : found.name,
          at: places.date ? moment(date, this.now(), language) : found.at,
          number: text(places.number),
          volume: text(places.volume)
        })
      }
    } else if (pattern && page.kind === 'html' && 'element' in area) {
      const links = linksIn(page, area.element, (address) => fits(address) !== null).flatMap(({ address, element }) => {
        const match = fits(address)
        return match ? [{ address: match, element }] : []
      })
      // A menu of every page has them in order, which links to a few of them would mix up.
      const menu = places.starts ? links.filter(({ element }) => element.name === 'option') : []
      const ordered = menu.length * 2 > links.length ? [...menu, ...links.filter((link) => link.element.name !== 'option')] : links
      for (const entry of entriesOf(ordered)) add(entry.address, chapterEntry(entry, this.now(), language))
    }

    const starts = new Map<string, string>()
    if (places.starts && page.kind === 'html') {
      const marked = select(places.starts, page.root).flatMap((element) => {
        const link = linkOf(element, page.base)
        const address = link && fits(link)
        return address ? [{ address, element }] : []
      })
      for (const entry of entriesOf(marked)) starts.set(entry.address, chapterEntry(entry, this.now(), language).name)
    }
    const next = places.next ? valueOf(page, places.next, whole(page), 'link') : page.kind === 'html' ? nextOfList(page) : null
    return { chapters: [...chapters.values()], starts: [...starts].map(([address, name]) => ({ address, name })), next }
  }

  pages(reply: WebReply, file: SourceFile, chapter: string): PagesResult {
    const page = readPage(reply)
    const places = file.pages ?? {}
    const area = areaOf(page, places.within)
    if (!area) return { pictures: [], parts: [], complete: true, next: null }
    let pictures: string[]
    if (places.items) pictures = valuesOf(page, places.items, area, 'picture')
    else if (page.kind === 'json') pictures = picturesInValue('value' in area ? area.value : page.value, page.base)
    else {
      const [best] = 'element' in area ? pictureGroups(page, area.element) : []
      pictures = best && (best.score >= MIN_SCORE || places.within) ? best.pictures : []
    }
    const shape = chapterShape(file)
    const pattern = shape ? new AddressPattern(shape, file.site) : null
    const isChapter = (address: string) => addressKey(address) !== addressKey(chapter) && pattern?.match(address) != null
    const parts = places.links
      ? { addresses: valuesOf(page, places.links, area, 'link'), complete: true }
      : page.kind === 'html' && pattern && !places.continues
        ? partsOf(page, chapter, isChapter)
        : { addresses: [], complete: true }
    let next = places.next ? valueOf(page, places.next, whole(page), 'link') : places.continues && page.kind === 'html' ? nextOf(page) : null
    // Unless chapters are strung together, the next one is none of this one's business.
    if (next && !places.continues && isChapter(next)) next = null
    return { pictures, parts: parts.addresses, complete: parts.complete, next }
  }

  /** The series a chapter belongs to, as its own page says. */
  parent(reply: WebReply, file: SourceFile, chapter: string): string | null {
    const page = readPage(reply)
    if (page.kind !== 'html' || !file.series?.address) return null
    const pattern = new AddressPattern(file.series.address, file.site)
    return parentOf(page, chapter, (address) => pattern.match(address))
  }

  survey(reply: WebReply, site: string, series: string | null): Survey {
    const page = readPage(reply)
    if (page.kind !== 'html') throw new AppError('invalid', 'That address leads to data, not to a page Kuro can look around on.')
    return surveyPage(page, site, series, this.now())
  }
}

/** The part of a page a list or its pictures are limited to. A page without that part has nothing to offer. */
const areaOf = (page: Page, within: string | undefined): Spot | null => (within ? (spots(page, within)[0] ?? null) : whole(page))

/** An entry that a source file points out, seen the way Kuro sees those it finds by itself. */
function entryFor(page: HtmlPage, element: Element, address: string): Entry {
  const links = linksIn(page, element).filter((link) => link.address === address)
  return { address, elements: links.length ? links.map((link) => link.element) : [element], card: element }
}

/** The kind of links on a page that looks most like its chapters. */
function likeliest(page: HtmlPage, site: string, series: string, now: number): string | undefined {
  const best = surveyPage(page, site, series, now).kinds.toSorted((a, b) => b.chapterScore - a.chapterScore)[0]
  return best && best.chapterScore > 2 ? best.pattern : undefined
}

/** A date as text, or as the seconds or milliseconds a server counts in. */
function moment(value: string | null, now: number, language: string | null): number | null {
  if (value === null) return null
  if (/^\d{10}(?:\.\d+)?$/.test(value)) return Number(value) * 1000
  if (/^\d{13}$/.test(value)) return Number(value)
  const time = Date.parse(value)
  return parseDate(value, now, language) ?? (/^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(time) ? time : null)
}

// ─── JSON ───────────────────────────────────────────────────────────────────

/** The usual names of things, for replies that nobody has described in detail. */
function factsIn(value: unknown, base: string): Facts {
  const holder = [value, (value as { data?: unknown } | null)?.data].find((entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry)) as Record<string, unknown> | undefined
  const find = (pattern: RegExp): unknown => Object.entries(holder ?? {}).find(([name, entry]) => pattern.test(name) && entry)?.[1]
  const text = (pattern: RegExp): string => {
    const found = find(pattern)
    return typeof found === 'string' || typeof found === 'number' ? String(found) : ''
  }
  const names = (pattern: RegExp): string[] => {
    const found = find(pattern)
    const entries = Array.isArray(found) ? (found as unknown[]) : typeof found === 'string' ? found.split(/\s*[,;]\s*/) : []
    return entries.map((entry) => (typeof entry === 'string' ? entry : ((entry as { name?: unknown } | null)?.name ?? ''))).filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  }
  const tags = names(/^(?:genres?|tags?|categories)$/i)
  const cover = text(/^(?:cover(?:_?(?:url|image))?|image|thumbnail|thumb|poster)$/i)
  const origin = originOf([text(/^(?:type|format)$/i), ...tags])
  const year = /\d{4}/.exec(text(/^(?:year|released?|release_date)$/i))
  const status: MangaStatus = statusOf(text(/^status$/i))
  return {
    title: text(/^(?:title|name)$/i),
    otherTitles: names(/^alt(?:ernative)?_?(?:titles?|names?)$/i),
    cover: cover ? tidyAddress(cover, base) : null,
    description: text(/^(?:description|synopsis|summary)$/i),
    authors: names(/^authors?$/i),
    artists: names(/^artists?$/i),
    tags,
    status,
    year: year ? Number(year[0]) : null,
    originalLanguage: origin.language,
    longStrip: origin.longStrip
  }
}

/** Every address of a picture in a JSON reply. */
function picturesInValue(value: unknown, base: string): string[] {
  const found = new Set<string>()
  const visit = (entry: unknown) => {
    if (typeof entry === 'string') {
      const address = isImageAddress(entry) ? tidyAddress(entry, base) : null
      if (address) found.add(address)
    } else if (typeof entry === 'object' && entry !== null) for (const inner of Object.values(entry)) visit(inner)
  }
  visit(value)
  return [...found]
}
