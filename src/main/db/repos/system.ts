import type { AppNotification, NotificationKind, SourceType, TrackerId, WebBookmark } from '@shared/types'
import type { SourceFile } from '../../web/format'
import { coverOf, parseJson, type MangaRow } from '../rows'
import { IN_LIST, list, type Sql } from '../sql'

export interface StoredSource {
  id: string
  type: SourceType
  name: string
  enabled: boolean
  preferred: boolean
  position: number
  languages: string[]
  config: {
    url?: string
    username?: string
    /** What a source for a website someone has added knows about it. */
    file?: SourceFile
    origin?: 'website' | 'file'
    /** The address it was made from. */
    link?: string | null
  }
}

export interface TrackerLinkRecord {
  mangaId: string
  tracker: TrackerId
  remoteId: number
  /** Last values both sides agreed on, used to avoid sending no-op updates. */
  snapshot: { progress: number; status: string | null; score: number | null } | null
  syncedAt: number | null
}

/** Everything that isn't a series, a chapter or reading activity. */
export class SystemRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  // ─── Key-value documents: settings, profile, window state… ────────────────

  read(name: string): unknown {
    return parseJson<unknown>(this.sql.value<string>('SELECT value FROM key_values WHERE name = ?', name) ?? null, null)
  }

  write(name: string, value: unknown): void {
    this.sql.run(
      'INSERT INTO key_values (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value',
      name,
      JSON.stringify(value)
    )
  }

  // ─── Provider responses kept for offline use ──────────────────────────────

  cached(name: string): { body: unknown; fetchedAt: number } | null {
    const row = this.sql.get<{ body: string; fetched_at: number }>(
      'SELECT body, fetched_at FROM response_cache WHERE name = ?',
      name
    )
    return row ? { body: parseJson<unknown>(row.body, null), fetchedAt: row.fetched_at } : null
  }

  cache(name: string, body: unknown): void {
    this.sql.run(
      `INSERT INTO response_cache (name, body, fetched_at) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at`,
      name,
      JSON.stringify(body),
      this.now()
    )
  }

  clearCached(): void {
    this.sql.run('DELETE FROM response_cache')
  }

  // ─── Notifications ────────────────────────────────────────────────────────

  notifications(): AppNotification[] {
    return this.sql
      .all<{
        id: number
        kind: NotificationKind
        title: string
        body: string
        manga_id: string | null
        chapter_id: string | null
        created_at: number
        read: number
      }>('SELECT * FROM notifications ORDER BY created_at DESC, id DESC LIMIT 200')
      .map((row) => {
        const manga = row.manga_id ? this.sql.get<MangaRow>('SELECT * FROM manga WHERE id = ?', row.manga_id) : undefined
        return {
          id: row.id,
          kind: row.kind,
          title: row.title,
          body: row.body,
          mangaId: manga ? row.manga_id : null,
          chapterId: row.chapter_id,
          cover: manga ? coverOf(manga) : null,
          createdAt: row.created_at,
          read: row.read === 1
        }
      })
  }

  notify(kind: NotificationKind, title: string, body: string, mangaId: string | null, chapterId: string | null): AppNotification {
    const id = Number(
      this.sql.run(
        'INSERT INTO notifications (kind, title, body, manga_id, chapter_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        kind,
        title,
        body,
        mangaId,
        chapterId,
        this.now()
      ).lastInsertRowid
    )
    this.sql.run('DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT 200)')
    return this.notifications().find((entry) => entry.id === id)!
  }

  unreadNotifications(): number {
    return this.sql.value<number>('SELECT COUNT(*) FROM notifications WHERE read = 0') ?? 0
  }

  markNotificationsRead(ids: number[] | null): void {
    if (ids) this.sql.run(`UPDATE notifications SET read = 1 WHERE id IN ${IN_LIST}`, list(ids))
    else this.sql.run('UPDATE notifications SET read = 1 WHERE read = 0')
  }

  clearNotifications(): void {
    this.sql.run('DELETE FROM notifications')
  }

  // ─── Sources ──────────────────────────────────────────────────────────────

  sources(): StoredSource[] {
    return this.sql
      .all<{
        id: string
        type: SourceType
        name: string
        enabled: number
        preferred: number
        position: number
        languages: string
        config: string
      }>('SELECT * FROM sources ORDER BY position, created_at')
      .map((row) => ({
        id: row.id,
        type: row.type,
        name: row.name,
        enabled: row.enabled === 1,
        preferred: row.preferred === 1,
        position: row.position,
        languages: parseJson<string[]>(row.languages, []),
        config: parseJson<StoredSource['config']>(row.config, {})
      }))
  }

  ensureSource(id: string, type: SourceType, name: string, preferred: boolean): void {
    this.sql.run(
      `INSERT OR IGNORE INTO sources (id, type, name, preferred, position, created_at)
       VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM sources), ?)`,
      id,
      type,
      name,
      preferred ? 1 : 0,
      this.now()
    )
  }

  saveSource(source: StoredSource): void {
    this.sql.transaction(() => {
      if (source.preferred) this.sql.run('UPDATE sources SET preferred = 0 WHERE id <> ?', source.id)
      this.sql.run(
        `INSERT INTO sources (id, type, name, enabled, preferred, position, languages, config, created_at)
         VALUES (@id, @type, @name, @enabled, @preferred, @position, @languages, @config, @now)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, enabled = excluded.enabled,
           preferred = excluded.preferred, position = excluded.position, languages = excluded.languages,
           config = excluded.config`,
        {
          id: source.id,
          type: source.type,
          name: source.name,
          enabled: source.enabled ? 1 : 0,
          preferred: source.preferred ? 1 : 0,
          position: source.position,
          languages: JSON.stringify(source.languages),
          config: JSON.stringify(source.config),
          now: this.now()
        }
      )
    })
  }

  removeSource(id: string): void {
    this.sql.run('DELETE FROM sources WHERE id = ?', id)
  }

  // ─── Credentials (already encrypted) ──────────────────────────────────────

  credential(name: string): Uint8Array | null {
    return this.sql.value<Uint8Array>('SELECT value FROM credentials WHERE name = ?', name) ?? null
  }

  saveCredential(name: string, value: Uint8Array): void {
    this.sql.run(
      `INSERT INTO credentials (name, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      name,
      Buffer.from(value),
      this.now()
    )
  }

  deleteCredential(name: string): void {
    this.sql.run('DELETE FROM credentials WHERE name = ?', name)
  }

  credentialNames(): string[] {
    return this.sql.all<{ name: string }>('SELECT name FROM credentials').map((row) => row.name)
  }

  // ─── Tracker links ────────────────────────────────────────────────────────

  trackerLinks(tracker: TrackerId, mangaId: string | null = null): TrackerLinkRecord[] {
    return this.sql
      .all<{ manga_id: string; remote_id: number; snapshot: string | null; synced_at: number | null }>(
        'SELECT * FROM tracker_links WHERE tracker = @tracker AND (@mangaId IS NULL OR manga_id = @mangaId)',
        { tracker, mangaId }
      )
      .map((row) => ({
        mangaId: row.manga_id,
        tracker,
        remoteId: row.remote_id,
        snapshot: parseJson<TrackerLinkRecord['snapshot']>(row.snapshot, null),
        syncedAt: row.synced_at
      }))
  }

  saveTrackerLink(link: Omit<TrackerLinkRecord, 'syncedAt'>): void {
    this.sql.run(
      `INSERT INTO tracker_links (manga_id, tracker, remote_id, snapshot, synced_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (manga_id, tracker) DO UPDATE SET remote_id = excluded.remote_id, snapshot = excluded.snapshot,
         synced_at = excluded.synced_at`,
      link.mangaId,
      link.tracker,
      link.remoteId,
      link.snapshot ? JSON.stringify(link.snapshot) : null,
      this.now()
    )
  }

  // ─── Watched folders ──────────────────────────────────────────────────────

  folders(): { id: number; path: string; enabled: boolean; lastScanAt: number | null }[] {
    return this.sql
      .all<{ id: number; path: string; enabled: number; last_scan_at: number | null }>('SELECT * FROM watched_folders ORDER BY path')
      .map((row) => ({ id: row.id, path: row.path, enabled: row.enabled === 1, lastScanAt: row.last_scan_at }))
  }

  addFolder(path: string): void {
    this.sql.run('INSERT OR IGNORE INTO watched_folders (path) VALUES (?)', path)
  }

  removeFolder(id: number): void {
    this.sql.run('DELETE FROM watched_folders WHERE id = ?', id)
  }

  setFolder(id: number, enabled: boolean): void {
    this.sql.run('UPDATE watched_folders SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id)
  }

  folderScanned(id: number): void {
    this.sql.run('UPDATE watched_folders SET last_scan_at = ? WHERE id = ?', this.now(), id)
  }

  // ─── Website bookmarks ────────────────────────────────────────────────────

  webmarks(): WebBookmark[] {
    return this.sql
      .all<{ id: number; url: string; title: string; note: string; created_at: number }>(
        'SELECT * FROM web_bookmarks ORDER BY created_at DESC'
      )
      .map((row) => ({ id: row.id, url: row.url, title: row.title, note: row.note, createdAt: row.created_at }))
  }

  saveWebmark(url: string, title: string, note: string): void {
    this.sql.run(
      `INSERT INTO web_bookmarks (url, title, note, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (url) DO UPDATE SET title = excluded.title, note = excluded.note`,
      url,
      title,
      note,
      this.now()
    )
  }

  removeWebmark(id: number): void {
    this.sql.run('DELETE FROM web_bookmarks WHERE id = ?', id)
  }
}
