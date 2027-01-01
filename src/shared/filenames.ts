/** Natural ordering and the parsing of chapter information out of file and folder names. */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** Orders `page2` before `page10`, and compares paths one folder at a time. */
export function naturalCompare(a: string, b: string): number {
  const [left, right] = [a.split(/[\\/]/), b.split(/[\\/]/)]
  const shared = Math.min(left.length, right.length)
  for (let i = 0; i < shared; i++) {
    const order = collator.compare(left[i]!, right[i]!)
    if (order !== 0) return order
  }
  return left.length - right.length || (a < b ? -1 : a > b ? 1 : 0)
}

export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif'] as const
export const ARCHIVE_EXTENSIONS = ['.cbz', '.zip', '.cbr', '.rar', '.pdf'] as const

export function extensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

export const isImagePath = (path: string): boolean =>
  (IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(path))

export const isArchivePath = (path: string): boolean =>
  (ARCHIVE_EXTENSIONS as readonly string[]).includes(extensionOf(path))

/** Files that archivers and operating systems leave behind. */
export function isJunkPath(path: string): boolean {
  return path
    .split(/[\\/]/)
    .some((part) => part === '__MACOSX' || part.startsWith('._') || part === '.DS_Store' || part === 'Thumbs.db')
}

export interface ParsedName {
  series: string
  volume: string | null
  number: string | null
  title: string | null
}

const VOLUME = /(?:^|[\s._\-([])(?:v|vol|volume|tome|t)[\s._]*(\d{1,4}(?:\.\d+)?)(?![\d\w])/i
const VOLUME_JA = /第?\s*(\d{1,4})\s*巻/
const CHAPTER = /(?:^|[\s._\-([])(?:c|ch|chap|chapter|chapitre|ep|episode)[\s._]*(\d{1,5}(?:[.x]\d+)?)(?![\d\w])/i
const CHAPTER_JA = /第?\s*(\d{1,5}(?:\.\d+)?)\s*[話话]/
const HASH = /#\s*(\d{1,5}(?:\.\d+)?)/
const TRAILING = /(?:^|[\s\-_])(\d{1,4}(?:\.\d+)?)(?=\s*(?:$|[-–:]\s))/

/**
 * Reads names such as `Series v02 c013.5 [Group].cbz`, `Series - Chapter 12 - Title` or
 * `第12話`. Anything it cannot recognise is returned as the series name.
 */
export function parseChapterName(input: string): ParsedName {
  const extension = extensionOf(input)
  const known = isArchivePath(input) || isImagePath(input)
  let text = known ? input.slice(0, -extension.length) : input
  // Spaces are sometimes written as underscores or dots, but dots also mark decimals.
  text = text.replace(/_+/g, ' ')
  if (!text.includes(' ')) text = text.replace(/\.(?!\d)|(?<!\d)\./g, ' ')
  // Release notes in brackets say nothing about the chapter.
  text = text
    .replace(/[[({][^\])}]*[\])}]/g, (block) => (CHAPTER.test(block) || CHAPTER_JA.test(block) ? block : ' '))
    .replace(/\s+/g, ' ')
    .trim()

  const volume = VOLUME.exec(text) ?? VOLUME_JA.exec(text)
  let chapter = CHAPTER.exec(text) ?? CHAPTER_JA.exec(text) ?? HASH.exec(text)
  if (!chapter && !volume) {
    chapter = TRAILING.exec(text)
    // A lone year is part of the title, not a chapter number.
    if (chapter && /^(?:19|20)\d\d$/.test(chapter[1]!)) chapter = null
  }

  const marks = [volume, chapter].filter((match): match is RegExpExecArray => match !== null)
  const start = marks.length ? Math.min(...marks.map((match) => match.index)) : text.length
  const end = marks.length ? Math.max(...marks.map((match) => match.index + match[0].length)) : text.length
  const trim = (value: string) => value.replace(/^[\s\-–:._,()[\]]+|[\s\-–:._,([]+$/g, '').trim()
  const title = trim(text.slice(end))

  return {
    series: trim(text.slice(0, start)),
    volume: volume ? normaliseNumber(volume[1]!) : null,
    number: chapter ? normaliseNumber(chapter[1]!) : null,
    title: title || null
  }
}

function normaliseNumber(value: string): string {
  return String(Number.parseFloat(value.replace('x', '.')))
}

/** Loosely comparable form of a title, for finding likely duplicates. */
export function titleKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Drops leading articles so "The Apothecary Diaries" sorts under A. */
export function sortableTitle(title: string): string {
  return title.replace(/^(?:the|a|an)\s+/i, '').trim().toLowerCase()
}

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i

/** Makes text safe to use as a single Windows file or folder name. */
export function safeFileName(input: string, fallback = 'untitled'): string {
  const cleaned = input
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 110)
    .replace(/[. ]+$/g, '')
    .trim()
  if (!cleaned) return fallback
  return RESERVED.test(cleaned) ? `${cleaned}_` : cleaned
}
