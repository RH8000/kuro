/** Conversions between database rows and the domain types used by the rest of the app. */

import { coverUrl, LOCAL_SOURCE } from '@shared/ids'
import type {
  Availability,
  Chapter,
  ChapterAccess,
  ContentRating,
  Demographic,
  DownloadStatus,
  ExternalIds,
  LibraryItem,
  LibraryStatus,
  LocalizedTitle,
  MangaCard,
  MangaStatus,
  MetadataEdit,
  Tag
} from '@shared/types'

export interface MangaRow {
  id: string
  source_id: string
  source_key: string
  title: string
  alt_titles: string
  original_title: string | null
  title_keys: string
  description: string
  authors: string
  artists: string
  year: number | null
  status: MangaStatus
  demographic: Demographic | null
  content_rating: ContentRating
  original_language: string | null
  available_languages: string
  tags: string
  cover_url: string | null
  cover_rev: number
  custom_cover: string | null
  url: string | null
  external_ids: string
  rating: number | null
  follows: number | null
  latest_key: string | null
  volume_order: number
  long_strip: number
  local_path: string | null
  edits: string | null
  languages: string
  reader_settings: string | null
  custom_tags: string
  in_library: number
  library_status: LibraryStatus | null
  favourite: number
  personal_rating: number | null
  notes: string
  notify_updates: number
  added_at: number | null
  completed_at: number | null
  total_count: number
  read_count: number
  downloaded_count: number
  continue_chapter_id: string | null
  continue_label: string | null
  continue_progress: number
  continue_gap: number
  availability: Availability | null
  missing_count: number
  last_read_at: number | null
  last_chapter_at: number | null
  chapters_checked_at: number | null
  created_at: number
  updated_at: number
}

export interface ChapterRow {
  id: string
  manga_id: string
  source_key: string
  number: string | null
  volume: string | null
  title: string | null
  language: string
  groups: string
  page_count: number | null
  external_url: string | null
  access: ChapterAccess
  unavailable: number
  uploaded_at: number | null
  position: number
  added_at: number
  path: string | null
  inner_path: string | null
  format: string | null
  file_size: number | null
  fingerprint: string | null
  missing: number
  read: number
  read_at: number | null
  page: number
  page_offset: number
  bookmarked: number
  page_sizes: string | null
  download_status?: DownloadStatus | null
  bookmark_count?: number
}

export function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** The metadata people see: what the source said, with their own edits on top. */
export interface EffectiveMetadata {
  title: string
  originalTitle: string | null
  description: string
  authors: string[]
  artists: string[]
  year: number | null
  status: MangaStatus
  tags: Tag[]
  edited: boolean
}

export function effectiveMetadata(row: MangaRow): EffectiveMetadata {
  const edits = parseJson<MetadataEdit>(row.edits, {})
  return {
    title: edits.title ?? row.title,
    originalTitle: edits.originalTitle !== undefined ? edits.originalTitle : row.original_title,
    description: edits.description ?? row.description,
    authors: edits.authors ?? parseJson<string[]>(row.authors, []),
    artists: edits.artists ?? parseJson<string[]>(row.artists, []),
    year: edits.year !== undefined ? edits.year : row.year,
    status: edits.status ?? row.status,
    tags: edits.tags
      ? edits.tags.map((name) => ({ id: name, name, group: 'genre' as const }))
      : parseJson<Tag[]>(row.tags, []),
    edited: Object.keys(edits).length > 0
  }
}

export const coverOf = (row: Pick<MangaRow, 'id' | 'cover_url' | 'custom_cover' | 'cover_rev'>): string | null =>
  row.cover_url || row.custom_cover ? coverUrl(row.id, row.cover_rev) : null

export function toCard(row: MangaRow, meta = effectiveMetadata(row)): MangaCard {
  return {
    id: row.id,
    sourceId: row.source_id,
    title: meta.title,
    cover: coverOf(row),
    description: meta.description,
    authors: meta.authors,
    year: meta.year,
    status: meta.status,
    contentRating: row.content_rating,
    demographic: row.demographic,
    tags: meta.tags.map((tag) => tag.name),
    rating: row.rating,
    follows: row.follows,
    url: row.url,
    inLibrary: row.in_library === 1,
    favourite: row.favourite === 1,
    libraryStatus: row.library_status,
    availability: row.availability,
    totalCount: row.total_count,
    missingCount: row.missing_count,
    readCount: row.read_count,
    unreadCount: Math.max(0, row.total_count - row.read_count),
    continueChapterId: row.continue_chapter_id,
    continueLabel: row.continue_label,
    continueProgress: row.continue_progress,
    continueGap: row.continue_gap,
    lastReadAt: row.last_read_at,
    addedAt: row.added_at,
    lastChapterAt: row.last_chapter_at
  }
}

export function toLibraryItem(row: MangaRow, collectionIds: number[]): LibraryItem {
  const meta = effectiveMetadata(row)
  const titles = parseJson<LocalizedTitle[]>(row.alt_titles, []).map((entry) => entry.title)
  return {
    ...toCard(row, meta),
    // Long descriptions are only needed on the details page.
    description: '',
    searchText: [row.title, meta.originalTitle ?? '', ...titles].join(' ').toLowerCase(),
    customTags: parseJson<string[]>(row.custom_tags, []),
    personalRating: row.personal_rating,
    hasNotes: row.notes.trim().length > 0,
    languages: parseJson<string[]>(row.languages, []),
    downloadedCount: row.source_id === LOCAL_SOURCE ? row.total_count : row.downloaded_count,
    collectionIds
  }
}

export function toChapter(row: ChapterRow): Chapter {
  return {
    id: row.id,
    mangaId: row.manga_id,
    number: row.number,
    volume: row.volume,
    title: row.title,
    language: row.language,
    groups: parseJson<string[]>(row.groups, []),
    pageCount: row.page_count,
    externalUrl: row.external_url,
    access: row.access,
    uploadedAt: row.uploaded_at,
    position: row.position,
    read: row.read === 1,
    readAt: row.read_at,
    page: row.page,
    offset: row.page_offset,
    bookmarked: row.bookmarked === 1,
    pageBookmarks: row.bookmark_count ?? 0,
    download: row.download_status ?? null,
    isLocal: row.path !== null
  }
}

export function toExternalIds(text: string): ExternalIds {
  return parseJson<ExternalIds>(text, {})
}
