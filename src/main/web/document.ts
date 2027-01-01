/** Reading a web page: its texts, links and pictures. Nothing on the page is ever run. */

import { selectAll } from 'css-select'
import { hasChildren, isTag, isText, type AnyNode, type Document, type Element } from 'domhandler'
import { parseDocument } from 'htmlparser2'
import { AppError } from '@shared/errors'
import { isImageAddress, tidyAddress } from './address'

/** A web page as it arrived. */
export interface WebReply {
  text: string
  /** Where it really came from, after any redirects. */
  url: string
  contentType: string
}

/** The same, taken apart. Addresses on it are relative to `base`. */
export type Page = { url: string; base: string } & ({ kind: 'html'; root: Document } | { kind: 'json'; value: unknown })
export type HtmlPage = Extract<Page, { kind: 'html' }>

export function readPage({ text, url, contentType }: WebReply): Page {
  if (/[/+]json\b/i.test(contentType) || /^\s*[[{]/.test(text)) {
    try {
      return { kind: 'json', value: JSON.parse(text), url, base: url }
    } catch {
      // It only looked like it.
    }
  }
  const isFeed = (/\bxml\b/i.test(contentType) && !/html/i.test(contentType)) || /^\s*<\?xml[\s\S]{0,400}?<(?:rss|feed)\b/i.test(text)
  const root = parseDocument(text, { xmlMode: isFeed })
  const [declared] = selectAll<AnyNode, Element>('base[href]', root)
  return { kind: 'html', root, url, base: (declared && tidyAddress(declared.attribs.href!, url)) ?? url }
}

/** Everything a CSS selector finds inside a part of a page, in the order of the page. */
export function select(selector: string, inside: Document | Element): Element[] {
  try {
    return selectAll<AnyNode, Element>(selector, inside, { context: inside })
  } catch (error) {
    throw new AppError('invalid', `“${selector}” is not a CSS selector Kuro can use.`, { cause: error })
  }
}

// ─── Text ───────────────────────────────────────────────────────────────────

/** Holds nothing that people see as text. */
const SILENT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'select', 'textarea', 'button'])
/** Changes how letters look without setting them apart from those next to them. */
const INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'sup', 'sub', 'mark', 'font', 'wbr', 'abbr', 'bdi', 'ruby'])
const PARAGRAPH = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'blockquote', 'section', 'article'])

const BREAK = '\u0001'

export const clean = (text: string): string => text.replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim()

function collect(node: AnyNode, mark: (name: string) => string): string {
  let text = ''
  const visit = (current: AnyNode) => {
    if (isText(current)) text += current.data
    else if (hasChildren(current)) {
      const name = isTag(current) ? current.name : ''
      if (current !== node && SILENT.has(name)) return
      const sign = mark(name)
      text += sign
      for (const child of current.children) visit(child)
      text += sign
    }
  }
  visit(node)
  return text
}

/** What an element says, separated wherever the page sets something apart: a name, a date, a label. */
export const piecesOf = (node: AnyNode): string[] =>
  collect(node, (name) => (INLINE.has(name) ? '' : BREAK))
    .split(BREAK)
    .map(clean)
    .filter(Boolean)

export const textOf = (node: AnyNode): string => piecesOf(node).join(' ')

/** Longer texts keep their paragraphs. */
export const proseOf = (node: AnyNode): string =>
  collect(node, (name) => (PARAGRAPH.has(name) ? BREAK : ''))
    .split(BREAK)
    .map(clean)
    .filter(Boolean)
    .join('\n\n')

// ─── Elements ───────────────────────────────────────────────────────────────

export const attribute = (element: Element, name: string): string => clean(element.attribs[name] ?? '')

export function* ancestorsOf(element: Element): Generator<Element> {
  for (let parent = element.parent; parent && isTag(parent); parent = parent.parent) yield parent
}

/** Its id and classes, which is where websites write down what a part of a page is for. */
export const labelsOf = (element: Element): string => `${element.attribs.id ?? ''} ${element.attribs.class ?? ''}`.trim()

const SIDE_TAGS = new Set(['nav', 'footer', 'aside'])
const SIDE_LABELS =
  /(?:^|[\s_-])(?:(?:top|main|site|page|side|head(?:er)?|foot(?:er)?|sub|user|nav)?(?:nav|navbar|navigation|menu)|footer|sidebar|widget|comments?|respond|related|recommend(?:ed|ations?)?|breadcrumbs?|share|sharing|social|socials|ads?|advert\w*|sponsors?|popup|modal|cookies?)(?:$|[\s_-])/i

/** Whether something is in a menu, a sidebar or the like instead of the main part of a page. */
export function isAside(element: Element): boolean {
  for (const part of [element, ...ancestorsOf(element)]) {
    if (part.name === 'body') return false
    if (SIDE_TAGS.has(part.name) || SIDE_LABELS.test(labelsOf(part))) return true
  }
  return false
}

/** The closest element that holds all of the given ones. */
export function sharedParent(elements: Element[]): Element | null {
  const [first, ...others] = elements
  if (!first) return null
  let candidates = [...ancestorsOf(first)]
  for (const other of others) {
    const above = new Set(ancestorsOf(other))
    candidates = candidates.filter((candidate) => above.has(candidate))
  }
  return candidates[0] ?? null
}

// ─── Links ──────────────────────────────────────────────────────────────────

/** Feeds, downloads and the like, which nobody reads in a browser. */
const NOT_A_PAGE = /\.(?:css|js|xml|rss|pdf|zip|cbz|cbr|epub)(?:$|\?)|\/(?:feed|rss|atom)\/?$/i

export function linkOf(element: Element, base: string): string | null {
  const target = element.attribs.href ?? element.attribs['data-href']
  if (target === undefined || /^\s*(?:#|javascript:|mailto:|tel:|data:)/i.test(target)) return null
  return tidyAddress(target, base)
}

export interface Link {
  address: string
  element: Element
}

/** The drop-down menu an entry is in. */
export const menuOf = (option: Element): Element | null => [...ancestorsOf(option)].find((parent) => parent.name === 'select') ?? null

/**
 * Every link in a part of a page, including the entries of drop-down menus that lead somewhere.
 * What such an entry leads to often depends on a script, so `fits` can say which addresses make sense.
 */
export function linksIn(page: HtmlPage, inside: Document | Element = page.root, fits?: (address: string) => boolean): Link[] {
  const links: Link[] = []
  const known = new Set<string>()
  const menus = new Map<Element, Element[]>()
  for (const element of select('a[href], area[href], option[value]', inside)) {
    if (element.name === 'option') {
      const menu = menuOf(element)
      if (!menu) continue
      const options = menus.get(menu)
      if (options) options.push(element)
      else menus.set(menu, [element])
      continue
    }
    const address = linkOf(element, page.base)
    if (!address || NOT_A_PAGE.test(address)) continue
    known.add(address)
    links.push({ address, element })
  }
  for (const [menu, options] of menus) links.push(...menuLinks(page, menu, options, fits ?? ((address) => known.has(address)), fits !== undefined))
  return links
}

/** Where the form around a menu leads for each choice, unless it changes something on the website. */
function formAddress(page: HtmlPage, menu: Element): ((value: string) => string | null) | null {
  const form = [...ancestorsOf(menu)].find((part) => part.name === 'form')
  const { name } = menu.attribs
  const url = form && URL.parse(form.attribs.action?.trim() || page.url, page.base)
  if (!url || !name || /^post$/i.test(form.attribs.method ?? '')) return null
  url.search = ''
  for (const input of select('input[type="hidden" i][name]', form)) url.searchParams.set(input.attribs.name!, input.attribs.value ?? '')
  return (value) => {
    url.searchParams.set(name, value)
    return tidyAddress(url.href)
  }
}

function menuLinks(page: HtmlPage, menu: Element, options: Element[], fits: (address: string) => boolean, strict: boolean): Link[] {
  const action = menu.attribs.onchange ?? ''
  // The usual ways to write it: location.href = '/page/' + this.value
  const sum = /location(?:\.href)?\s*=\s*(?:['"]([^'"]*)['"]\s*\+\s*)?[\w.[\]()]*\bvalue\b(?:\s*\+\s*['"]([^'"]*)['"])?/i.exec(action)
  // Or the menu belongs to a form, which is sent as soon as something is chosen.
  const sent = /submit\s*\(/i.test(action) ? formAddress(page, menu) : null
  const certain = sum ? (value: string) => tidyAddress((sum[1] ?? '') + value + (sum[2] ?? ''), page.base) : sent
  const ways: ((value: string) => string | null)[] = certain ? [certain] : [(value) => tidyAddress(value, page.base), (value) => tidyAddress(value, new URL('/', page.base).href)]
  const entries = options.map((element) => ({ element, value: attribute(element, 'value') })).filter(({ value }) => /[^\s#]/.test(value) && !/^(?:javascript:|-1$|0$)/i.test(value))
  const counted = ways.map((way) => entries.flatMap(({ element, value }) => {
    const address = way(value)
    return address ? [{ address, element }] : []
  }))
  const scores = counted.map((links) => links.filter(({ address }) => fits(address)).length)
  const best = scores.indexOf(Math.max(...scores))
  if (scores[best]) return strict ? counted[best]!.filter(({ address }) => fits(address)) : counted[best]!
  if (strict) return []
  // Nothing to compare with. Plain words and numbers are choices of some other kind, not places to go.
  if (certain) return counted[0]!
  const [first] = entries
  if (!first || !entries.every(({ value }) => /^(?:https?:\/)?\/|\w\/\w/.test(value))) return []
  const start = first.value.split('/')[0]
  return new URL(page.base).pathname.split('/')[1] === start ? counted[1]! : counted[0]!
}

// ─── Pictures ───────────────────────────────────────────────────────────────

/** Where scripts that load pictures later keep the real address, the best first. */
const LATER = ['data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'data-url', 'data-full-url', 'data-lazy', 'data-original-src', 'data-image', 'data-bg']
const STAND_IN = /(?:^|[/_-])(?:blank|spacer|placeholder|loading|loader|lazy|pixel|transparent|empty|1x1)[^/]*\.(?:gif|png|svg|jpe?g|webp)(?:$|\?)/i

/** The largest picture of a `srcset`, unless it is far larger than any screen needs. */
function largest(set: string): string | null {
  const choices = [...set.matchAll(/(\S*[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g)].map(([, address, size, unit]) => ({
    address: address!,
    width: Number(size ?? 1) * (unit === 'w' ? 1 : 1000)
  }))
  const fitting = choices.filter(({ width }) => width <= 3000)
  return (fitting.length ? fitting : choices).toSorted((a, b) => b.width - a.width)[0]?.address ?? null
}

/** The address of the picture an element shows, or will show once the page has loaded it. */
export function pictureOf(element: Element, base: string): string | null {
  const { attribs } = element
  const usable = (value: string | null | undefined): string | null => {
    if (!value?.trim() || /^\s*(?:data|blob|about|javascript):/i.test(value) || STAND_IN.test(value)) return null
    return tidyAddress(value, base)
  }
  for (const name of LATER) {
    const address = usable(attribs[name])
    // Names like these are also used for other things.
    if (address && (isImageAddress(address) || name === 'data-src' || name === 'data-lazy-src')) return address
  }
  const set = attribs['data-srcset'] ?? attribs['data-lazy-srcset'] ?? attribs.srcset
  const chosen = usable(set ? largest(set) : null) ?? (['img', 'amp-img', 'image', 'embed', 'source'].includes(element.name) ? usable(attribs.src ?? attribs['xlink:href']) : null)
  if (chosen) return chosen
  const background = /background(?:-image)?\s*:[^;]*url\(\s*['"]?([^'")]+)/i.exec(attribs.style ?? '')?.[1]
  return usable(background)
}

const PICTURES = 'img, amp-img, [data-src], [data-bg], [style*="url("]'

export interface Picture {
  address: string
  element: Element
}

/** The address of the picture an element shows, unless it is a drawing or something that moves. */
export function shownIn(page: HtmlPage, element: Element): string | null {
  if (['iframe', 'video', 'audio', 'script'].includes(element.name)) return null
  const address = pictureOf(element, page.base)
  return address && !/\.svg(?:$|\?)/i.test(address) ? address : null
}

/** Every picture in a part of a page, each only once. */
export function picturesIn(page: HtmlPage, inside: Document | Element = page.root): Picture[] {
  const found = new Map<string, Picture>()
  for (const element of select(PICTURES, inside)) {
    const address = shownIn(page, element)
    if (address && !found.has(address)) found.set(address, { address, element })
  }
  return [...found.values()]
}
