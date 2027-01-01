/**
 * Keeps an eye on how the sources are doing. One that stops answering is left alone for a while, and
 * longer each time it still doesn't, so that it can recover and nobody has to wait for it.
 */

import type { FetchLike } from '@main/net/http'
import { log } from '@main/core/log'
import { isAbort, toAppError } from '@shared/errors'
import type { Store } from '../catalogue/store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** How long a source is left alone, step by step. */
const RESTS = [1, 2, 5, 15, 60].map((minutes) => minutes * MINUTE)
/** That many failures in a row are more than bad luck. */
const IN_A_ROW = 5
/** And so are failures in more than half of the last requests. */
const RECENT = 20
/** Someone who wants to read may find out whether a source is back, but not everyone at once. */
const READER_TRIES = MINUTE

interface Condition {
  recent: boolean[]
  failures: number
  succeededAt: number | null
  outUntil: number | null
  step: number
  triedAt: number
  /** What hasn't been written down yet. */
  traffic: { hour: number; requests: number; failures: number; ms: number }
  isDirty: boolean
}

export class Health {
  private readonly conditions = new Map<string, Condition>()
  private timer: NodeJS.Timeout | null = null
  /** Called when a source goes out or comes back. */
  onChange?: (sourceId: string, isOut: boolean) => void

  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now
  ) {}

  private of(sourceId: string): Condition {
    let condition = this.conditions.get(sourceId)
    if (!condition) {
      const known = this.store.source(sourceId)
      condition = {
        recent: [],
        failures: known?.failures ?? 0,
        succeededAt: known?.succeededAt ?? null,
        outUntil: known?.outUntil ?? null,
        step: 0,
        triedAt: 0,
        traffic: { hour: this.hour(), requests: 0, failures: 0, ms: 0 },
        isDirty: false
      }
      this.conditions.set(sourceId, condition)
    }
    return condition
  }

  private hour(): number {
    return Math.floor(this.now() / HOUR)
  }

  /** Makes requests count. Only those to the source itself do: where its pictures are is often somebody else's computer. */
  watch(sourceId: string, isOwn: (url: URL) => boolean, fetch: FetchLike): FetchLike {
    return async (address, init) => {
      if (!isOwn(new URL(address))) return fetch(address, init)
      const started = performance.now()
      try {
        const response = await fetch(address, init)
        const isFailure = response.status >= 500 || response.status === 403 || response.status === 401
        this.note(sourceId, !isFailure, performance.now() - started)
        if (isFailure) this.store.noteError(sourceId, 'unavailable', `Answered with error ${response.status}.`)
        if (response.status === 429) this.store.noteError(sourceId, 'rate-limited', 'Asked Kuro to slow down.')
        return response
      } catch (error) {
        const reason: unknown = init?.signal?.aborted ? init.signal.reason : error
        const isTimeout = reason instanceof Error && reason.name === 'TimeoutError'
        // Somebody who has changed their mind says nothing about the source.
        if (isTimeout || !(init?.signal?.aborted || isAbort(error))) {
          this.note(sourceId, false, performance.now() - started)
          this.store.noteError(sourceId, 'offline', isTimeout ? 'Took too long to answer.' : describe(error))
        }
        throw error
      }
    }
  }

  /** The outcome of one request, or of a whole check. */
  note(sourceId: string, ok: boolean, ms: number | null = null): void {
    const condition = this.of(sourceId)
    const hour = this.hour()
    if (condition.traffic.hour !== hour) this.write(sourceId, condition)
    condition.traffic.requests += 1
    condition.isDirty = true
    condition.recent.push(ok)
    if (condition.recent.length > RECENT) condition.recent.shift()
    if (ok) {
      condition.traffic.ms += ms ?? 0
      condition.failures = 0
      condition.succeededAt = this.now()
      if (condition.outUntil !== null) this.back(sourceId, condition)
      return
    }
    condition.traffic.failures += 1
    condition.failures += 1
    const failed = condition.recent.filter((one) => !one).length
    const isOut = condition.failures >= IN_A_ROW || (condition.recent.length === RECENT && failed * 2 > RECENT)
    if (condition.outUntil === null && isOut) this.rest(sourceId, condition)
  }

  private rest(sourceId: string, condition: Condition): void {
    const wasOut = condition.outUntil !== null
    condition.outUntil = this.now() + RESTS[Math.min(condition.step, RESTS.length - 1)]!
    condition.step += 1
    this.write(sourceId, condition)
    if (wasOut) return
    log.warn('health', `${sourceId} doesn't answer and is left alone for a while`)
    this.onChange?.(sourceId, true)
  }

  private back(sourceId: string, condition: Condition): void {
    condition.outUntil = null
    condition.step = 0
    condition.recent = [true]
    this.write(sourceId, condition)
    log.info('health', `${sourceId} answers again`)
    this.onChange?.(sourceId, false)
  }

  /** Finds out whether a source that was left alone is back. */
  async probe(sourceId: string, check: () => Promise<void>): Promise<boolean> {
    const condition = this.of(sourceId)
    try {
      await check()
      // Whatever a check asks for, its requests have been counted already.
      if (condition.outUntil !== null) this.back(sourceId, condition)
      return true
    } catch (error) {
      if (isAbort(error)) return false
      log.info('health', `${sourceId} is still out: ${toAppError(error).message}`)
      if (condition.outUntil !== null) this.rest(sourceId, condition)
      return false
    }
  }

  isOut(sourceId: string): boolean {
    return this.of(sourceId).outUntil !== null
  }

  /** When a source that is out will be asked again. */
  until(sourceId: string): number | null {
    return this.of(sourceId).outUntil
  }

  isDue(sourceId: string): boolean {
    const until = this.until(sourceId)
    return until !== null && until <= this.now()
  }

  /** Whether someone who wants to read may ask a source, although it is out. Only now and then. */
  mayTry(sourceId: string): boolean {
    const condition = this.of(sourceId)
    if (condition.outUntil === null) return true
    if (this.now() - condition.triedAt < READER_TRIES) return false
    condition.triedAt = this.now()
    return true
  }

  outs(sourceIds: Iterable<string>): string[] {
    return [...sourceIds].filter((id) => this.isOut(id))
  }

  succeededAt(sourceId: string): number | null {
    return this.of(sourceId).succeededAt
  }

  failures(sourceId: string): number {
    return this.of(sourceId).failures
  }

  /** Something other than a request went wrong, such as a page that made no sense. */
  problem(sourceId: string, error: unknown): void {
    if (isAbort(error)) return
    const { code, message } = toAppError(error)
    this.store.noteError(sourceId, code, message)
  }

  forget(sourceId: string): void {
    this.conditions.delete(sourceId)
  }

  // ─── Writing it down ──────────────────────────────────────────────────────

  start(): void {
    this.timer = setInterval(() => this.flush(), MINUTE)
    this.timer.unref()
  }

  flush(): void {
    for (const [sourceId, condition] of this.conditions) if (condition.isDirty) this.write(sourceId, condition)
  }

  private write(sourceId: string, condition: Condition): void {
    const { traffic } = condition
    if (traffic.requests) this.store.noteTraffic(sourceId, traffic.hour, traffic.requests, traffic.failures, traffic.ms)
    condition.traffic = { hour: this.hour(), requests: 0, failures: 0, ms: 0 }
    condition.isDirty = false
    this.store.saveHealth(sourceId, condition)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.flush()
  }
}

function describe(error: unknown): string {
  const cause = (error as { cause?: { code?: string } } | null)?.cause?.code
  if (cause) return `Couldn’t be reached (${cause}).`
  return error instanceof Error && error.message ? error.message : 'Couldn’t be reached.'
}
