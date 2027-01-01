/**
 * The file that describes a person's own source: which website it is, where its titles are listed,
 * and how a series, its chapters and their pages are found. It only holds addresses and places on a
 * page, never code, so a file from someone else can do nothing but read web pages.
 *
 * Nearly everything is optional. Whatever a file leaves out, Kuro looks for by itself.
 */

import { z } from 'zod'
import { AppError } from '@shared/errors'

/**
 * Where something is. On a web page that is a CSS selector, with `@name` at the end for one of its
 * attributes: `h1`, `.cover img@data-src`. In a JSON reply it is a path: `data.title`, `chapters.*.id`.
 * Of several, the first that finds something counts.
 */
export type Rule = string | Place | (string | Place)[]

export interface Place {
  from: string
  /** A regular expression. Anything it doesn't match is left out. */
  match?: string
  /** What to make of it, with `$0` for the whole match and `$1` for the first group. */
  make?: string
}

export interface ListPlaces {
  /** Address of the list. `{page}` counts up from 1, and `{query}` is what someone searches for. */
  url: string
  /** Number of the first page, if that isn't 1. */
  firstPage?: number
  /** The part of the page that holds the list. */
  within?: string
  /** Each entry. Without it, every link that looks like `series.address` is one. */
  items?: string
  link?: Rule
  title?: Rule
  cover?: Rule
  /** Link to the rest of a list whose pages have no numbers. */
  next?: Rule
}

/** A series that is known in advance, for websites about a single comic. */
export interface FixedTitle {
  title: string
  /** The page that lists its chapters. */
  address: string
  cover?: string
  description?: string
  authors?: string[]
}

export interface SeriesPlaces {
  /** What the address of a series looks like: `/comic/*`. See `AddressPattern`. */
  address?: string
  title?: Rule
  cover?: Rule
  description?: Rule
  authors?: Rule
  artists?: Rule
  tags?: Rule
  status?: Rule
  year?: Rule
  /** The page for people, where the series itself is read from a JSON reply. */
  page?: Rule
}

export interface ChapterPlaces {
  /** Address of the list, if it isn't on the page of the series. `{series}` and `{id}` stand for that page. */
  url?: string
  /** What the address of a chapter looks like: `{series}/*`, or `/read/{id}/{number}`. */
  address?: string
  within?: string
  items?: string
  link?: Rule
  /** What a chapter is called. Its number and volume are read from that as well. */
  name?: Rule
  number?: Rule
  volume?: Rule
  date?: Rule
  next?: Rule
  order?: 'newest-first' | 'oldest-first'
  /**
   * For comics with one picture to a web page: how many of them make a chapter, or `name` to put
   * pages called “The Red Hall 1” and “The Red Hall 2” together.
   */
  together?: number | 'name'
  /**
   * The same for lists of every web page that also say where chapters begin: the links to the first
   * page of each one. A chapter goes on until the next begins.
   */
  starts?: string
}

export interface PagePlaces {
  /** Address of the pictures, if they aren't on the page of the chapter. `{chapter}` and `{id}` stand for that page. */
  url?: string
  within?: string
  /** Each picture. */
  items?: Rule
  /** Links to every web page of the chapter, for websites that show one picture on each. */
  links?: Rule
  /** The chapter goes on over the following web pages, until the next chapter begins. */
  continues?: boolean
  /** Link to the following web page. */
  next?: Rule
}

export interface SourceFile {
  kind: typeof SOURCE_FILE_KIND
  version: 1
  /** Stays the same when a file is improved, so the series added with it keep working. */
  id: string
  name: string
  /** The website's front page. */
  site: string
  description?: string
  /** Of the chapters, such as `en`. */
  language?: string
  /** Of the comics when they were first published. It decides which way they are read. */
  originalLanguage?: string
  rating?: 'everyone' | 'teen'
  /** Shown while reading. */
  credit?: string
  /** Who made this file. */
  madeBy?: string
  requestsPerSecond?: number
  /** The pages are one long strip. */
  longStrip?: boolean
  /** A series to test the source with. */
  example?: string
  titles?: FixedTitle[]
  browse?: ListPlaces
  search?: ListPlaces
  series?: SeriesPlaces
  chapters?: ChapterPlaces
  pages?: PagePlaces
}

export const SOURCE_FILE_KIND = 'kuro-source'
const MAX_LENGTH = 200_000

// ─── Checking ───────────────────────────────────────────────────────────────

const text = (max: number) => z.string('has to be text in quotes').trim().min(1, 'is empty').max(max, 'is too long')
const address = text(2000).refine((value) => /^https?:\/\/[^/]/i.test(value) && URL.canParse(value), 'has to be a full web address, such as https://example.com/')
/** May hold `{page}` and the like, and may start at the website's front page. */
const template = text(2000).refine((value) => /^(?:https?:\/\/[^/]|\/|\{series\}|\{chapter\})/i.test(value), 'has to start with https:// or /')
const language = z.string('has to be text in quotes').regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i, 'has to be a language code, such as en or pt-br')

const place = z.strictObject({
  from: text(500),
  match: text(500)
    .refine((value) => isExpression(value), 'is not a valid regular expression')
    .optional(),
  make: text(2000).optional()
})
const rule: z.ZodType<Rule> = z.union([text(500), place, z.array(z.union([text(500), place])).min(1).max(12)], 'is not something Kuro can look for')

const list = z.strictObject({
  url: template,
  firstPage: z.number().int().min(0).max(1000).optional(),
  within: text(500).optional(),
  items: text(500).optional(),
  link: rule.optional(),
  title: rule.optional(),
  cover: rule.optional(),
  next: rule.optional()
})

const schema: z.ZodType<SourceFile> = z.strictObject({
  kind: z.literal(SOURCE_FILE_KIND),
  version: z.literal(1, 'is one this copy of Kuro doesn’t know. A newer Kuro may be able to use it'),
  id: z.string('has to be text in quotes').regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'can only have small letters, digits and single dashes').max(60, 'is too long'),
  name: text(80),
  site: address,
  description: text(500).optional(),
  language: language.optional(),
  originalLanguage: language.optional(),
  rating: z.enum(['everyone', 'teen'], 'has to be "everyone" or "teen"').optional(),
  credit: text(500).optional(),
  madeBy: text(200).optional(),
  requestsPerSecond: z.number('has to be a number').min(0.1, 'has to be at least 0.1').max(5, 'can be at most 5').optional(),
  longStrip: z.boolean('has to be true or false').optional(),
  example: address.optional(),
  titles: z
    .array(
      z.strictObject({
        title: text(300),
        address,
        cover: address.optional(),
        description: text(5000).optional(),
        authors: z.array(text(200)).max(20).optional()
      })
    )
    .min(1, 'is empty')
    .max(500, 'is too long')
    .optional(),
  browse: list.optional(),
  search: list.refine((value) => value.url.includes('{query}'), 'needs {query} in its address').optional(),
  series: z
    .strictObject({
      address: template.optional(),
      title: rule.optional(),
      cover: rule.optional(),
      description: rule.optional(),
      authors: rule.optional(),
      artists: rule.optional(),
      tags: rule.optional(),
      status: rule.optional(),
      year: rule.optional(),
      page: rule.optional()
    })
    .optional(),
  chapters: z
    .strictObject({
      url: template.optional(),
      address: template.optional(),
      within: text(500).optional(),
      items: text(500).optional(),
      link: rule.optional(),
      name: rule.optional(),
      number: rule.optional(),
      volume: rule.optional(),
      date: rule.optional(),
      next: rule.optional(),
      order: z.enum(['newest-first', 'oldest-first'], 'has to be "newest-first" or "oldest-first"').optional(),
      together: z.union([z.number().int().min(2).max(200), z.literal('name')], 'has to be a number from 2 to 200, or "name"').optional(),
      starts: text(500).optional()
    })
    .optional(),
  pages: z
    .strictObject({
      url: template.optional(),
      within: text(500).optional(),
      items: rule.optional(),
      links: rule.optional(),
      continues: z.boolean('has to be true or false').optional(),
      next: rule.optional()
    })
    .optional()
})

export function toExpression(source: string): RegExp {
  // Most expressions mean the same either way, and those that don't are usually older than the flag.
  try {
    return new RegExp(source, 'u')
  } catch {
    return new RegExp(source)
  }
}

function isExpression(source: string): boolean {
  try {
    toExpression(source)
    return true
  } catch {
    return false
  }
}

/** What an entry is called in the message about it: `chapters.name`, or `titles[2].address`. */
const pathOf = (path: PropertyKey[]): string => path.map((part, index) => (typeof part === 'number' ? `[${part}]` : index ? `.${String(part)}` : String(part))).join('')

/** The first thing wrong with a file, in words that say where to look. */
function explain(error: z.ZodError): string {
  const [issue] = error.issues
  if (!issue) return 'Something in it is not valid.'
  const at = pathOf(issue.path)
  if (issue.code === 'unrecognized_keys') return `Kuro doesn’t know “${pathOf([...issue.path, issue.keys[0]!])}”. Check how it is spelled.`
  if (issue.code === 'invalid_type' && issue.input === undefined && !(issue.path.at(-1) === undefined)) return `“${at}” is missing.`
  return /^(?:is|has|can|needs)\b/.test(issue.message) ? `“${at}” ${issue.message}.` : `“${at}” is not valid.`
}

/** Checks a source that has been read already, such as one from the library. */
export function checkSource(value: unknown): SourceFile {
  const result = schema.safeParse(value, { reportInput: true })
  if (!result.success) throw new AppError('invalid', `This source can’t be used. ${explain(result.error)}`)
  const file = result.data
  if (!file.titles && !file.browse && !file.search && !file.series?.address) {
    throw new AppError('invalid', 'This source can’t be used. It needs “titles”, “browse”, “search” or “series.address”, or there is nothing to open.')
  }
  return file
}

/** What people try to open here that belongs somewhere else. */
function otherFile(value: unknown): string | null {
  const entries = Array.isArray(value) ? value : [value]
  const first = entries[0] as Record<string, unknown> | null
  if (typeof first !== 'object' || first === null) return null
  if ('pkg' in first && 'apk' in first) {
    return 'That is a list of Android extensions for Mihon or Tachiyomi. They are Android apps, so they can’t run in Kuro. Paste the address of the website you want to read instead.'
  }
  const kind = String(first.kind ?? '')
  if (kind === 'kuro-theme') return 'That is a Kuro theme. Import it in Settings → Appearance.'
  if (kind === 'kuro-settings') return 'Those are Kuro settings. Import them in Settings → Advanced.'
  if (kind === 'kuro-library' || kind === 'kuro-collections') return 'That is a Kuro library. Import it in Settings → Backup and Restore.'
  return null
}

/** Reads a source file, or says what is wrong with it. */
export function parseSourceFile(content: string): SourceFile {
  if (content.length > MAX_LENGTH) throw new AppError('invalid', 'That file is too large to be a source.')
  let value: unknown
  try {
    value = JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new AppError('invalid', 'That file is not a Kuro source. It has to be a JSON file.', { cause: error })
  }
  const other = otherFile(value)
  if (other) throw new AppError('invalid', other)
  if ((value as { kind?: unknown } | null)?.kind !== SOURCE_FILE_KIND) {
    throw new AppError('invalid', `That file is not a Kuro source. One starts with “"kind": "${SOURCE_FILE_KIND}"”.`)
  }
  return checkSource(value)
}

/** What the address of a chapter looks like whichever series it belongs to. */
export function chapterShape({ chapters, series }: SourceFile): string | null {
  if (!chapters?.address) return null
  const any = series?.address?.replace(/\/$/, '') ?? '**'
  return chapters.address
    .replaceAll('{series}', () => any)
    .replace(/\{id\}(?=\*)/g, '')
    .replaceAll('{id}', '*')
}

export const writeSourceFile = (file: SourceFile): string => `${JSON.stringify(file, null, 2)}\n`

/** The same source under another name. A website that is a comic shares its name with it. */
export const renamed = (file: SourceFile, name: string): SourceFile => ({
  ...file,
  name,
  ...(file.titles && { titles: file.titles.map((title) => (title.title === file.name ? { ...title, title: name } : title)) })
})

/** Makes an id out of an address: `https://www.example.com/comics/` becomes `example-com`. */
export function sourceIdFor(site: string, withPath = false): string {
  const url = new URL(site)
  const path = withPath ? url.pathname : ''
  const id = `${url.host.replace(/^www\./, '')}${path}`
    .toLowerCase()
    .replace(/\.(?:html?|php)$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  return id || 'source'
}
