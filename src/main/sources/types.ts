/**
 * What a manga provider has to implement. Adding a provider means writing one class that
 * satisfies `SourceAdapter` and listing it in registry.ts; nothing else in the app changes.
 */

import type { ImageQuality, Settings } from '@shared/settings'
import type { Capability, DiscoverQuery, HiddenTitles, SourceChapter, SourceManga, SourceType, Tag } from '@shared/types'
import type { FetchLike } from '../net/http'

export interface SourceContext {
  fetch: FetchLike
  settings: () => Settings
  /** Says how many pages of a chapter were found so far, where that takes a while. */
  finding?: (chapterId: string, pages: number) => void
}

export interface ImageData {
  bytes: Uint8Array<ArrayBuffer>
  contentType: string
}

/** A chapter that is ready to hand out its pages. */
export interface OpenChapter {
  pageCount: number
  page(index: number, signal?: AbortSignal): Promise<ImageData>
  /** Tells its pages from those of another place the same chapter can come from. */
  version?: string
  /** Who to thank for them, where that depends on the place. */
  credit?: string
  /** What is known of their shapes already. */
  sizes?: ([width: number, height: number] | null)[]
  /** Some pages couldn't be shown, so the next look at them has to start from scratch. */
  forget?(indexes: number[]): Promise<void>
}

export interface UrlMatch {
  kind: 'manga' | 'chapter'
  key: string
  /** The address belongs to the website, but another source may know it better. */
  loose?: boolean
}

export interface MangaPage {
  items: SourceManga[]
  total: number
}

export type ProviderShelf = 'trending' | 'popularWeek' | 'latest' | 'newReleases' | 'completed'

export interface SourceAdapter {
  readonly id: string
  readonly type: SourceType
  readonly name: string
  readonly description: string
  readonly homepage: string | null
  /** Credit line required by the provider's terms. */
  readonly attribution: string | null
  readonly capabilities: Capability[]
  readonly languages: string[]
  /** Remembers the pages it hands out by itself. */
  readonly keepsPages?: boolean
  /** How long its lists of chapters stay good, in milliseconds, if that isn't the usual time. */
  readonly staleAfter?: number

  /** Throws when the provider cannot be used right now. */
  check(signal?: AbortSignal): Promise<void>
  /** Recognises addresses on the provider's website. */
  matchUrl(url: URL): UrlMatch | null
  getManga(key: string, signal?: AbortSignal): Promise<SourceManga>
  /** Without any languages, the chapters in all of them. */
  getChapters(key: string, languages: string[], signal?: AbortSignal): Promise<SourceChapter[]>
  openChapter(key: string, quality: ImageQuality): Promise<OpenChapter>
  /** Artwork for a cover address this adapter produced earlier. */
  getImage(url: string, size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData>
  /** Guards the image route: only addresses belonging to the provider are ever fetched. */
  ownsImage(url: string): boolean

  /** Credit line for one series, where the source brings together works by different people. */
  credit?(key: string): string | null
  /** Whether a chapter still gains pages, for comics that are published page by page. */
  grows?(chapterKey: string): boolean
  /** Finds the series a chapter link belongs to. */
  mangaOfChapter?(chapterKey: string, signal?: AbortSignal): Promise<string>
  /** Results may come without ratings, because the cards don't show them and asking for them takes long. */
  search?(query: DiscoverQuery, signal?: AbortSignal): Promise<MangaPage>
  /** Adds what readers think of some series, if that isn't there yet. */
  rate?(items: SourceManga[], signal?: AbortSignal): Promise<SourceManga[]>
  /** What the content filter keeps out of that search, or null if it keeps nothing out. */
  hidden?(query: DiscoverQuery, signal?: AbortSignal): Promise<HiddenTitles | null>
  shelf?(shelf: ProviderShelf, limit: number, signal?: AbortSignal): Promise<SourceManga[]>
  random?(signal?: AbortSignal): Promise<SourceManga>
  tags?(signal?: AbortSignal): Promise<Tag[]>
  related?(key: string, limit: number, signal?: AbortSignal): Promise<SourceManga[]>
  /** Cheap change markers for many series at once, so update checks only fetch what moved. */
  latestKeys?(keys: string[], signal?: AbortSignal): Promise<Map<string, string | null>>
}
