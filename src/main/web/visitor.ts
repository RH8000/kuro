/**
 * Fetches the pages and pictures of one website, the way a considerate guest would: under Kuro's
 * own name, not too fast, and only where the website allows programs at all.
 */

import { APP_NAME, HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { HttpClient, type FetchLike } from '../net/http'
import { sniffImage } from '../net/images'
import { RateLimiter, Semaphore } from '../net/limiter'
import type { ImageData } from '../sources/types'
import { isPrivateHost } from './address'
import type { WebReply } from './document'
import { NO_RULES, parseRobots, type RobotRules } from './robots'

const MAX_PAGE_BYTES = 12 * 1024 * 1024
const MAX_ROBOTS_BYTES = 512 * 1024
const MAX_KEPT = 30
/** What was seen longer ago than this isn't worth telling anyone. */
const NEWS = 10 * 60_000
/** Where websites send those who should sign in or say how old they are. */
const GATE = /(?:^|\/)(?:age|age[_-]?(?:check|gate|verification|confirmation|restricted)|adults?(?:[_-]?(?:check|content|warning))?|mature(?:[_-]?content)?|log[_-]?in|sign[_-]?in|consent)(?:\.\w+)?\/?$/i
/** However long a website wants programs to wait, someone is waiting for the page. */
const MAX_DELAY_SECONDS = 5
const HOUR = 3_600_000
/** How many pictures and pages a second are fine. A server at home has no other guests. */
const PACE = { everything: 8, pages: 3 }
const PACE_AT_HOME = { everything: 60, pages: 30 }

export interface VisitorOptions {
  /** Shown in messages. */
  name: string
  /** The website's front page. */
  site: string
  fetch: FetchLike
  timeoutMs: () => number
  /** Of all requests together. Pages are limited further. */
  requestsPerSecond?: number
}

interface Kept {
  reply: Promise<WebReply>
  at: number
  stop: AbortController
  /** How many still want it. */
  waiting: number
  settled: boolean
}

export class Visitor {
  private readonly client: HttpClient
  private readonly pictures = new Semaphore(4)
  private readonly robots = new Map<string, { rules: Promise<RobotRules>; at: number }>()
  private readonly kept = new Map<string, Kept>()
  private pace: RateLimiter
  private delay = 0
  /** How many web pages were asked for, and how many may be. Looking around has to come to an end. */
  requests = 0
  limit = Infinity

  constructor(private readonly options: VisitorOptions) {
    const { requestsPerSecond } = options
    const usual = isPrivateHost(new URL(options.site).hostname) ? PACE_AT_HOME : PACE
    this.client = new HttpClient({
      name: options.name,
      fetch: options.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: options.timeoutMs,
      limiter: requestsPerSecond !== undefined && requestsPerSecond < 1 ? new RateLimiter(1, 1000 / requestsPerSecond) : new RateLimiter(requestsPerSecond ?? usual.everything, 1000)
    })
    this.pace = new RateLimiter(Math.max(1, Math.min(usual.pages, requestsPerSecond ?? usual.pages)), 1000)
  }

  /** Takes over from another visitor of the same website, who has just been there. */
  learnFrom({ kept, robots }: Visitor): this {
    const now = Date.now()
    for (const [origin, rules] of robots) this.robots.set(origin, rules)
    for (const [address, entry] of kept) if (entry.settled && now - entry.at < NEWS) this.kept.set(address, { ...entry, at: now })
    return this
  }

  /**
   * A web page as text. One that was fetched less than `maxAge` ago is not asked for again, and a
   * request several are waiting for goes on until none of them is.
   */
  page(address: string, maxAge: number, signal?: AbortSignal): Promise<WebReply> {
    let entry = this.kept.get(address)
    if (!entry || Date.now() - entry.at >= maxAge) {
      const stop = new AbortController()
      const created: Kept = { reply: this.fetchPage(address, stop.signal), at: Date.now(), stop, waiting: 0, settled: false }
      const settle = () => (created.settled = true)
      created.reply.then(settle, () => {
        settle()
        if (this.kept.get(address) === created) this.kept.delete(address)
      })
      entry = created
      // The newest goes last, so that the oldest is the first to be forgotten.
      this.kept.delete(address)
      this.kept.set(address, entry)
      while (this.kept.size > MAX_KEPT) this.kept.delete(this.kept.keys().next().value!)
    }
    entry.waiting += 1
    return signal && !entry.settled ? this.leaveOn(signal, address, entry) : entry.reply
  }

  private async leaveOn(signal: AbortSignal, address: string, entry: Kept): Promise<WebReply> {
    const { promise: left, reject } = Promise.withResolvers<never>()
    const leave = () => {
      reject(new AppError('cancelled', 'Cancelled.'))
      entry.waiting -= 1
      if (entry.waiting > 0 || entry.settled) return
      if (this.kept.get(address) === entry) this.kept.delete(address)
      entry.stop.abort()
    }
    if (signal.aborted) leave()
    signal.addEventListener('abort', leave, { once: true })
    try {
      return await Promise.race([entry.reply, left])
    } finally {
      signal.removeEventListener('abort', leave)
    }
  }

  private async fetchPage(address: string, signal?: AbortSignal): Promise<WebReply> {
    const { name } = this.options
    this.assertReachable(address)
    if (this.requests >= this.limit) throw new AppError('invalid', `Kuro looked at ${this.limit} pages of ${name} without finding its way around, so it stopped.`)
    this.requests += 1
    await this.assertWelcome(address, signal)
    const reply = await this.client.bytes(address, {
      signal,
      limiter: this.pace,
      maxBytes: MAX_PAGE_BYTES,
      headers: { Accept: 'text/html, application/xhtml+xml, application/json;q=0.9, application/xml;q=0.8, */*;q=0.5' },
      refusal: `${name} only lets web browsers in, so Kuro can’t read from it. You can still open it in your browser.`,
      beforeRedirect: async (next) => {
        this.assertReachable(next)
        if (GATE.test(new URL(next).pathname) && !GATE.test(new URL(address).pathname)) {
          throw new AppError('blocked', `${name} only shows that page to people who have signed in or confirmed their age. Kuro doesn’t do that for you, but you can open it in your browser.`)
        }
        await this.assertWelcome(next, signal)
      }
    })
    if (/^(?:image|video|audio|font)\/|octet-stream|\/(?:zip|pdf|epub)/i.test(reply.contentType) || sniffImage(reply.bytes)) {
      throw new AppError('invalid', 'That address leads to a file, not to a web page.')
    }
    return { text: decode(reply.bytes, reply.contentType), url: reply.url, contentType: reply.contentType }
  }

  /** `from` is the page the picture is on, which many websites want to be told. */
  async picture(address: string, from: string, signal?: AbortSignal): Promise<ImageData> {
    this.assertReachable(address)
    const { bytes, contentType } = await this.pictures.run(() => this.client.bytes(address, { signal, from, beforeRedirect: (next) => this.assertReachable(next) }))
    const type = sniffImage(bytes)
    if (!type && /^text\/|json|xml/i.test(contentType)) throw new AppError('unavailable', `${this.options.name} sent something other than a picture.`)
    return { bytes, contentType: type ?? contentType }
  }

  /** Nobody else's source file gets to look around in the reader's own network. */
  private assertReachable(address: string): void {
    const url = URL.parse(address)
    if (!url || !/^https?:$/.test(url.protocol)) throw new AppError('invalid', 'That is not the address of a web page.')
    if (isPrivateHost(url.hostname) && !isPrivateHost(new URL(this.options.site).hostname)) {
      throw new AppError('blocked', `${this.options.name} points at an address inside your own network, so Kuro didn’t open it.`)
    }
  }

  private async assertWelcome(address: string, signal?: AbortSignal): Promise<void> {
    const { origin, host, pathname, search } = new URL(address)
    let known = this.robots.get(origin)
    if (!known || Date.now() - known.at > 12 * HOUR) {
      known = { rules: this.fetchRules(origin), at: Date.now() }
      this.robots.set(origin, known)
      known.rules.catch(() => this.robots.delete(origin))
    }
    const rules = await known.rules
    signal?.throwIfAborted()
    const delay = Math.min(rules.delay ?? 0, MAX_DELAY_SECONDS)
    if (delay > this.delay) {
      this.delay = delay
      this.pace = new RateLimiter(1, delay * 1000)
    }
    if (!rules.allows(pathname + search)) {
      throw new AppError('blocked', `${host.replace(/^www\./, '')} asks apps to stay away from that page, so Kuro doesn’t read it. You can still open it in your browser.`)
    }
  }

  private async fetchRules(origin: string): Promise<RobotRules> {
    try {
      const { bytes, contentType } = await this.client.bytes(`${origin}/robots.txt`, { retries: 1, maxBytes: MAX_ROBOTS_BYTES, beforeRedirect: (next) => this.assertReachable(next) })
      // Some websites answer with their front page instead of saying that there is no such file.
      if (/html/i.test(contentType)) return NO_RULES
      return parseRobots(new TextDecoder().decode(bytes), APP_NAME)
    } catch (error) {
      // No such file means no such wishes. Anything else means the website is not available right now.
      if (error instanceof AppError && ['not-found', 'blocked', 'unauthorised', 'invalid'].includes(error.code)) return NO_RULES
      throw error
    }
  }
}

/** Reads a page in the encoding it was written in, which older websites in particular only mention inside. */
export function decode(bytes: Uint8Array, contentType: string): string {
  const [first, second] = bytes
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  const said =
    (first === 0xfe && second === 0xff && 'utf-16be') ||
    (first === 0xff && second === 0xfe && 'utf-16le') ||
    (first === 0xef && second === 0xbb && 'utf-8') ||
    /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1] ||
    /<meta[^>]+charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(start)?.[1] ||
    /^\s*<\?xml[^>]+encoding\s*=\s*["']([\w:.-]+)/i.exec(start)?.[1] ||
    'utf-8'
  try {
    return new TextDecoder(said).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}
