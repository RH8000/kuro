/** Reading XML that other programs wrote: catalogues from comic servers and the notes inside comic archives. */

import { XMLParser, type X2jOptions } from 'fast-xml-parser'

const NAMED: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

function character(code: number): string | null {
  // Anything outside the characters XML allows is a mistake that is better left as it was.
  const allowed = code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff)
  return allowed ? String.fromCodePoint(code) : null
}

/** Writes characters given by number, such as `&#39;`, the way the parser understands them. */
export function decodeNumbers(xml: string): string {
  return xml.replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi, (whole, hex: string | undefined, decimal: string | undefined) => {
    const text = character(hex ? Number.parseInt(hex, 16) : Number(decimal))
    return text === null ? whole : (NAMED[text] ?? text)
  })
}

export function xmlReader(options: X2jOptions): (xml: string) => unknown {
  const parser = new XMLParser(options)
  return (xml) => parser.parse(decodeNumbers(xml)) as unknown
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', eacute: 'é', middot: '·', bull: '•', copy: '©'
}

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) =>
    name ? (ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole) : (character(hex ? Number.parseInt(hex, 16) : Number(decimal)) ?? whole)
  )
}

/** The words of a piece of HTML, one paragraph to a line. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/\s+/g, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
