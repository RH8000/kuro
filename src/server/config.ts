/** Everything about a server that its owner decides, read from the environment once at the start. */

import { join, resolve } from 'node:path'
import { z } from 'zod'

const MB = 1024 * 1024
/** Where the list of sources is kept unless someone runs Kuro with a list of their own. */
export const REGISTRY_URL = 'https://raw.githubusercontent.com/RH8000/kuro/main/sources.json'

export interface Config {
  host: string
  port: number
  /** Where people find the website, without a slash at the end. */
  publicUrl: URL
  /** Something in front of Kuro takes the requests and says who they came from. */
  trustProxy: boolean
  /** Kuro's own certificate, for running without anything in front of it. */
  tls: { cert: string; key: string } | null
  dataDirectory: string
  /** The built website. */
  webDirectory: string
  /** An address, or the path of a file while trying things out. */
  registryUrl: string
  registryMinutes: number
  /** Proves that a message about a change comes from GitHub. */
  webhookSecret: string | null
  /** Who can use the website: everyone, or only people someone has invited. */
  access: 'open' | 'invite'
  /** Chapters in these languages are looked at in advance. The others follow when someone asks for them. */
  languages: string[]
  /** How many of the most followed titles of a large source are kept ready. */
  indexSize: number
  cacheBytes: number
  /** How many libraries are open at the same time. */
  openLibraries: number
  libraryBytes: number
  /** Addresses inside the server's own network that may be asked all the same. Only for tests and sources at home. */
  allowedHosts: string[]
  /** Who runs this copy of the website, and how to reach them. Shown on the About page. */
  operator: string | null
  contact: string | null
}

const flag = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no', ''])
  .default('')
  .transform((value) => ['1', 'true', 'yes'].includes(value))
const list = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) => value.split(',').map((entry) => entry.trim()).filter(Boolean))
const number = (fallback: number, min: number, max: number) => z.coerce.number().min(min).max(max).default(fallback)
const text = z
  .string()
  .trim()
  .default('')
  .transform((value) => value || null)

const schema = z.object({
  KURO_HOST: z.string().default('127.0.0.1'),
  KURO_PORT: number(8420, 0, 65_535),
  KURO_PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  KURO_TRUST_PROXY: flag,
  KURO_TLS_CERT: text,
  KURO_TLS_KEY: text,
  KURO_DATA_DIR: z.string().default('kuro-data'),
  KURO_WEB_DIR: text,
  KURO_REGISTRY_URL: z.string().default(REGISTRY_URL),
  KURO_REGISTRY_MINUTES: number(5, 0.01, 1440),
  KURO_WEBHOOK_SECRET: text,
  KURO_ACCESS: z.enum(['open', 'invite']).default('open'),
  KURO_LANGUAGES: list('en').pipe(z.array(z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i)).min(1).max(12)),
  KURO_INDEX_SIZE: number(2000, 0, 9900),
  KURO_CACHE_MB: number(10_240, 64, 1_048_576),
  KURO_OPEN_LIBRARIES: number(200, 1, 5000),
  KURO_LIBRARY_MB: number(100, 5, 10_240),
  KURO_ALLOWED_HOSTS: list(''),
  KURO_OPERATOR: text,
  KURO_CONTACT: text
})

/** Reads the settings of a server, or says which one of them makes no sense. */
export function readConfig(environment: Record<string, string | undefined>, webDirectory: string): Config {
  const parsed = schema.safeParse(environment)
  if (!parsed.success) {
    const [issue] = parsed.error.issues
    throw new Error(`${String(issue?.path[0])} is not valid: ${issue?.message}`)
  }
  const env = parsed.data
  if ((env.KURO_TLS_CERT === null) !== (env.KURO_TLS_KEY === null)) throw new Error('KURO_TLS_CERT and KURO_TLS_KEY only work together.')
  const tls = env.KURO_TLS_CERT && env.KURO_TLS_KEY ? { cert: resolve(env.KURO_TLS_CERT), key: resolve(env.KURO_TLS_KEY) } : null
  const publicUrl = new URL(env.KURO_PUBLIC_URL ?? `${tls ? 'https' : 'http'}://${env.KURO_HOST.includes(':') ? `[${env.KURO_HOST}]` : env.KURO_HOST}:${env.KURO_PORT}`)
  const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname)
  // Without encryption, anyone on the way could take over an account.
  if (publicUrl.protocol !== 'https:' && !isHere) throw new Error('KURO_PUBLIC_URL has to start with https:// for everything but localhost.')
  return {
    host: env.KURO_HOST,
    port: env.KURO_PORT,
    publicUrl,
    trustProxy: env.KURO_TRUST_PROXY,
    tls,
    dataDirectory: resolve(env.KURO_DATA_DIR),
    webDirectory: env.KURO_WEB_DIR ? resolve(env.KURO_WEB_DIR) : webDirectory,
    registryUrl: env.KURO_REGISTRY_URL,
    registryMinutes: env.KURO_REGISTRY_MINUTES,
    webhookSecret: env.KURO_WEBHOOK_SECRET,
    access: env.KURO_ACCESS,
    languages: env.KURO_LANGUAGES,
    indexSize: env.KURO_INDEX_SIZE,
    cacheBytes: env.KURO_CACHE_MB * MB,
    openLibraries: env.KURO_OPEN_LIBRARIES,
    libraryBytes: env.KURO_LIBRARY_MB * MB,
    allowedHosts: env.KURO_ALLOWED_HOSTS,
    operator: env.KURO_OPERATOR,
    contact: env.KURO_CONTACT
  }
}

/** Where a server keeps things. Only `people` can't be put together again. */
export const serverPaths = (data: string) => ({
  data,
  /** Accounts and sign-ins. */
  accounts: join(data, 'accounts.db'),
  /** One folder for each library. */
  people: join(data, 'people'),
  /** What is known about sources and titles. Kuro can find all of it out again. */
  catalogue: join(data, 'catalogue.db'),
  cache: join(data, 'cache'),
  scratch: join(data, 'scratch'),
  uploads: join(data, 'uploads'),
  logs: join(data, 'logs')
})

export type ServerPaths = ReturnType<typeof serverPaths>
