/**
 * Hands out the pages of chapters. Whoever opens one gets it from the best source that has it, and from
 * the next one if that doesn't work. Pages are kept for everyone, so a source is asked for each only once.
 */

import { createHash } from 'node:crypto'
import type { DiskCache } from '@main/core/disk-cache'
import { log } from '@main/core/log'
import type { Media } from '@main/media/client'
import { imageSize, sniffImage } from '@main/net/images'
import type { ImageData, OpenChapter } from '@main/sources/types'
import { groupKey } from '@shared/chapters'
import { AppError, isAbort, toAppError } from '@shared/errors'
import { MANGADEX_SOURCE, type CoverSize } from '@shared/ids'
import type { ImageQuality } from '@shared/settings'
import type { Health } from '../sources/health'
import type { Hub } from '../sources/hub'
import type { Catalogue, Reader } from './catalogue'
import type { Intake } from './intake'
import { isOutage, type Looker } from './looker'
import type { MergedChapter, Offer } from './merge'
import { editionOf, readCoverRef } from './refs'
import type { Store } from './store'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** How long an offer that didn't work is left alone, when the source itself seems to be fine. */
const REST = 10 * MINUTE
const MAX_OPEN = 400
/** A page server of MangaDex is good for a quarter of an hour, and its adapter knows when to ask again. */
const OPEN_AGE = 60 * MINUTE
const WIDTHS: Record<Exclude<CoverSize, 'full'>, number> = { small: 256, medium: 512 }

/** A chapter at one source, opened for everyone. */
interface Opened {
  chapter: Promise<OpenChapter>
  at: number
  pageCount?: number
}

/** One place a chapter can be read from, together with what it is a version of. */
interface Place {
  offer: Offer
  /** It is the very version somebody has asked for, and not another translation. */
  isExact: boolean
  groups: string[]
}

interface Load {
  image: Promise<ImageData>
  stop: AbortController
  /** How many still want it. */
  waiting: number
}

export interface PagesOptions {
  store: Store
  hub: Hub
  health: Health
  intake: Intake
  looker: Looker
  catalogue: Catalogue
  cache: DiskCache
  media: Pick<Media, 'resize'>
  now?: () => number
}

const nameOf = ({ sourceId, key }: Offer): string => `${sourceId}:${key}`

export class Pages {
  private readonly now: () => number
  private readonly opened = new Map<string, Opened>()
  private readonly loads = new Map<string, Load>()
  /** Offers that didn't work a moment ago. */
  private readonly resting = new Map<string, { until: number; message: string }>()
  /** Shapes of pages that haven't been written down yet. */
  private readonly shapes = new Map<string, { sourceId: string; key: string; sizes: ([number, number] | null)[] }>()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: PagesOptions) {
    this.now = options.now ?? Date.now
  }

  // ─── Opening ──────────────────────────────────────────────────────────────

  async open(given: string, quality: ImageQuality, reader: Reader): Promise<OpenChapter> {
    // The title may have been known by another name when this chapter was listed.
    const before = editionOf(given)
    const chapterKey = this.options.store.resolve(before) + given.slice(before.length)
    const chapter = await this.find(chapterKey, reader)
    const places = this.places(chapter, await this.versions(chapterKey, chapter, reader))
    const { place, opened } = await this.first(places, quality)
    return this.handle(chapter, place, places, opened, quality)
  }

  /** The chapter as it is listed now. Its key can have changed with the name of a translator, but not its number. */
  private async find(chapterKey: string, reader: Reader): Promise<MergedChapter> {
    const { catalogue } = this.options
    const list = await this.list(chapterKey, reader)
    const known = list.find(({ key }) => key === chapterKey)
    if (known) return known
    const [, language, place] = /\/([a-z]{2,3}(?:-[a-z0-9]{2,4})?)-([^/]+)-[0-9a-f]+$/i.exec(chapterKey) ?? []
    const other = language && list.find(({ key }) => key.includes(`/${language}-${place}-`))
    if (other) return other
    const names = catalogue.sourcesOf(editionOf(chapterKey)).map(({ name }) => name)
    throw new AppError('not-found', `${names.join(' and ') || 'Its source'} no longer ${names.length > 1 ? 'list' : 'lists'} this chapter.`)
  }

  private async list(chapterKey: string, reader: Reader): Promise<MergedChapter[]> {
    const { store, intake, catalogue } = this.options
    const edition = store.edition(editionOf(chapterKey))
    if (!edition) throw new AppError('not-found', 'This title isn’t in the catalogue any more, because none of its sources lists it.')
    const listings = store.listingsOf(edition.id).filter((listing) => listing.chapterHash !== null)
    return listings.length ? intake.merge(edition.id, listings, edition.details.volumeOrder) : catalogue.chapters(edition.id, [], reader)
  }

  /** The same chapter by other people, for when nobody has this version any more. */
  private async versions(chapterKey: string, chapter: MergedChapter, reader: Reader): Promise<MergedChapter[]> {
    const volumeOrder = this.options.store.edition(editionOf(chapterKey))?.details.volumeOrder ?? false
    const place = ({ key, number, volume }: MergedChapter) => groupKey({ id: key, number, volume }, volumeOrder)
    const blocked = new Set(reader.blockedGroups)
    return (await this.list(chapterKey, reader)).filter(
      (other) => other.key !== chapter.key && other.language === chapter.language && place(other) === place(chapter) && !other.groups.some((group) => blocked.has(group.toLowerCase()))
    )
  }

  /** Every place to read a chapter at, the best one first: this version before others, and sources that answer before the rest. */
  private places(chapter: MergedChapter, others: readonly MergedChapter[]): Place[] {
    const { hub } = this.options
    const from = ({ offers, groups }: MergedChapter, isExact: boolean) =>
      offers.filter((offer) => !offer.gone && offer.externalUrl === null).map((offer): Place => ({ offer, isExact, groups }))
    const worth = ({ offer, isExact }: Place) => (hub.isOut(offer.sourceId) ? 2 : 0) + (this.isResting(offer) ? 2 : 0) + (isExact ? 0 : 1)
    return [...from(chapter, true), ...others.flatMap((other) => from(other, false))]
      .map((place, index) => ({ place, index, worth: worth(place) }))
      .toSorted((a, b) => a.worth - b.worth || a.index - b.index)
      .map(({ place }) => place)
  }

  private isResting(offer: Offer): boolean {
    return (this.resting.get(nameOf(offer))?.until ?? 0) > this.now()
  }

  /** The first place that works. */
  private async first(places: readonly Place[], quality: ImageQuality): Promise<{ place: Place; opened: OpenChapter }> {
    const { hub, health } = this.options
    let failure: unknown = null
    for (const place of places) {
      const { offer } = place
      if (!hub.get(offer.sourceId)) continue
      // What failed a moment ago is only tried again if there is nothing else, and not by everyone at once.
      if (this.isResting(offer) || !health.mayTry(offer.sourceId)) continue
      try {
        return { place, opened: await this.openAt(offer, quality) }
      } catch (error) {
        if (isAbort(error)) throw error
        failure = error
        this.failed(offer, error)
      }
    }
    throw this.explain(places, failure)
  }

  /** Opens a chapter at its source, once for everyone. */
  private openAt(offer: Offer, quality: ImageQuality): Promise<OpenChapter> {
    const name = `${nameOf(offer)}/${quality}`
    const known = this.opened.get(name)
    // It may have gained pages since.
    const isBehind = known?.pageCount !== undefined && offer.pageCount !== null && offer.pageCount > known.pageCount && this.now() - known.at > MINUTE
    if (known && this.now() - known.at < OPEN_AGE && !isBehind) {
      this.opened.delete(name)
      this.opened.set(name, known)
      return known.chapter
    }
    const { hub, store, looker } = this.options
    const load = async () => {
      const chapter = await hub.get(offer.sourceId)!.adapter.openChapter(offer.key, quality)
      if (chapter.pageCount === 0) throw new AppError('not-found', 'This chapter has no pages at the moment.')
      store.saveCheck(offer.sourceId, offer.listing, offer.key, { ok: true, pages: chapter.pageCount })
      this.resting.delete(nameOf(offer))
      looker.vouch(offer.sourceId, offer.listing)
      return chapter
    }
    const chapter = load()
    const entry: Opened = { chapter, at: this.now() }
    this.opened.set(name, entry)
    chapter.then(
      ({ pageCount }) => (entry.pageCount = pageCount),
      () => {
        if (this.opened.get(name) === entry) this.opened.delete(name)
      }
    )
    while (this.opened.size > MAX_OPEN) this.opened.delete(this.opened.keys().next().value!)
    return chapter
  }

  /** Remembers that an offer didn't work, so that the next one is tried first from now on. */
  private failed(offer: Offer, error: unknown): void {
    const { store, intake, health } = this.options
    const { message, code } = toAppError(error)
    this.resting.set(nameOf(offer), { until: this.now() + REST, message })
    while (this.resting.size > 2000) this.resting.delete(this.resting.keys().next().value!)
    for (const name of this.opened.keys()) if (name.startsWith(`${nameOf(offer)}/`)) this.opened.delete(name)
    health.problem(offer.sourceId, error)
    if (isOutage(error) || code === 'unknown') return
    // The source answered, and the chapter isn't there. Cards and lists should say so as well.
    store.saveCheck(offer.sourceId, offer.listing, offer.key, { ok: false, pages: null, problem: message, retryAt: this.now() + DAY })
    const editionId = store.listing(offer.sourceId, offer.listing)?.editionId
    if (editionId) intake.reckon(editionId)
  }

  private explain(places: readonly Place[], failure: unknown): AppError {
    const { hub, health } = this.options
    const names = [...new Set(places.map(({ offer }) => hub.name(offer.sourceId)))]
    const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
    if (!all) return new AppError('not-found', 'No source has the pages of this chapter at the moment.')
    const many = names.length > 1
    if (places.every(({ offer }) => health.isOut(offer.sourceId))) {
      const next = Math.min(...places.map(({ offer }) => health.until(offer.sourceId) ?? Infinity))
      const minutes = Math.max(1, Math.ceil((next - this.now()) / MINUTE))
      return new AppError('unavailable', `${all} ${many ? 'don’t' : 'doesn’t'} answer at the moment, and nobody else has this chapter. Kuro tries again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`)
    }
    const reason = failure ? toAppError(failure) : null
    const last = reason?.message ?? places.map(({ offer }) => this.resting.get(nameOf(offer))?.message).find(Boolean)
    return new AppError(reason?.code ?? 'unavailable', `${last ?? `${all} couldn’t open this chapter.`} No other source offers it${many ? ' either' : ''}.`)
  }

  // ─── One reader's chapter ─────────────────────────────────────────────────

  private handle(chapter: MergedChapter, start: Place, places: readonly Place[], first: OpenChapter, quality: ImageQuality): OpenChapter {
    const { store } = this.options
    let current = { place: start, opened: first }
    const { pageCount } = first
    const page = async (index: number, signal?: AbortSignal): Promise<ImageData> => {
      for (;;) {
        const { offer, groups } = current.place
        try {
          return await this.page(offer, quality, index, signal)
        } catch (error) {
          if (isAbort(error) || signal?.aborted) throw error
          const used = current
          this.failed(offer, error)
          // The same release somewhere else has the same pages, so nobody has to notice. Anything else is a new start.
          const next = places.find((place) => place.offer !== offer && place.isExact === current.place.isExact && place.groups.join() === groups.join() && !this.isResting(place.offer) && !this.options.health.isOut(place.offer.sourceId))
          const opened = next && (await this.openAt(next.offer, quality).catch(() => null))
          if (!next || opened?.pageCount !== pageCount) throw error
          if (current === used) current = { place: next, opened }
          log.info('pages', `went on at ${next.offer.sourceId} after ${offer.sourceId} failed`)
        }
      }
    }
    const { offer } = start
    return {
      pageCount,
      page,
      version: createHash('sha1').update(`${nameOf(offer)}/${quality}`).digest('hex').slice(0, 8),
      credit: this.credit(chapter, start),
      sizes: store.check(offer.sourceId, offer.key)?.sizes ?? [],
      forget: async (indexes) => {
        for (const { offer: other } of places) {
          await Promise.all(indexes.map((index) => this.options.cache.delete(this.cacheName(other, quality, index))))
          this.opened.delete(`${nameOf(other)}/${quality}`)
        }
      }
    }
  }

  private credit(_chapter: MergedChapter, { offer, groups }: Place): string {
    const { hub } = this.options
    const name = hub.name(offer.sourceId)
    if (offer.sourceId === MANGADEX_SOURCE) return groups.length ? `Translated by ${groups.join(' & ')} · Read on MangaDex` : 'Read on MangaDex'
    const adapter = hub.get(offer.sourceId)?.adapter
    return adapter?.credit?.(offer.listing) ?? adapter?.attribution ?? `Read on ${name}`
  }

  // ─── Pages ────────────────────────────────────────────────────────────────

  private cacheName(offer: Offer, quality: ImageQuality, index: number): string {
    return `page/${nameOf(offer)}/${quality}/${index}`
  }

  private async page(offer: Offer, quality: ImageQuality, index: number, signal?: AbortSignal): Promise<ImageData> {
    const { cache } = this.options
    const name = this.cacheName(offer, quality, index)
    const known = await cache.get(name)
    if (known) return known
    signal?.throwIfAborted()
    return this.share(name, signal, async (stop) => {
      const image = await (await this.openAt(offer, quality)).page(index, stop)
      if (!sniffImage(image.bytes)) throw new AppError('unavailable', 'That page arrived damaged.')
      await cache.put(name, image)
      this.noteShape(offer, index, image)
      return image
    })
  }

  /** Several who want the same thing get it from one request, which goes on until nobody wants it any more. */
  private async share(name: string, signal: AbortSignal | undefined, work: (stop: AbortSignal) => Promise<ImageData>): Promise<ImageData> {
    let load = this.loads.get(name)
    if (!load) {
      const stop = new AbortController()
      const created: Load = { image: work(stop.signal), stop, waiting: 0 }
      const done = () => {
        if (this.loads.get(name) === created) this.loads.delete(name)
      }
      created.image.then(done, done)
      load = created
      this.loads.set(name, load)
    }
    const shared = load
    shared.waiting += 1
    if (!signal) return shared.image
    const { promise: left, reject } = Promise.withResolvers<never>()
    const leave = () => {
      reject(new AppError('cancelled', 'Cancelled.'))
      shared.waiting -= 1
      if (shared.waiting > 0) return
      if (this.loads.get(name) === shared) this.loads.delete(name)
      shared.stop.abort(new DOMException('Nobody wants it any more.', 'AbortError'))
    }
    signal.addEventListener('abort', leave, { once: true })
    try {
      return await Promise.race([shared.image, left])
    } finally {
      signal.removeEventListener('abort', leave)
    }
  }

  /** The next one to open the chapter can lay it out before its pictures arrive. */
  private noteShape({ sourceId, key }: Offer, index: number, { bytes }: ImageData): void {
    const size = imageSize(bytes)
    if (!size || index > 2000) return
    const name = `${sourceId}:${key}`
    const entry = this.shapes.get(name) ?? { sourceId, key, sizes: this.options.store.check(sourceId, key)?.sizes ?? [] }
    while (entry.sizes.length <= index) entry.sizes.push(null)
    entry.sizes[index] = [size.width, size.height]
    this.shapes.set(name, entry)
    this.timer ??= setTimeout(() => this.flush(), 2000)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const { sourceId, key, sizes } of this.shapes.values()) this.options.store.saveSizes(sourceId, key, sizes)
    this.shapes.clear()
  }

  // ─── Covers ───────────────────────────────────────────────────────────────

  /** The cover of a listed title. Whoever asks can only name the title, and not where its cover is. */
  async cover(ref: string, size: CoverSize, signal?: AbortSignal): Promise<ImageData> {
    const { store, hub, media } = this.options
    const place = readCoverRef(ref)
    const address = place && store.listing(place.sourceId, place.key)?.details.coverUrl
    const adapter = place && hub.get(place.sourceId)?.adapter
    if (!address || !adapter) throw new AppError('not-found', 'That title has no cover any more.')
    const image = await adapter.getImage(address, size, signal)
    if (!sniffImage(image.bytes)) throw new AppError('unavailable', 'The cover arrived damaged.')
    // MangaDex has them in every size already.
    if (size === 'full' || place.sourceId === MANGADEX_SOURCE) return image
    const { bytes, type } = await media.resize(image.bytes, WIDTHS[size])
    return { bytes, contentType: type }
  }
}
