/**
 * The rows on Home and Discover. Provider lists are cached so they survive a lost connection,
 * and recommendations are worked out on this computer from the library and reading history.
 */

import { isAbort, toAppError } from '@shared/errors'
import { bannerUrl, makeId } from '@shared/ids'
import type { DiscoverQuery, FeaturedManga, HiddenTitles, Shelf, ShelfId, SourceManga, Tag } from '@shared/types'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { TasteInput } from '../db/repos/manga'
import { MILLION_LANGUAGE } from '../sources/mangamillion'
import type { SourceRegistry } from '../sources/registry'
import type { ProviderShelf, SourceAdapter } from '../sources/types'
import { lifeOf, type Answers } from './answers'
import type { CatalogueService } from './catalogue'
import type { SettingsService } from './settings'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const SHELF_SIZE = 24

const SHELVES: Record<ShelfId, { title: string; ttl: number }> = {
  official: { title: 'Official And Free', ttl: 24 * HOUR },
  recommended: { title: 'Recommended For You', ttl: 6 * HOUR },
  becauseYouRead: { title: 'Because You Read', ttl: 12 * HOUR },
  trending: { title: 'Trending Manga', ttl: 6 * HOUR },
  popularWeek: { title: 'Popular This Week', ttl: 6 * HOUR },
  latest: { title: 'Recently Updated', ttl: 15 * MINUTE },
  newReleases: { title: 'New Releases', ttl: HOUR },
  completed: { title: 'Completed Series', ttl: 24 * HOUR }
}

const PROVIDER_SUBTITLES: Record<ProviderShelf, (source: string) => string> = {
  trending: (source) => `New on ${source} and already gathering readers`,
  popularWeek: (source) => `The most followed series on ${source} with updates in the last seven days`,
  latest: (source) => `Fresh chapters on ${source}`,
  newReleases: (source) => `Just added to ${source}`,
  completed: () => 'Finished stories, best rated first'
}

interface StoredShelf {
  subtitle: string
  sourceId: string
  items: SourceManga[]
  anchor?: { id: string; title: string }
  hidden?: HiddenTitles | null
}

const EVERYTHING: Omit<DiscoverQuery, 'sort' | 'limit'> = {
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: true,
  offset: 0
}

interface ShelfList {
  body: StoredShelf
  fetchedAt: number
  /** The source could not be reached, so this is an older list. */
  stale: boolean
}

export interface Taste {
  /** Tags the reader leans towards, strongest first, with weights between 0 and 1. */
  liked: { id: string; name: string; weight: number }[]
  disliked: string[]
  weights: Map<string, number>
}

/** Turns library state and reading time into a weight for each genre and theme. */
export function readTaste(inputs: TasteInput[], tags: Tag[], now = Date.now()): Taste {
  const byName = new Map(tags.filter((tag) => tag.group === 'genre' || tag.group === 'theme').map((tag) => [tag.name.toLowerCase(), tag]))
  const totals = new Map<string, number>()
  for (const input of inputs) {
    const weight = titleWeight(input, now)
    const known = input.tags.map((tag) => byName.get(tag.name.toLowerCase())).filter((tag): tag is Tag => tag !== undefined)
    for (const tag of known) totals.set(tag.id, (totals.get(tag.id) ?? 0) + weight / Math.sqrt(known.length))
  }
  const strongest = Math.max(0, ...totals.values())
  const names = new Map(tags.map((tag) => [tag.id, tag.name]))
  const liked = [...totals]
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, weight]) => ({ id, name: names.get(id)!, weight: weight / strongest }))
  return {
    liked,
    disliked: [...totals].filter(([, weight]) => weight < -1.5).map(([id]) => id),
    weights: new Map([...totals].map(([id, weight]) => [id, strongest ? weight / strongest : 0]))
  }
}

function titleWeight(input: TasteInput, now: number): number {
  const status = { completed: 1, reading: 0.5, plan_to_read: 0, on_hold: -0.25, dropped: -2.5 }
  const weight =
    (input.inLibrary ? 1 : 0) +
    (input.favourite ? 2 : 0) +
    (input.rating !== null ? (input.rating - 5.5) * 0.6 : 0) +
    Math.min(3, Math.log2(1 + input.ms / (10 * MINUTE))) +
    (input.status ? status[input.status] : 0)
  const recent = input.lastReadAt !== null && now - input.lastReadAt < 30 * 24 * HOUR
  return recent ? weight * 1.25 : weight
}

/** How well a title suits the reader, blending taste with how highly others rate it. */
export function scoreTitle(manga: SourceManga, taste: Taste): number {
  const relevant = manga.tags.filter((tag) => tag.group === 'genre' || tag.group === 'theme')
  const match = relevant.reduce((sum, tag) => sum + (taste.weights.get(tag.id) ?? 0), 0) / Math.sqrt(Math.max(1, relevant.length))
  return match + ((manga.rating ?? 7) - 7) * 0.35
}

export interface BannerProvider {
  /** Wide artwork by AniList id. */
  banners(ids: number[]): Promise<Map<number, string>>
}

export class DiscoveryService {
  private readonly running = new Map<string, Promise<unknown>>()

  constructor(
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly catalogue: CatalogueService,
    private readonly settings: SettingsService,
    private readonly banners: BannerProvider,
    private readonly answers: Answers = db.system
  ) {}

  async shelf(id: ShelfId, refresh: boolean): Promise<Shelf | null> {
    const adapter = this.sources.discovery()
    if (!adapter) return null
    const list = await this.list(id, adapter, refresh)
    return list && this.present(id, list)
  }

  private async fetch(id: ShelfId, adapter: SourceAdapter): Promise<StoredShelf | null> {
    if (id === 'official') return this.official(adapter)
    if (id === 'recommended') return this.recommend(adapter)
    if (id === 'becauseYouRead') return this.similar()
    return { subtitle: PROVIDER_SUBTITLES[id](adapter.name), sourceId: adapter.id, items: await adapter.shelf!(id, SHELF_SIZE) }
  }

  private cacheName(id: string): string {
    const { sources, general } = this.settings.current
    // Naming a favourite genre should show in the very next set of recommendations.
    const taste = id === 'recommended' ? this.settings.profile.favouriteGenres.toSorted().join('+') : ''
    return [
      'shelf',
      id,
      this.sources.discovery()?.id,
      sources.contentFilter,
      sources.hideGore ? 'nogore' : 'all',
      general.titlePreference,
      general.preferredLanguages.join('+'),
      ...(taste ? [taste] : [])
    ].join('/')
  }

  /** What belongs on a shelf, stored for as long as it stays fresh. The banner draws from the same lists. */
  private async list(id: ShelfId, adapter: SourceAdapter, refresh: boolean): Promise<ShelfList | null> {
    const name = this.cacheName(id)
    const stored = await this.answers.cached(name)
    const body = stored?.body as StoredShelf | null | undefined
    if (body && !refresh && Date.now() - stored!.fetchedAt < lifeOf(SHELVES[id].ttl, adapter)) return { body, fetchedAt: stored!.fetchedAt, stale: false }
    try {
      const fresh = await this.once(name, () => this.fetch(id, adapter))
      if (!fresh || fresh.items.length === 0) return null
      await this.answers.cache(name, fresh)
      return { body: fresh, fetchedAt: Date.now(), stale: false }
    } catch (error) {
      if (isAbort(error)) throw error
      if (body) return { body, fetchedAt: stored!.fetchedAt, stale: true }
      throw toAppError(error)
    }
  }

  private async present(id: ShelfId, { body, fetchedAt, stale }: ShelfList): Promise<Shelf> {
    const cards = await this.catalogue.toCards(body.items)
    const personal = id === 'recommended' || id === 'becauseYouRead'
    return {
      id,
      title: SHELVES[id].title,
      subtitle: body.subtitle,
      sourceId: body.sourceId,
      sourceName: this.sources.name(body.sourceId),
      // Suggestions the reader has added since then have done their job.
      items: personal ? cards.filter((card) => !card.inLibrary) : cards,
      anchor: body.anchor,
      hidden: body.hidden,
      stale,
      fetchedAt
    }
  }

  /** Two rows asking for the same list at once share one request. */
  private once<T>(name: string, work: () => Promise<T>): Promise<T> {
    const running = this.running.get(name) as Promise<T> | undefined
    if (running) return running
    const task = work().finally(() => this.running.delete(name))
    this.running.set(name, task)
    return task
  }

  /** Famous series whose publisher gives many chapters away. */
  private async official(adapter: SourceAdapter): Promise<StoredShelf | null> {
    if (!adapter.capabilities.includes('official') || !this.catalogue.languagesFor(adapter.id).includes(MILLION_LANGUAGE)) return null
    const query: DiscoverQuery = { ...EVERYTHING, publisher: 'mangamillion', sort: 'popular', limit: SHELF_SIZE }
    const { items } = await adapter.search!(query)
    const hidden = await adapter.hidden?.(query).catch((error: unknown) => {
      if (isAbort(error)) throw error
      log.warn('discovery', 'could not count what the content filter hides', error)
      return null
    })
    const place = adapter.type === 'kuro' ? 'on its own website' : 'on its own website inside Kuro'
    return { subtitle: `Famous series their publisher gives chapters of away, read ${place}`, sourceId: adapter.id, items, hidden }
  }

  // ─── Recommendations ──────────────────────────────────────────────────────

  private async recommend(adapter: SourceAdapter): Promise<StoredShelf | null> {
    const inputs = await this.db.manga.tasteInputs()
    const favourites = this.settings.profile.favouriteGenres
    if (inputs.length === 0 && favourites.length === 0) return null
    const tags = await this.catalogue.tags(adapter.id)
    const taste = readTaste(
      [
        ...inputs,
        // Genres named in the profile count like a favourite series each.
        ...favourites.map(
          (name): TasteInput => ({
            id: `genre:${name}`,
            title: name,
            sourceId: adapter.id,
            key: name,
            tags: [{ id: name, name }],
            inLibrary: true,
            favourite: true,
            rating: null,
            status: null,
            ms: 0,
            lastReadAt: null
          })
        )
      ],
      tags
    )
    if (taste.liked.length === 0) return null
    const [first, second, third] = taste.liked
    const ask = (included: string[], mode: 'AND' | 'OR', sort: 'rating' | 'popular') =>
      adapter
        .search!({
          ...EVERYTHING,
          includedTags: included,
          excludedTags: taste.disliked.slice(0, 5),
          tagMode: mode,
          sort,
          limit: 40
        })
        .then(({ items }) => adapter.rate?.(items) ?? items)

    const queries = [ask(taste.liked.slice(0, 3).map((tag) => tag.id), 'OR', 'popular')]
    if (second) queries.push(ask([first!.id, second.id], 'AND', 'rating'))
    if (third) queries.push(ask([first!.id, third.id], 'AND', 'popular'))
    const known = new Set(inputs.map((input) => input.id))
    const candidates = new Map<string, SourceManga>()
    for (const list of await Promise.all(queries)) {
      for (const item of list) {
        const id = makeId(item.sourceId, item.key)
        if (!known.has(id)) candidates.set(id, item)
      }
    }
    const items = [...candidates.values()]
      .map((item) => ({ item, score: scoreTitle(item, taste) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, SHELF_SIZE)
      .map((entry) => entry.item)
    return {
      subtitle: `Because you like ${sentence(taste.liked.slice(0, 3).map((tag) => tag.name))}`,
      sourceId: adapter.id,
      items
    }
  }

  private async similar(): Promise<StoredShelf | null> {
    const recent = (await this.db.manga.tasteInputs())
      .filter((input) => input.lastReadAt !== null && input.status !== 'dropped' && this.sources.find(input.sourceId)?.related)
      .sort((a, b) => b.lastReadAt! - a.lastReadAt!)
      .slice(0, 3)
    for (const anchor of recent) {
      const items = await this.sources.get(anchor.sourceId).related!(anchor.key, SHELF_SIZE)
      if (items.length < 4) continue
      return {
        subtitle: `Similar to ${anchor.title}`,
        sourceId: anchor.sourceId,
        items,
        anchor: { id: anchor.id, title: anchor.title }
      }
    }
    return null
  }

  // ─── Banner ───────────────────────────────────────────────────────────────

  async featured(refresh: boolean): Promise<FeaturedManga[]> {
    const adapter = this.sources.discovery()
    if (!adapter) return []
    const name = this.cacheName('featured')
    const stored = await this.answers.cached(name)
    type Body = { manga: SourceManga; banner: string | null }[]
    let body = stored?.body as Body | undefined
    if (!body?.length || refresh || Date.now() - stored!.fetchedAt > lifeOf(6 * HOUR, adapter)) {
      try {
        body = await this.once(name, () => this.pickFeatured(adapter, refresh))
        if (body.length) await this.answers.cache(name, body)
      } catch (error) {
        if (!body?.length) throw toAppError(error)
        log.warn('discovery', 'showing the previous banner', error)
      }
    }
    if (!body?.length) return []
    const showBanners = this.settings.current.sources.bannerArtwork
    const cards = await this.catalogue.toCards(body.map((entry) => entry.manga))
    return cards.map((card, index) => {
      const { banner } = body[index]!
      return { ...card, banner: banner && showBanners ? bannerUrl(banner) : null }
    })
  }

  private async pickFeatured(adapter: SourceAdapter, refresh: boolean): Promise<{ manga: SourceManga; banner: string | null }[]> {
    const suitable = (manga: SourceManga) => manga.coverUrl !== null && manga.description.length > 80
    const [everyone, reader] = await Promise.all([
      this.list('popularWeek', adapter, refresh),
      this.list('recommended', adapter, refresh).catch(() => null)
    ])
    const popular = everyone?.body.items.filter(suitable) ?? []
    const personal = reader?.body.items.filter(suitable) ?? []
    // A different selection each day, drawn from the best of the list.
    const day = Math.floor(Date.now() / (24 * HOUR))
    const rotated = popular.slice(0, 12).map((manga, index) => ({ manga, order: (index * 7 + day * 5) % 12 }))
    const chosen = rotated.sort((a, b) => a.order - b.order).map((entry) => entry.manga).slice(0, 5)

    let banners = new Map<number, string>()
    if (this.settings.current.sources.bannerArtwork) {
      // Only the public chart is looked up, so AniList learns nothing about this library.
      const ids = chosen.map((manga) => manga.externalIds.anilist).filter((id): id is number => id !== undefined)
      if (ids.length) {
        banners = await this.banners.banners(ids).catch((error: unknown) => {
          log.warn('discovery', 'banner artwork unavailable', error)
          return new Map<number, string>()
        })
      }
    }
    const picks = chosen.map((manga) => ({ manga, banner: banners.get(manga.externalIds.anilist ?? -1) ?? null }))
    const shown = new Set(picks.map((pick) => pick.manga.key))
    for (const [index, manga] of personal.filter((item) => !shown.has(item.key)).slice(0, 2).entries()) {
      picks.splice(1 + index * 2, 0, { manga, banner: null })
    }
    return picks
  }
}

function sentence(names: string[]): string {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
