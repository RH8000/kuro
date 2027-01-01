/**
 * The catalogue that everyone on a server shares, as readers see it. Every question is answered from
 * what is known already. Sources are only asked about what nobody has looked at, or not for long.
 */

import { setTimeout as delay } from 'node:timers/promises'
import { Semaphore } from '@main/net/limiter'
import type { MangaPage, ProviderShelf, UrlMatch } from '@main/sources/types'
import { allowedRatings, checkTitle } from '@shared/content-filter'
import { AppError, isAbort } from '@shared/errors'
import { KURO_SOURCE, makeId } from '@shared/ids'
import type { ContentFilter, TitlePreference } from '@shared/settings'
import { chooseTitle, isFamous, originalTitleOf, plainTitle, wholeTitle } from '@shared/titles'
import type { ContentRating, Coverage, DiscoverQuery, HiddenTitles, SourceManga, Tag } from '@shared/types'
import type { TitleOffers } from '@shared/web-api'
import { log } from '@main/core/log'
import type { Health } from '../sources/health'
import type { Hub } from '../sources/hub'
import { hasLanguage, isSettled, type Intake } from './intake'
import type { Looker } from './looker'
import { isDense } from './match'
import type { MergedChapter } from './merge'
import { editionOf, placeRef, readPlaceRef } from './refs'
import { rankTitles } from './search'
import type { Edition, EditionQuery, Listing, Store } from './store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** A list that somebody looks at should not be older than this. */
const FRESH = 2 * HOUR
/** How long somebody may wait for a title nobody has looked at yet, and for news about one that is known. */
const PATIENCE = { unknown: 12_000, proof: 4000, news: 2500, screen: 8000 }
/** How long a search waits for the sources themselves, if nothing here bears the name. */
const SEARCH_PATIENCE = 2500
const SEARCH_AGE = HOUR
const MAX_FOUND = 400

/** What one reader wants to see. */
export interface Reader {
  languages: readonly string[]
  titles: TitlePreference
  filter: ContentFilter
  hideGore: boolean
  /** Translators whose chapters are left out, in small letters. */
  blockedGroups: readonly string[]
}

export interface CatalogueOptions {
  store: Store
  hub: Hub
  health: Health
  intake: Intake
  looker: Looker
  now?: () => number
}

/** Waits for some work, but not for longer than it is worth. Whatever isn't done by then goes on by itself. */
async function within(ms: number, work: Promise<unknown>[]): Promise<void> {
  if (work.length === 0) return
  const stop = new AbortController()
  await Promise.race([Promise.allSettled(work), delay(ms, undefined, { signal: stop.signal }).catch(() => undefined)])
  stop.abort()
}

export class Catalogue {
  private readonly now: () => number
  private readonly asked = new Map<string, { at: number; work: Promise<unknown> }>()
  /** Nobody gets to keep the sources busy with searches. */
  private readonly questions = new Semaphore(2)
  private waiting = 0

  constructor(private readonly options: CatalogueOptions) {
    this.now = options.now ?? Date.now
  }

  // ─── What readers get to see ──────────────────────────────────────────────

  /** The ratings somebody may see. Websites without any are only there because whoever runs Kuro has added them. */
  private ratings({ filter }: Pick<Reader, 'filter'>): ContentRating[] {
    return [...allowedRatings(filter), 'unknown']
  }

  private outs(): string[] {
    const { hub } = this.options
    return hub.all().filter(({ id }) => hub.isOut(id)).map(({ id }) => id)
  }

  /** The languages somebody would read a title in: their own, or else what there is. */
  private languagesOf({ details }: Edition, { languages }: Pick<Reader, 'languages'>): string[] {
    const own = languages.filter((language) => details.availableLanguages.includes(language))
    return own.length ? own : details.availableLanguages.slice(0, 1)
  }

  /** How much of some titles somebody can read at the moment. Null where nobody has looked yet. */
  coverage(editions: readonly Edition[], reader: Pick<Reader, 'languages'>): Map<string, Coverage | null> {
    const { store } = this.options
    const ids = editions.map(({ id }) => id)
    const rows = Map.groupBy(store.coverage(ids, []), (row) => row.editionId)
    const outs = this.outs()
    const providers = outs.length ? store.providers(ids) : null
    return new Map(
      editions.map((edition): [string, Coverage | null] => {
        if (edition.unchecked === '*') return [edition.id, null]
        const languages = this.languagesOf(edition, reader)
        const own = (rows.get(edition.id) ?? []).filter((row) => languages.includes(row.language))
        const isUp = (language: string) => !providers || (providers.get(`${edition.id}\n${language}`) ?? []).some((sourceId) => !outs.includes(sourceId))
        const readable = own.filter((row) => row.readable > 0).toSorted((a, b) => Number(isUp(b.language)) - Number(isUp(a.language)) || b.readable - a.readable)
        const [best] = readable
        if (best) return [edition.id, { state: isUp(best.language) ? best.state : 'down', readable: best.readable, missing: best.missing }]
        if (languages.some((language) => edition.unchecked.includes(`|${language}|`))) return [edition.id, null]
        return [edition.id, { state: 'metadata', readable: 0, missing: own.reduce((most, row) => Math.max(most, row.missing), 0) }]
      })
    )
  }

  /** Editions in the words of one reader. */
  present(editions: readonly Edition[], reader: Reader): SourceManga[] {
    const coverage = this.coverage(editions, reader)
    return editions.map(({ id, details, revision }) => ({
      ...details,
      sourceId: KURO_SOURCE,
      key: id,
      title: chooseTitle(details.altTitles, reader.titles, details.originalLanguage) || details.title,
      originalTitle: originalTitleOf(details.altTitles, details.originalLanguage) ?? details.originalTitle,
      latestKey: revision || null,
      coverage: coverage.get(id) ?? null
    }))
  }

  // ─── Searching ────────────────────────────────────────────────────────────

  private queryOf(query: DiscoverQuery, reader: Reader): Omit<EditionQuery, 'limit' | 'offset'> {
    return {
      included: query.includedTags,
      excluded: [...query.excludedTags, ...(reader.hideGore ? ['gore'] : [])],
      mode: query.tagMode,
      status: query.status,
      demographics: query.demographics,
      year: query.year,
      originals: query.originalLanguages,
      publisher: query.publisher,
      ratings: this.ratings(reader),
      ...(query.onlyReadable ? { readIn: reader.languages, out: this.outs() } : {})
    }
  }

  async search(query: DiscoverQuery, reader: Reader): Promise<MangaPage> {
    const { store } = this.options
    const text = wholeTitle(query.text ?? '')
    if (!text) {
      const wanted = this.queryOf(query, reader)
      const order = query.sort === 'relevance' ? 'popular' : query.sort
      // Newcomers to the index are among the most followed, so the list would have holes in it without them.
      const filters = { ...wanted, ...(query.onlyReadable ? { unknownToo: store.totals().checked < 200 } : {}) }
      return { items: this.present(store.find({ ...filters, order, limit: query.limit, offset: query.offset }), reader), total: store.count(filters) }
    }
    const found = await this.find(text, query, reader)
    return { items: this.present(found.slice(query.offset, query.offset + query.limit), reader), total: found.length }
  }

  /** Every title that fits a text, in the order somebody should see them. */
  private async find(text: string, query: DiscoverQuery, reader: Reader): Promise<Edition[]> {
    const look = () => this.named(text, query, reader)
    let found = look()
    // Somebody who knows what they are looking for should find it, even if nobody here has heard of it.
    const isKnown = found.some(({ fit }) => fit >= 3)
    const question = query.offset === 0 ? this.ask(text) : null
    if (question && !isKnown) {
      await within(SEARCH_PATIENCE, [question])
      found = look()
    }
    if (found.length === 0) return this.misspelt(text, query, reader)
    return found.map(({ title }) => title)
  }

  private named(text: string, query: DiscoverQuery, reader: Reader): { title: Edition; fit: number }[] {
    const { store } = this.options
    const ids = store.named(text, MAX_FOUND)
    if (ids.length === 0) return []
    // What is being looked at right now is worth showing, and the card says so.
    const filters = { ...this.queryOf(query, reader), ids, ...(query.onlyReadable ? { unknownToo: true } : {}) }
    if (query.sort !== 'relevance') return store.find({ ...filters, order: query.sort, limit: MAX_FOUND }).map((title) => ({ title, fit: 3 }))
    return rankTitles(store.find({ ...filters, limit: MAX_FOUND }), text, reader.languages)
  }

  private misspelt(text: string, query: DiscoverQuery, reader: Reader): Edition[] {
    const { store } = this.options
    const close = store.similar(text, 40)
    const found = new Map(store.find({ ...this.queryOf(query, reader), ids: close.map(({ id }) => id), ...(query.onlyReadable ? { unknownToo: true } : {}), limit: 40 }).map((edition) => [edition.id, edition]))
    const best = close[0]?.likeness ?? 0
    return close.filter(({ likeness }) => likeness >= best * 0.8).flatMap(({ id }) => found.get(id) ?? [])
  }

  /** Asks the sources whose titles aren't all known here. What they say goes into the catalogue, and not straight to anyone. */
  private ask(text: string): Promise<unknown> | null {
    const plain = plainTitle(text)
    if (plain.length < (isDense(plain) ? 2 : 3)) return null
    const known = this.asked.get(plain)
    if (known && this.now() - known.at < SEARCH_AGE) return known.work
    if (this.waiting >= 6) return null
    const { hub, health, store, intake } = this.options
    const sources = hub.all().filter(({ id, adapter }) => adapter.search && !health.isOut(id) && store.source(id)?.crawl.cut)
    if (sources.length === 0) return null
    const work = Promise.allSettled(
      sources.map(async ({ id, adapter }) => {
        this.waiting += 1
        try {
          const { items } = await this.questions.run(() => adapter.search!({ ...EVERYTHING, text, limit: 30 }))
          await intake.takeAll((await adapter.rate?.(items)) ?? items, adapter.type !== 'web')
        } catch (error) {
          if (!isAbort(error)) log.info('catalogue', `${id} could not be searched`)
          this.asked.delete(plain)
        } finally {
          this.waiting -= 1
        }
      })
    )
    this.asked.set(plain, { at: this.now(), work })
    while (this.asked.size > 500) this.asked.delete(this.asked.keys().next().value!)
    return work
  }

  /** What the content filter of a reader keeps out of a search. */
  hidden(query: DiscoverQuery, reader: Reader): HiddenTitles | null {
    const { store } = this.options
    const others = allowedRatings('teen').filter((rating) => !allowedRatings(reader.filter).includes(rating))
    if (others.length === 0) return null
    const filters = { ...this.queryOf(query, reader), ratings: others }
    const text = wholeTitle(query.text ?? '')
    if (!text) {
      const count = store.count(filters)
      const famous = query.publisher ? store.find({ ...filters, limit: 30 }).filter(({ details }) => details.altTitles.some(({ title }) => isFamous(title))) : []
      return count === 0 ? null : { count, titles: famous.slice(0, 3).map(({ details }) => details.title) }
    }
    const ids = store.named(text, MAX_FOUND)
    const found = ids.length ? rankTitles(store.find({ ...filters, ids, limit: MAX_FOUND }), text, reader.languages) : []
    // Only the ones someone most likely means are named, and not just anything that is rated for older readers.
    return found.length === 0 ? null : { count: found.length, titles: found.filter(({ fit }) => fit >= 3).slice(0, 3).map(({ title }) => title.details.title) }
  }

  tags(): Tag[] {
    return this.options.store.tags()
  }

  // ─── Lists ────────────────────────────────────────────────────────────────

  shelf(shelf: ProviderShelf, limit: number, reader: Reader): SourceManga[] {
    const { store } = this.options
    const base = { ratings: this.ratings(reader), excluded: reader.hideGore ? ['gore'] : [], readIn: reader.languages, out: this.outs(), limit }
    const queries: Record<ProviderShelf, EditionQuery> = {
      trending: { ...base, createdSince: this.now() - 60 * DAY, order: 'popular' },
      popularWeek: { ...base, updatedSince: this.now() - 7 * DAY, order: 'popular' },
      latest: { ...base, order: 'latest' },
      newReleases: { ...base, order: 'newest' },
      completed: { ...base, status: ['completed'], order: 'rating' }
    }
    const found = store.find(queries[shelf])
    // On a server that has only just started, these would be empty. What is still being looked at says so on its card.
    const { updatedSince: _, ...wider } = queries[shelf]
    const more = found.length < limit && shelf !== 'latest' ? store.find({ ...wider, unknownToo: true, limit: limit * 2 }).filter(({ id, unchecked }) => unchecked === '*' && !found.some((other) => other.id === id)) : []
    return this.present([...found, ...more].slice(0, limit), reader)
  }

  random(reader: Reader): SourceManga {
    const [edition] = this.options.store.find({ ratings: this.ratings(reader), excluded: reader.hideGore ? ['gore'] : [], readIn: reader.languages, out: this.outs(), order: 'random', limit: 1 })
    if (!edition) throw new AppError('not-found', 'There is nothing to choose from yet. Try again in a few minutes.')
    return this.present([edition], reader)[0]!
  }

  /** What is similar to a title, in the eyes of its sources or else going by its genres. */
  async related(id: string, limit: number, reader: Reader): Promise<SourceManga[]> {
    const { store, hub, health, intake } = this.options
    const edition = store.edition(id)
    if (!edition) return []
    const name = `related/${edition.id}`
    let known = store.list(name)
    if (!known || this.now() - known.fetchedAt > 14 * DAY) {
      const listing = store.listingsOf(edition.id).find(({ sourceId }) => hub.get(sourceId)?.adapter.related && !health.isOut(sourceId))
      if (listing) {
        try {
          const items = await hub.get(listing.sourceId)!.adapter.related!(listing.key, 40)
          const ids = store.sql.transaction(() => items.map((manga) => intake.take(manga, true)))
          store.saveList(name, ids.filter((other) => other !== null && other !== edition.id) as string[])
        } catch (error) {
          if (isAbort(error)) throw error
          log.info('catalogue', `nothing similar from ${listing.sourceId}`)
        }
        known = store.list(name)
      }
    }
    const ids = known?.items.length ? known.items : store.alike(edition.id, 60)
    const shown = new Map(
      store
        .find({ ids, ratings: this.ratings(reader), excluded: reader.hideGore ? ['gore'] : [], readIn: reader.languages, out: this.outs(), unknownToo: true, limit: 100 })
        .map((other) => [other.id, other])
    )
    return this.present(ids.flatMap((other) => shown.get(other) ?? []).slice(0, limit), reader)
  }

  // ─── One title ────────────────────────────────────────────────────────────

  /** The edition by its name here, or by its place at a source. */
  private async open(key: string): Promise<Edition> {
    const { store, hub, looker } = this.options
    const place = readPlaceRef(key)
    if (place) {
      let listing = store.listing(place.sourceId, place.key)
      if (!listing?.editionId) {
        const live = hub.get(place.sourceId)
        if (!live) throw new AppError('not-found', 'That source is not part of Kuro.')
        // Going there is the only way to tell why it may not be shown.
        const manga = await live.adapter.getManga(place.key)
        if (checkTitle(manga, 'teen') !== 'allowed') return { id: key, kind: 'original', details: manga, follows: 0, createdAt: 0, unchecked: '*', checkedAt: null, revision: '' }
        await within(PATIENCE.unknown, [looker.look(place.sourceId, manga.key)])
        listing = store.listing(place.sourceId, manga.key)
      }
      const edition = listing?.editionId ? store.edition(listing.editionId) : null
      if (edition) return edition
      throw new AppError('not-found', 'Kuro can’t show that title.')
    }
    const edition = store.edition(key)
    if (!edition) throw new AppError('not-found', 'This title isn’t in the catalogue any more, because none of its sources lists it.')
    return edition
  }

  async manga(key: string, reader: Reader): Promise<SourceManga> {
    const edition = await this.open(key)
    const [manga] = this.present([edition], reader)
    // Somebody may have it in their library under a name from before.
    return { ...manga!, key: readPlaceRef(key) ? edition.id : key }
  }

  /** The chapters of a title, after making sure that they are still what its sources have. */
  async chapters(id: string, languages: readonly string[], reader: Reader): Promise<MergedChapter[]> {
    const { store, intake } = this.options
    const edition = store.edition(id)
    if (!edition) throw new AppError('not-found', 'This title isn’t in the catalogue any more, because none of its sources lists it.')
    await this.freshen(edition, languages.length ? languages : reader.languages)
    const listings = store.listingsOf(edition.id).filter((listing) => listing.chapterHash !== null)
    if (listings.length === 0) throw this.unreachable(edition.id)
    const blocked = new Set(reader.blockedGroups)
    const chapters = intake
      .merge(edition.id, listings, edition.details.volumeOrder)
      .filter((chapter) => (languages.length === 0 || languages.includes(chapter.language)) && !chapter.groups.some((group) => blocked.has(group.toLowerCase())))
    // Whoever knows the title by an older name knows its chapters by that name as well.
    return edition.id === id ? chapters : chapters.map((chapter) => ({ ...chapter, key: id + chapter.key.slice(edition.id.length) }))
  }

  private unreachable(editionId: string): AppError {
    const { store, hub } = this.options
    const names = store.listingsOf(editionId).map(({ sourceId }) => hub.name(sourceId))
    return new AppError('unavailable', names.length ? `${names.join(' and ')} ${names.length > 1 ? 'don’t' : 'doesn’t'} answer at the moment. Kuro tries again by itself.` : 'None of its sources can be reached at the moment.')
  }

  /** Has a look at the sources of a title if nobody has for a while. */
  private async freshen(edition: Edition, languages: readonly string[]): Promise<void> {
    const { store, health, looker } = this.options
    const now = this.now()
    const listings = store.listingsOf(edition.id)
    const unknown: Promise<void>[] = []
    const stale: Promise<void>[] = []
    for (const listing of listings) {
      if (now - (listing.wantedAt ?? 0) > HOUR) store.patchListing(listing.sourceId, listing.key, { wantedAt: now })
      const isKnown = languages.every((language) => hasLanguage(listing, language)) && listing.chapterHash !== null
      if (!health.mayTry(listing.sourceId)) continue
      if (!isKnown) unknown.push(looker.look(listing.sourceId, listing.key, languages))
      else if (now - (listing.lookedAt ?? 0) > FRESH) stale.push(looker.look(listing.sourceId, listing.key, languages))
    }
    await within(PATIENCE.unknown, unknown)
    await within(PATIENCE.news, stale)
    const unproven = store.listingsOf(edition.id).filter((listing) => listing.chapterHash !== null && !isSettled(listing) && !health.isOut(listing.sourceId))
    await within(PATIENCE.proof, unproven.map((listing) => looker.prove(listing.sourceId, listing.key)))
  }

  /** What changes with the chapters of some titles, so that libraries only ask for what is new. */
  latest(ids: readonly string[]): Map<string, string | null> {
    const { store } = this.options
    const now = this.now()
    return new Map(
      ids.map((id): [string, string | null] => {
        const edition = store.edition(id)
        for (const listing of edition ? store.listingsOf(edition.id) : []) if (now - (listing.wantedAt ?? 0) > DAY) store.patchListing(listing.sourceId, listing.key, { wantedAt: now })
        return [id, edition?.revision || null]
      })
    )
  }

  // ─── Availability ─────────────────────────────────────────────────────────

  /** How much of some titles can be read. Those nobody has looked at yet are looked at now, as far as that is possible in time. */
  async availability(ids: readonly string[], reader: Reader): Promise<Map<string, Coverage | null>> {
    const { store, health } = this.options
    const names = new Map(ids.map((id) => [id, store.resolve(id)]))
    const read = () => this.coverage(store.editions([...new Set(names.values())]), reader)
    let known = read()
    const open = [...known].filter(([, coverage]) => coverage === null).map(([id]) => id)
    if (open.length) {
      const work = open.flatMap((id) => store.listingsOf(id).filter(({ sourceId }) => !health.isOut(sourceId)).map((listing) => this.settle(listing, reader.languages)))
      await within(PATIENCE.screen, work)
      known = read()
    }
    return new Map([...names].map(([id, name]) => [id, known.get(name) ?? null]))
  }

  private async settle(listing: Listing, languages: readonly string[]): Promise<void> {
    const { store, looker } = this.options
    const { sourceId, key } = listing
    if (listing.chapterHash === null || !languages.every((language) => hasLanguage(listing, language))) await looker.look(sourceId, key, languages)
    const next = store.listing(sourceId, key)
    if (next && next.chapterHash !== null && !isSettled(next)) await looker.prove(sourceId, key)
  }

  /** Editions whose every source is out, of the ones asked for. Libraries don't know by themselves. */
  down(ids: readonly string[], reader: Pick<Reader, 'languages'>): Set<string> {
    if (this.outs().length === 0) return new Set()
    const { store } = this.options
    const names = new Map(ids.map((id) => [id, store.resolve(id)]))
    const coverage = this.coverage(store.editions([...new Set(names.values())]), reader)
    return new Set([...names].filter(([, name]) => coverage.get(name)?.state === 'down').map(([id]) => id))
  }

  // ─── Addresses ────────────────────────────────────────────────────────────

  /** Recognises the address of a title or chapter on the website of a source. */
  matchUrl(url: URL): UrlMatch | null {
    let loose: UrlMatch | null = null
    for (const { id, adapter } of this.options.hub.all()) {
      const match = adapter.matchUrl(url)
      if (!match) continue
      const found = { ...match, key: placeRef(id, match.key) }
      if (!match.loose) return found
      loose ??= found
    }
    return loose
  }

  async titleOfChapter(ref: string): Promise<string> {
    const place = readPlaceRef(ref)
    // A chapter of Kuro's own says what it belongs to.
    if (!place) return editionOf(ref)
    const adapter = this.options.hub.get(place.sourceId)?.adapter
    if (!adapter?.mangaOfChapter) throw new AppError('invalid', 'Paste the address of the manga’s main page instead.')
    return placeRef(place.sourceId, await adapter.mangaOfChapter(place.key))
  }

  /** Everyone who has a part in a title. */
  sourcesOf(id: string): { id: string; name: string; url: string | null }[] {
    const { store, hub } = this.options
    const edition = store.edition(id)
    return edition ? store.listingsOf(edition.id).map(({ sourceId, details }) => ({ id: sourceId, name: hub.name(sourceId), url: details.url })) : []
  }

  /** Who has a title, and who has which of its chapters. */
  offers(id: string): TitleOffers {
    const { store, hub, intake } = this.options
    const edition = store.edition(id)
    if (!edition) return { sources: [], chapters: {} }
    const sources = this.sourcesOf(id).filter((source, index, all) => all.findIndex((other) => other.id === source.id) === index)
    const places = new Map(sources.map((source, index) => [source.id, index]))
    const listings = store.listingsOf(edition.id).filter((listing) => listing.chapterHash !== null)
    const chapters = intake.merge(edition.id, listings, edition.details.volumeOrder).flatMap(({ key, offers }): [string, number[]][] => {
      const own = offers.filter((offer) => !offer.gone).flatMap((offer) => places.get(offer.sourceId) ?? [])
      return own.length ? [[makeId(KURO_SOURCE, id + key.slice(edition.id.length)), [...new Set(own)]]] : []
    })
    return { sources: sources.map((source) => ({ ...source, isOut: hub.isOut(source.id) })), chapters: Object.fromEntries(chapters) }
  }
}

export const EVERYTHING: DiscoverQuery = {
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: false,
  sort: 'relevance',
  offset: 0,
  limit: 100
}
