/** What Kuro needs of HTTP on top of what Node has. */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIPv6 } from 'node:net'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { ErrorCode } from '@shared/ipc'

/** A request that isn't answered, with the number that says why. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {}
  ) {
    super(message)
    this.name = 'Refusal'
  }

  get code(): ErrorCode {
    return ({ 401: 'unauthorised', 403: 'blocked', 404: 'not-found', 429: 'rate-limited', 503: 'unavailable' } as Record<number, ErrorCode>)[this.status] ?? 'invalid'
  }
}

/** Reads all that came with a request, as long as it isn't more than there should be. */
export function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const refuse = () => {
      // The rest of it is of no interest to anyone.
      request.removeAllListeners('data')
      request.resume()
      reject(new Refusal(413, 'That is more than Kuro takes at once.'))
    }
    if (Number(request.headers['content-length']) > limit) return refuse()
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) refuse()
      else chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
    request.on('aborted', () => reject(new Refusal(400, 'The request ended halfway through.')))
  })
}

// ─── Cookies ────────────────────────────────────────────────────────────────

export function readCookie(request: IncomingMessage, name: string): string | null {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || null
  }
  return null
}

/** Scripts can't read it, other websites can't make use of it, and nothing without encryption carries it. */
export function writeCookie(name: string, value: string | null, { secure, seconds }: { secure: boolean; seconds: number }): string {
  return [`${name}=${value ?? ''}`, 'Path=/', `Max-Age=${value === null ? 0 : Math.floor(seconds)}`, 'HttpOnly', 'SameSite=Strict', ...(secure ? ['Secure'] : [])].join('; ')
}

// ─── Where a request comes from ─────────────────────────────────────────────

/** One household or company usually has a whole block of the new, long addresses, so those count as one. */
function networkOf(address: string): string {
  const plain = address.replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.)/i, '')
  if (!isIPv6(plain)) return plain
  const [start = '', end] = plain.split('::')
  const groups = start ? start.split(':') : []
  const rest = end === undefined || end === '' ? [] : end.split(':')
  const all = end === undefined ? groups : [...groups, ...Array<string>(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest]
  return `${all.slice(0, 4).map((group) => Number.parseInt(group || '0', 16).toString(16)).join(':')}::`
}

/** Every server in front of Kuro adds who it got the request from. Anything before that could be made up. */
export function originOf(request: IncomingMessage, proxies: number): string {
  const given = String(request.headers['x-forwarded-for'] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)
  const chain = [...given, request.socket.remoteAddress ?? '']
  return networkOf(chain[Math.max(0, chain.length - 1 - proxies)]!)
}

/** A device in a few words, such as “Edge on Windows”. */
export function deviceOf(agent: string | undefined): string {
  const text = agent ?? ''
  const pick = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(text))?.[1]
  const browser = pick([
    [/Edg(?:A|iOS)?\//, 'Edge'],
    [/OPR\/|Opera/, 'Opera'],
    [/SamsungBrowser/, 'Samsung Internet'],
    [/Firefox\/|FxiOS/, 'Firefox'],
    [/Chrome\/|CriOS/, 'Chrome'],
    [/Safari\//, 'Safari']
  ])
  const system = pick([
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'ChromeOS'],
    [/Windows/, 'Windows'],
    [/Macintosh/, 'Mac'],
    [/Linux/, 'Linux']
  ])
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? 'Unknown device')
}

// ─── Answers ────────────────────────────────────────────────────────────────

const brotli = promisify(brotliCompress)
const zip = promisify(gzip)
const WORTH_IT = 1200

export type Packing = 'br' | 'gzip'

/** How a browser wants something to be made smaller. */
export function packingFor(request: IncomingMessage): Packing | null {
  const accepted = String(request.headers['accept-encoding'] ?? '')
  return /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null
}

export function pack(bytes: Buffer, packing: Packing, quality = 4): Promise<Buffer> {
  return packing === 'br'
    ? brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })
    : zip(bytes, { level: Math.min(9, quality + 2) })
}

export async function sendJson(request: IncomingMessage, response: ServerResponse, status: number, value: unknown, headers: Record<string, string | string[]> = {}): Promise<void> {
  const plain = Buffer.from(JSON.stringify(value))
  const packing = plain.length > WORTH_IT ? packingFor(request) : null
  const body = packing ? await pack(plain, packing) : plain
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...(packing ? { 'Content-Encoding': packing, Vary: 'Accept-Encoding' } : {}),
    ...headers
  })
  response.end(body)
}

export function sendText(response: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  response.end(text)
}
