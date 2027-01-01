/**
 * Two private address schemes. `kuro-app` serves the interface from the installation folder, and
 * `kuro-img` serves every picture, which means the window itself never needs the network.
 */

import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { protocol, type Session } from 'electron'
import { APP_HOST, APP_SCHEME, IMAGE_SCHEME } from '@shared/app-info'
import { toAppError } from '@shared/errors'
import type { LaunchState } from './core/launch'
import { isInside } from './core/paths'
import type { Kernel } from './kernel'
import { loadPicture, statusOf } from './services/pictures'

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

export function serveImages(session: Session, ready: Promise<Kernel>): void {
  session.protocol.handle(IMAGE_SCHEME, async (request) => {
    try {
      const { host, pathname, searchParams } = new URL(request.url)
      const { bytes, contentType } = await loadPicture(await ready, host, pathname, searchParams, request.signal)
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
        status: statusOf(code),
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }
      })
    }
  })
}
