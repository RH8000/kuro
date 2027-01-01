/**
 * Signing in to a server with a name and password. Every server understands Basic, but over an
 * unencrypted connection it shows the password to anyone listening. Such a server is therefore
 * first asked whether it offers Digest, which proves the password without sending it.
 */

import { createHash, randomBytes } from 'node:crypto'
import type { FetchLike } from './http'

export interface SignInOptions {
  /** Any address on the server; the password is never sent anywhere else. */
  address: string
  username: string
  password: () => Promise<string | null>
  fetch: FetchLike
  userAgent: string
}

interface Challenge {
  realm: string
  nonce: string
  opaque: string | null
  algorithm: 'MD5' | 'SHA-256'
  /** False only for servers that predate request counting. */
  counted: boolean
}

export class PasswordSignIn {
  private readonly origin: string
  private challenge: Challenge | null = null
  private count = 0
  private asking: Promise<void> | null = null

  constructor(private readonly options: SignInOptions) {
    this.origin = new URL(options.address).origin
  }

  /**
   * Headers for a request. After a refusal it is asked again with the server's reply, and answers
   * null when there is no better way to sign in.
   */
  async headers(request: { url: string; method: string }, refused: Headers | null): Promise<Record<string, string> | null> {
    const url = new URL(request.url)
    if (!this.options.username || url.origin !== this.origin) return refused ? null : {}
    if (refused) {
      const next = readChallenge(refused.get('www-authenticate'))
      if (!next) return null
      this.adopt(next)
    } else {
      this.asking ??= this.ask()
      await this.asking
    }
    const { username } = this.options
    const password = (await this.options.password()) ?? ''
    if (this.challenge) return { Authorization: this.answer(this.challenge, request.method, url, password) }
    return { Authorization: `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}` }
  }

  private adopt(challenge: Challenge): void {
    this.challenge = challenge
    this.count = 0
  }

  private async ask(): Promise<void> {
    if (this.origin.startsWith('https:')) return
    try {
      const reply = await this.options.fetch(this.options.address, {
        headers: { 'User-Agent': this.options.userAgent },
        credentials: 'omit',
        signal: AbortSignal.timeout(10_000)
      })
      void reply.body?.cancel().catch(() => undefined)
      const challenge = reply.status === 401 ? readChallenge(reply.headers.get('www-authenticate')) : null
      if (challenge) this.adopt(challenge)
    } catch {
      // The request itself will say what is wrong; the question can be asked again next time.
      this.asking = null
    }
  }

  private answer(challenge: Challenge, method: string, url: URL, password: string): string {
    const { realm, nonce, opaque, algorithm, counted } = challenge
    const hash = (text: string) => createHash(algorithm === 'MD5' ? 'md5' : 'sha256').update(text, 'utf8').digest('hex')
    const uri = url.pathname + url.search
    const who = hash(`${this.options.username}:${realm}:${password}`)
    const what = hash(`${method}:${uri}`)
    const count = (++this.count).toString(16).padStart(8, '0')
    const own = randomBytes(8).toString('hex')
    const fields = [
      `username=${quote(this.options.username)}`,
      `realm=${quote(realm)}`,
      `nonce=${quote(nonce)}`,
      `uri=${quote(uri)}`,
      `algorithm=${algorithm}`,
      `response="${hash(counted ? `${who}:${nonce}:${count}:${own}:auth:${what}` : `${who}:${nonce}:${what}`)}"`,
      ...(counted ? ['qop=auth', `nc=${count}`, `cnonce="${own}"`] : []),
      ...(opaque === null ? [] : [`opaque=${quote(opaque)}`])
    ]
    return `Digest ${fields.join(', ')}`
  }
}

const quote = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`

/** What a server wants to know for Digest, or null when it doesn't offer it. */
export function readChallenge(header: string | null): Challenge | null {
  const offer = /(?:^|,\s*)Digest\s+(.+)$/i.exec(header ?? '')?.[1]
  if (!offer) return null
  const fields = new Map<string, string>()
  for (const [, name, quoted, plain] of offer.matchAll(/([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]+))/g)) {
    const key = name!.toLowerCase()
    if (!fields.has(key)) fields.set(key, quoted?.replace(/\\(.)/g, '$1') ?? plain!)
  }
  const realm = fields.get('realm')
  const nonce = fields.get('nonce')
  const algorithm = (fields.get('algorithm') ?? 'MD5').toUpperCase()
  const protection = fields.get('qop')?.split(',').map((name) => name.trim().toLowerCase())
  if (realm === undefined || !nonce || (algorithm !== 'MD5' && algorithm !== 'SHA-256')) return null
  if (protection && !protection.includes('auth')) return null
  return { realm, nonce, algorithm, opaque: fields.get('opaque') ?? null, counted: protection !== undefined }
}
