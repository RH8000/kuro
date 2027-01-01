/** Hands out the built website. All of it is read once at the start, so nothing else on the computer can be reached. */

import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, sep } from 'node:path'
import { PAGE_PATHS } from '@shared/web-pages'
import { pack, packingFor, Refusal, sendText, type Packing } from './http'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8'
}
/** Pictures and fonts are as small as they get already. */
const PACKED = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest', '.txt'])
const YEAR = 'public, max-age=31536000, immutable'
const PAGES: ReadonlySet<string> = new Set(['', 'index.html', ...PAGE_PATHS])

interface StaticFile {
  bytes: Buffer
  type: string
  etag: string
  canPack: boolean
  /** Its name changes with what is in it. */
  isLasting: boolean
  packed: Map<Packing, Promise<Buffer>>
}

const digest = (bytes: Buffer | string, kind = 'sha256'): string => createHash(kind).update(bytes).digest('base64')

/** Allows the scripts that are written into the page itself, and no others. */
function policyFor(page: string, isEncrypted: boolean): string {
  const inline = [...page.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, script]) => `'sha256-${digest(script!)}'`)
  return [
    "default-src 'none'",
    `script-src ${["'self'", ...inline].join(' ')}`,
    // Motion and the virtual lists position things with inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    ...(isEncrypted ? ['upgrade-insecure-requests'] : [])
  ].join('; ')
}

const PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), midi=(), display-capture=(), fullscreen=(self), screen-wake-lock=(self)'

export class Site {
  private constructor(
    private readonly files: ReadonlyMap<string, StaticFile>,
    private readonly policy: string,
    /** Changes with every version of the website. */
    readonly build: string
  ) {}

  static async load(folder: string, isEncrypted: boolean): Promise<Site> {
    const files = new Map<string, StaticFile>()
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      const kind = extname(entry.name).toLowerCase()
      const type = TYPES[kind]
      if (!type) continue
      const bytes = await readFile(path)
      const name = `/${relative(folder, path).split(sep).join('/')}`
      files.set(name, { bytes, type, etag: `"${digest(bytes, 'sha1')}"`, canPack: PACKED.has(kind), isLasting: name.startsWith('/assets/'), packed: new Map() })
    }
    const page = files.get('/index.html')
    return new Site(files, policyFor(page?.bytes.toString('utf8') ?? '', isEncrypted), page ? page.etag.slice(1, 13) : 'none')
  }

  async serve(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
    const [, start = '', ...rest] = path.split('/')
    const isKnown = PAGES.has(start)
    // Somebody who has mistyped an address is told so by the website itself.
    const isPage = isKnown || (rest.length === 0 && !extname(path))
    const file = this.files.get(isPage ? '/index.html' : path)
    if (!file) {
      if (isPage) return sendText(response, 503, 'The website hasn’t been built yet. Run “npm run build:web” first.')
      throw new Refusal(404, 'There is nothing at that address.')
    }
    const headers: Record<string, string> = {
      'Content-Type': file.type,
      ETag: file.etag,
      'Cache-Control': file.isLasting ? YEAR : 'no-cache',
      ...(file.canPack ? { Vary: 'Accept-Encoding' } : {}),
      ...(isPage ? { 'Content-Security-Policy': this.policy, 'Permissions-Policy': PERMISSIONS } : {})
    }
    if (isKnown === isPage && request.headers['if-none-match'] === file.etag) {
      response.writeHead(304, headers)
      response.end()
      return
    }
    const packing = file.canPack && file.bytes.length > 1000 ? packingFor(request) : null
    const body = packing ? await this.packed(file, packing) : file.bytes
    response.writeHead(isKnown === isPage ? 200 : 404, { ...headers, 'Content-Length': body.length, ...(packing ? { 'Content-Encoding': packing } : {}) })
    response.end(request.method === 'HEAD' ? undefined : body)
  }

  /** Made smaller once, and then kept for everyone who comes later. */
  private packed(file: StaticFile, packing: Packing): Promise<Buffer> {
    let body = file.packed.get(packing)
    if (!body) {
      body = pack(file.bytes, packing, 9)
      file.packed.set(packing, body)
    }
    return body
  }
}
