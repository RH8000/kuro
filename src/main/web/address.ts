/** Tidying, comparing and recognising web addresses. */

import { AppError } from '@shared/errors'

const TRACKING = /^(?:utm_\w+|fbclid|gclid|mc_[ce]id|igshid)$/i

/** A complete address without a fragment, a sign-in or tracking. Null for anything but a web page. */
export function tidyAddress(value: string, base?: string): string | null {
  const url = URL.parse(value.trim(), base)
  if (!url || !/^https?:$/.test(url.protocol)) return null
  url.hash = ''
  url.username = ''
  url.password = ''
  for (const name of Array.from(url.searchParams.keys())) if (TRACKING.test(name)) url.searchParams.delete(name)
  return url.href
}

/** The same for addresses that lead to the same page: http or https, with or without `www` or a final slash. */
export const addressKey = (address: string): string => address.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/(?=\?|$)/, '')

export const hostKey = (url: URL): string => url.host.toLowerCase().replace(/^www\./, '')

export const isImageAddress = (address: string): boolean => /\.(?:jpe?g|png|webp|avif|gif|bmp)(?:$|\?)/i.test(address)

/** Where every name in front belongs to somebody else. */
const PLATFORMS =
  /(?:^|\.)(?:blogspot\.com|wordpress\.com|tumblr\.com|github\.io|gitlab\.io|neocities\.org|wixsite\.com|weebly\.com|netlify\.app|vercel\.app|pages\.dev|web\.app|itch\.io|carrd\.co|comicgenesis\.com|spiderforest\.com|thecomicseries\.com|the-comic\.org|thecomicstrip\.org|webcomic\.ws|cfw\.me)$/

/** `foo.com` and `read.foo.com` belong together; `foo.co.uk` and `bar.co.uk` do not. */
export function isSameSite(a: string, b: string): boolean {
  const [left, right] = [URL.parse(a), URL.parse(b)]
  if (!left || !right) return false
  if (hostKey(left) === hostKey(right)) return true
  const domain = ({ hostname }: URL) => {
    const labels = hostname.toLowerCase().split('.')
    const short = labels.length > 2 && labels.at(-1)!.length === 2 && /^(?:com?|org?|net?|ac|edu?|gov?|gob|gouv)$/.test(labels.at(-2)!)
    return labels.slice(short ? -3 : -2).join('.')
  }
  return !/^[\d.]+$|:/.test(left.hostname) && left.hostname.includes('.') && !PLATFORMS.test(left.hostname) && domain(left) === domain(right)
}

/** Addresses that only exist inside someone's own network. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  // The old kind of address can be written as one of the new kind.
  const inside = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (inside) return isPrivateHost(inside.slice(1).flatMap((part) => [Number.parseInt(part, 16) >> 8, Number.parseInt(part, 16) & 255]).join('.'))
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128)
    )
  }
  if (host.includes(':')) return host === '::' || host === '::1' || /^(?:f[cd]|fe[89ab])/.test(host)
  return !host.includes('.') || /\.(?:localhost|local|lan|home|internal|arpa)$/.test(host)
}

/** The part of an address that names one series: its last word, or the last value behind the question mark. */
export function idOf(address: string): string {
  const url = new URL(address)
  const value = [...url.searchParams.values()].at(-1)
  if (value) return encodeURIComponent(value)
  return (url.pathname.split('/').findLast(Boolean) ?? '').replace(/\.(?:html?|php|aspx?)$/i, '')
}

/** What the path of an address says in words, such as “Used Books” for `/Used_Books/`. */
export function wordsOf(address: string): string {
  const last = (new URL(address).pathname.split('/').findLast(Boolean) ?? '').replace(/\.(?:html?|php|aspx?)$/i, '')
  try {
    return decodeURIComponent(last).replace(/[-_+.\s]+/g, ' ').trim()
  } catch {
    return ''
  }
}

// ─── Patterns ───────────────────────────────────────────────────────────────

/** Stand in for the wild parts while an address is taken apart, because `{` would not survive that. */
const [ANYTHING, PART, NUMBER] = ['0kuroanything0', '0kuropart0', '0kuronumber0']
const NUMBER_TEXT = String.raw`\d+(?:[.-]\d+)*`

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const toExpression = (text: string): RegExp =>
  new RegExp(
    `^${escape(text).replaceAll(ANYTHING, '[^?#]+').replaceAll(PART, '[^/?#&]+').replaceAll(NUMBER, NUMBER_TEXT)}$`,
    'i'
  )

/**
 * What certain addresses on a website have in common, such as `/comic/*`. A star is any one part of
 * an address, two stars are any number of parts, and `{number}` is a number. `{series}` stands for
 * the address of the series and `{id}` for the last part of it.
 */
export class AddressPattern {
  private readonly host: string
  private readonly path: RegExp
  private readonly query: [name: string, value: RegExp][]
  private readonly slash: boolean
  /** How much of the address is fixed. Of two patterns that fit, the more exact one is right. */
  readonly exactness: number

  constructor(text: string, site: string, series?: string) {
    this.exactness = text.replace(/\*+|\{\w+\}/g, '').length
    const filled = series === undefined ? text : fillSeries(text, series)
    const url = URL.parse(filled.replaceAll('**', ANYTHING).replaceAll('*', PART).replaceAll('{number}', NUMBER), site)
    if (!url) throw new AppError('invalid', `“${text}” is not an address Kuro can use.`)
    this.host = hostKey(url)
    this.slash = url.pathname.endsWith('/')
    this.path = toExpression(url.pathname.replace(/\/$/, ''))
    this.query = [...url.searchParams].map(([name, value]) => [name, toExpression(value)])
  }

  /** The address as this pattern writes it, without whatever else was attached. Null when it doesn't fit. */
  match(address: string): string | null {
    const url = URL.parse(address)
    const path = url?.pathname.replace(/\/$/, '')
    if (!url || path === undefined || hostKey(url) !== this.host || !this.path.test(path)) return null
    const kept = new URL(`${url.origin}${path}${this.slash ? '/' : ''}`)
    for (const [name, value] of this.query) {
      const given = url.searchParams.get(name)
      if (given === null || !value.test(given)) return null
      kept.searchParams.set(name, given)
    }
    return kept.href
  }
}

/** Puts the address of a series into a pattern or the address of a list. */
export const fillSeries = (text: string, series: string): string =>
  text.replaceAll('{series}', () => series.replace(/\/$/, '')).replaceAll('{id}', () => idOf(series))

/** Works out which series a chapter belongs to from the addresses alone. Null when they don't say. */
export function seriesOfChapter(chapter: string, chapterPattern: string, seriesPattern: string, site: string): string | null {
  const series = new AddressPattern(seriesPattern, site)
  if (chapterPattern.startsWith('{series}')) {
    // Shorter and shorter pieces of the address, until one is a series that has such a chapter.
    const url = new URL(chapter)
    const segments = url.pathname.split('/').filter(Boolean)
    for (let length = segments.length - 1; length > 0; length--) {
      const candidate = series.match(`${url.origin}/${segments.slice(0, length).join('/')}`)
      if (candidate && new AddressPattern(chapterPattern, site, candidate).match(chapter)) return candidate
    }
    return null
  }
  if (!chapterPattern.includes('{id}') || seriesPattern.split('*').length !== 2) return null
  const url = URL.parse(chapterPattern.replaceAll('{id}', '0kuroid0').replaceAll('**', ANYTHING).replaceAll('*', PART).replaceAll('{number}', NUMBER), site)
  const given = URL.parse(chapter)
  if (!url || !given) return null
  const find = (text: string, value: string) =>
    new RegExp(
      `^${escape(text).replace('0kuroid0', '([^/?#&]+?)').replaceAll('0kuroid0', '[^/?#&]+?').replaceAll(ANYTHING, '[^?#]+').replaceAll(PART, '[^/?#&]+').replaceAll(NUMBER, NUMBER_TEXT)}/?$`,
      'i'
    ).exec(value)?.[1]
  const name = [...url.searchParams].find(([, value]) => value.includes('0kuroid0'))?.[0]
  const id = name === undefined ? find(url.pathname.replace(/\/$/, ''), given.pathname) : find(url.searchParams.get(name)!, given.searchParams.get(name) ?? '')
  const candidate = id && tidyAddress(seriesPattern.replace('*', () => id), site)
  return candidate && new AddressPattern(chapterPattern, site, candidate).match(chapter) ? candidate : null
}

// ─── Learning patterns ──────────────────────────────────────────────────────

export interface LearnedPattern {
  text: string
  /** The addresses it was learned from. */
  members: string[]
}

interface Parts {
  address: string
  /** Path and query values in a row. */
  values: string[]
  segments: number
  names: string[]
  /** Positions that hold a date, as in `/2024/01/29/some-page/`. */
  dated: Set<number>
}

const isNumber = (value: string): boolean => /^\d+(?:[.-]\d+)*$/.test(value)

function takeApart(address: string): Parts {
  const url = new URL(address)
  const segments = url.pathname.split('/').filter(Boolean)
  const query = [...url.searchParams]
  const dated = new Set<number>()
  const year = segments.findIndex((part, index) => /^(?:19|20)\d\d$/.test(part) && /^(?:0?[1-9]|1[0-2])$/.test(segments[index + 1] ?? ''))
  if (year >= 0) {
    dated.add(year).add(year + 1)
    if (/^\d{1,2}$/.test(segments[year + 2] ?? '')) dated.add(year + 2)
  }
  return { address, values: [...segments, ...query.map(([, value]) => encodeURIComponent(value))], segments: segments.length, names: query.map(([name]) => name), dated }
}

/** What `values` have in common at the start, up to the first number after `from`. */
function sharedStart(values: string[], from: number): string {
  let length = values[0]!.length
  for (const value of values) while (!value.startsWith(values[0]!.slice(0, length))) length--
  const shared = values[0]!.slice(0, length)
  const digit = shared.slice(from).search(/\d/)
  return digit < 0 ? shared : shared.slice(0, from + digit)
}

/**
 * Sorts the addresses on a page into kinds by what they have in common. Knowing the series keeps its
 * own chapters apart from those of others that are listed on the same page. `alike` says whether
 * addresses with a number and addresses with a word in the same place belong to one list.
 */
export function learnPatterns(
  addresses: string[],
  site: string,
  series: string | null = null,
  alike: (numbers: string[], words: string[]) => boolean = () => false
): LearnedPattern[] {
  const found: { slots: string[]; members: Parts[] }[] = []
  const id = series === null ? null : idOf(series)

  const split = (group: Parts[], at: number, slots: string[]): void => {
    if (at === group[0]!.values.length) {
      found.push({ slots, members: group })
      return
    }
    const next = (members: Parts[], slot: string) => members.length > 0 && split(members, at + 1, [...slots, slot])
    // Whatever changes after the name of the series is what tells its chapters apart.
    const known = slots.some((slot) => slot.includes('{id}'))
    const rest: Parts[] = []
    for (const [value, members] of Map.groupBy(group, (parts) => parts.values[at]!)) {
      const share = members.length / group.length
      if (id && !known && value === id) next(members, '{id}')
      else if (members[0]!.dated.has(at)) rest.push(...members)
      else if (known ? share >= 0.9 && members.length > 1 : members.length >= 3 && (!isNumber(value) || share >= 0.6)) next(members, value)
      else rest.push(...members)
    }
    const [own, others] = [[], []] as [Parts[], Parts[]]
    for (const parts of rest) (id && !known && parts.values[at]!.startsWith(id) && /^[-_.]/.test(parts.values[at]!.slice(id.length)) ? own : others).push(parts)
    if (own.length) next(own, `{id}${sharedStart(own.map((parts) => parts.values[at]!), id!.length).slice(id!.length)}*`)
    const { numbers = [], words = [] } = Object.groupBy(others, (parts) => (isNumber(parts.values[at]!) ? 'numbers' : 'words'))
    const names = (group: Parts[]) => group.map((parts) => parts.address)
    // Some lists have both, such as `/12` and `/12-extra`, and a name may happen to be a number.
    if (words.length > 0 && (known || numbers.length * 10 < words.length || (numbers.length > 0 && alike(names(numbers), names(words))))) next(others, '*')
    else {
      next(numbers, '{number}')
      next(words, '*')
    }
  }

  const kinds = Map.groupBy(addresses.map(takeApart), ({ address, segments, names }) => `${hostKey(new URL(address))}|${segments}|${names.join('&')}`)
  for (const group of kinds.values()) split(group, 0, [])

  return found.map(({ slots, members }) => {
    const [first] = members
    const { origin } = new URL(first!.address)
    const start = isSameHost(origin, site) ? '' : origin
    const path = slots.slice(0, first!.segments)
    const query = first!.names.map((name, index) => `${encodeURIComponent(name)}=${slots[first!.segments + index]}`).join('&')
    const slashes = members.filter(({ address }) => new URL(address).pathname.endsWith('/')).length
    const end = (slashes * 2 > members.length && path.length > 0 ? '/' : '') + (query && `?${query}`)
    return { text: withSeries(`${start}/${path.join('/')}`, series, site) + end, members: members.map(({ address }) => address) }
  })
}

const isSameHost = (a: string, b: string): boolean => hostKey(new URL(a)) === hostKey(new URL(b))

/** Writes a pattern that begins with the address of the series as `{series}/…`. */
function withSeries(text: string, series: string | null, site: string): string {
  if (series === null || !text.includes('{id}')) return text
  const url = new URL(series)
  if (url.search) return text
  const own = `${isSameHost(url.origin, site) ? '' : url.origin}${url.pathname.replace(/\/$/, '')}`
  const written = own.slice(0, own.lastIndexOf('/') + 1) + '{id}'
  return text === written || text.startsWith(`${written}/`) ? `{series}${text.slice(written.length)}` : text
}
