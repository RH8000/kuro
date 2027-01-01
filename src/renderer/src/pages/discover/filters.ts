import type { Demographic, DiscoverQuery, MangaStatus, SortOrder, Tag } from '@shared/types'

export type Query = Omit<DiscoverQuery, 'offset' | 'limit'>

export const EMPTY_QUERY: Query = {
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: true,
  sort: 'popular'
}

export const isFiltered = (query: Query): boolean =>
  query.includedTags.length > 0 ||
  query.excludedTags.length > 0 ||
  query.status.length > 0 ||
  query.demographics.length > 0 ||
  query.year !== null ||
  query.originalLanguages.length > 0 ||
  !!query.publisher ||
  query.sort !== 'popular'

export const SORTS: { value: SortOrder; label: string }[] = [
  { value: 'popular', label: 'Most followed' },
  { value: 'rating', label: 'Highest rated' },
  { value: 'latest', label: 'Latest chapters' },
  { value: 'newest', label: 'Newly added' },
  { value: 'year', label: 'Newest releases' },
  { value: 'title', label: 'Alphabetical' }
]

export const STATUSES: MangaStatus[] = ['ongoing', 'completed', 'hiatus', 'cancelled']
export const DEMOGRAPHICS: Demographic[] = ['shounen', 'shoujo', 'seinen', 'josei']

export const ORIGINS = [
  { value: 'ja', label: 'Japan' },
  { value: 'ko', label: 'Korea' },
  { value: 'zh', label: 'China' }
]

/** Genres within easy reach, in this order. Sources spell some of them differently. */
const FAVOURED = [
  'Romance',
  'Action',
  'Comedy',
  'Slice of Life',
  'Fantasy',
  'Supernatural',
  'Adventure',
  'Mystery',
  'Psychological',
  'School Life',
  'Sports',
  'Sci-Fi',
  'Science Fiction',
  'Drama',
  'Horror',
  'Isekai'
]

export function quickGenres(tags: Tag[]): Tag[] {
  const byName = new Map(tags.map((tag) => [tag.name.toLowerCase(), tag]))
  const found = FAVOURED.map((name) => byName.get(name.toLowerCase())).filter((tag): tag is Tag => tag !== undefined)
  return found.length ? found : tags.slice(0, 15)
}

/** "Sci-Fi" is what MangaDex calls it; spelling it out reads better. */
export const tagLabel = (tag: Tag): string => (tag.name === 'Sci-Fi' ? 'Science Fiction' : tag.name)

/** Wanted, then unwanted, then neither. */
export function cycleTag(query: Query, id: string): Query {
  const { includedTags, excludedTags } = query
  if (includedTags.includes(id)) {
    return { ...query, includedTags: includedTags.filter((entry) => entry !== id), excludedTags: [...excludedTags, id] }
  }
  if (excludedTags.includes(id)) return { ...query, excludedTags: excludedTags.filter((entry) => entry !== id) }
  return { ...query, includedTags: [...includedTags, id] }
}

/** Right-click goes straight to "not this one". */
export function excludeTag(query: Query, id: string): Query {
  const excluded = query.excludedTags.includes(id)
  return {
    ...query,
    includedTags: query.includedTags.filter((entry) => entry !== id),
    excludedTags: excluded ? query.excludedTags.filter((entry) => entry !== id) : [...query.excludedTags, id]
  }
}

export const toggled = <T>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value])
