/** Helpers for sources that offer a handful of series, all known in advance. */

import type { DiscoverQuery, SourceManga } from '@shared/types'
import type { MangaPage } from './types'

const plain = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll('&', ' and ')

/** Searches titles and creators. An empty search lists everything. */
export function searchCollection(series: SourceManga[], query: DiscoverQuery): MangaPage {
  const words = plain(query.text ?? '')
    .split(/\s+/)
    .filter(Boolean)
  const items = series.filter((manga) => {
    const text = plain([manga.title, manga.originalTitle ?? '', ...manga.altTitles.map((entry) => entry.title), ...manga.authors, ...manga.artists].join(' '))
    const names = new Set(manga.tags.map((tag) => tag.name))
    const known = query.includedTags.filter((tag) => names.has(tag)).length
    return (
      words.every((word) => text.includes(word)) &&
      (query.tagMode === 'OR' && query.includedTags.length > 0 ? known > 0 : known === query.includedTags.length) &&
      !query.excludedTags.some((tag) => names.has(tag)) &&
      (query.status.length === 0 || query.status.includes(manga.status))
    )
  })
  return { items: items.slice(query.offset, query.offset + query.limit), total: items.length }
}

const MINUTE = 60_000

/** A list that is worth remembering for a while, such as every page of a comic. */
export class Remembered<T> {
  private kept: { value: Promise<T>; at: number } | null = null

  constructor(
    private readonly load: () => Promise<T>,
    private readonly keepMs = 60 * MINUTE
  ) {}

  /** The list as it was fetched last. A failure is forgotten, so the next call tries again. */
  get(maxAge = this.keepMs): Promise<T> {
    if (this.kept && Date.now() - this.kept.at < maxAge) return this.kept.value
    const entry = { value: this.load(), at: Date.now() }
    this.kept = entry
    entry.value.catch(() => {
      if (this.kept === entry) this.kept = null
    })
    return entry.value
  }

  /** The list as it is now, for when someone asks what is new. */
  latest(): Promise<T> {
    return this.get(MINUTE)
  }
}
