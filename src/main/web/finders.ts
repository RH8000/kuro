/**
 * Kuro's own eye for web pages: what a series is called, which links are chapters and which
 * pictures are pages. It is used for everything a source file doesn't say.
 */

import type { Document, Element } from 'domhandler'
import { parseChapterName, titleKey } from '@shared/filenames'
import type { MangaStatus } from '@shared/types'
import { addressKey, hostKey, isImageAddress, tidyAddress, wordsOf } from './address'
import { dateInAddress, parseDate } from './dates'
import {
  ancestorsOf,
  attribute,
  clean,
  isAside,
  labelsOf,
  linkOf,
  linksIn,
  picturesIn,
  piecesOf,
  proseOf,
  select,
  sharedParent,
  shownIn,
  textOf,
  type HtmlPage,
  type Link,
  type Picture
} from './document'

// ─── What a page is about ───────────────────────────────────────────────────

const meta = (page: HtmlPage, ...names: string[]): string => {
  for (const name of names) {
    const found = select(`meta[property="${name}" i], meta[name="${name}" i], meta[itemprop="${name}" i]`, page.root).map((element) => attribute(element, 'content')).find(Boolean)
    if (found) return found
  }
  return ''
}

export const documentTitle = (page: HtmlPage): string => clean(select('title', page.root).map(textOf).find(Boolean) ?? '')

/** What the website calls itself, when it says so. */
export const siteNameOf = (page: HtmlPage): string | null => meta(page, 'og:site_name', 'application-name') || null

const same = (a: string, b: string): boolean => titleKey(a) !== '' && titleKey(a) === titleKey(b)

/** Leaves out the name of the website and the phrases search engines are fed with. */
export function withoutSite(text: string, site: string | null): string {
  const parts = text.split(/\s+[|–—»«·•~-]\s+|\s*::\s*/).map((part) => part.trim())
  const useful = parts.filter((part) => part && !(site && same(part, site)) && !/^(?:home|homepage|read .*online.*|.*\b(?:online for free|free online)\b.*|manga online|official (?:site|website))$/i.test(part))
  let title = (useful[0] ?? parts.find(Boolean) ?? '').replace(/[\s|–—»«·:-]+$/, '')
  if (site && title.toLowerCase().startsWith(`${site.toLowerCase()}:`)) title = title.slice(site.length + 1).trim() || title
  const read = /^read\s+(.+?)(?:\s+(?:manga|manhwa|manhua|comics?|webtoon))?(?:\s+(?:chapters?|online|free|for free|raw|english|in english))+\b.*$/i.exec(title)
  return read?.[1] ?? title
}

/** The part of a text that says the same as an address, such as “Used Books” in “Used Books on Drunk Duck”. */
function namedIn(text: string, key: string): string | null {
  const words = text.split(/\s+/)
  for (const from of words.keys()) {
    let said = ''
    for (let to = from; to < words.length && key.startsWith(said); to++) {
      said += titleKey(words[to]!)
      if (said === key) return words.slice(from, to + 1).join(' ').replace(/^[\s|:;,–—-]+|[\s|:;,–—-]+$/g, '')
    }
  }
  return null
}

const announcedOf = (page: HtmlPage): string => meta(page, 'og:title', 'twitter:title') || documentTitle(page)

/** What a page puts in its largest words. */
function headlineOf(page: HtmlPage, site: string | null): string {
  const announced = announcedOf(page)
  const heading = select('h1, [itemprop="name"]', page.root)
    .filter((element) => element.name === 'h1' || !isAside(element))
    .map((element) => textOf(element) || picturesInAlt(element))
    .find((text) => text && text.length <= 200 && !(site && same(text, site)) && titleKey(`${announced} ${documentTitle(page)}`).includes(titleKey(text)))
  return heading ?? withoutSite(announced, site)
}

/** What a page is about. Where a series opens with its newest page, its address knows better than its headline. */
export function titleOf(page: HtmlPage, site: string | null = siteNameOf(page)): string {
  const headline = headlineOf(page, site)
  const key = titleKey(wordsOf(page.url))
  if (key.length < 3 || !/\p{L}/u.test(key) || titleKey(headline).includes(key)) return headline
  return namedIn(documentTitle(page), key) ?? namedIn(announcedOf(page), key) ?? headline
}

const picturesInAlt = (element: Element): string => select('img[alt]', element).map((image) => attribute(image, 'alt')).find(Boolean) ?? ''

/** Little words that nearly every sentence has. */
const EVERYDAY: Record<string, RegExp> = {
  en: /\b(?:the|and|of|to|with|you|for|this|is)\b/gi,
  es: /\b(?:el|los|las|una|con|por|para|que|del)\b/gi,
  fr: /\b(?:le|les|des|une|est|avec|pour|dans|sur)\b/gi,
  de: /\b(?:der|die|das|und|ist|nicht|mit|ein|auf)\b/gi,
  it: /\b(?:il|gli|una|con|per|che|non|della|sono)\b/gi,
  pt: /\b(?:os|uma|com|para|não|que|você|mais|dos)\b/gi,
  id: /\b(?:yang|dan|di|untuk|dengan|ini|dari|tidak)\b/gi
}

function guessLanguage(page: HtmlPage): string | null {
  const [body] = select('body', page.root)
  const text = body ? textOf(body).slice(0, 60_000) : ''
  const [best, second] = Object.entries(EVERYDAY)
    .map(([language, words]) => ({ language, count: text.match(words)?.length ?? 0 }))
    .toSorted((a, b) => b.count - a.count)
  return best && best.count >= 8 && best.count >= (second?.count ?? 0) * 2 ? best.language : null
}

/** The language the page says it is in, the way Kuro writes it. Pages that don't say are judged by their words. */
export function languageOf(page: HtmlPage): string | null {
  const given = (select('html[lang]', page.root).map((element) => attribute(element, 'lang'))[0] ?? '').toLowerCase().replace('_', '-')
  const [main = '', region = ''] = given.split('-')
  if (!/^[a-z]{2,3}$/.test(main)) return guessLanguage(page)
  if (main === 'pt' && region === 'br') return 'pt-br'
  if (main === 'es' && /^(?:419|mx|ar|cl|co|pe)$/.test(region)) return 'es-la'
  if (main === 'zh' && /^(?:tw|hk|mo|hant)$/.test(region)) return 'zh-hk'
  return main
}

const LABELS = {
  authors: /^(?:authors?|author\(s\)|autor(?:es|a)?|auteurs?|writers?|story|story by|written by|created by|creators?|mangaka|pengarang|作者)$/i,
  artists: /^(?:artists?|artist\(s\)|art|art by|artistas?|illustrators?|illustrated by|drawn by|dessinateurs?|ilustrador(?:es)?)$/i,
  tags: /^(?:genres?|genre\(s\)|géneros?|generos?|gêneros?|genres? and themes?|themes?|tags?|categor(?:y|ies)|kategori|thể loại)$/i,
  status: /^(?:status|estado|statut|état|stato|trạng thái|state)$/i,
  year: /^(?:released?|year|release year|publication year|published|year of release|first published|año|année|ano|rilis)$/i,
  type: /^(?:type|tipo|format)$/i,
  others: /^(?:alternatives?|alternative (?:names?|titles?)|other names?|alt(?:ernate)? (?:names?|titles?)|associated names?|also known as|nombres? alternativos?)$/i
} satisfies Record<string, RegExp>

type Label = keyof typeof LABELS
interface Detail {
  text: string
  /** One for each link in it, or its parts. */
  items: string[]
}

const labelFor = (text: string): Label | null => {
  const bare = text.replace(/\s*[:：]\s*$/, '').trim()
  if (bare.length < 3 || bare.length > 30) return null
  return (Object.keys(LABELS) as Label[]).find((name) => LABELS[name].test(bare)) ?? null
}

/** The facts a page lists next to labels such as “Author” and “Status”. */
function detailsOf(page: HtmlPage): Partial<Record<Label, Detail>> {
  const found: Partial<Record<Label, Detail>> = {}
  const keep = (label: Label, text: string, links: string[]) => {
    const items = (links.length ? links : text.split(/\s*[,;、|]\s*/)).map(clean).filter((item) => item && item.length <= 60 && !/^(?:-|n\/?a|unknown|updating|\?+)$/i.test(item))
    if (items.length && !found[label]) found[label] = { text: clean(text), items }
  }
  // The text of a label sits right inside one of these, and hardly ever anywhere else.
  for (const element of select('b, strong, span, dt, th, td, h2, h3, h4, h5, h6, label, p, li, div', page.root)) {
    const [first, ...rest] = element.children
    const own = first && first.type === 'text' ? clean(first.data) : ''
    if (!own || own.length > 160) continue
    const inline = /^([^:：]{3,30})[:：]\s*(\S[\s\S]*)$/.exec(own)
    const label = labelFor(own) ?? (inline ? labelFor(inline[1]!) : null)
    if (!label || found[label]) continue
    if (inline && !labelFor(own)) {
      const links = rest.flatMap((node) => (node.type === 'tag' && node.name === 'a' ? [textOf(node)] : []))
      keep(label, [inline[2], ...links].join(', '), links.length ? [inline[2]!.replace(/[\s,]+$/, ''), ...links] : [])
      continue
    }
    // Whatever follows it, looking further and further outside, up to the next label.
    let current: Element = element
    let following = rest
    for (let level = 0; level < 4; level++) {
      const [texts, links]: [string[], string[]] = [[], []]
      for (const node of following) {
        const pieces = node.type === 'text' ? [clean(node.data)] : node.type === 'tag' ? piecesOf(node) : []
        if (texts.length > 0 && pieces.some((piece) => labelFor(piece) !== null)) break
        if (pieces.length > 0 && labelFor(pieces[0]!) !== null) break
        texts.push(...pieces.filter((piece) => !/^[:：]?$/.test(piece)))
        if (node.type === 'tag') links.push(...(node.name === 'a' ? [node] : select('a', node)).map(textOf))
      }
      if (texts.length > 0) {
        keep(label, texts.join(links.length ? ', ' : ' ').replace(/^[:：]\s*/, ''), links)
        break
      }
      if (!current.parent || current.parent.type !== 'tag') break
      const siblings = current.parent.children
      following = siblings.slice(siblings.indexOf(current) + 1)
      current = current.parent
    }
  }
  return found
}

export function statusOf(text: string): MangaStatus {
  if (/ongoing|on-?going|publishing|updating|en curso|en cours|em andamento|berjalan|laufend|in corso|devam|連載中/i.test(text)) return 'ongoing'
  if (/hiatus|on hold|paused|pausad[oa]|en pause/i.test(text)) return 'hiatus'
  if (/cancel|dropped|discontinued|abandon/i.test(text)) return 'cancelled'
  if (/complete|finished|ended|finalizado|terminé|tamat|abgeschlossen|completo|concluíd|完結/i.test(text)) return 'completed'
  return 'unknown'
}

/** Which country a comic comes from, judging by what its kind is called. */
export function originOf(words: string[]): { language: string | null; longStrip: boolean } {
  const has = (pattern: RegExp) => words.some((word) => pattern.test(word))
  const longStrip = has(/^(?:webtoons?|long strip|manhwa|manhua)$/i)
  if (has(/^manhwa$/i)) return { language: 'ko', longStrip }
  if (has(/^manhua$/i)) return { language: 'zh', longStrip }
  if (has(/^manga$/i)) return { language: 'ja', longStrip }
  return { language: null, longStrip }
}

export interface Facts {
  title: string
  otherTitles: string[]
  cover: string | null
  description: string
  authors: string[]
  artists: string[]
  tags: string[]
  status: MangaStatus
  year: number | null
  originalLanguage: string | null
  longStrip: boolean
}

export function factsOf(page: HtmlPage): Facts {
  const details = detailsOf(page)
  const title = titleOf(page)
  const tags = details.tags?.items ?? []
  const origin = originOf([...(details.type?.items ?? []), ...tags])
  const year = /\b(?:19[5-9]\d|20\d\d)\b/.exec(details.year?.text ?? '')
  return {
    title,
    otherTitles: (details.others?.items ?? []).filter((name) => !same(name, title)).slice(0, 12),
    cover: coverOf(page, title),
    description: descriptionOf(page, title !== headlineOf(page, siteNameOf(page))),
    authors: (details.authors?.items ?? []).slice(0, 8),
    artists: (details.artists?.items ?? []).slice(0, 8),
    tags: tags.slice(0, 24),
    status: statusOf(details.status?.text ?? ''),
    year: year ? Number(year[0]) : null,
    originalLanguage: origin.language,
    longStrip: origin.longStrip
  }
}

const NOT_A_COVER = /(?:^|[/_.-])(?:logos?|icons?|favicon|avatars?|banner|sprite|button|flags?|badge|default|no-?image|ads?|patreon|discord)(?:[/_.-]|\d|$)/i

function coverOf(page: HtmlPage, title: string): string | null {
  const shared = meta(page, 'og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src')
  const announced = shared ? tidyAddress(shared, page.base) : null
  let best: { address: string; score: number } | null = null
  for (const [index, { address, element }] of picturesIn(page).slice(0, 120).entries()) {
    const labels = [element, ...[...ancestorsOf(element)].slice(0, 4)].map(labelsOf).join(' ')
    let score = 0
    if (address === announced) score += 4
    if (/cover|poster|summary_image|series-?thumb|thumb(?:nail)?|book-?img/i.test(labels)) score += 3
    if (element.attribs.itemprop === 'image') score += 3
    const alt = titleKey(`${attribute(element, 'alt')} ${attribute(element, 'title')}`)
    if (alt && titleKey(title) && alt.includes(titleKey(title))) score += 2
    if (/cover|poster/i.test(address)) score += 1
    if (NOT_A_COVER.test(address)) score -= 4
    if (isAside(element)) score -= 4
    const width = Number.parseInt(element.attribs.width ?? '', 10)
    if (width && width < 90) score -= 4
    score -= index / 100
    if (!best || score > best.score) best = { address, score }
  }
  if (best && best.score >= 2.5) return best.address
  return announced && !NOT_A_COVER.test(announced) ? announced : null
}

/** What is meant for sharing may only be about the newest page of a series. */
function descriptionOf(page: HtmlPage, isAboutPart: boolean): string {
  const short = isAboutPart ? meta(page, 'description', 'og:description') : meta(page, 'og:description', 'description', 'twitter:description')
  const long = select('[itemprop="description"], [class*="description" i], [class*="synopsis" i], [class*="summary" i], [id*="description" i], [id*="synopsis" i], [id*="summary" i]', page.root)
    .filter((element) => !isAside(element) && select('a', element).length < 12)
    .map(proseOf)
    .filter((text) => text.length >= 60 && text.length <= 6000)
    .toSorted((a, b) => b.length - a.length)[0]
  const text = long ?? short
  // Some sites describe themselves instead of the comic.
  return text.replace(/^(?:summary|synopsis|description)\s*[:：]?\s*/i, '').trim()
}

// ─── Lists ──────────────────────────────────────────────────────────────────

/** Every link to one address, and the part of the page that belongs to it alone. */
export interface Entry {
  address: string
  elements: Element[]
  card: Element | null
}

export function entriesOf(links: Link[]): Entry[] {
  /** Which address each part of the page belongs to, or null when several share it. */
  const owners = new Map<Element, string | null>()
  const entries = new Map<string, Entry>()
  for (const { address, element } of links) {
    const entry = entries.get(address) ?? { address, elements: [], card: null }
    entry.elements.push(element)
    entries.set(address, entry)
    for (const part of ancestorsOf(element)) {
      const owner = owners.get(part)
      if (owner === null) break
      if (owner === undefined) owners.set(part, address)
      else if (owner !== address) owners.set(part, null)
    }
  }
  for (const entry of entries.values()) {
    for (const part of [...ancestorsOf(entry.elements[0]!)].slice(0, 6)) {
      if (owners.get(part) !== entry.address || ['body', 'main', 'html', 'select'].includes(part.name)) break
      entry.card = part
    }
  }
  return [...entries.values()]
}

const BUTTON = /^(?:read(?: (?:more|now|online|first|last|latest))?|more|view(?: all)?|details?|info|start(?: reading)?|continue(?: reading)?|open|go|new|hot|completed|ongoing|bookmark|subscribe|follow|add|»|›|>|\.{3}|…)$/i
const CHAPTER_WORDS =
  /(?:^|[^\p{L}])(?:chapters?|chap|ch|c|episodes?|ep|eps|issue|vol(?:ume)?|cap[ií]tulos?|cap|chapitres?|kapitel|capitolo|b[öo]l[üu]m|глава|chương|chuong|tập|rozdział|hoofdstuk)\.?[\s._:#-]*\d|第\s*\d+(?:\.\d+)?\s*[話话章回巻卷]|\d+\s*[話话화]/iu

export const soundsLikeChapter = (text: string): boolean => CHAPTER_WORDS.test(text)

/** What an entry of a list of series is called. */
export function nameOf(entry: Entry): string {
  const names = entry.elements.flatMap((element) => {
    const text = textOf(element)
    const given = attribute(element, 'title')
    const titled = element.name.startsWith('h') || /title|name/i.test(labelsOf(element)) || (element.parent?.type === 'tag' && /^h[1-6]$|title|name/i.test(`${element.parent.name} ${labelsOf(element.parent)}`))
    const inner = select('h1, h2, h3, h4, h5, h6, [class*="title" i], [class*="name" i]', element).map(textOf).find(Boolean)
    // A text that was cut off is written out in full where the mouse stops, or for those who can't see the picture.
    const full = /(?:…|\.{3})$/.test(text) ? given || fullName(text, entry) : null
    return [
      { text: full ?? inner ?? text, score: (titled || inner ? 3 : 1) + (inner || !select('img', element).length ? 0.5 : 0) },
      { text: given, score: 1.4 },
      { text: picturesInAlt(element), score: 0.8 }
    ]
  })
  const heading = entry.card ? select('h1, h2, h3, h4, h5, h6', entry.card).map(textOf).find(Boolean) : undefined
  if (heading) names.push({ text: heading, score: 1.2 })
  return (
    names
      .map(({ text, score }) => ({ text: clean(text), score: score - (soundsLikeChapter(text) ? 2 : 0) - (text.length > 120 ? 1.5 : 0) }))
      .filter(({ text }) => text.length > 1 && text.length <= 300 && !BUTTON.test(text))
      .toSorted((a, b) => b.score - a.score)[0]?.text ?? ''
  )
}

function fullName(cut: string, entry: Entry): string | null {
  const start = cut.replace(/\s*(?:…|\.{3})$/, '')
  const given = entry.elements.map(picturesInAlt).find((text) => text.length > start.length && text.toLowerCase().startsWith(start.toLowerCase()))
  if (given) return given
  // Addresses are hardly ever cut off, but most have no capital letters.
  const [said, words] = [start.split(/\s+/), wordsOf(entry.address).split(' ')]
  for (const whole of [said.length, said.length - 1]) {
    const known = words.findIndex((_, index) => titleKey(words.slice(0, index).join('')) === titleKey(said.slice(0, whole).join('')))
    if (known < 1 || known >= words.length || !titleKey(words[known]!).startsWith(titleKey(said[whole] ?? ''))) continue
    return [...said.slice(0, whole), ...words.slice(known).map((word) => (word.length > 3 ? word[0]!.toUpperCase() + word.slice(1) : word))].join(' ')
  }
  return null
}

/** The picture closest to an entry, as long as it is in its own part of the page. */
export function pictureFor(page: HtmlPage, entry: Entry): string | null {
  const own = (inside: Element) =>
    picturesIn(page, inside).find(({ element, address }) => !NOT_A_COVER.test(address) && !(Number.parseInt(element.attribs.width ?? '', 10) < 40))?.address
  for (const element of entry.elements) {
    const inside = own(element)
    if (inside) return inside
  }
  if (!entry.card) return null
  for (const part of ancestorsOf(entry.elements[0]!)) {
    const near = own(part)
    if (near) return near
    if (part === entry.card) break
  }
  return null
}

// ─── Chapters ───────────────────────────────────────────────────────────────

const NOISE = /^(?:new!?|hot|up|free|vip|read|read now|read online|end|locked|premium|public|download|pdf|views?|[\d.,]+\s*(?:k|m|views?|likes?|comments?)|[-–|•·/:#]+|♥.*|★.*)$/i

/** Takes the dates out of what a chapter is called. */
function nameAndDate(pieces: string[], now: number, language: string | null): { name: string; at: number | null } {
  let at: number | null = null
  const names: string[] = []
  for (const piece of pieces) {
    const date = parseDate(piece, now, language)
    if (date !== null) {
      at ??= date
      continue
    }
    const parts = piece.split(/\s+[-–|•·]\s+/)
    const dated = parts.length > 1 ? parts.findIndex((part) => parseDate(part, now, language) !== null) : -1
    if (dated >= 0) {
      at ??= parseDate(parts[dated]!, now, language)
      const rest = parts.filter((part) => parseDate(part, now, language) === null).join(' - ')
      if (rest) names.push(rest)
    } else if (!(names.length > 0 && /^[\d.,]+$/.test(piece))) names.push(piece)
  }
  const useful = names.filter((name) => !NOISE.test(name))
  return { name: (useful.length ? useful : names).join(' ').slice(0, 300), at }
}

/** What an entry of a list of chapters is called, and when it came out. */
export function chapterEntry(entry: Entry, now: number, language: string | null): { name: string; at: number | null } {
  const described = entry.elements.map((element) => {
    const { name, at } = nameAndDate(piecesOf(element), now, language)
    const score = (soundsLikeChapter(name) ? 2 : 0) + Math.min(name.length, 60) / 60 - (/\b(?:first|last|latest|start|begin|continue|resume|next|prev(?:ious)?|newest|read)\b/i.test(name) ? 2 : 0) - (name ? 0 : 3)
    return { name, at, score }
  })
  const best = described.toSorted((a, b) => b.score - a.score)[0]!
  let { name } = best
  let at = best.at ?? described.map((entry) => entry.at).find((date) => date !== null) ?? null
  const [first] = entry.elements
  if (!name) name = attribute(first!, 'title') || picturesInAlt(first!)
  if (entry.card && (at === null || !name)) {
    const around = nameAndDate(piecesOf(entry.card), now, language)
    name ||= around.name
    at ??= around.at
    for (const time of select('time[datetime]', entry.card)) at ??= parseDate(attribute(time, 'datetime'), now, language)
  }
  // xkcd and others keep the day a page came out in its tooltip.
  at ??= parseDate(attribute(first!, 'title'), now, language) ?? dateInAddress(entry.address)
  // Menus set off their headings, as in “--- VOLUME ONE ---”.
  return { name: clean(name).replace(/^[-–—=*~_]{2,}\s*|\s*[-–—=*~_]{2,}$/g, ''), at }
}

const FOREIGN = /(?:cap[ií]tulos?|cap\.|kapitel|capitolo|b[öo]l[üu]m|глава|chương|chuong|tập|rozdział|hoofdstuk|episodio|episódio|épisode|folge|issue)(?=\s*[.#:]?\s*\d)/giu

export interface ChapterName {
  number: string | null
  volume: string | null
  title: string | null
}

const PART_WORDS = /^\s*(?:prologue|epilogue|extras?|bonus|specials?|one-?shot|side ?stor(?:y|ies)|afterword|omake|season|part|finale|interlude|intermission)\b/i

/** “Harbour Lights: Rain” is a chapter called “Rain”, while “Harbour Lights Go Out” has the series in its name. */
function withoutSeries(name: string, series: string): string {
  if (!series || !name.toLowerCase().startsWith(series.toLowerCase())) return name
  const rest = name.slice(series.length)
  return /^\s*(?:[-–—:|,.(["“#]|\d)/.test(rest) || PART_WORDS.test(rest) || soundsLikeChapter(rest) ? rest.replace(/^[\s\-–—:|,.]+/, '') || name : name
}

/** Reads number, volume and title from what a chapter is called, or else from its address. */
export function readChapterName(name: string, address: string | null, series: string): ChapterName {
  const text = withoutSeries(clean(name), series)
  const parsed = parseChapterName(text.replace(FOREIGN, 'Chapter'))
  // “Side Story 3” isn't chapter 3 of the story.
  const vague = parsed.number !== null && parsed.series !== '' && !soundsLikeChapter(text) && !/#\s*\d/.test(text)
  if (!vague && (parsed.number !== null || parsed.volume !== null)) return { number: parsed.number, volume: parsed.volume, title: parsed.title }
  const number = vague ? null : address && numberInAddress(address)
  return { number: number || null, volume: null, title: text || null }
}

/** The number in an address such as `/some-title/chapter-12-5/`. */
export function numberInAddress(address: string): string | null {
  const url = URL.parse(address)
  if (!url) return null
  const words = [...url.pathname.split('/').filter(Boolean).slice(-2), ...url.searchParams.values()].toReversed()
  for (const word of words) {
    const found = /(?:^|[_.-])(?:chapter|chap|ch|c|episode|ep|e)[_.-]?(\d{1,5})(?:[_.-](\d{1,2})(?!\d))?(?=$|[_.-])/i.exec(word)
    if (found) return String(Number.parseFloat(found[2] === undefined ? found[1]! : `${found[1]}.${found[2]}`))
  }
  return null
}

export interface ChapterEntry extends ChapterName {
  address: string
  name: string
  at: number | null
}

/** The last number in an address, such as 677 in `/comics/strip0677.html`. */
function lastNumberIn(address: string): number | null {
  const { pathname, search } = new URL(address)
  const digits = /(\d+)\D*$/.exec((search || pathname).replace(/\.\w+$/, ''))
  return digits ? Number(digits[1]) : null
}

/** Puts a list in the order it is read in. Most websites show the newest chapter first. */
export function inReadingOrder<T extends Pick<ChapterEntry, 'number' | 'at' | 'address'>>(entries: T[], order?: 'newest-first' | 'oldest-first'): T[] {
  if (order) return order === 'newest-first' ? entries.toReversed() : entries
  const clues: { read: (entry: T) => number | null; certainty: number }[] = [
    { read: ({ number }) => (number === null ? null : Number(number)), certainty: 0 },
    { read: ({ at, address }) => at ?? dateInAddress(address), certainty: 0 },
    // Numbers in addresses can mean anything, unless nearly all of them go the same way.
    { read: ({ address }) => lastNumberIn(address), certainty: 0.8 }
  ]
  for (const { read, certainty } of clues) {
    const values = entries.map(read).filter((value): value is number => value !== null)
    if (values.length < 2 || values.length < entries.length * 0.6) continue
    const rises = values.slice(1).reduce((total, value, index) => total + Math.sign(value - values[index]!), 0)
    if (rises !== 0 && Math.abs(rises) >= (values.length - 1) * certainty) return rises < 0 ? entries.toReversed() : entries
  }
  return entries
}

// ─── Moving on ──────────────────────────────────────────────────────────────

const NEXT_TEXT = /^(?:(?:the )?next(?: page| comic| strip| chapter| episode)?|older(?: posts| entries| comics)?|load more|show more|more|siguiente|suivante?|próxim[oa]|weiter|nächste|successiv[oa]|volgende|далее|次へ?|下一[页頁]|[›»→>]|>>|››)\s*[›»→>]*$/i
const NEXT_LABEL = /(?:^|[\s_-])(?:next|nav-?next|next-?page|older)(?:$|[\s_-])|(?:next)(?:link|btn|button|page|comic)\b/i

/** The link that goes on to the next web page. */
export function nextOf(page: HtmlPage, fits: (address: string) => boolean = () => true): string | null {
  const own = addressKey(page.url)
  const usable = (address: string | null): address is string => address !== null && addressKey(address) !== own && fits(address)
  for (const element of select('link[rel~="next" i], a[rel~="next" i]', page.root)) {
    const address = linkOf(element, page.base)
    if (usable(address)) return address
  }
  let best: { address: string; score: number } | null = null
  for (const element of select('a[href]', page.root)) {
    const labels = [labelsOf(element), ...(element.parent?.type === 'tag' ? [labelsOf(element.parent)] : [])].join(' ')
    const text = textOf(element) || attribute(element, 'aria-label') || attribute(element, 'title') || picturesInAlt(element)
    const picture = select('img[src]', element).map((image) => image.attribs.src!).find((src) => /(?:^|[/_-])next/i.test(src))
    const score = (NEXT_TEXT.test(text.trim()) ? 2 : 0) + (NEXT_LABEL.test(labels) ? 2 : 0) + (picture ? 1.5 : 0)
    if (score < 1.5 || (best && best.score >= score)) continue
    const address = linkOf(element, page.base)
    if (usable(address)) best = { address, score }
  }
  return best?.address ?? null
}

/** The address of a list without the number of its page, for telling whether two are parts of the same one. */
export function listKey(address: string): string {
  const url = new URL(address)
  for (const name of ['page', 'p', 'pg', 'paged', 'offset', 'start']) url.searchParams.delete(name)
  url.pathname = url.pathname.replace(/\/(?:page|pages|p)[/-]?\d+(?=\/|$)/i, '').replace(/\/\d{1,4}\/?$/, '')
  return addressKey(url.href)
}

/** The next part of the same list. */
export const nextOfList = (page: HtmlPage): string | null => nextOf(page, (address) => listKey(address) === listKey(page.url))

/** The series a chapter belongs to, when its page links to it. */
export function parentOf(page: HtmlPage, chapter: string, isSeries: (address: string) => string | null): string | null {
  const scores = new Map<string, number>()
  for (const { address, element } of linksIn(page)) {
    const series = isSeries(address)
    if (!series || addressKey(series) === addressKey(chapter)) continue
    const inTrail = [element, ...ancestorsOf(element)].some((part) => /breadcrumb|trail|path/i.test(`${labelsOf(part)} ${part.attribs.typeof ?? ''}`))
    let score = scores.get(series) ?? 0
    score += inTrail ? 3 : isAside(element) ? -0.5 : 1
    if (!scores.has(series) && addressKey(chapter).startsWith(addressKey(series))) score += 4
    if (/^(?:all chapters|chapter list|back to|series|index|contents|overview)/i.test(textOf(element))) score += 2
    scores.set(series, score)
  }
  const [best] = [...scores].toSorted(([, a], [, b]) => b - a)
  return best && best[1] > 0 ? best[0] : null
}

// ─── Pages ──────────────────────────────────────────────────────────────────

export interface PictureGroup {
  /** Finds the same pictures on other pages of the website. Null when nothing sets them apart. */
  selector: string | null
  pictures: string[]
  /** How sure Kuro is that these are the pages. Anything above one is likely. */
  score: number
  /** Most of them lead somewhere else, so they stand for other things, such as series or strips. */
  isMenu: boolean
}

const PAGE_LABELS = /(?:^|[\s_-])(?:read(?:er|ing)?(?:area|-?content)?|chapter|viewer|pages?|comics?(?:page|image|strip|panel)?|strips?|webtoon|webcomic|manga)(?:$|[\s_-])|readerarea|cc-comic/i
const CONTENT_LABELS = /(?:^|[\s_-])(?:contents?|entry|post|article|images?|main|body)(?:$|[\s_-])/i
const THUMB_LABELS = /thumb|cover|poster|avatar|logo|icon|banner|card|slider|slide|carousel|grid|badge|button|btn|flag|emoji|profile|popular|latest|gallery-?item/i
const PAGE_PATH = /\/(?:comics?|strips?|pages?|chapters?|manga|webcomic|episodes?|scans?|reader|images?|uploads)\b/i

const numberIn = (address: string): number | null => {
  const digits = /(\d+)(?!.*\d)/.exec(address.split(/[?#]/)[0]!.split('/').at(-1)!.replace(/\.\w+$/, '').replace(/[_-]?(?:\d{2,4}x\d{2,4}|scaled|\d{3,4}w)$/i, ''))
  return digits ? Number(digits[1]) : null
}

/** Pages are usually numbered in the order they are shown. */
function isNumbered(addresses: string[]): boolean {
  const numbers = addresses.map(numberIn).filter((value): value is number => value !== null)
  return numbers.length >= addresses.length * 0.7 && numbers.length > 2 && numbers.slice(1).filter((value, index) => value > numbers[index]!).length >= (numbers.length - 1) * 0.8
}

const most = <T>(items: T[], test: (item: T) => boolean): boolean => items.filter(test).length * 2 > items.length

/** How many different places pictures lead to, apart from larger versions of themselves. */
function countPlaces(page: HtmlPage, pictures: Picture[]): number {
  const targets = pictures.flatMap(({ element }) => [...ancestorsOf(element)].filter((part) => part.name === 'a').map((part) => linkOf(part, page.base)))
  return new Set(targets.filter((target) => target !== null && !isImageAddress(target))).size
}

function scoreGroup(page: HtmlPage, pictures: Picture[], places: number): number {
  const elements = pictures.map(({ element }) => element)
  const [first] = elements
  const labels = [first!, ...[...ancestorsOf(first!)].filter((part) => part.name !== 'body' && part.name !== 'html').slice(0, 5)].map(labelsOf).join(' ')
  let score = Math.min(Math.log2(pictures.length), 5)
  if (PAGE_LABELS.test(labels)) score += 3
  else if (CONTENT_LABELS.test(labels)) score += 1
  if (THUMB_LABELS.test(labels)) score -= 3
  // Drawn behind a page, not on it.
  if (most(elements, ({ name, attribs }) => name !== 'img' && /url\(/.test(attribs.style ?? ''))) score -= 2
  if (most(pictures, ({ address }) => PAGE_PATH.test(address))) score += 1
  if (most(pictures, ({ address }) => NOT_A_COVER.test(address) || /thumb|social|twitter|facebook/i.test(address))) score -= 4
  if (isNumbered(pictures.map(({ address }) => address))) score += 1.5
  // Strips are often called the same as their page, as in `/strip0677.html` and `/strip0677.gif`.
  const own = lastNumberIn(page.url)
  if (own !== null && most(pictures, ({ address }) => numberIn(address) === own)) score += 2
  if (most(elements, isAside)) score -= 4
  if ([first!, ...ancestorsOf(first!)].some((part) => part.name === 'header' || /(?:^|\s)(?:site-?|page-?)?header(?:$|\s)/i.test(labelsOf(part)))) score -= 3
  const sizes = elements.map((element) => [Number.parseInt(element.attribs.width ?? '', 10), Number.parseInt(element.attribs.height ?? '', 10)] as const)
  if (most([...sizes], ([width, height]) => width >= 500 || height >= 500)) score += 2
  if (most([...sizes], ([width, height]) => width < 260 || height < 160)) score -= 4
  // Pictures that each lead somewhere else are a list of something.
  if (places > 1) score -= 4
  if (most(elements, (element) => /^(?:page|chapter|comic|strip)\b|\bpage \d+/i.test(`${attribute(element, 'alt')} ${attribute(element, 'title')}`))) score += 1
  return score
}

/** What a part of a page is made of, for telling which pictures were put there together. Numbers only count those of one kind. */
const outline = (element: Element): string =>
  [...ancestorsOf(element)].map(({ name, attribs }) => `${name}#${attribs.id ?? ''} ${attribs.class ?? ''}`.replace(/(?<=\s)\S*\d\S*|(?<=#)\S*\d\S*/g, '').trim().replace(/\s+/g, '.')).join('<')

/** The groups of pictures on a page, the likeliest to be comic pages first. */
export function pictureGroups(page: HtmlPage, inside: Document | Element = page.root): PictureGroup[] {
  const all = picturesIn(page, inside)
  const groups = [...Map.groupBy(all, ({ element }) => outline(element)).values()].map((pictures) => {
    // A page that was put in a paragraph of its own still belongs to those around it.
    const area = pictures.length > 1 ? sharedParent(pictures.map(({ element }) => element)) : null
    const around = area && area.name !== 'body' ? picturesIn(page, area) : pictures
    const chosen = around.length > pictures.length && around.length <= pictures.length * 1.5 + 1 ? around : pictures
    const places = countPlaces(page, chosen)
    return { pictures: chosen, score: scoreGroup(page, chosen, places), isMenu: places > 1 && places * 2 > chosen.length }
  })
  const found: (PictureGroup & { shown?: Picture[] })[] = groups.map(({ pictures, ...group }) => ({ ...group, shown: pictures, selector: selectorFor(page, pictures), pictures: pictures.map(({ address }) => address) }))
  if (inside === page.root) found.push(...scriptGroups(page))
  // The same pictures may be both on the page and in a script.
  const kept: typeof found = []
  for (const group of found.toSorted((a, b) => b.score - a.score || b.pictures.length - a.pictures.length)) {
    if (!kept.some((other) => group.pictures.every((address) => other.pictures.includes(address)))) kept.push(group)
  }
  // Kuro finds the first again by itself. The others need a place, even where nothing has a name.
  return kept.map(({ shown, ...group }, index) => ({ ...group, selector: group.selector ?? (index > 0 && shown ? folderSelector(page, shown) : null) }))
}

/** Websites that show their pages with a script write the addresses down in it. */
function scriptGroups(page: HtmlPage): PictureGroup[] {
  const groups: PictureGroup[] = []
  for (const script of select('script', page.root)) {
    const text = script.children.map((node) => (node.type === 'text' ? node.data : '')).join('')
    if (text.length < 40 || /ld\+json/i.test(script.attribs.type ?? '')) continue
    const addresses = new Set<string>()
    for (const [, , found] of text.matchAll(/(["'`])((?:https?:)?(?:\\*\/){1,2}[^"'`\s<>]{4,700}?\.(?:jpe?g|png|webp|avif)(?:\?[^"'`\s<>\\]{0,500})?)\\*\1/gi)) {
      const address = tidyAddress(found!.replace(/\\+u002f/gi, '/').replace(/\\+u0026/gi, '&').replace(/\\+\//g, '/'), page.base)
      if (address) addresses.add(address)
    }
    for (const pictures of Map.groupBy(addresses, (address) => address.slice(0, address.split('?')[0]!.lastIndexOf('/'))).values()) {
      if (pictures.length < 2) continue
      const bad = most(pictures, (address) => NOT_A_COVER.test(address) || /thumb|cover|poster|preview/i.test(address))
      const score = Math.min(Math.log2(pictures.length), 5) + (isNumbered(pictures) ? 2.5 : 0) + (PAGE_PATH.test(pictures[0]!) ? 1 : 0) - (bad ? 5 : 0)
      groups.push({ selector: null, pictures, score, isMenu: false })
    }
  }
  return groups
}

export interface Parts {
  addresses: string[]
  /** They come from a menu of all of them. Rows of numbers often stop after the first few. */
  complete: boolean
}

/** Every web page of a chapter that is spread over several. */
export function partsOf(page: HtmlPage, chapter: string, isChapter: (address: string) => boolean): Parts {
  const home = new URL(chapter)
  const found = new Map<number, Link>()
  for (const link of linksIn(page, page.root, (address) => partNumber(home, address) !== null)) {
    const number = isChapter(link.address) ? null : partNumber(home, link.address)
    if (number !== null && number > 0 && !found.has(number)) found.set(number, link)
  }
  const last = Math.max(1, ...found.keys())
  if (last === 1 || last > 999) return { addresses: [], complete: true }
  // Only the first and the last few may be mentioned, but they are all built alike.
  const { address, element } = found.get(last)!
  const at = address.lastIndexOf(String(last))
  const write = (number: number) => found.get(number)?.address ?? address.slice(0, at) + number + address.slice(at + String(last).length)
  return { addresses: [chapter, ...Array.from({ length: last - 1 }, (_, index) => write(index + 2))], complete: element.name === 'option' }
}

const PAGE_FIELDS = ['page', 'p', 'pg']

/** Which page of a chapter an address leads to, or null when it leads somewhere else. */
function partNumber(chapter: URL, address: string): number | null {
  const url = new URL(address)
  if (hostKey(url) !== hostKey(chapter)) return null
  const own = new URLSearchParams(chapter.search)
  const field = PAGE_FIELDS.find((name) => /^\d{1,4}$/.test(url.searchParams.get(name) ?? ''))
  const said = field ? Number(url.searchParams.get(field)) : null
  if (field) url.searchParams.delete(field)
  if (field) own.delete(field)
  own.sort()
  url.searchParams.sort()
  if (own.toString() !== url.searchParams.toString()) return null
  const path = url.pathname.replace(/\/$/, '')
  const start = chapter.pathname.replace(/\/$/, '')
  if (path === start) return said ?? 1
  // Some chapters are linked to by their first page, as in /chapter-12/1.
  for (const base of [start, start.replace(/\/(?:1|page-?1|p1)(?:\.html?)?$/i, '')]) {
    const number = path.startsWith(base) ? /^[/_-](?:page|p)?[-_/]?(\d{1,4})(?:\.html?)?$/i.exec(path.slice(base.length))?.[1] : undefined
    if (number && said === null) return Number(number)
  }
  return null
}

// ─── Selectors ──────────────────────────────────────────────────────────────

const isSteady = (name: string): boolean => /^[a-z][\w-]*$/i.test(name) && !/\d{2,}/.test(name) && name.length > 2

/** The ways to point at one element that are likely to work on other pages too. */
function namesFor(element: Element): string[] {
  const { id, class: classes = '' } = element.attribs
  const steady = classes.split(/\s+/).filter(isSteady)
  return [
    ...(id && isSteady(id) ? [`#${id}`] : []),
    ...steady.map((name) => `${element.name}.${name}`),
    ...(steady.length > 1 ? [`${element.name}.${steady.slice(0, 3).join('.')}`] : [])
  ]
}

/** Whether a selector finds these pictures and no others. */
function isExact(page: HtmlPage, selector: string, pictures: string[]): boolean {
  const found = new Set(select(selector, page.root).flatMap((element) => shownIn(page, element) ?? []))
  return found.size === new Set(pictures).size && pictures.every((address) => found.has(address))
}

/** The folders in an address as it is written on a page, up to the first with a number. */
const FOLDERS = /^(?:(?:https?:)?\/\/[^/]+|(?:\.\.?\/)+)?(\/?(?:(?=[^/]*[a-z])[\w~%.-]+\/)+?)(?=[^/]*\d|[^/]*$)/i

/** Points at pictures by the folder they are kept in. */
function folderSelector(page: HtmlPage, pictures: Picture[]): string | null {
  const [{ element, address }] = pictures as [Picture]
  const [name, value] = Object.entries(element.attribs).find(([, value]) => tidyAddress(value, page.base) === address) ?? []
  const folder = value && FOLDERS.exec(value)?.[1]
  if (!name || !folder) return null
  const selector = `${element.name}[${name}*="${folder}"]`
  return isExact(page, selector, pictures.map((picture) => picture.address)) ? selector : null
}

/** A selector for exactly these pictures. */
function selectorFor(page: HtmlPage, pictures: Picture[]): string | null {
  const addresses = pictures.map(({ address }) => address)
  const [first] = pictures
  const { name } = first!.element
  const area = pictures.length > 1 ? sharedParent(pictures.map(({ element }) => element)) : null
  const around = [...(area ? [area, ...ancestorsOf(area)] : ancestorsOf(first!.element))].filter((part) => !['body', 'html'].includes(part.name)).slice(0, 6)
  const candidates = [
    ...(pictures.length === 1 ? namesFor(first!.element) : []),
    ...around.flatMap((part) => namesFor(part).map((label) => `${label} ${name}`)),
    ...(pictures.length > 1 ? namesFor(first!.element) : [])
  ]
  return candidates.find((selector) => isExact(page, selector, addresses)) ?? null
}

/** A selector for a drop-down menu, unless nothing tells it from the others on a page. */
export function menuSelector(page: HtmlPage, menu: Element): string | null {
  const { name } = menu.attribs
  const labels = [...namesFor(menu), ...(name && /^[\w.:[\]-]+$/.test(name) ? [`select[name="${name}"]`] : [])]
  return labels.find((label) => select(label, page.root)[0] === menu) ?? null
}

/** A selector for the part of a page that holds these links and none of the others. */
export function areaFor(page: HtmlPage, wanted: Element[], others: Element[]): string | null {
  const area = sharedParent(wanted)
  if (!area) return null
  const outside = new Set(others)
  for (const part of [area, ...ancestorsOf(area)].filter(({ name }) => !['body', 'html'].includes(name)).slice(0, 5)) {
    for (const label of namesFor(part)) {
      const inside = new Set(select(label, page.root).flatMap((element) => select('a, option', element)))
      if (wanted.every((element) => inside.has(element)) && ![...outside].some((element) => inside.has(element))) return label
    }
  }
  return null
}
