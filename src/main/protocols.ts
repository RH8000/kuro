/**
 * Two private address schemes. `kuro-app` serves the interface from the installation folder, and
 * `kuro-img` serves every picture, which means the window itself never needs the network.
 */

import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { protocol, type Session } from 'electron'
import { APP_HOST, APP_SCHEME, IMAGE_SCHEME } from '@shared/app-info'
import { toAppError } from '@shared/errors'
import type { CoverSize } from '@shared/ids'
import type { ErrorCode } from '@shared/ipc'
import type { LaunchState } from './core/launch'
import { isInside } from './core/paths'
import type { Kernel } from './kernel'
import { PREVIEW_PREFIX } from './services/source-maker'
import type { ImageData } from './sources/types'

export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

/** Must run before the app is ready. */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
    { scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
  ])
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json'
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  // Motion and the virtual lists position things with inline styles.
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${IMAGE_SCHEME}:`,
  "font-src 'self'",
  `connect-src 'self' ${IMAGE_SCHEME}:`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ')

/** Puts the current theme into the page itself, so the very first frame already has the right colours. */
function withLook(html: string, { background, text, accent, animate }: LaunchState): string {
  const style = `--k-bg:${background};--k-text:${text};--k-accent:${accent}`
  return html.replace('<html lang="en"', `<html lang="en" style="${style}" data-splash="${animate ? 'drawn' : 'still'}"`)
}

/** Serves the built interface. Only files inside its own folder can be reached. */
export function serveApp(session: Session, root: string, look: () => LaunchState): void {
  session.protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 })
    const requested = decodeURIComponent(url.pathname)
    const path = requested === '/' ? '/index.html' : requested
    const file = resolve(join(root, path))
    if (!isInside(root, file)) return new Response('Not found', { status: 404 })
    try {
      const content = await readFile(file)
      const body = path === '/index.html' ? withLook(content.toString('utf8'), look()) : new Uint8Array(content)
      return new Response(body, {
        headers: {
          'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'Content-Security-Policy': CONTENT_SECURITY_POLICY,
          'X-Content-Type-Options': 'nosniff',
          // Asset names change with their contents; the page itself must always be current.
          'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  'not-found': 404,
  blocked: 403,
  invalid: 422,
  unauthorised: 401,
  'rate-limited': 429,
  offline: 503,
  unavailable: 502
}

export function serveImages(session: Session, ready: Promise<Kernel>): void {
  session.protocol.handle(IMAGE_SCHEME, async (request) => {
    try {
      const { bytes, contentType } = await loadImage(await ready, new URL(request.url), request.signal)
      return new Response(bytes, {
        headers: {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'private, max-age=31536000, immutable'
        }
      })
    } catch (error) {
      const { code, message } = toAppError(error)
      // The text is what the reader shows on a page that would not load.
      return new Response(message, {
        status: STATUS[code] ?? 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }
      })
    }
  })
}

export async function loadImage(kernel: Kernel, url: URL, signal?: AbortSignal): Promise<ImageData> {
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const wanted = url.searchParams.get('s')
  const size: CoverSize = wanted === 'small' || wanted === 'full' ? wanted : 'medium'
  switch (url.host) {
    case 'cover':
      return kernel.images.cover(parts[0] ?? '', size)
    case 'remote':
      return kernel.images.remote(parts[0] ?? '', url.searchParams.get('u') ?? '', size)
    case 'page':
      return kernel.reader.page(parts[0] ?? '', Number.parseInt(parts[1] ?? '', 10), signal)
    case 'asset':
      return kernel.images.asset(parts[0] ?? '')
    case 'banner':
      return kernel.images.banner(url.searchParams.get('u') ?? '', (address) => kernel.anilist.bannerImage(address))
    case 'preview':
      return parts[0]?.startsWith(PREVIEW_PREFIX) ? kernel.sourceMaker.preview(parts[0]) : kernel.local.preview(parts[0] ?? '')
    default:
      throw new Error('Unknown picture address.')
  }
}
