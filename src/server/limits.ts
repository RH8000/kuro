/** Keeps anyone from asking for more than their share. All of it is forgotten when the server stops. */

const MAX_KEYS = 50_000

/** Counts what somebody has done within a stretch of time. */
export class Attempts {
  private readonly counts = new Map<string, { since: number; count: number }>()

  constructor(
    private readonly most: number,
    private readonly window: number
  ) {}

  private entry(key: string, now: number): { since: number; count: number } | undefined {
    const entry = this.counts.get(key)
    if (entry && now - entry.since < this.window) return entry
    this.counts.delete(key)
    return undefined
  }

  allows(key: string, now: number): boolean {
    return (this.entry(key, now)?.count ?? 0) < this.most
  }

  note(key: string, now: number): void {
    const entry = this.entry(key, now)
    if (entry) entry.count += 1
    else this.counts.set(key, { since: now, count: 1 })
    while (this.counts.size > MAX_KEYS) this.counts.delete(this.counts.keys().next().value!)
  }

  /** Notes an attempt and says whether it is still one of those that are allowed. */
  take(key: string, now: number): boolean {
    if (!this.allows(key, now)) return false
    this.note(key, now)
    return true
  }

  /** How long until the next one is allowed. */
  wait(key: string, now: number): number {
    const entry = this.entry(key, now)
    return entry ? Math.max(0, entry.since + this.window - now) : 0
  }
}

/** Lets through so many things a second, and a burst of them after a quiet moment. */
export class Budget {
  private readonly left = new Map<string, { amount: number; at: number }>()

  constructor(
    private readonly perSecond: number,
    private readonly burst: number
  ) {}

  take(key: string, now: number, cost = 1): boolean {
    const known = this.left.get(key)
    const amount = known ? Math.min(this.burst, known.amount + ((now - known.at) / 1000) * this.perSecond) : this.burst
    this.left.delete(key)
    const isEnough = amount >= cost
    this.left.set(key, { amount: isEnough ? amount - cost : amount, at: now })
    while (this.left.size > MAX_KEYS) this.left.delete(this.left.keys().next().value!)
    return isEnough
  }
}
