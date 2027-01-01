/** Makes sense of OPDS 1.x documents, including the liberties that popular servers take with them. */

import { decodeEntities, htmlText, xmlReader } from '../net/xml'

const COMIC_TYPES: Record<string, string> = {
  'application/vnd.comicbook+zip': 'CBZ',
  'application/x-cbz': 'CBZ',
  'application/zip': 'CBZ',
  'application/vnd.comicbook+rar': 'CBR',
  'application/vnd.comicbook-rar': 'CBR',
  'application/x-cbr': 'CBR',
  'application/x-rar-compressed': 'CBR',
  'application/vnd.rar': 'CBR',
  'application/pdf': 'PDF'
}
/** Types that say nothing about what is inside, so the file name has to. */
const VAGUE_TYPES = new Set(['', 'application/octet-stream', 'application/x-zip-compressed'])
const EXTENSIONS: Record<string, string> = { cbz: 'CBZ', zip: 'CBZ', cbr: 'CBR', rar: 'CBR', pdf: 'PDF' }

const ACQUISITION = 'http://opds-spec.org/acquisition'
const STREAM = 'http://vaemendis.net/opds-pse/stream'

interface RawLink {
  '@href'?: string
  '@rel'?: string
  '@type'?: string
  '@count'?: string
}

type Link = RawLink & { '@href': string }

interface RawEntry {
  id?: unknown
  title?: unknown
  summary?: unknown
  content?: unknown
  updated?: unknown
  published?: unknown
  language?: unknown
  author?: { name?: unknown }[]
  category?: { '@label'?: string; '@term'?: string }[]
  link?: RawLink[]
}

interface RawFeed {
  title?: unknown
  subtitle?: unknown
  entry?: RawEntry[]
  link?: RawLink[]
}

export interface Entry {
  id: string
  title: string
  summary: string
  authors: string[]
  categories: string[]
  language: string | null
  updatedAt: number | null
  cover: string | null
  /** Another list. */
  feed: string | null
  /** The full description of this entry, for lists that only give a short one. */
  details: string | null
  /** `first` is the number the server gives the first page. */
  stream: { template: string; count: number; first: number } | null
  file: { url: string; format: string } | null
}

export interface Feed {
  url: string
  title: string
  subtitle: string
  entries: Entry[]
  next: string | null
  search: { url: string; description: boolean } | null
}

const read = xmlReader({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => ['entry', 'link', 'author', 'category', 'Url'].includes(name),
  // Descriptions may hold markup of their own, whose order would be lost.
  stopNodes: ['*.content', '*.summary']
})

/** Reads a list, or a single entry as if it were a list of one. Null when it is neither. */
export function parseFeed(xml: string, url: string): Feed | null {
  let document: { feed?: RawFeed | string; entry?: RawEntry[] }
  try {
    document = read(xml) as typeof document
  } catch {
    return null
  }
  const raw: RawFeed | string | undefined = document.feed ?? (document.entry ? { entry: document.entry } : undefined)
  if (typeof raw !== 'object') return null
  const links = (raw.link ?? []).filter(hasAddress)
  const search = links.find((link) => link['@rel'] === 'search')
  const entries = withoutRepeats((raw.entry ?? []).map((entry, index) => parseEntry(entry, index, url)))
  const next = resolve(links.find((link) => link['@rel'] === 'next')?.['@href'], url)
  const template = search && resolveTemplate(search['@href'], url)
  return {
    url,
    // Kavita calls a series “Akira - Storyline”.
    title: textOf(raw.title).replace(/ - Storyline$/, ''),
    subtitle: textOf(raw.subtitle),
    entries,
    // Some servers always offer another page, even after the last one.
    next: entries.length > 0 && next !== url ? next : null,
    search: search && template
      ? { url: template, description: search['@type']?.includes('opensearchdescription') ?? !search['@href'].includes('{searchTerms') }
      : null
  }
}

/** The address to search at, from the separate document some catalogues describe it in. */
export function parseSearch(xml: string, url: string): string | null {
  try {
    const document = read(xml) as { OpenSearchDescription?: { Url?: { '@template'?: string; '@type'?: string }[] } }
    const urls = document.OpenSearchDescription?.Url ?? []
    const match = urls.find((entry) => entry['@type']?.includes('atom+xml')) ?? urls[0]
    return match?.['@template'] ? resolveTemplate(match['@template'], url) : null
  } catch {
    return null
  }
}

/** A server that suggests where to continue lists that book twice. The one in its usual place stays. */
function withoutRepeats(entries: Entry[]): Entry[] {
  const seen = new Set<string>()
  return entries
    .toReversed()
    .filter((entry) => {
      const same = [entry.id, entry.stream?.template ?? entry.file?.url ?? entry.feed ?? entry.details].join('\n')
      return !seen.has(same) && seen.add(same)
    })
    .toReversed()
}

function parseEntry(raw: RawEntry, index: number, base: string): Entry {
  const links = (raw.link ?? []).filter(hasAddress)
  const picture = (...rels: string[]) => links.find((link) => rels.includes(link['@rel'] ?? ''))
  const cover = picture('http://opds-spec.org/image', 'http://opds-spec.org/cover', 'x-stanza-cover-image') ??
    picture('http://opds-spec.org/image/thumbnail', 'http://opds-spec.org/thumbnail', 'x-stanza-cover-image-thumbnail')

  const stream = links.find((link) => link['@rel'] === STREAM && Number(link['@count']) > 0)
  const file = links
    .filter((link) => link['@rel'] === ACQUISITION || link['@rel'] === `${ACQUISITION}/open-access`)
    .map((link) => ({ url: resolve(link['@href'], base), format: formatOf(link, base) }))
    .find((candidate): candidate is { url: string; format: string } => candidate.url !== null && candidate.format !== null)
  const atom = links.filter((link) => link['@type']?.includes('application/atom+xml') && !['self', 'search'].includes(link['@rel'] ?? ''))
  const isEntry = (link: Link) => /;\s*type=entry/i.test(link['@type']!)
  const feed = atom.find((link) => !isEntry(link) && link['@rel'] !== 'alternate')
  const template = stream && resolveTemplate(stream['@href'], base)
  const updated = Date.parse(textOf(raw.published) || textOf(raw.updated))
  const language = textOf(raw.language).toLowerCase()
  return {
    // Every entry should have an id. The words keep a position apart from ids that are numbers.
    id: textOf(raw.id) || `entry ${index + 1}`,
    // Kavita puts a moon in front that shows how far someone has read.
    title: textOf(raw.title).replace(/^[⭘◔◑◕⬤]\s*/u, '') || 'Untitled',
    summary: descriptionOf(raw.summary) || descriptionOf(raw.content),
    authors: (raw.author ?? []).map((author) => textOf(author.name)).filter(Boolean),
    categories: (raw.category ?? []).map((category) => category['@label'] ?? category['@term'] ?? '').filter(Boolean),
    language: /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/.test(language) ? language : null,
    updatedAt: Number.isFinite(updated) ? updated : null,
    cover: resolve(cover?.['@href'], base),
    feed: resolve(feed?.['@href'], base),
    details: resolve(atom.find(isEntry)?.['@href'], base),
    stream: template ? { template: withoutTracking(template), count: Number(stream['@count']), first: firstPage(template) } : null,
    file: file ?? null
  }
}

function formatOf(link: Link, base: string): string | null {
  const type = link['@type']?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!VAGUE_TYPES.has(type)) return COMIC_TYPES[type] ?? null
  const name = URL.parse(link['@href'], base)?.pathname ?? ''
  return EXTENSIONS[/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? ''] ?? null
}

/** The standard counts pages from 0. LANraragi counts from 1. */
const firstPage = (template: string): number => (/\/api\/opds\/[\da-f]{40}\/pse\?/i.test(template) ? 1 : 0)

/**
 * Some servers count every picture they send as a page read. Kuro fetches pages ahead of the
 * reader, so it asks them not to.
 */
function withoutTracking(template: string): string {
  const [address, query] = template.split('?', 2) as [string, string | undefined]
  const fields = (query ?? '')
    .split('&')
    .filter((field) => field && !/^read_state=/i.test(field))
    .map((field) => field.replace(/^(saveProgress|updateProgress)=.*$/i, '$1=false'))
  if (/\/api\/opds\/[^/]+\/image$/i.test(address) && !fields.some((field) => /^saveProgress=/i.test(field))) fields.push('saveProgress=false')
  return fields.length ? `${address}?${fields.join('&')}` : address
}

const hasAddress = (link: RawLink): link is Link => !!link['@href']

/** Resolves a link and refuses anything that isn't a web address. */
function resolve(href: string | undefined, base: string): string | null {
  const url = href ? URL.parse(href, base) : null
  return url && /^https?:$/.test(url.protocol) ? url.toString() : null
}

/** Like `resolve`, but leaves `{placeholders}` readable. */
function resolveTemplate(href: string, base: string): string | null {
  return resolve(href.replace(/\{/g, '%7B').replace(/\}/g, '%7D'), base)?.replace(/%7B/gi, '{').replace(/%7D/gi, '}') ?? null
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'object' && value !== null) return textOf((value as Record<string, unknown>)['#text'])
  return ''
}

/** Descriptions are plain text, HTML written as text, or markup that is part of the document. */
function descriptionOf(value: unknown): string {
  const raw = textOf(value)
  const isMarkup = typeof value === 'object' && value !== null && /xhtml/i.test(String((value as Record<string, unknown>)['@type'] ?? ''))
  const text = isMarkup ? raw : raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|[^<]+/g, (part, literal: string | undefined) => literal ?? decodeEntities(part))
  if (/<\/?[a-z]/i.test(text)) return htmlText(text)
  return decodeEntities(text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
