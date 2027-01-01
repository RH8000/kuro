/**
 * A look around a web page nobody has described yet: which lists of links are on it, which of them
 * could be series or chapters, where it can be searched and which pictures stand out.
 */

import type { Element } from 'domhandler'
import { addressKey, AddressPattern, fillSeries, isImageAddress, isSameSite, learnPatterns } from './address'
import { ancestorsOf, attribute, clean, isAside, labelsOf, linksIn, menuOf, picturesIn, select, textOf, type HtmlPage, type Link } from './document'
import {
  areaFor,
  chapterEntry,
  documentTitle,
  entriesOf,
  languageOf,
  listKey,
  menuSelector,
  nameOf,
  nextOf,
  numberInAddress,
  pictureFor,
  pictureGroups,
  siteNameOf,
  soundsLikeChapter,
  titleOf,
  type PictureGroup
} from './finders'

/** Links whose addresses are built alike, and which are therefore probably alike themselves. */
export interface LinkKind {
  pattern: string
  /** The part of the page that holds them, where the addresses alone could belong to anything. */
  within: string | null
  addresses: string[]
  /** Finds the links to where chapters begin, on lists of every single page that have those as well. */
  starts: string | null
  /** The first few and the last, for showing and comparing. */
  samples: { address: string; name: string; cover: string | null }[]
  /** How much they look like the chapters of a series. Above two is likely. */
  chapterScore: number
  /** How much they look like a list of series. Above two is likely. */
  seriesScore: number
}

export interface Survey {
  url: string
  title: string
  documentTitle: string
  siteName: string | null
  language: string | null
  /** The website says that it is for adults. */
  adult: boolean
  /** The page asks visitors to prove that they are people. */
  challenge: boolean
  /** There is hardly anything on the page until a script has filled it in. */
  scripted: boolean
  kinds: LinkKind[]
  groups: PictureGroup[]
  /** All pictures on the page, for telling which ones are on every other page as well. */
  pictures: string[]
  /** Where the series is that the chapter on this page may belong to, the likeliest first. */
  parents: string[]
  /** Links that promise a list of all series or of everything that came out so far. */
  guides: { address: string; text: string; to: 'series' | 'archive' }[]
  /** Addresses of searches, with `{query}` in them. */
  searches: string[]
  /** Address of the parts of the list on this page, with `{page}` in it. */
  listPages: string | null
  next: string | null
}

const MAX_ADDRESSES = 6000
const SAMPLE = 60

export function surveyPage(page: HtmlPage, site: string, series: string | null, now: number): Survey {
  const links = linksIn(page).filter(({ address }) => isSameSite(address, site) && !isImageAddress(address))
  const title = titleOf(page)
  const body = select('body', page.root)[0]
  const kinds = kindsOf(page, links, site, series, now)
  return {
    url: page.url,
    title,
    documentTitle: documentTitle(page),
    siteName: siteNameOf(page),
    language: languageOf(page),
    adult: isForAdults(page),
    challenge: isChallenge(page),
    scripted: (body ? textOf(body).length : 0) < 400 && links.length < 12 && select('script', page.root).length > 0,
    kinds,
    groups: pictureGroups(page)
      .slice(0, 8)
      .map((group) => ({ ...group, pictures: group.pictures.slice(0, 600) })),
    pictures: picturesIn(page).slice(0, 2000).map(({ address }) => address),
    parents: parentsOf(page, links, title),
    guides: guidesOf(page, links),
    searches: searchesOf(page, site),
    listPages: listPagesOf(page, links),
    next: nextOf(page)
  }
}

// ─── Kinds of links ─────────────────────────────────────────────────────────

const SERVICE =
  /\/(?:genres?|tags?|labels?|categor(?:y|ies)|authors?|artists?|users?|profiles?|login|log-in|register|sign-?(?:in|up)|accounts?|contact(?:-us)?|about(?:-us)?|privacy(?:-policy)?|terms|dmca|faqs?|help|donate|support|store|shop|cart|search|feeds?|rss|wp-(?:admin|content|includes|login|json)|status|types?|years?|groups?|scanlators?|teams?|members?|forums?|random|bookmarks?|history|settings|cdn-cgi|sort|order|filter)(?:[/?]|$)/i
const SERIES_PATH = /\/(?:manga|manhwa|manhua|series|comics?|webcomics?|titles?|webtoons?|books?|projects?|works?|toons?|obras?|stories|comic-series)\//i
const CHAPTER_PATH = /\/(?:chapters?|read|reader|viewer|episodes?|ep|ch|comics?|strips?|pages?)\b/i

const share = <T>(items: T[], test: (item: T) => boolean): number => (items.length ? items.filter(test).length / items.length : 0)

/** An address without its language, as in `/en/comics` and `/pt-br/comics`. */
const withoutLanguage = (address: string): string => addressKey(address).replace(/\/[a-z]{2}(?:[-_][a-z]{2,4})?(?=\/|$)/gi, '')

/** Some from everywhere in a long list. */
const spread = <T>(items: T[], count: number): T[] =>
  items.length <= count ? items : Array.from({ length: count }, (_, index) => items[Math.floor((index * (items.length - 1)) / (count - 1))]!)

function kindsOf(page: HtmlPage, links: Link[], site: string, series: string | null, now: number): LinkKind[] {
  const own = addressKey(page.url)
  const front = addressKey(site)
  const language = languageOf(page)
  const addresses = [...new Set(links.map(({ address }) => address))].filter((address) => ![own, front].includes(addressKey(address))).slice(0, MAX_ADDRESSES)
  const lists = new Map(links.map(({ address, element }) => [address, listOf(element)]))
  const alike = (numbers: string[], words: string[]) => {
    const shared = new Set(numbers.map((address) => lists.get(address)))
    return share(words, (address) => shared.has(lists.get(address))) > 0.5
  }
  return learnPatterns(addresses, site, series, alike)
    .map(({ text: pattern, members }): LinkKind => {
      const chosen = new Set(members)
      const inside = links.filter(({ address }) => chosen.has(address))
      const entries = entriesOf(inside)
      const sample = spread(entries, SAMPLE)
      const described = sample.map((entry) => ({ entry, ...chapterEntry(entry, now, language), cover: pictureFor(page, entry), title: nameOf(entry) }))
      const isOwn = /\{(?:series|id)\}/.test(pattern)
      const spoken = share(described, ({ name, entry }) => soundsLikeChapter(name) || (numberInAddress(entry.address) !== null && /(?:chapter|episode)[-_.]?\d/i.test(entry.address)))
      const aside = share(sample, ({ elements }) => elements.every(isAside))
      const covered = share(described, ({ cover }) => cover !== null)
      const numbered = share(described, ({ name }) => /\d/.test(name))
      const size = Math.min(Math.log10(members.length), 2)
      const isTranslation = share(members, (address) => withoutLanguage(address) === withoutLanguage(page.url)) > 0.5
      const isService = isTranslation || SERVICE.test(pattern) || (/\/page\/\{number\}/.test(pattern) && members.length < 12) || /[?&](?:replytocom|share|sort|order|page|paged)=/.test(pattern)
      const isList = series !== null && new RegExp(String.raw`^\{series\}/(?:page|p)/\{number\}`).test(pattern)

      const dated = share(described, ({ at }) => at !== null)
      let chapterScore = 3 * spoken + (numbered > 0.6 ? 1 : 0) + (isOwn ? 1.5 : 0) + dated + 0.7 * size - 3 * aside
      if (/\{number\}/.test(pattern)) chapterScore += 0.5
      if (CHAPTER_PATH.test(pattern)) chapterScore += 1
      if (members.length < 2 && !isOwn) chapterScore -= 2

      let seriesScore = 2 * covered + 0.5 * size + (members.length >= 4 ? 0.5 : 0) - 3 * spoken - 2 * aside - 1.5 * dated
      const isNamed = SERIES_PATH.test(`${pattern}/`)
      if (isNamed) seriesScore += 1.5
      if (share(described, ({ title }) => title.length > 1) < 0.5) seriesScore -= 2
      if (matches(pattern, site, page.url)) seriesScore += isNamed || covered > 0.3 ? 2 : 0.5
      if (isOwn) seriesScore -= 4

      // Those in the main part of the page, and with a cover if there are any, are the most typical.
      const typical = described.filter(({ entry }) => !entry.elements.every(isAside))
      const withCover = spoken < 0.3 ? typical.filter(({ cover }) => cover !== null) : []
      const shown = withCover.length ? withCover : typical.length ? typical : described
      const samples = [...shown.slice(0, 5), ...shown.slice(5).slice(-3)]
      return {
        pattern,
        within: isOwn ? null : areaOf(page, links, inside, site, pattern),
        addresses: members,
        starts: startsOf(page, inside),
        samples: samples.map(({ entry, name, title, cover }) => ({ address: entry.address, name: spoken > 0.3 || !title ? name : title, cover })),
        chapterScore: isService || isList ? -5 : chapterScore,
        seriesScore: isService ? -5 : seriesScore
      }
    })
    .toSorted((a, b) => Math.max(b.chapterScore, b.seriesScore) - Math.max(a.chapterScore, a.seriesScore))
    .slice(0, 24)
}

function matches(pattern: string, site: string, address: string): boolean {
  if (/\{(?:series|id)\}/.test(pattern)) return false
  return new AddressPattern(pattern, site).match(address) !== null
}

/** Only needed where a page has more links like these than the list itself, such as the latest of every series. */
function areaOf(page: HtmlPage, links: Link[], inside: Link[], site: string, pattern: string): string | null {
  const fits = new AddressPattern(pattern, site)
  const alike = links.filter(({ address }) => fits.match(address) !== null)
  const main = inside.filter(({ element }) => element.name !== 'option' && !isAside(element)).map(({ element }) => element)
  const [menu] = [...Map.groupBy(inside.filter(({ element }) => element.name === 'option'), ({ element }) => menuOf(element))].toSorted(([, a], [, b]) => b.length - a.length)
  if (menu?.[0] && menu[1].length > main.length) {
    const known = new Set(menu[1].map(({ address }) => address))
    return alike.some(({ address }) => !known.has(address)) ? menuSelector(page, menu[0]) : null
  }
  // The part of the page with most of them is the list, whatever else mentions a few.
  const lists = Map.groupBy(main, (element) => listOf(element))
  const [largest] = [...lists.values()].toSorted((a, b) => b.length - a.length)
  if (!largest || largest.length < 2 || largest.length < main.length * 0.5) return null
  const chosen = new Set(largest)
  const others = alike.map(({ element }) => element).filter((element) => !chosen.has(element) && element.name !== 'option')
  return others.length ? areaFor(page, largest, others) : null
}

/** A menu may list every page of a comic while the links around it only lead to where chapters begin. */
function startsOf(page: HtmlPage, inside: Link[]): string | null {
  const listed = new Set(inside.filter(({ element }) => element.name === 'option').map(({ address }) => address))
  const links = inside.filter(({ element }) => element.name !== 'option' && !isAside(element))
  const [largest] = [...Map.groupBy(links, ({ element }) => listOf(element)).values()].toSorted((a, b) => b.length - a.length)
  const starts = new Set(largest?.map(({ address }) => address))
  if (starts.size < 3 || listed.size < starts.size * 3 || share([...starts], (address) => listed.has(address)) < 0.8) return null
  const chosen = new Set(largest)
  const area = areaFor(page, largest!.map(({ element }) => element), links.filter((link) => !chosen.has(link)).map(({ element }) => element))
  return area ? `${area} a` : 'a'
}

/** How many elements of each kind there are right inside another. Counting them for every entry of a long list takes minutes. */
const contents = new WeakMap<Element, Map<string, number>>()

function countIn(parent: Element, name: string): number {
  let counts = contents.get(parent)
  if (!counts) {
    counts = new Map()
    for (const node of parent.children) if (node.type === 'tag') counts.set(node.name, (counts.get(node.name) ?? 0) + 1)
    contents.set(parent, counts)
  }
  return counts.get(name) ?? 0
}

/** The list an entry is in: the closest part of the page with several entries of its shape. */
function listOf(element: Element): Element | null {
  let current: Element = element
  for (let level = 0; level < 6 && current.parent?.type === 'tag'; level++) {
    if (countIn(current.parent, current.name) >= 3) return current.parent
    current = current.parent
  }
  return current
}

// ─── Finding the way ────────────────────────────────────────────────────────

const SERIES_GUIDE = /^(?:(?:all |our |the )?(?:manga|manhwa|manhua|series|comics|webtoons?|titles|projects|works|books|stories)(?: (?:list|directory|library))?|browse(?: all)?|directory|library|catalog(?:ue)?|explore|list|a ?- ?z(?: list)?|proyectos|catálogo|biblioteca)$/i
const SERIES_ADDRESS = /\/(?:manga|manga-?list|list-?manga|manhwa|series|series-?list|all-?series|comics|comic-?list|browse|directory|library|projects?|catalog(?:ue)?|webtoons?|titles?|explore|all|a-z)(?:\.html?|\.php)?\/?$/i
const ARCHIVE_GUIDE = /^(?:(?:comic |the |full |story )?archives?(?: page)?|all (?:pages|strips|episodes|chapters|comics)|(?:table of )?contents|episodes?|chapters?(?: list)?|webcomics?|read (?:it |the comic )?(?:from the )?(?:start|beginning)|(?:the )?comics?|archiv|archivos?|index)$/i
const ARCHIVE_ADDRESS = /\/(?:archives?|comic\/archive|episodes?|chapters?|contents|toc|webcomics?|comics?)(?:\.html?|\.php)?\/?$/i
const ELSEWHERE = /random|latest|today|newest|\/feed|\/tags?\/|\/category\//i

function guidesOf(page: HtmlPage, links: Link[]): Survey['guides'] {
  const found = new Map<string, Survey['guides'][number] & { score: number }>()
  const own = addressKey(page.url)
  for (const { address, element } of links) {
    if (element.name === 'option' || addressKey(address) === own || ELSEWHERE.test(address)) continue
    const text = clean(textOf(element) || attribute(element, 'title') || select('img[alt]', element).map((image) => attribute(image, 'alt')).join(' '))
    const { pathname } = new URL(address)
    const archive = (ARCHIVE_GUIDE.test(text) ? 2 : 0) + (ARCHIVE_ADDRESS.test(pathname) ? 1.5 : 0) + (/archive/i.test(pathname) ? 0.5 : 0)
    const series = (SERIES_GUIDE.test(text) ? 2 : 0) + (SERIES_ADDRESS.test(pathname) ? 1.5 : 0)
    const score = Math.max(archive, series)
    if (score < 1.5 || (found.get(address)?.score ?? 0) >= score) continue
    found.set(address, { address, text: text.slice(0, 80), to: series >= archive ? 'series' : 'archive', score })
  }
  return [...found.values()]
    .toSorted((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ address, text, to }) => ({ address, text, to }))
}

function parentsOf(page: HtmlPage, links: Link[], title: string): string[] {
  const own = addressKey(page.url)
  const slug = own.split('?')[0]!.split('/').at(-1) ?? ''
  const front = own.split(/[/?]/)[0]!
  const scores = new Map<string, number>()
  for (const { address, element } of links) {
    const key = addressKey(address)
    if (element.name === 'option' || key === own || key === front || SERVICE.test(new URL(address).pathname)) continue
    const [id = '', text] = [key.split('?')[0]!.split('/').at(-1), textOf(element)]
    let score = scores.get(address) ?? 0
    if (own.startsWith(`${key}/`)) score = Math.max(score, 3 + key.length / 100)
    if (id.length > 2 && slug.startsWith(`${id}-`)) score = Math.max(score, 3 + id.length / 100)
    if ([element, ...ancestorsOf(element)].some((part) => /breadcrumb/i.test(`${labelsOf(part)} ${part.attribs.typeof ?? ''}`))) score = Math.max(score, 2)
    if (/^(?:all chapters|chapter list|back to|table of contents|overview|series page|manga info)\b/i.test(text)) score = Math.max(score, 2)
    if (text.length > 3 && title.length > text.length && title.toLowerCase().includes(text.toLowerCase())) score = Math.max(score, 2.5)
    if (score > 0) scores.set(address, score)
  }
  return [...scores]
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, 4)
    .map(([address]) => address)
}

/** The address with its placeholders left as they are, and without the website's name when it is the same. */
function template(url: URL, site: string): string {
  const text = url.href.replace(/%7B(query|page)%7D/gi, '{$1}')
  return url.host === new URL(site).host ? text.slice(url.origin.length) : text
}

const QUERY_FIELD = /^(?:s|q|query|search|keywords?|k|title|name|term|text|find|word)$/i

function searchesOf(page: HtmlPage, site: string): string[] {
  const found: { address: string; score: number }[] = []
  for (const form of select('form', page.root)) {
    if (/^post$/i.test(form.attribs.method ?? '')) continue
    const fields = select('input, select', form)
    const field = fields.find((input) => input.name === 'input' && /^(?:search|text|)$/i.test(input.attribs.type ?? '') && input.attribs.name)
    if (!field || /mail|user|login|password|subscribe/i.test(`${field.attribs.name} ${attribute(form, 'action')} ${attribute(form, 'id')}`)) continue
    const url = URL.parse(form.attribs.action?.trim() || page.url, page.base)
    if (!url || !isSameSite(url.href, site)) continue
    url.hash = ''
    url.search = ''
    for (const input of fields) {
      const { name } = input.attribs
      if (!name || input === field || /token|nonce|csrf/i.test(name)) continue
      if (input.name === 'select') {
        const chosen = select('option[selected]', input)[0]?.attribs.value
        if (chosen) url.searchParams.set(name, chosen)
      } else if (/^hidden$/i.test(input.attribs.type ?? '')) url.searchParams.set(name, input.attribs.value ?? '')
    }
    url.searchParams.set(field.attribs.name!, '{query}')
    found.push({ address: template(url, site), score: (QUERY_FIELD.test(field.attribs.name!) ? 2 : 0) + (/search/i.test(`${url.pathname} ${attribute(form, 'role')} ${attribute(form, 'id')} ${attribute(form, 'class')}`) ? 1 : 0) })
  }
  // What a website tells search engines about its own search.
  for (const script of select('script[type*="ld+json" i]', page.root)) {
    const text = script.children.map((node) => (node.type === 'text' ? node.data : '')).join('')
    for (const [, target] of text.matchAll(/"([^"\s]*\{search_term_string\}[^"\s]*)"/g)) {
      const url = URL.parse(target!.replaceAll('\\/', '/').replace('{search_term_string}', '{query}'), page.base)
      if (url && isSameSite(url.href, site)) found.push({ address: template(url, site), score: 1.5 })
    }
  }
  return [...new Set(found.toSorted((a, b) => b.score - a.score).map(({ address }) => address))].slice(0, 4)
}

function listPagesOf(page: HtmlPage, links: Link[]): string | null {
  const key = listKey(page.url)
  const counts = new Map<string, number>()
  for (const { address, element } of links) {
    if (addressKey(address) === addressKey(page.url) || listKey(address) !== key) continue
    const url = new URL(address)
    const label = textOf(element)
    const said = /^\d{1,4}$/.test(label) ? label : null
    const query = [...url.searchParams].find(([name, value]) => /^\d{1,4}$/.test(value) && Number(value) > 1 && (value === said || /^(?:page|p|pg|paged)$/i.test(name)))
    if (query) url.searchParams.set(query[0], '{page}')
    else {
      const path = url.pathname.replace(/(\/(?:page|pages|p)[/-]?|\/)(\d{1,4})(\/?)$/i, (whole, before: string, number: string, after: string) =>
        Number(number) > 1 && (number === said || /page|\/p/i.test(before)) ? `${before}{page}${after}` : whole
      )
      if (path === url.pathname) continue
      url.pathname = path
    }
    const text = template(url, page.url)
    counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return [...counts].toSorted(([, a], [, b]) => b - a)[0]?.[0] ?? null
}

// ─── Warnings ───────────────────────────────────────────────────────────────

const ADULT = /\b(?:hentai|porn\w*|xxx|nsfw|rule ?34|erotic\w*|18\s?\+|adults? only|sex comics?)(?:\b|(?<=\+))/i

/** Websites for adults say so, in words or with the label that parental controls look for. */
export function isForAdults(page: HtmlPage): boolean {
  const said = select('meta[name="rating" i], meta[http-equiv="rating" i]', page.root).map((element) => attribute(element, 'content'))
  if (said.some((value) => /adult|mature|restricted|rta-5042/i.test(value))) return true
  const described = select('meta[name="description" i], meta[name="keywords" i], meta[property="og:site_name" i], meta[property="og:title" i]', page.root).map((element) => attribute(element, 'content'))
  return [documentTitle(page), new URL(page.url).hostname.replace(/[.-]/g, ' '), ...described].some((text) => ADULT.test(text)) || /hentai|porn/i.test(new URL(page.url).hostname)
}

const isChallenge = (page: HtmlPage): boolean =>
  /^(?:just a moment|attention required|ddos-guard|checking your browser|verify you are human|security check|access denied)/i.test(documentTitle(page)) ||
  select('#challenge-form, #cf-challenge-running, #challenge-running, script[src*="/cdn-cgi/challenge-platform/"][src*="orchestrate"]', page.root).length > 0

/** Whether an address belongs to a kind, for a certain series if the pattern depends on one. */
export const fitsKind = (pattern: string, site: string, series: string | null, address: string): boolean =>
  new AddressPattern(series === null ? pattern : fillSeries(pattern, series), site).match(address) !== null
