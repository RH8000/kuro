/** Finding what a source file points at, on a web page or in a JSON reply. */

import type { Document, Element } from 'domhandler'
import { tidyAddress } from './address'
import { ancestorsOf, attribute, clean, linkOf, picturesIn, pictureOf, proseOf, select, textOf, type HtmlPage, type Page } from './document'
import { toExpression, type Place, type Rule } from './format'

/** Somewhere on a page: an element, or a value in a JSON reply together with the name it has there. */
export type Spot = { element: Document | Element } | { value: unknown; name: string | null }

/** What a rule is after, which decides what is read from the element it finds. */
export type Wanted = 'text' | 'prose' | 'link' | 'picture'

export const whole = (page: Page): Spot => (page.kind === 'html' ? { element: page.root } : { value: page.value, name: null })

/** Every place a selector or path leads to. */
export function spots(page: Page, from: string, inside: Spot = whole(page)): Spot[] {
  if ('element' in inside) return select(from, inside.element).map((element) => ({ element }))
  return follow(from, inside)
}

/** Takes steps like `data`, `0` and `*` into a JSON value. */
function follow(path: string, start: { value: unknown; name: string | null }): { value: unknown; name: string | null }[] {
  let found = [start]
  for (const step of path.split('.').filter(Boolean)) {
    found = found.flatMap(({ value }) => {
      if (typeof value !== 'object' || value === null) return []
      if (step === '*') return Object.entries(value).map(([name, entry]) => ({ value: entry as unknown, name }))
      return Object.hasOwn(value, step) ? [{ value: (value as Record<string, unknown>)[step], name: step }] : []
    })
  }
  return found
}

/** Everything a rule finds, as text or as whole addresses. */
export function valuesOf(page: Page, rule: Rule, inside: Spot, wanted: Wanted): string[] {
  for (const place of Array.isArray(rule) ? rule : [rule]) {
    const values = valuesAt(page, typeof place === 'string' ? { from: place } : place, inside, wanted)
    if (values.length > 0) return values
  }
  return []
}

export const valueOf = (page: Page, rule: Rule, inside: Spot, wanted: Wanted): string | null => valuesOf(page, rule, inside, wanted)[0] ?? null

function valuesAt(page: Page, place: Place, inside: Spot, wanted: Wanted): string[] {
  const isAddress = wanted === 'link' || wanted === 'picture'
  const values = read(page, place.from, inside, wanted)
    .map((value) => shape(value, place))
    .map((value) => (value === null ? null : isAddress ? tidyAddress(value, page.base) : value.trim()))
    .filter((value): value is string => Boolean(value))
  return isAddress ? [...new Set(values)] : values
}

function read(page: Page, from: string, inside: Spot, wanted: Wanted): string[] {
  const [, path = '', name] = /^([\s\S]*?)(?:@([a-z_][\w:.-]*))?$/i.exec(from.trim())!
  if (!('element' in inside)) {
    const found = path ? follow(path, inside) : [inside]
    const values = name === 'key' ? found.map((spot) => spot.name) : found.flatMap(({ value }) => (Array.isArray(value) ? (value as unknown[]) : [value]))
    return values.filter((value) => typeof value === 'string' || typeof value === 'number').map(String)
  }
  if (page.kind !== 'html') return []
  const elements = path.trim() ? select(path, inside.element) : 'name' in inside.element ? [inside.element] : []
  return elements.map((element) => (name ? (element.attribs[name] ?? '') : natural(page, element, wanted))).filter(Boolean)
}

/** What an element is most likely meant to say when nothing more exact is asked for. */
function natural(page: HtmlPage, element: Element, wanted: Wanted): string {
  if (wanted === 'link') {
    const link = linkOf(element, page.base) ?? select('a[href]', element).map((inner) => linkOf(inner, page.base)).find(Boolean)
    if (link) return link
    const outer = [...ancestorsOf(element)].find((parent) => parent.name === 'a')
    return (outer && linkOf(outer, page.base)) || attribute(element, 'content') || attribute(element, 'value') || textOf(element)
  }
  if (wanted === 'picture') return pictureOf(element, page.base) ?? picturesIn(page, element)[0]?.address ?? attribute(element, 'content')
  if (element.name === 'meta') return attribute(element, 'content')
  if (element.name === 'img') return attribute(element, 'alt') || attribute(element, 'title')
  if (element.name === 'time') return attribute(element, 'datetime') || textOf(element)
  return wanted === 'prose' ? proseOf(element) : textOf(element)
}

/** Keeps the part of a text a rule asks for. Null when it has no such part. */
function shape(value: string, { match, make }: Place): string | null {
  if (match === undefined) return make === undefined ? value : make.replaceAll('$0', () => clean(value))
  const found = toExpression(match).exec(value)
  if (!found) return null
  if (make === undefined) return found[1] ?? found[0]
  return make.replace(/\$(\d)/g, (_, index: string) => found[Number(index)] ?? '')
}
