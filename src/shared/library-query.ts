/** Searching, filtering and sorting for the library. Runs in the interface for instant results. */

import type { LibrarySort } from './settings'
import { plainTitle, wholeTitle } from './titles'
import type { LibraryItem, LibraryStatus, MangaCard, MangaStatus } from './types'

export type LibraryCategory = 'all' | LibraryStatus | 'favourites' | 'downloaded' | 'uncategorised'

export interface LibraryFilters {
  category: LibraryCategory
  collectionId: number | null
  text: string
  includeTags: string[]
  excludeTags: string[]
  customTags: string[]
  statuses: MangaStatus[]
  sources: string[]
  languages: string[]
  unreadOnly: boolean
}

export const EMPTY_FILTERS: LibraryFilters = {
  category: 'all',
  collectionId: null,
  text: '',
  includeTags: [],
  excludeTags: [],
  customTags: [],
  statuses: [],
  sources: [],
  languages: [],
  unreadOnly: false
}

/** Someone has begun to read it. How far into a chapter is not always known: on its publisher's website, only the website can tell. */
export const hasStarted = ({ readCount, continueProgress, lastReadAt }: Pick<MangaCard, 'readCount' | 'continueProgress' | 'lastReadAt'>): boolean =>
  readCount > 0 || continueProgress > 0 || lastReadAt !== null

export const CATEGORIES: { id: LibraryCategory; label: string }[] = [
  { id: 'all', label: 'All Manga' },
  { id: 'reading', label: 'Reading' },
  { id: 'plan_to_read', label: 'Plan to Read' },
  { id: 'completed', label: 'Completed' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'dropped', label: 'Dropped' },
  { id: 'favourites', label: 'Favourites' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'uncategorised', label: 'Uncategorised' }
]

export const STATUS_LABELS: Record<LibraryStatus, string> = {
  reading: 'Reading',
  plan_to_read: 'Plan to Read',
  completed: 'Completed',
  on_hold: 'On Hold',
  dropped: 'Dropped'
}

export const PUBLICATION_LABELS: Record<MangaStatus, string> = {
  ongoing: 'Ongoing',
  completed: 'Completed',
  hiatus: 'On hiatus',
  cancelled: 'Cancelled',
  unknown: 'Unknown'
}

export const SORT_LABELS: Record<LibrarySort, string> = {
  title: 'Alphabetical',
  added: 'Recently added',
  read: 'Recently read',
  updated: 'Recently updated',
  rating: 'Highest rated',
  unread: 'Most unread',
  year: 'Publication year',
  progress: 'Reading progress',
  random: 'Random'
}

/** The direction that feels natural when a sort is first chosen. */
export const defaultDescending = (sort: LibrarySort): boolean => sort !== 'title'

export function inCategory(item: LibraryItem, category: LibraryCategory): boolean {
  switch (category) {
    case 'all':
      return true
    case 'favourites':
      return item.favourite
    case 'downloaded':
      return item.downloadedCount > 0
    case 'uncategorised':
      return item.libraryStatus === null
    default:
      return item.libraryStatus === category
  }
}

export function filterLibrary(items: readonly LibraryItem[], filters: LibraryFilters): LibraryItem[] {
  const words = wholeTitle(filters.text).toLowerCase().split(/\s+/).filter(Boolean)
  // Whoever leaves out the spaces means a title. Shorter than this, it could be part of anything.
  const plain = plainTitle(filters.text)
  const asOneWord = plain.length > 4 ? plain : null
  const lower = (values: string[]) => new Set(values.map((value) => value.toLowerCase()))
  const [include, exclude, custom] = [lower(filters.includeTags), lower(filters.excludeTags), lower(filters.customTags)]

  return items.filter((item) => {
    if (!inCategory(item, filters.category)) return false
    if (filters.collectionId !== null && !item.collectionIds.includes(filters.collectionId)) return false
    if (filters.unreadOnly && item.unreadCount === 0) return false
    if (filters.statuses.length && !filters.statuses.includes(item.status)) return false
    if (filters.sources.length && !filters.sources.includes(item.sourceId)) return false
    if (filters.languages.length && !item.languages.some((language) => filters.languages.includes(language))) return false
    if (include.size || exclude.size) {
      const tags = lower(item.tags)
      for (const tag of include) if (!tags.has(tag)) return false
      for (const tag of exclude) if (tags.has(tag)) return false
    }
    if (custom.size) {
      const tags = lower(item.customTags)
      for (const tag of custom) if (!tags.has(tag)) return false
    }
    if (words.length) {
      const haystack = `${item.title.toLowerCase()} ${item.searchText} ${item.authors.join(' ').toLowerCase()} ${item.customTags.join(' ').toLowerCase()}`
      if (!words.every((word) => haystack.includes(word)) && !(asOneWord && plainTitle(`${item.title} ${item.searchText}`).includes(asOneWord))) return false
    }
    return true
  })
}

const titles = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const byTitle = (a: LibraryItem, b: LibraryItem) => titles.compare(sortTitle(a), sortTitle(b))
const sortTitle = (item: LibraryItem) => item.title.replace(/^(?:the|a|an)\s+/i, '')

export function sortLibrary(items: readonly LibraryItem[], sort: LibrarySort, descending: boolean, seed = 1): LibraryItem[] {
  if (sort === 'random') {
    const rank = new Map(items.map((item) => [item.id, hash(`${seed}:${item.id}`)]))
    return [...items].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  }
  const direction = descending ? -1 : 1
  if (sort === 'title') return [...items].sort((a, b) => byTitle(a, b) * direction)

  const value = (item: LibraryItem): number | null => {
    switch (sort) {
      case 'added':
        return item.addedAt
      case 'read':
        return item.lastReadAt
      case 'updated':
        return item.lastChapterAt
      case 'rating':
        return item.personalRating
      case 'unread':
        return item.unreadCount
      case 'year':
        return item.year
      case 'progress':
        return item.totalCount ? item.readCount / item.totalCount : null
    }
  }
  // Entries with nothing to compare always go last, whichever way the list runs.
  return [...items].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x === null || y === null) return x === y ? byTitle(a, b) : x === null ? 1 : -1
    return (x - y) * direction || byTitle(a, b)
  })
}

function hash(text: string): number {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619)
  return (value ^ (value >>> 15)) >>> 0
}
