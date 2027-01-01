/**
 * Goes and sees what a source really has. A title only counts as readable after its chapters have been
 * listed one by one and one of them has been opened: that a source has a title says nothing about that.
 */

import { imageSize, sniffImage } from '@main/net/images'
import { groupKey } from '@shared/chapters'
import { AppError, isAbort, toAppError } from '@shared/errors'
import type { SourceChapter } from '@shared/types'
import type { Hub } from '../sources/hub'
import type { Health } from '../sources/health'
import type { Intake } from './intake'
import type { ChapterList, Listing, Store } from './store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Descriptions hardly ever change. */
const DESCRIPTION_AGE = 14 * DAY
/** How long a chapter that opened speaks for the others. */
const PROOF_AGE = 14 * DAY
/** How many chapters have to fail before none of them is believed. */
const SAMPLES = 3
/** A source that Kuro can't make sense of this many times in a row has probably changed. */
const MISREADINGS = 6

/** The source is at fault, and not what was asked for. */
export const isOutage = (error: unknown): boolean => error instanceof AppError && (error.code === 'offline' || error.code === 'unavailable' || error.code === 'rate-limited')

export interface LookerOptions {
  store: Store
  hub: Hub
  health: Health
  intake: Intake
  /** Languages that are looked at in any case. */
  languages: readonly string[]
  now?: () => number
}

export class Looker {
  private readonly running = new Map<string, Promise<void>>()
  private readonly misread = new Map<string, number>()
  private readonly now: () => number
  /** Called when a source answers, but makes no sense any more. */
  onConfusion?: (sourceId: string, reason: string) => void

  constructor(private readonly options: LookerOptions) {
    this.now = options.now ?? Date.now
  }

  private once(name: string, work: () => Promise<void>): Promise<void> {
    const running = this.running.get(name)
    if (running) return running
    const task = work().finally(() => this.running.delete(name))
    this.running.set(name, task)
    return task
  }

  // ─── Looking ──────────────────────────────────────────────────────────────

  /** Brings a title up to date: what it is about, and which chapters it has in these languages. */
  look(sourceId: string, key: string, languages: readonly string[] = []): Promise<void> {
    return this.once(`look/${sourceId}/${key}/${languages.toSorted().join('+')}`, () => this.runLook(sourceId, key, languages))
  }

  private async runLook(sourceId: string, given: string, languages: readonly string[]): Promise<void> {
    const { store, hub, health, intake } = this.options
    const live = hub.get(sourceId)
    if (!live) throw new AppError('not-found', 'That source is not in use.')
    const { adapter } = live
    const before = store.listing(sourceId, given)
    let key = given
    try {
      if (!before || before.describedAt === null || this.now() - before.describedAt > DESCRIPTION_AGE) {
        const manga = await adapter.getManga(given)
        // Older addresses can lead to a title by another name.
        key = manga.key
        intake.take(manga, true)
      }
      const listing = store.listing(sourceId, key)
      // It turned out to be something Kuro never shows.
      if (!listing) return
      // Only MangaDex has so many translations that it is worth leaving some out.
      const wanted = adapter.type === 'mangadex' ? [...new Set([...this.options.languages, ...(listing.languages ?? []), ...languages])] : null
      const chapters = await adapter.getChapters(key, wanted ?? [])
      this.keep(listing, { chapters, growing: chapters.map((chapter) => chapter.key).filter((chapterKey) => adapter.grows?.(chapterKey)) }, wanted)
      this.misread.delete(sourceId)
    } catch (error) {
      if (isAbort(error)) throw error
      this.failed(sourceId, key, error)
      health.problem(sourceId, error)
      throw error
    }
  }

  private keep(listing: Listing, list: ChapterList, languages: string[] | null): void {
    const { store, intake } = this.options
    const { sourceId, key, editionId, proof, proveAt, chapterHash } = listing
    const now = this.now()
    const open = list.chapters.filter((chapter) => !chapter.unavailable)
    const readable = new Set(open.map((chapter) => `${chapter.language}/${groupKey({ id: chapter.key, number: chapter.number, volume: chapter.volume }, listing.details.volumeOrder)}`)).size
    const hash = store.setChapters(sourceId, key, list, languages, readable)
    const canProve = open.some((chapter) => chapter.externalUrl === null)
    // A list that has changed deserves another chance, and one that was never tried a first one.
    const isDue = canProve && (proof === null ? proveAt === null : proof === 'failed' && hash !== chapterHash)
    store.patchListing(sourceId, key, {
      lookedAt: now,
      lookAt: now + this.interval(listing, list.chapters),
      failures: 0,
      problem: null,
      ...(canProve ? (isDue ? { proveAt: now } : {}) : { proof: null, proveAt: null })
    })
    if (editionId) intake.reckon(editionId)
  }

  /** How long until the next look. Titles that somebody reads and that get new chapters come first. */
  private interval({ details, wantedAt }: Listing, chapters: readonly SourceChapter[]): number {
    const latest = chapters.reduce((newest, { uploadedAt }) => Math.max(newest, uploadedAt ?? 0), 0)
    const isOver = details.status === 'completed' || details.status === 'cancelled'
    const isActive = latest > 0 && this.now() - latest < 30 * DAY
    const usual = isActive ? DAY : isOver ? 14 * DAY : 7 * DAY
    const isWanted = wantedAt !== null && this.now() - wantedAt < 14 * DAY
    // Spread out, so that what was first seen together isn't asked for together for good.
    return Math.round((isWanted ? Math.min(usual, isOver ? 2 * DAY : 6 * HOUR) : usual) * (0.9 + Math.random() * 0.2))
  }

  private failed(sourceId: string, key: string, error: unknown): void {
    const { store, intake, health } = this.options
    const listing = store.listing(sourceId, key)
    const { code, message } = toAppError(error)
    const failures = (listing?.failures ?? 0) + 1
    if (!isOutage(error) && !health.isOut(sourceId)) {
      const count = (this.misread.get(sourceId) ?? 0) + 1
      this.misread.set(sourceId, count)
      if (count === MISREADINGS) this.onConfusion?.(sourceId, message)
    }
    if (!listing) return
    const now = this.now()
    if (code === 'not-found' && failures >= 3 && store.source(sourceId)?.state !== 'failing') {
      // Three times on three days: it is gone.
      intake.forget(sourceId, key)
      return
    }
    const wait = code === 'not-found' ? DAY : Math.min(DAY, 10 * MINUTE * 2 ** Math.min(failures, 8))
    store.patchListing(sourceId, key, { failures, problem: message, lookAt: now + wait })
    // Nobody could make sense of it so far, so there is nothing to read as far as anyone knows.
    if (listing.chapterHash === null && failures >= 3 && !isOutage(error)) {
      store.setChapters(sourceId, key, { chapters: [], growing: [] }, null, 0)
      if (listing.editionId) intake.reckon(listing.editionId)
    }
  }

  // ─── Trying out ───────────────────────────────────────────────────────────

  /** Opens a chapter of a title and looks at its first page. */
  prove(sourceId: string, key: string): Promise<void> {
    return this.once(`prove/${sourceId}/${key}`, () => this.runProof(sourceId, key))
  }

  private async runProof(sourceId: string, key: string): Promise<void> {
    const { store, hub, health, intake } = this.options
    const live = hub.get(sourceId)
    const listing = store.listing(sourceId, key)
    if (!live || !listing) return
    const now = this.now()
    const done = (patch: Partial<Pick<Listing, 'proof' | 'provedAt' | 'proveAt' | 'problem'>>) => {
      store.patchListing(sourceId, key, patch)
      const { editionId } = store.listing(sourceId, key) ?? listing
      if (editionId) intake.reckon(editionId)
    }
    const samples = this.samples(store.chapters(sourceId, key)?.chapters ?? [])
    if (samples.length === 0) return done({ proof: null, proveAt: null })

    let outages = 0
    let problem = ''
    for (const chapter of samples) {
      try {
        const open = await live.adapter.openChapter(chapter.key, 'saver')
        if (open.pageCount === 0) throw new AppError('not-found', 'It has no pages.')
        const { bytes } = await open.page(0)
        if (!sniffImage(bytes) || !imageSize(bytes)) throw new AppError('invalid', 'Its first page is not a picture.')
        store.saveCheck(sourceId, key, chapter.key, { ok: true, pages: open.pageCount })
        return done({ proof: 'ok', provedAt: now, proveAt: now + PROOF_AGE, problem: null })
      } catch (error) {
        if (isAbort(error)) throw error
        problem = toAppError(error).message
        if (health.isOut(sourceId) || toAppError(error).code === 'offline') {
          // That says something about the source, and nothing about the title.
          store.patchListing(sourceId, key, { proveAt: now + 10 * MINUTE })
          throw error
        }
        if (isOutage(error)) outages += 1
        else store.saveCheck(sourceId, key, chapter.key, { ok: false, pages: null, problem, retryAt: now + DAY })
        health.problem(sourceId, error)
      }
    }
    if (outages === samples.length && listing.failures < 3) {
      store.patchListing(sourceId, key, { failures: listing.failures + 1, problem, proveAt: now + 30 * MINUTE })
      return
    }
    done({ proof: 'failed', provedAt: now, proveAt: now + 2 * DAY, problem })
  }

  /** The chapter most people start with, the latest, and one in between. */
  private samples(chapters: readonly SourceChapter[]): SourceChapter[] {
    const open = chapters.filter((chapter) => chapter.externalUrl === null && !chapter.unavailable)
    const own = open.filter((chapter) => this.options.languages.includes(chapter.language))
    const pool = own.length ? own : open
    return [...new Set([pool[0], pool.at(-1), pool[Math.floor(pool.length / 2)]])].filter((chapter) => chapter !== undefined).slice(0, SAMPLES)
  }

  /** Somebody has read a chapter, which is the best proof there is. */
  vouch(sourceId: string, key: string): void {
    const { store, intake } = this.options
    const listing = store.listing(sourceId, key)
    if (!listing || (listing.proof === 'ok' && this.now() - (listing.provedAt ?? 0) < DAY)) return
    store.patchListing(sourceId, key, { proof: 'ok', provedAt: this.now(), proveAt: this.now() + PROOF_AGE, problem: null })
    if (listing.proof !== 'ok' && listing.editionId) intake.reckon(listing.editionId)
  }
}
