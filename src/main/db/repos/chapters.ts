import { compareChapters, groupKey, numeric } from '@shared/chapters'
import { makeId } from '@shared/ids'
import { accessOf, closedChapters } from '@shared/publishers'
import type { PageSize } from '@shared/spreads'
import type { ArchiveFormat, Chapter, MangaStatus, ProgressUpdate, SourceChapter } from '@shared/types'
import { parseJson, toChapter, type ChapterRow } from '../rows'
import { IN_LIST, list, type Sql } from '../sql'

const SELECT = `SELECT c.*, d.status AS download_status,
    (SELECT COUNT(*) FROM page_bookmarks b WHERE b.chapter_id = c.id) AS bookmark_count
  FROM chapters c LEFT JOIN downloads d ON d.chapter_id = c.id`

export interface LocalChapterInput {
  key: string
  number: string | null
  volume: string | null
  title: string | null
  path: string
  innerPath: string | null
  format: ArchiveFormat
  pageCount: number
  size: number
  fingerprint: string
  modifiedAt: number
}

/** Where a chapter's pages live on disk, for chapters that are not streamed. */
export interface ChapterFile {
  path: string
  innerPath: string | null
  format: ArchiveFormat
}

export interface StoredChapter {
  chapter: Chapter
  key: string
  file: ChapterFile | null
  downloadDirectory: string | null
  downloadPages: number
  pageSizes: ([number, number] | null)[]
}

/** What a look at the source turned up. */
export interface ChapterNews {
  added: Chapter[]
  /** Chapters that were known already and have new pages. */
  grown: Chapter[]
}

/** Works out where every chapter of a series can be read, which for some depends on what else there is. */
export function settleAccess(sql: Sql, mangaId: string): void {
  const rows = sql.all<ChapterRow>(`SELECT * FROM chapters WHERE manga_id = ? AND (external_url IS NOT NULL OR unavailable = 1 OR access <> 'pages')`, mangaId)
  if (rows.length === 0) return
  const status = sql.value<MangaStatus>('SELECT status FROM manga WHERE id = ?', mangaId)
  const closed = closedChapters(rows.map(toChapter), status === 'completed' || status === 'cancelled')
  for (const row of rows) {
    const access = accessOf(row.external_url, closed.has(row.id), row.unavailable === 1)
    if (access !== row.access) sql.run('UPDATE chapters SET access = ? WHERE id = ?', access, row.id)
  }
}

export class ChaptersRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  /** Chapters in reading order. Passing languages hides the rest, except for local files. */
  list(mangaId: string, languages: string[] = [], volumeOrder = false): Chapter[] {
    return this.sql
      .all<ChapterRow>(`${SELECT} WHERE c.manga_id = ? AND c.missing = 0`, mangaId)
      .filter((row) => languages.length === 0 || row.path !== null || languages.includes(row.language))
      .map(toChapter)
      .sort((a, b) => compareChapters(a, b, volumeOrder))
  }

  get(id: string): StoredChapter | null {
    const row = this.sql.get<ChapterRow & { directory: string | null; pages_total: number | null }>(
      `SELECT c.*, d.status AS download_status, d.directory, d.pages_total,
         (SELECT COUNT(*) FROM page_bookmarks b WHERE b.chapter_id = c.id) AS bookmark_count
       FROM chapters c LEFT JOIN downloads d ON d.chapter_id = c.id WHERE c.id = ?`,
      id
    )
    if (!row) return null
    return {
      chapter: toChapter(row),
      key: row.source_key,
      file: row.path ? { path: row.path, innerPath: row.inner_path, format: row.format as ArchiveFormat } : null,
      downloadDirectory: row.download_status === 'completed' ? row.directory : null,
      downloadPages: row.pages_total ?? 0,
      pageSizes: parseJson<([number, number] | null)[]>(row.page_sizes, [])
    }
  }

  getMany(ids: string[]): Chapter[] {
    return this.sql.all<ChapterRow>(`${SELECT} WHERE c.id IN ${IN_LIST}`, list(ids)).map(toChapter)
  }

  /**
   * Brings stored chapters in line with a source for the given languages, or for all of them when
   * none are given. Reading progress is kept, and a chapter the source has removed survives if the
   * reader has any stake in it. Chapters named in `growing` are open again when they gain pages.
   */
  sync(mangaId: string, sourceId: string, languages: string[], incoming: SourceChapter[], growing: string[] = []): ChapterNews {
    const now = this.now()
    return this.sql.transaction(() => {
      const known = new Map(
        this.sql.all<ChapterRow>('SELECT * FROM chapters WHERE manga_id = ?', mangaId).map((row) => [row.id, row])
      )
      const added: string[] = []
      const grown: string[] = []
      const seen = new Set<string>()
      for (const [position, chapter] of incoming.entries()) {
        const id = makeId(sourceId, chapter.key)
        if (seen.has(id)) continue
        seen.add(id)
        const before = known.get(id)
        // A chapter whose pages have turned up is as good as a new one.
        const appeared = before?.unavailable === 1 && !chapter.unavailable
        if (!before || appeared) added.push(id)
        this.sql.run(
          `INSERT INTO chapters (id, manga_id, source_key, number, volume, title, language, groups, page_count,
             external_url, uploaded_at, position, added_at, unavailable)
           VALUES (@id, @mangaId, @key, @number, @volume, @title, @language, @groups, @pageCount, @externalUrl,
             @uploadedAt, @position, @now, @unavailable)
           ON CONFLICT (id) DO UPDATE SET number = excluded.number, volume = excluded.volume, title = excluded.title,
             language = excluded.language, groups = excluded.groups,
             page_count = COALESCE(excluded.page_count, page_count), external_url = excluded.external_url,
             uploaded_at = excluded.uploaded_at, position = excluded.position, missing = 0,
             added_at = CASE WHEN unavailable > excluded.unavailable THEN excluded.added_at ELSE added_at END,
             unavailable = excluded.unavailable`,
          {
            id,
            mangaId,
            key: chapter.key,
            number: chapter.number,
            volume: chapter.volume,
            title: chapter.title,
            language: chapter.language,
            groups: JSON.stringify(chapter.groups),
            pageCount: chapter.pageCount,
            externalUrl: chapter.externalUrl,
            uploadedAt: chapter.uploadedAt,
            position,
            now,
            unavailable: chapter.unavailable ? 1 : 0
          }
        )
        if (before?.page_count && (chapter.pageCount ?? 0) > before.page_count && growing.includes(chapter.key)) {
          grown.push(id)
          // Whoever had finished it continues at the first page they haven't seen.
          this.sql.run('UPDATE chapters SET read = 0, page = ?, page_offset = 0 WHERE id = ? AND read = 1', before.page_count, id)
        }
      }
      const inScope = (language: string) => languages.length === 0 || languages.includes(language)
      const gone = [...known.values()].filter((row) => !seen.has(row.id) && inScope(row.language))
      for (const row of gone) {
        const kept = this.sql.value<number>(
          `SELECT (SELECT COUNT(*) FROM downloads WHERE chapter_id = @id)
             + (SELECT COUNT(*) FROM page_bookmarks WHERE chapter_id = @id)
             + (SELECT COUNT(*) FROM history WHERE chapter_id = @id)`,
          { id: row.id }
        )
        if (kept || row.read || row.page > 0 || row.page_offset > 0 || row.bookmarked) continue
        this.sql.run('DELETE FROM chapters WHERE id = ?', row.id)
      }
      settleAccess(this.sql, mangaId)
      // New uploads of a chapter that was already read start out as read too.
      if (added.length && known.size) this.inheritReadState(mangaId, added)
      return { added: this.getMany(added), grown: this.getMany(grown) }
    })
  }

  private inheritReadState(mangaId: string, added: string[]): void {
    const rows = this.sql.all<ChapterRow>('SELECT * FROM chapters WHERE manga_id = ?', mangaId)
    const readKeys = new Set(
      rows.filter((row) => row.read === 1 && row.number !== null).map((row) => `${row.language}/${groupKey(row)}`)
    )
    for (const row of rows) {
      if (added.includes(row.id) && row.number !== null && readKeys.has(`${row.language}/${groupKey(row)}`)) {
        this.sql.run('UPDATE chapters SET read = 1 WHERE id = ?', row.id)
      }
    }
  }

  addLocal(mangaId: string, sourceId: string, chapters: LocalChapterInput[], language: string): string[] {
    const now = this.now()
    return this.sql.transaction(() =>
      chapters.map((chapter) => {
        const id = makeId(sourceId, chapter.key)
        this.sql.run(
          `INSERT INTO chapters (id, manga_id, source_key, number, volume, title, language, page_count, uploaded_at,
             position, added_at, path, inner_path, format, file_size, fingerprint)
           VALUES (@id, @mangaId, @key, @number, @volume, @title, @language, @pageCount, @modifiedAt,
             (SELECT COALESCE(MAX(position) + 1, 0) FROM chapters WHERE manga_id = @mangaId), @now, @path, @innerPath,
             @format, @size, @fingerprint)`,
          { ...chapter, id, mangaId, language, now }
        )
        return id
      })
    )
  }

  /** Chapters already known at a path, or with identical contents somewhere else. */
  findLocal(path: string, innerPath: string | null, fingerprint: string): { id: string; mangaId: string; path: string }[] {
    return this.sql
      .all<ChapterRow>(
        `SELECT * FROM chapters WHERE (path = @path COLLATE NOCASE AND inner_path IS @innerPath)
           OR (fingerprint = @fingerprint AND inner_path IS @innerPath)`,
        { path, innerPath, fingerprint }
      )
      .map((row) => ({ id: row.id, mangaId: row.manga_id, path: row.path! }))
  }

  localFiles(): { id: string; mangaId: string; path: string; missing: boolean }[] {
    return this.sql
      .all<ChapterRow>('SELECT * FROM chapters WHERE path IS NOT NULL')
      .map((row) => ({ id: row.id, mangaId: row.manga_id, path: row.path!, missing: row.missing === 1 }))
  }

  setMissing(ids: string[], missing: boolean): void {
    this.sql.run(`UPDATE chapters SET missing = ? WHERE id IN ${IN_LIST}`, missing ? 1 : 0, list(ids))
  }

  relocate(id: string, path: string): void {
    this.sql.run('UPDATE chapters SET path = ?, missing = 0 WHERE id = ?', path, id)
  }

  // ─── Reading state ────────────────────────────────────────────────────────

  setRead(ids: string[], read: boolean): string[] {
    const now = this.now()
    this.sql.run(
      `UPDATE chapters SET read = @read, page = 0, page_offset = 0,
         read_at = CASE WHEN @read = 1 THEN COALESCE(read_at, @now) ELSE NULL END
       WHERE id IN (SELECT value FROM json_each(@ids))`,
      { read: read ? 1 : 0, now, ids: list(ids) }
    )
    return this.mangaIdsOf(ids)
  }

  /** Marks everything up to and including a chapter as read. Returns how many changed. */
  setReadUpTo(mangaId: string, chapterId: string, volumeOrder: boolean): number {
    const target = this.sql.get<ChapterRow>('SELECT * FROM chapters WHERE id = ?', chapterId)
    if (!target) return 0
    const reference = toChapter(target)
    const ids = this.list(mangaId, [target.language], volumeOrder)
      .filter((chapter) => {
        if (chapter.read) return false
        if (groupKey(chapter, volumeOrder) === groupKey(reference, volumeOrder)) return true
        return compareChapters(chapter, reference, volumeOrder) < 0
      })
      .map((chapter) => chapter.id)
    this.setRead(ids, true)
    return ids.length
  }

  /** Marks every numbered chapter before `number` as read; used when importing a series midway. */
  setReadBelow(mangaId: string, number: string): number {
    const limit = numeric(number)
    if (limit === null) return 0
    const ids = this.sql
      .all<ChapterRow>('SELECT * FROM chapters WHERE manga_id = ? AND read = 0', mangaId)
      .filter((row) => {
        const value = numeric(row.number)
        return value !== null ? value < limit : row.volume === null && limit > 0
      })
      .map((row) => row.id)
    this.setRead(ids, true)
    return ids.length
  }

  setBookmarked(ids: string[], bookmarked: boolean): string[] {
    this.sql.run(`UPDATE chapters SET bookmarked = ? WHERE id IN ${IN_LIST}`, bookmarked ? 1 : 0, list(ids))
    return this.mangaIdsOf(ids)
  }

  /** Returns the series the chapter belongs to, or null when it no longer exists. */
  saveProgress(update: ProgressUpdate, recordHistory: boolean): string | null {
    const row = this.sql.get<ChapterRow>('SELECT * FROM chapters WHERE id = ?', update.chapterId)
    if (!row) return null
    const now = this.now()
    const read = row.read === 1 || update.finished
    this.sql.transaction(() => {
      this.sql.run(
        `UPDATE chapters SET page = ?, page_offset = ?, page_count = ?, read = ?, read_at = ? WHERE id = ?`,
        update.page,
        update.offset,
        update.pageCount || row.page_count,
        read ? 1 : 0,
        now,
        row.id
      )
      if (read) this.markOtherVersions(row, now)
      this.sql.run('UPDATE manga SET last_read_at = ? WHERE id = ?', now, row.manga_id)
      if (recordHistory) {
        this.sql.run(
          `INSERT INTO history (chapter_id, manga_id, read_at, page, finished) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (chapter_id) DO UPDATE SET read_at = excluded.read_at, page = excluded.page,
             finished = MAX(finished, excluded.finished)`,
          row.id,
          row.manga_id,
          now,
          update.page,
          read ? 1 : 0
        )
      }
    })
    return row.manga_id
  }

  /** Finishing one translation finishes the chapter, whoever translated it. */
  private markOtherVersions(row: ChapterRow, now: number): void {
    if (row.number === null) return
    this.sql.run(
      `UPDATE chapters SET read = 1, read_at = COALESCE(read_at, ?)
       WHERE manga_id = ? AND language = ? AND number = ? AND volume IS ? AND read = 0`,
      now,
      row.manga_id,
      row.language,
      row.number,
      row.volume
    )
  }

  setPageSizes(id: string, sizes: [index: number, width: number, height: number][]): void {
    const row = this.sql.get<ChapterRow>('SELECT * FROM chapters WHERE id = ?', id)
    if (!row) return
    const stored = parseJson<([number, number] | null)[]>(row.page_sizes, [])
    for (const [index, width, height] of sizes) {
      if (index < 0 || index > 5000) continue
      while (stored.length <= index) stored.push(null)
      stored[index] = [width, height]
    }
    this.sql.run('UPDATE chapters SET page_sizes = ? WHERE id = ?', JSON.stringify(stored), id)
  }

  /** What the pages of a series look like, as far as a few of its chapters have been opened. */
  pageShapes(mangaId: string): PageSize[] {
    return this.sql
      .all<{ page_sizes: string }>('SELECT page_sizes FROM chapters WHERE manga_id = ? AND page_sizes IS NOT NULL LIMIT 5', mangaId)
      .flatMap((row) => parseJson<([number, number] | null)[]>(row.page_sizes, []))
      .flatMap((size) => (size ? [{ width: size[0], height: size[1] }] : []))
  }

  setPageCount(id: string, count: number): void {
    this.sql.run('UPDATE chapters SET page_count = ? WHERE id = ?', count, id)
  }

  mangaIdsOf(chapterIds: string[]): string[] {
    return this.sql
      .all<{ manga_id: string }>(`SELECT DISTINCT manga_id FROM chapters WHERE id IN ${IN_LIST}`, list(chapterIds))
      .map((row) => row.manga_id)
  }
}
