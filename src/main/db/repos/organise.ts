import { chapterLabel } from '@shared/chapters'
import type { Collection, DownloadItem, DownloadStatus } from '@shared/types'
import { coverOf, effectiveMetadata, type MangaRow } from '../rows'
import { IN_LIST, list, type Sql } from '../sql'

export class CollectionsRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  list(): Collection[] {
    const rows = this.sql.all<{
      id: number
      name: string
      description: string
      color: string
      position: number
      created_at: number
    }>('SELECT * FROM collections ORDER BY position, name')
    return rows.map((row) => {
      const members = this.sql.all<MangaRow>(
        `SELECT m.* FROM collection_items i JOIN manga m ON m.id = i.manga_id
         WHERE i.collection_id = ? ORDER BY COALESCE(m.last_read_at, i.added_at) DESC`,
        row.id
      )
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        color: row.color,
        position: row.position,
        createdAt: row.created_at,
        count: members.length,
        covers: members
          .map(coverOf)
          .filter((cover): cover is string => cover !== null)
          .slice(0, 4)
      }
    })
  }

  create(name: string, description: string, color: string): Collection {
    if (this.sql.get('SELECT 1 FROM collections WHERE name = ?', name)) {
      throw new Error(`You already have a collection called “${name}”.`)
    }
    const id = Number(
      this.sql.run(
        `INSERT INTO collections (name, description, color, position, created_at)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM collections), ?)`,
        name,
        description,
        color,
        this.now()
      ).lastInsertRowid
    )
    return this.list().find((collection) => collection.id === id)!
  }

  update(id: number, name: string, description: string, color: string): void {
    if (this.sql.get('SELECT 1 FROM collections WHERE name = ? AND id <> ?', name, id)) {
      throw new Error(`You already have a collection called “${name}”.`)
    }
    this.sql.run('UPDATE collections SET name = ?, description = ?, color = ? WHERE id = ?', name, description, color, id)
  }

  delete(id: number): void {
    this.sql.run('DELETE FROM collections WHERE id = ?', id)
  }

  reorder(ids: number[]): void {
    this.sql.transaction(() => {
      for (const [position, id] of ids.entries()) {
        this.sql.run('UPDATE collections SET position = ? WHERE id = ?', position, id)
      }
    })
  }

  setMembers(id: number, add: string[], remove: string[]): void {
    const now = this.now()
    this.sql.transaction(() => {
      this.sql.run(
        `INSERT OR IGNORE INTO collection_items (collection_id, manga_id, added_at)
         SELECT ?, value, ? FROM json_each(?) WHERE value IN (SELECT id FROM manga)`,
        id,
        now,
        list(add)
      )
      // Anything in a collection belongs in the library as well.
      this.sql.run(
        `UPDATE manga SET in_library = 1, added_at = COALESCE(added_at, ?) WHERE id IN ${IN_LIST} AND in_library = 0`,
        now,
        list(add)
      )
      this.sql.run(`DELETE FROM collection_items WHERE collection_id = ? AND manga_id IN ${IN_LIST}`, id, list(remove))
    })
  }

  members(id: number): string[] {
    return this.sql
      .all<{ manga_id: string }>('SELECT manga_id FROM collection_items WHERE collection_id = ?', id)
      .map((row) => row.manga_id)
  }
}

interface DownloadRow {
  chapter_id: string
  manga_id: string
  status: DownloadStatus
  pages_done: number
  pages_total: number
  bytes: number
  directory: string | null
  error: string | null
  added_at: number
  finished_at: number | null
}

export interface DownloadJob {
  chapterId: string
  mangaId: string
  mangaTitle: string
  sourceId: string
  sourceKey: string
  label: string
  volume: string | null
  number: string | null
  groups: string[]
}

export class DownloadsRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  list(): DownloadItem[] {
    return this.sql
      .all<DownloadRow & { number: string | null; volume: string | null; chapter_title: string | null }>(
        `SELECT d.*, c.number, c.volume, c.title AS chapter_title FROM downloads d JOIN chapters c ON c.id = d.chapter_id
         ORDER BY CASE d.status WHEN 'downloading' THEN 0 WHEN 'queued' THEN 1 WHEN 'paused' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END,
           CASE WHEN d.status = 'completed' THEN -d.finished_at ELSE d.added_at END, d.rowid`
      )
      .map((row) => {
        const manga = this.sql.get<MangaRow>('SELECT * FROM manga WHERE id = ?', row.manga_id)!
        return {
          chapterId: row.chapter_id,
          mangaId: row.manga_id,
          mangaTitle: effectiveMetadata(manga).title,
          cover: coverOf(manga),
          chapterLabel: chapterLabel({ number: row.number, volume: row.volume, title: row.chapter_title }),
          status: row.status,
          pagesDone: row.pages_done,
          pagesTotal: row.pages_total,
          bytes: row.bytes,
          error: row.error,
          addedAt: row.added_at,
          finishedAt: row.finished_at
        }
      })
  }

  /** Queues chapters that can be downloaded and aren't already stored or waiting. */
  enqueue(chapterIds: string[]): string[] {
    const now = this.now()
    return this.sql.transaction(() =>
      chapterIds.filter(
        (id, index) =>
          this.sql.run(
            `INSERT INTO downloads (chapter_id, manga_id, status, added_at)
             SELECT id, manga_id, 'queued', ? FROM chapters WHERE id = ? AND external_url IS NULL AND path IS NULL
             ON CONFLICT (chapter_id) DO UPDATE SET status = 'queued', error = NULL WHERE status = 'failed'`,
            now + index,
            id
          ).changes > 0
      )
    )
  }

  /** Finished downloads whose chapters have gained pages since. */
  outgrown(chapterIds: string[]): string[] {
    return this.sql
      .all<{ chapter_id: string }>(
        `SELECT d.chapter_id FROM downloads d JOIN chapters c ON c.id = d.chapter_id
         WHERE d.status = 'completed' AND c.page_count > d.pages_total AND d.chapter_id IN ${IN_LIST}`,
        list(chapterIds)
      )
      .map((row) => row.chapter_id)
  }

  nextQueued(exclude: string[]): DownloadJob | null {
    const row = this.sql.get<{
      chapter_id: string
      source_key: string
      number: string | null
      volume: string | null
      title: string | null
      groups: string
      manga_id: string
    }>(
      `SELECT d.chapter_id, d.manga_id, c.source_key, c.number, c.volume, c.title, c.groups FROM downloads d
       JOIN chapters c ON c.id = d.chapter_id
       WHERE d.status = 'queued' AND d.chapter_id NOT IN ${IN_LIST} ORDER BY d.added_at, d.rowid LIMIT 1`,
      list(exclude)
    )
    if (!row) return null
    const manga = this.sql.get<MangaRow>('SELECT * FROM manga WHERE id = ?', row.manga_id)!
    return {
      chapterId: row.chapter_id,
      mangaId: row.manga_id,
      mangaTitle: effectiveMetadata(manga).title,
      sourceId: manga.source_id,
      sourceKey: row.source_key,
      label: chapterLabel(row),
      volume: row.volume,
      number: row.number,
      groups: JSON.parse(row.groups) as string[]
    }
  }

  setStatus(chapterIds: string[], status: DownloadStatus, error: string | null = null): void {
    this.sql.run(`UPDATE downloads SET status = ?, error = ? WHERE chapter_id IN ${IN_LIST}`, status, error, list(chapterIds))
  }

  /** Moves every item between states, for example when pausing the whole queue. */
  moveAll(from: DownloadStatus[], to: DownloadStatus): void {
    this.sql.run(`UPDATE downloads SET status = ?, error = NULL WHERE status IN ${IN_LIST}`, to, list(from))
  }

  progress(chapterId: string, pagesDone: number, pagesTotal: number, bytes: number, directory: string): void {
    this.sql.run(
      'UPDATE downloads SET pages_done = ?, pages_total = ?, bytes = ?, directory = ? WHERE chapter_id = ?',
      pagesDone,
      pagesTotal,
      bytes,
      directory,
      chapterId
    )
  }

  complete(chapterId: string, pages: number, bytes: number, directory: string): void {
    this.sql.run(
      `UPDATE downloads SET status = 'completed', pages_done = ?, pages_total = ?, bytes = ?, directory = ?, error = NULL,
         finished_at = ? WHERE chapter_id = ?`,
      pages,
      pages,
      bytes,
      directory,
      this.now(),
      chapterId
    )
  }

  /** Forgets downloads and returns the folders that held them. */
  remove(chapterIds: string[]): string[] {
    return this.sql.transaction(() => {
      const directories = this.sql
        .all<{ directory: string | null }>(`SELECT directory FROM downloads WHERE chapter_id IN ${IN_LIST}`, list(chapterIds))
        .map((row) => row.directory)
        .filter((directory): directory is string => directory !== null)
      this.sql.run(`DELETE FROM downloads WHERE chapter_id IN ${IN_LIST}`, list(chapterIds))
      return directories
    })
  }

  /** Chapters of these series that are downloaded or waiting to be. */
  ofManga(mangaIds: string[]): string[] {
    return this.sql
      .all<{ chapter_id: string }>(`SELECT chapter_id FROM downloads WHERE manga_id IN ${IN_LIST}`, list(mangaIds))
      .map((row) => row.chapter_id)
  }

  finishedAndRead(): string[] {
    return this.sql
      .all<{ chapter_id: string }>(
        `SELECT d.chapter_id FROM downloads d JOIN chapters c ON c.id = d.chapter_id WHERE d.status = 'completed' AND c.read = 1`
      )
      .map((row) => row.chapter_id)
  }

  usage(): { id: string; title: string; cover: string | null; bytes: number; chapters: number }[] {
    return this.sql
      .all<MangaRow & { used: number; chapters: number }>(
        `SELECT m.*, SUM(d.bytes) AS used, COUNT(*) AS chapters FROM downloads d JOIN manga m ON m.id = d.manga_id
         WHERE d.status = 'completed' GROUP BY m.id ORDER BY used DESC`
      )
      .map((row) => ({
        id: row.id,
        title: effectiveMetadata(row).title,
        cover: coverOf(row),
        bytes: row.used,
        chapters: row.chapters
      }))
  }

  totalBytes(): number {
    return this.sql.value<number>('SELECT COALESCE(SUM(bytes), 0) FROM downloads') ?? 0
  }
}
