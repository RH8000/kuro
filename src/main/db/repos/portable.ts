/** Human-readable exports, and merging them back in without losing anything already here. */

import { chapterLabel } from '@shared/chapters'
import { splitId } from '@shared/ids'
import type { ReaderSettings } from '@shared/settings'
import type {
  ArchiveFormat,
  ExternalIds,
  LibraryStatus,
  LocalizedTitle,
  MetadataEdit,
  SourceManga,
  Tag
} from '@shared/types'
import { effectiveMetadata, parseJson, type ChapterRow, type MangaRow } from '../rows'
import type { Sql } from '../sql'
import { settleAccess } from './chapters'
import type { MangaRepo } from './manga'

export interface ExportedChapter {
  id: string
  number: string | null
  volume: string | null
  title: string | null
  language: string
  groups: string[]
  pageCount: number | null
  externalUrl: string | null
  /** Missing in exports from before Kuro knew. */
  unavailable?: boolean
  uploadedAt: number | null
  read: boolean
  readAt: number | null
  page: number
  bookmarked: boolean
  bookmarkedPages: number[]
  file: { path: string; innerPath: string | null; format: ArchiveFormat; size: number; fingerprint: string } | null
}

export interface ExportedManga {
  id: string
  manga: Omit<SourceManga, 'sourceId' | 'key'>
  library: {
    status: LibraryStatus | null
    favourite: boolean
    rating: number | null
    notes: string
    customTags: string[]
    languages: string[]
    addedAt: number | null
    lastReadAt: number | null
    completedAt: number | null
    edits: MetadataEdit | null
    readerSettings: Partial<ReaderSettings> | null
    localPath: string | null
  }
  chapters: ExportedChapter[]
}

export interface LibraryExport {
  kind: 'kuro-library'
  version: 1
  exportedAt: number
  manga: ExportedManga[]
  collections: ExportedCollection[]
}

export interface ExportedCollection {
  name: string
  description: string
  color: string
  manga: { id: string; title: string; url: string | null }[]
}

export class PortableRepo {
  constructor(
    private readonly sql: Sql,
    private readonly manga: MangaRepo,
    private readonly now: () => number
  ) {}

  exportLibrary(): LibraryExport {
    const bookmarks = new Map<string, number[]>()
    for (const row of this.sql.all<{ chapter_id: string; page: number }>('SELECT chapter_id, page FROM page_bookmarks')) {
      bookmarks.set(row.chapter_id, [...(bookmarks.get(row.chapter_id) ?? []), row.page])
    }
    return {
      kind: 'kuro-library',
      version: 1,
      exportedAt: this.now(),
      manga: this.sql.all<MangaRow>('SELECT * FROM manga WHERE in_library = 1 ORDER BY title').map((row) => ({
        id: row.id,
        manga: {
          title: row.title,
          altTitles: parseJson<LocalizedTitle[]>(row.alt_titles, []),
          originalTitle: row.original_title,
          description: row.description,
          authors: parseJson<string[]>(row.authors, []),
          artists: parseJson<string[]>(row.artists, []),
          year: row.year,
          status: row.status,
          demographic: row.demographic,
          contentRating: row.content_rating,
          originalLanguage: row.original_language,
          availableLanguages: parseJson<string[]>(row.available_languages, []),
          tags: parseJson<Tag[]>(row.tags, []),
          coverUrl: row.cover_url,
          url: row.url,
          externalIds: parseJson<ExternalIds>(row.external_ids, {}),
          rating: row.rating,
          follows: row.follows,
          latestKey: row.latest_key,
          volumeOrder: row.volume_order === 1,
          longStrip: row.long_strip === 1
        },
        library: {
          status: row.library_status,
          favourite: row.favourite === 1,
          rating: row.personal_rating,
          notes: row.notes,
          customTags: parseJson<string[]>(row.custom_tags, []),
          languages: parseJson<string[]>(row.languages, []),
          addedAt: row.added_at,
          lastReadAt: row.last_read_at,
          completedAt: row.completed_at,
          edits: parseJson<MetadataEdit | null>(row.edits, null),
          readerSettings: parseJson<Partial<ReaderSettings> | null>(row.reader_settings, null),
          localPath: row.local_path
        },
        chapters: this.sql
          .all<ChapterRow>('SELECT * FROM chapters WHERE manga_id = ? ORDER BY position', row.id)
          .map((chapter) => ({
            id: chapter.id,
            number: chapter.number,
            volume: chapter.volume,
            title: chapter.title,
            language: chapter.language,
            groups: parseJson<string[]>(chapter.groups, []),
            pageCount: chapter.page_count,
            externalUrl: chapter.external_url,
            unavailable: chapter.unavailable === 1,
            uploadedAt: chapter.uploaded_at,
            read: chapter.read === 1,
            readAt: chapter.read_at,
            page: chapter.page,
            bookmarked: chapter.bookmarked === 1,
            bookmarkedPages: bookmarks.get(chapter.id) ?? [],
            file:
              chapter.path && chapter.format
                ? {
                    path: chapter.path,
                    innerPath: chapter.inner_path,
                    format: chapter.format as ArchiveFormat,
                    size: chapter.file_size ?? 0,
                    fingerprint: chapter.fingerprint ?? ''
                  }
                : null
          }))
      })),
      collections: this.exportCollections(null)
    }
  }

  exportCollections(id: number | null): ExportedCollection[] {
    return this.sql
      .all<{ id: number; name: string; description: string; color: string }>(
        'SELECT * FROM collections WHERE @id IS NULL OR id = @id ORDER BY position',
        { id }
      )
      .map((collection) => ({
        name: collection.name,
        description: collection.description,
        color: collection.color,
        manga: this.sql
          .all<MangaRow>(
            'SELECT m.* FROM collection_items i JOIN manga m ON m.id = i.manga_id WHERE i.collection_id = ? ORDER BY m.title',
            collection.id
          )
          .map((row) => ({ id: row.id, title: effectiveMetadata(row).title, url: row.url }))
      }))
  }

  exportHistory(): { manga: string; chapter: string; readAt: string; finished: boolean; page: number; url: string | null }[] {
    return this.sql
      .all<
        ChapterRow & { read_time: number; last_page: number; finished: number; manga_title: string; manga_url: string | null }
      >(
        `SELECT c.*, h.read_at AS read_time, h.page AS last_page, h.finished, m.url AS manga_url,
           COALESCE(json_extract(m.edits, '$.title'), m.title) AS manga_title
         FROM history h JOIN chapters c ON c.id = h.chapter_id JOIN manga m ON m.id = h.manga_id ORDER BY h.read_at DESC`
      )
      .map((row) => ({
        manga: row.manga_title,
        chapter: chapterLabel(row),
        readAt: new Date(row.read_time).toISOString(),
        finished: row.finished === 1,
        page: row.last_page + 1,
        url: row.manga_url
      }))
  }

  /** Merges an export. Reading progress is combined, never rolled back. */
  importLibrary(data: LibraryExport): { manga: number; chapters: number; collections: number } {
    return this.sql.transaction(() => {
      let chapterCount = 0
      const ids: string[] = []
      for (const entry of data.manga) {
        const { sourceId, key } = splitId(entry.id)
        if (!sourceId || !key) continue
        const known = this.manga.row(entry.id)
        if (!known) {
          this.manga.upsert({ ...entry.manga, sourceId, key }, entry.library.languages, entry.library.localPath)
        }
        const row = this.manga.row(entry.id)!
        const tags = new Set([...parseJson<string[]>(row.custom_tags, []), ...entry.library.customTags])
        this.sql.run(
          `UPDATE manga SET in_library = 1, library_status = COALESCE(library_status, @status),
             favourite = MAX(favourite, @favourite), personal_rating = COALESCE(personal_rating, @rating),
             notes = CASE WHEN notes = '' THEN @notes ELSE notes END, custom_tags = @customTags,
             added_at = COALESCE(added_at, @addedAt), completed_at = COALESCE(completed_at, @completedAt),
             last_read_at = MAX(COALESCE(last_read_at, 0), COALESCE(@lastReadAt, 0)),
             edits = COALESCE(edits, @edits), reader_settings = COALESCE(reader_settings, @readerSettings)
           WHERE id = @id`,
          {
            id: entry.id,
            status: entry.library.status,
            favourite: entry.library.favourite ? 1 : 0,
            rating: entry.library.rating,
            notes: entry.library.notes,
            customTags: JSON.stringify([...tags]),
            addedAt: entry.library.addedAt ?? this.now(),
            completedAt: entry.library.completedAt,
            lastReadAt: entry.library.lastReadAt,
            edits: entry.library.edits ? JSON.stringify(entry.library.edits) : null,
            readerSettings: entry.library.readerSettings ? JSON.stringify(entry.library.readerSettings) : null
          }
        )
        this.sql.run('UPDATE manga SET last_read_at = NULL WHERE id = ? AND last_read_at = 0', entry.id)
        for (const [position, chapter] of entry.chapters.entries()) {
          this.importChapter(entry.id, chapter, position)
          chapterCount += 1
        }
        settleAccess(this.sql, entry.id)
        ids.push(entry.id)
      }
      for (const collection of data.collections) this.importCollection(collection)
      this.manga.recount(ids)
      return { manga: ids.length, chapters: chapterCount, collections: data.collections.length }
    })
  }

  private importChapter(mangaId: string, chapter: ExportedChapter, position: number): void {
    this.sql.run(
      `INSERT INTO chapters (id, manga_id, source_key, number, volume, title, language, groups, page_count, external_url,
         uploaded_at, position, added_at, path, inner_path, format, file_size, fingerprint, read, read_at, page, bookmarked,
         unavailable)
       VALUES (@id, @mangaId, @key, @number, @volume, @title, @language, @groups, @pageCount, @externalUrl, @uploadedAt,
         @position, @addedAt, @path, @innerPath, @format, @size, @fingerprint, @read, @readAt, @page, @bookmarked,
         @unavailable)
       ON CONFLICT (id) DO UPDATE SET read = MAX(read, excluded.read), read_at = COALESCE(read_at, excluded.read_at),
         page = MAX(page, excluded.page), bookmarked = MAX(bookmarked, excluded.bookmarked)`,
      {
        id: chapter.id,
        mangaId,
        key: splitId(chapter.id).key,
        number: chapter.number,
        volume: chapter.volume,
        title: chapter.title,
        language: chapter.language,
        groups: JSON.stringify(chapter.groups),
        pageCount: chapter.pageCount,
        externalUrl: chapter.externalUrl,
        uploadedAt: chapter.uploadedAt,
        position,
        // Imported chapters are not news.
        addedAt: 0,
        path: chapter.file?.path ?? null,
        innerPath: chapter.file?.innerPath ?? null,
        format: chapter.file?.format ?? null,
        size: chapter.file?.size ?? null,
        fingerprint: chapter.file?.fingerprint ?? null,
        read: chapter.read ? 1 : 0,
        readAt: chapter.readAt,
        page: chapter.page,
        bookmarked: chapter.bookmarked ? 1 : 0,
        unavailable: chapter.unavailable ? 1 : 0
      }
    )
    for (const page of chapter.bookmarkedPages) {
      this.sql.run(
        'INSERT OR IGNORE INTO page_bookmarks (manga_id, chapter_id, page, created_at) VALUES (?, ?, ?, ?)',
        mangaId,
        chapter.id,
        page,
        this.now()
      )
    }
  }

  private importCollection(collection: ExportedCollection): void {
    this.sql.run(
      `INSERT OR IGNORE INTO collections (name, description, color, position, created_at)
       VALUES (?, ?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM collections), ?)`,
      collection.name,
      collection.description,
      collection.color,
      this.now()
    )
    const id = this.sql.value<number>('SELECT id FROM collections WHERE name = ?', collection.name)
    for (const manga of collection.manga) {
      this.sql.run(
        `INSERT OR IGNORE INTO collection_items (collection_id, manga_id, added_at)
         SELECT ?, id, ? FROM manga WHERE id = ?`,
        id,
        this.now(),
        manga.id
      )
    }
  }
}
