/**
 * Measures one sitting with the reader. Only time that someone is really reading counts: the window
 * has to be in front, and the clock stops when nothing has moved for a while.
 */

import type { SessionTick } from './types'

export class ReadingClock {
  private counted = 0
  private settledAt: number
  private lastActivity: number
  private present = false

  constructor(
    private readonly idleAfter: () => number,
    now: number
  ) {
    this.settledAt = now
    this.lastActivity = now
  }

  /** A page turn, a scroll, a key press or a movement of the mouse. */
  activity(now: number): void {
    if (!this.present) return
    this.settle(now)
    this.lastActivity = now
  }

  /** Whether the reader is what the person is looking at. */
  setPresent(present: boolean, now: number): void {
    if (present === this.present) return
    this.settle(now)
    this.present = present
    if (present) this.lastActivity = now
  }

  isRunning(now: number): boolean {
    return this.present && now - this.lastActivity < this.idleAfter()
  }

  /** Hands over the time that has counted since this was last asked. */
  take(now: number): number {
    this.settle(now)
    const { counted } = this
    this.counted = 0
    return counted
  }

  private settle(now: number): void {
    if (this.present) {
      const until = Math.min(now, this.lastActivity + this.idleAfter())
      if (until > this.settledAt) this.counted += until - this.settledAt
    }
    this.settledAt = now
  }
}

export interface SessionSummary {
  ms: number
  pages: number
  chapters: number
}

export interface ReadingSessionOptions {
  id: string
  /** Milliseconds without any sign of life before the clock stops. */
  idleAfter: () => number
  now: () => number
  send: (tick: SessionTick) => void
}

/** A page only counts as read when it stayed on screen for at least this long. */
const GLANCE_MS = 500

/** Keeps count of time, pages and chapters, and reports them in small steps so little is lost if the app stops. */
export class ReadingSession {
  private readonly clock: ReadingClock
  private chapterId: string | null = null
  private readonly seen = new Map<string, Set<number>>()
  /** Pages in view, with the moment they appeared. */
  private readonly onScreen = new Map<number, number>()
  private readonly finished = new Set<string>()
  private readonly chapterMs = new Map<string, number>()
  private totalMs = 0
  private newPages = 0
  private justFinished = false

  constructor(private readonly options: ReadingSessionOptions) {
    this.clock = new ReadingClock(options.idleAfter, options.now())
  }

  open(chapterId: string): void {
    if (chapterId === this.chapterId) return
    this.report()
    this.onScreen.clear()
    this.chapterId = chapterId
  }

  activity(): void {
    this.clock.activity(this.options.now())
  }

  setPresent(present: boolean): void {
    this.clock.setPresent(present, this.options.now())
  }

  isRunning(): boolean {
    return this.clock.isRunning(this.options.now())
  }

  /** Tells which pages are in view now. */
  showPages(pages: readonly number[]): void {
    this.countPages()
    const now = this.options.now()
    for (const page of this.onScreen.keys()) if (!pages.includes(page)) this.onScreen.delete(page)
    for (const page of pages) if (!this.onScreen.has(page)) this.onScreen.set(page, now)
  }

  /** Pages count once per sitting, however often someone goes back to them. */
  private countPages(): void {
    if (this.chapterId === null) return
    const seen = this.seen.get(this.chapterId) ?? new Set<number>()
    this.seen.set(this.chapterId, seen)
    const now = this.options.now()
    for (const [page, since] of this.onScreen) {
      if (seen.has(page) || now - since < GLANCE_MS) continue
      seen.add(page)
      this.newPages += 1
    }
  }

  finishChapter(): void {
    if (this.chapterId === null || this.finished.has(this.chapterId)) return
    this.finished.add(this.chapterId)
    this.justFinished = true
    this.report()
  }

  /** Sends what has been collected since the last report. */
  report(): void {
    const ms = Math.round(this.clock.take(this.options.now()))
    if (this.chapterId === null) return
    this.countPages()
    this.totalMs += ms
    this.chapterMs.set(this.chapterId, (this.chapterMs.get(this.chapterId) ?? 0) + ms)
    if (ms === 0 && this.newPages === 0 && !this.justFinished) return
    this.options.send({
      sessionId: this.options.id,
      chapterId: this.chapterId,
      activeMs: ms,
      pages: this.newPages,
      finishedChapter: this.justFinished
    })
    this.newPages = 0
    this.justFinished = false
  }

  /** This chapter, and everything read since the reader was opened. */
  summary(): { chapter: SessionSummary; sitting: SessionSummary } {
    this.report()
    const id = this.chapterId ?? ''
    return {
      chapter: { ms: this.chapterMs.get(id) ?? 0, pages: this.seen.get(id)?.size ?? 0, chapters: 1 },
      sitting: {
        ms: this.totalMs,
        pages: [...this.seen.values()].reduce((sum, pages) => sum + pages.size, 0),
        chapters: this.finished.size
      }
    }
  }
}
