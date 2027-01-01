import { open } from 'node:fs/promises'
import { AppError, isAbort } from '@shared/errors'
import type { ErrorCode } from '@shared/ipc'
import { systemClock, type LimiterClock, type RateLimiter } from './limiter'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface HttpOptions {
  /** Shown in error messages, for example "MangaDex". */
  name: string
  fetch: FetchLike
  userAgent: string
  timeoutMs: () => number
  limiter?: RateLimiter
  clock?: LimiterClock
  /**
   * Adds what the server needs to know who is asking. When it still refuses, this is called once
   * more with the reply, and answers null if there is nothing else to try.
   */
  signIn?: (request: { url: string; method: string }, refused: Headers | null) => Promise<Record<string, string> | null>
}

export interface RequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  /** The page that asks for this. The server learns as much about it as a browser would tell. */
  from?: string
  /** Asked before a redirect is followed, and throws to stay away from there. */
  beforeRedirect?: (address: string) => void | Promise<void>
  /** What to say when the server refuses, if there is more to it. */
  refusal?: string
  /** Extra attempts after the first for failures that are likely to be temporary. */
  retries?: number
  /** An additional, stricter limit for this endpoint. */
  limiter?: RateLimiter
  /** Largest response accepted, in bytes. */
  maxBytes?: number
}

export interface BytesResponse {
  bytes: Uint8Array<ArrayBuffer>
  /** Where they came from in the end. */
  url: string
  contentType: string
  headers: Headers
  durationMs: number
}

/** A reply whose body is still on its way. */
interface Reply {
  response: Response
  /** Where it came from in the end. */
  url: string
  signal: AbortSignal
  /** Says that something has arrived, which gives the server its full time again. */
  alive: () => void
  /** Stops the clock. */
  done: () => void
}

const DEFAULT_MAX_BYTES = 80 * 1024 * 1024
const MAX_METADATA_BYTES = 16 * 1024 * 1024
const MAX_REDIRECTS = 10

/** HTTP with timeouts, polite retries, rate limiting, and errors people can understand. */
export class HttpClient {
  private readonly clock: LimiterClock

  constructor(private readonly options: HttpOptions) {
    this.clock = options.clock ?? systemClock
  }

  async json<T>(url: string, request: RequestOptions = {}): Promise<T> {
    const { text } = await this.text(url, { ...request, headers: { Accept: 'application/json', ...request.headers } })
    try {
      return JSON.parse(text) as T
    } catch (error) {
      if (isAbort(error)) throw error
      throw new AppError('unavailable', `${this.options.name} sent a reply Kuro could not understand.`, { cause: error })
    }
  }

  async text(
    url: string,
    request: RequestOptions = {}
  ): Promise<{ text: string; url: string; contentType: string; headers: Headers }> {
    const reply = await this.send(url, request)
    // Descriptions are small: one that takes this long to arrive is not going to.
    const bytes = await this.collect({ ...reply, alive: () => undefined }, request.maxBytes ?? MAX_METADATA_BYTES)
    return {
      text: new TextDecoder().decode(bytes),
      url: reply.url,
      contentType: reply.response.headers.get('content-type') ?? '',
      headers: reply.response.headers
    }
  }

  async bytes(url: string, request: RequestOptions = {}): Promise<BytesResponse> {
    const started = this.clock.now()
    const reply = await this.send(url, request)
    const bytes = await this.collect(reply, request.maxBytes ?? DEFAULT_MAX_BYTES)
    return {
      bytes,
      url: reply.url,
      contentType: reply.response.headers.get('content-type') ?? 'application/octet-stream',
      headers: reply.response.headers,
      durationMs: this.clock.now() - started
    }
  }

  /** Writes a reply straight to a file, for books too large to hold in memory. */
  async save(url: string, path: string, request: RequestOptions = {}): Promise<void> {
    const reply = await this.send(url, request)
    const file = await open(path, 'w').catch((error: unknown) => {
      reply.done()
      void reply.response.body?.cancel().catch(() => undefined)
      throw error
    })
    try {
      for await (const chunk of this.body(reply, request.maxBytes ?? DEFAULT_MAX_BYTES)) await file.writeFile(chunk)
    } finally {
      await file.close()
    }
  }

  /**
   * Redirects are followed here, because Electron doesn't say where one led. That decides what the
   * links in a reply mean, and who gets to see a password.
   */
  private async send(url: string, request: RequestOptions): Promise<Reply> {
    const attempts = 1 + (request.retries ?? 2)
    const method = request.method ?? 'GET'
    let failure: AppError = new AppError('unknown', `${this.options.name} could not be reached.`)
    let refused: Headers | null = null
    let address = url
    let redirects = 0
    let failures = 0
    let rested = 0
    while (failures < attempts) {
      const identity = await this.options.signIn?.({ url: address, method }, refused)
      if (refused && !identity) throw failure
      if (failures > rested) await this.clock.sleep(400 * 2 ** (failures - 1) + Math.random() * 200, request.signal)
      rested = failures
      await request.limiter?.acquire(request.signal)
      // A long endpoint cooldown must not release a burst past the global rate limit.
      await this.options.limiter?.acquire(request.signal)
      const patience = new AbortController()
      const timeoutMs = this.options.timeoutMs()
      const expire = () => patience.abort(new DOMException('Nothing arrived in time.', 'TimeoutError'))
      let timer = setTimeout(expire, timeoutMs)
      const alive = () => {
        clearTimeout(timer)
        timer = setTimeout(expire, timeoutMs)
      }
      const done = () => clearTimeout(timer)
      const signal = request.signal ? AbortSignal.any([request.signal, patience.signal]) : patience.signal
      let response: Response
      try {
        const from = request.from ? refererFor(request.from, address) : null
        response = await this.options.fetch(address, {
          method,
          headers: { 'User-Agent': this.options.userAgent, ...request.headers, ...(from ? { Referer: from } : {}), ...identity },
          body: request.body,
          signal,
          redirect: method === 'GET' ? 'manual' : 'follow',
          credentials: 'omit'
        })
      } catch (error) {
        done()
        if (request.signal?.aborted) throw new AppError('cancelled', 'Cancelled.')
        failure = this.networkError(error, patience.signal.aborted)
        // What was refused before it even started will be refused again.
        if (failure.code === 'blocked') throw failure
        failures += 1
        continue
      }
      if (response.ok) return { response, url: address, signal, alive, done }
      done()
      const next = redirectIn(response, address)
      if (next) {
        void response.body?.cancel().catch(() => undefined)
        if (++redirects > MAX_REDIRECTS) throw new AppError('unavailable', `${this.options.name} sent Kuro round in circles.`)
        await request.beforeRedirect?.(next)
        address = next
        refused = null
        continue
      }
      failure = await this.statusError(response, request)
      if (response.status === 401 && this.options.signIn && !refused) {
        // Answering the server's question is part of the same attempt.
        refused = response.headers
        continue
      }
      const temporary = failure.code === 'rate-limited' || response.status >= 500
      if (!temporary) throw failure
      failures += 1
    }
    throw failure
  }

  /** The body piece by piece, refusing more than the limit. */
  private async *body({ response, signal, alive, done }: Reply, limit: number): AsyncGenerator<Uint8Array> {
    const { name } = this.options
    const tooLarge = () => new AppError('invalid', `${name} sent a file that is too large.`)
    try {
      if (Number(response.headers.get('content-length') ?? 0) > limit) {
        void response.body?.cancel().catch(() => undefined)
        throw tooLarge()
      }
      if (!response.body) return
      const reader = response.body.getReader()
      let size = 0
      let finished = false
      try {
        for (;;) {
          const { done: ended, value } = await reader.read()
          if (ended) {
            finished = true
            return
          }
          alive()
          size += value.byteLength
          if (size > limit) throw tooLarge()
          yield value
        }
      } catch (error) {
        if (error instanceof AppError) throw error
        if (signal.aborted && isAbort(signal.reason)) throw new AppError('cancelled', 'Cancelled.')
        throw new AppError('unavailable', `The connection to ${name} was interrupted.`, { cause: error })
      } finally {
        if (!finished) void reader.cancel().catch(() => undefined)
      }
    } finally {
      done()
    }
  }

  private async collect(reply: Reply, limit: number): Promise<Uint8Array<ArrayBuffer>> {
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of this.body(reply, limit)) {
      chunks.push(chunk)
      size += chunk.byteLength
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return bytes
  }

  private networkError(error: unknown, timedOut: boolean): AppError {
    const { name } = this.options
    // Whoever carries the requests out may know better than anyone why this one failed.
    if (error instanceof AppError) return error
    if (timedOut) return new AppError('unavailable', `${name} took too long to answer.`, { cause: error })
    const detail = `${error instanceof Error ? error.message : ''} ${(error as { cause?: { code?: string } })?.cause?.code ?? ''}`
    if (/CERT|SSL|TLS/i.test(detail)) {
      return new AppError('unavailable', `Kuro could not make a secure connection to ${name}.`, { cause: error })
    }
    return new AppError('offline', `Kuro can't reach ${name}. Check your internet connection.`, { cause: error })
  }

  private async statusError(response: Response, request: RequestOptions): Promise<AppError> {
    const { name } = this.options
    const { status } = response
    void response.body?.cancel().catch(() => undefined)
    if (status === 429) {
      const until = retryTime(response.headers, this.clock.now())
      this.options.limiter?.pauseUntil(until)
      request.limiter?.pauseUntil(until)
      return new AppError('rate-limited', `${name} asked Kuro to slow down. Try again in a moment.`)
    }
    const known: Record<number, [ErrorCode, string]> = {
      401: ['unauthorised', `${name} did not accept the sign-in details.`],
      403: ['blocked', request.refusal ?? `${name} refused the request.`],
      404: ['not-found', `${name} has nothing at that address.`],
      410: ['not-found', `${name} has removed this.`]
    }
    const [code, message] = known[status] ?? [
      status >= 500 ? 'unavailable' : 'invalid',
      status >= 500 ? `${name} is having trouble right now (error ${status}).` : `${name} rejected the request (error ${status}).`
    ]
    return new AppError(code, message)
  }
}

/** Where a reply says to look instead. */
function redirectIn(response: Response, address: string): string | null {
  if (![301, 302, 303, 307, 308].includes(response.status)) return null
  const next = URL.parse(response.headers.get('location') ?? '', address)
  return next && /^https?:$/.test(next.protocol) && response.headers.has('location') ? next.href : null
}

/**
 * What browsers say about the page a request comes from: its address to the same website, only the
 * website to others, and nothing at all when the way there is less private.
 */
export function refererFor(from: string, address: string): string | null {
  const [page, target] = [new URL(from), new URL(address)]
  if (page.protocol === 'https:' && target.protocol === 'http:') return null
  return page.origin === target.origin ? `${page.origin}${page.pathname}${page.search}` : `${page.origin}/`
}

/** Reads the standard and MangaDex-specific "try again at" headers. */
export function retryTime(headers: Headers, now: number): number {
  const stamp = Number(headers.get('x-ratelimit-retry-after') ?? headers.get('x-ratelimit-reset'))
  if (stamp > 1_000_000_000) return Math.min(stamp * 1000 + 250, now + 120_000)
  const seconds = Number(headers.get('retry-after'))
  if (seconds > 0) return now + Math.min(seconds, 120) * 1000
  return now + 2000
}
