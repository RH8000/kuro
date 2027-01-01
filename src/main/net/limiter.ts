import { AppError } from '@shared/errors'

export interface LimiterClock {
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export const systemClock: LimiterClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AppError('cancelled', 'Cancelled.'))
        return
      }
      const onAbort = () => {
        clearTimeout(timer)
        reject(new AppError('cancelled', 'Cancelled.'))
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
}

/**
 * Allows at most `limit` requests in any `windowMs` period and hands out turns in order.
 * A provider's "slow down" response pauses everyone through `pauseUntil`.
 */
export class RateLimiter {
  private readonly stamps: number[] = []
  private queue: Promise<void> = Promise.resolve()
  private pausedUntil = 0

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly clock: LimiterClock = systemClock,
    private readonly minSpacingMs = 0
  ) {}

  acquire(signal?: AbortSignal): Promise<void> {
    const turn = this.queue.then(() => this.waitForSlot(signal))
    // A cancelled turn must not break the chain for the requests behind it.
    this.queue = turn.catch(() => undefined)
    return turn
  }

  pauseUntil(timestamp: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, timestamp)
  }

  private async waitForSlot(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) throw new AppError('cancelled', 'Cancelled.')
      const now = this.clock.now()
      while (this.stamps.length && now - this.stamps[0]! >= this.windowMs) this.stamps.shift()
      const windowWait = this.stamps.length >= this.limit ? this.windowMs - (now - this.stamps[0]!) : 0
      const last = this.stamps.at(-1)
      const spacingWait = last === undefined ? 0 : this.minSpacingMs - (now - last)
      const wait = Math.max(windowWait, this.pausedUntil - now, spacingWait)
      if (wait <= 0) {
        this.stamps.push(now)
        return
      }
      await this.clock.sleep(wait, signal)
    }
  }
}

/** Limits how many tasks run at the same time. */
export class Semaphore {
  private active = 0
  private readonly waiting: (() => void)[] = []

  constructor(private readonly size: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.size) await new Promise<void>((resolve) => this.waiting.push(resolve))
    else this.active += 1
    try {
      return await task()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active -= 1
    }
  }
}
