/**
 * The list of sources that is kept on GitHub. Most entries are nothing but the address of a website.
 * What comes from there is data and never code, and nothing in it is taken on trust.
 */

import { z } from 'zod'
import { tidyAddress } from '@main/web/address'
import { isInternal } from '../net'

const MAX_LENGTH = 500_000
const MAX_ENTRIES = 300

export interface RegistryEntry {
  /** The website, or a series or chapter on it. */
  url: string
  name?: string
  /** A source file next to the list, for websites that Kuro can't find its way around by itself: `adapters/example.json`. */
  adapter?: string
  enabled?: boolean
  /** Why Kuro may show what is there. For people; Kuro only passes it on. */
  permission?: string
  rating?: 'everyone' | 'teen'
  /** Of the chapters, such as `en`. */
  language?: string
  /** Of the comics when they were first published. */
  originalLanguage?: string
  requestsPerSecond?: number
  /** How many of its titles are kept ready. */
  maxTitles?: number
}

export interface RegistryProblem {
  /** Which entry it is, counted from one. */
  entry: number
  url: string | null
  message: string
}

export interface RegistryFile {
  entries: RegistryEntry[]
  problems: RegistryProblem[]
}

/** The list as a whole is no good, so nothing in it counts. */
export class RegistryError extends Error {}

const text = (max: number) => z.string('has to be text in quotes').trim().min(1, 'is empty').max(max, 'is too long')
const language = z.string('has to be text in quotes').regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i, 'has to be a language code, such as en or pt-br')

const options = z.strictObject({
  url: text(2000),
  name: text(80).optional(),
  // Nothing that leads out of the folder next to the list.
  adapter: z.string().regex(/^adapters\/[a-z0-9][\w.-]*\.json$/i, 'has to be a file in the folder “adapters”, such as adapters/example.json').optional(),
  enabled: z.boolean('has to be true or false').optional(),
  permission: text(500).optional(),
  rating: z.enum(['everyone', 'teen'], 'has to be "everyone" or "teen"').optional(),
  language: language.optional(),
  originalLanguage: language.optional(),
  requestsPerSecond: z.number('has to be a number').min(0.1, 'has to be at least 0.1').max(5, 'can be at most 5').optional(),
  maxTitles: z.number('has to be a number').int().min(1, 'has to be at least 1').max(20_000, 'can be at most 20000').optional()
})

/** The address of a website anyone can visit, or what is wrong with it. */
function checkAddress(value: string, allowedHosts: readonly string[]): { url: string } | { problem: string } {
  const address = tidyAddress(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`)
  if (!address) return { problem: 'is not the address of a website' }
  const url = new URL(address)
  const given = URL.parse(value)
  if (given?.username || given?.password) return { problem: 'holds a sign-in, which doesn’t belong in a public list' }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (allowedHosts.includes(host)) return { url: address }
  const isNumber = /^[\d.]+$/.test(host) || host.includes(':')
  if (isNumber ? isInternal(host) : !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i.test(host)) return { problem: 'is not an address on the internet' }
  if (/\.(?:localhost|local|lan|home|internal|arpa|test|example|invalid|onion)$/i.test(host)) return { problem: 'is not an address on the internet' }
  return { url: address }
}

function explain(error: z.ZodError): string {
  const [issue] = error.issues
  if (!issue) return 'Something in it is not valid.'
  if (issue.code === 'unrecognized_keys') return `Kuro doesn’t know “${issue.keys[0]}”. Check how it is spelled.`
  const at = issue.path.join('.')
  if (!at) return 'It has to be an address, or an object with a “url”.'
  return /^(?:is|has|can|holds)\b/.test(issue.message) ? `“${at}” ${issue.message}.` : `“${at}” is missing or not valid.`
}

/** Reads the list. An entry that is wrong is left out and reported, and the others count. */
export function parseRegistry(content: string, allowedHosts: readonly string[] = []): RegistryFile {
  if (content.length > MAX_LENGTH) throw new RegistryError('The list of sources is too long.')
  let value: unknown
  try {
    value = JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new RegistryError(`The list of sources is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const whole = Array.isArray(value) ? { sources: value } : (value as { version?: unknown; sources?: unknown } | null)
  if (typeof whole !== 'object' || whole === null || !Array.isArray(whole.sources)) throw new RegistryError('The list of sources needs “sources”, a list of addresses.')
  if ('version' in whole && whole.version !== undefined && whole.version !== 1) throw new RegistryError('The list of sources has a version this server doesn’t know.')
  if (whole.sources.length > MAX_ENTRIES) throw new RegistryError(`The list of sources has more than ${MAX_ENTRIES} entries.`)

  const entries: RegistryEntry[] = []
  const problems: RegistryProblem[] = []
  const seen = new Set<string>()
  for (const [index, raw] of (whole.sources as unknown[]).entries()) {
    const entry = index + 1
    const candidate = typeof raw === 'string' ? { url: raw } : raw
    const given = (candidate as { url?: unknown } | null)?.url
    const url = typeof given === 'string' ? given : null
    const parsed = options.safeParse(candidate)
    if (!parsed.success) {
      problems.push({ entry, url, message: explain(parsed.error) })
      continue
    }
    const checked = checkAddress(parsed.data.url, allowedHosts)
    if ('problem' in checked) {
      problems.push({ entry, url, message: `“url” ${checked.problem}.` })
      continue
    }
    if (seen.has(checked.url)) {
      problems.push({ entry, url, message: 'This address is in the list twice.' })
      continue
    }
    seen.add(checked.url)
    entries.push({ ...parsed.data, url: checked.url })
  }
  return { entries, problems }
}
