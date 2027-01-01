/**
 * Schema history. Each entry runs once, in order, inside a transaction, and `user_version`
 * records how far a database has come. Never edit a released migration; add a new one.
 */

import type { Database } from 'better-sqlite3'

export interface Migration {
  version: number
  description: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: 'Initial schema',
    sql: /* sql */ `
      CREATE TABLE manga (
        id                  TEXT PRIMARY KEY,
        source_id           TEXT NOT NULL,
        source_key          TEXT NOT NULL,
        title               TEXT NOT NULL,
        alt_titles          TEXT NOT NULL DEFAULT '[]',
        original_title      TEXT,
        title_keys          TEXT NOT NULL DEFAULT '|',
        description         TEXT NOT NULL DEFAULT '',
        authors             TEXT NOT NULL DEFAULT '[]',
        artists             TEXT NOT NULL DEFAULT '[]',
        year                INTEGER,
        status              TEXT NOT NULL DEFAULT 'unknown',
        demographic         TEXT,
        content_rating      TEXT NOT NULL DEFAULT 'unknown',
        original_language   TEXT,
        available_languages TEXT NOT NULL DEFAULT '[]',
        tags                TEXT NOT NULL DEFAULT '[]',
        cover_url           TEXT,
        cover_rev           INTEGER NOT NULL DEFAULT 0,
        custom_cover        TEXT,
        url                 TEXT,
        external_ids        TEXT NOT NULL DEFAULT '{}',
        rating              REAL,
        follows             INTEGER,
        latest_key          TEXT,
        volume_order        INTEGER NOT NULL DEFAULT 0,
        long_strip          INTEGER NOT NULL DEFAULT 0,
        local_path          TEXT,
        edits               TEXT,
        languages           TEXT NOT NULL DEFAULT '[]',
        reader_settings     TEXT,
        custom_tags         TEXT NOT NULL DEFAULT '[]',
        in_library          INTEGER NOT NULL DEFAULT 0,
        library_status      TEXT,
        favourite           INTEGER NOT NULL DEFAULT 0,
        personal_rating     REAL,
        notes               TEXT NOT NULL DEFAULT '',
        notify_updates      INTEGER NOT NULL DEFAULT 1,
        added_at            INTEGER,
        completed_at        INTEGER,
        total_count         INTEGER NOT NULL DEFAULT 0,
        read_count          INTEGER NOT NULL DEFAULT 0,
        downloaded_count    INTEGER NOT NULL DEFAULT 0,
        continue_chapter_id TEXT,
        continue_label      TEXT,
        continue_progress   REAL NOT NULL DEFAULT 0,
        last_read_at        INTEGER,
        last_chapter_at     INTEGER,
        chapters_checked_at INTEGER,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL,
        UNIQUE (source_id, source_key)
      ) STRICT;
      CREATE INDEX manga_library ON manga (in_library, last_read_at DESC);

      CREATE TABLE chapters (
        id           TEXT PRIMARY KEY,
        manga_id     TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        source_key   TEXT NOT NULL,
        number       TEXT,
        volume       TEXT,
        title        TEXT,
        language     TEXT NOT NULL,
        groups       TEXT NOT NULL DEFAULT '[]',
        page_count   INTEGER,
        external_url TEXT,
        uploaded_at  INTEGER,
        position     INTEGER NOT NULL DEFAULT 0,
        added_at     INTEGER NOT NULL,
        path         TEXT,
        inner_path   TEXT,
        format       TEXT,
        file_size    INTEGER,
        fingerprint  TEXT,
        missing      INTEGER NOT NULL DEFAULT 0,
        read         INTEGER NOT NULL DEFAULT 0,
        read_at      INTEGER,
        page         INTEGER NOT NULL DEFAULT 0,
        page_offset  REAL NOT NULL DEFAULT 0,
        bookmarked   INTEGER NOT NULL DEFAULT 0,
        page_sizes   TEXT
      ) STRICT;
      CREATE INDEX chapters_manga ON chapters (manga_id, language);
      CREATE INDEX chapters_path ON chapters (path) WHERE path IS NOT NULL;
      CREATE INDEX chapters_fingerprint ON chapters (fingerprint) WHERE fingerprint IS NOT NULL;

      CREATE TABLE page_bookmarks (
        id         INTEGER PRIMARY KEY,
        manga_id   TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
        page       INTEGER NOT NULL,
        note       TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        UNIQUE (chapter_id, page)
      ) STRICT;
      CREATE INDEX page_bookmarks_manga ON page_bookmarks (manga_id);

      CREATE TABLE history (
        chapter_id TEXT PRIMARY KEY REFERENCES chapters (id) ON DELETE CASCADE,
        manga_id   TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        read_at    INTEGER NOT NULL,
        page       INTEGER NOT NULL DEFAULT 0,
        finished   INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX history_recent ON history (read_at DESC);

      CREATE TABLE reading_sessions (
        session_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        manga_id   TEXT NOT NULL,
        day        TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at   INTEGER NOT NULL,
        active_ms  INTEGER NOT NULL DEFAULT 0,
        pages      INTEGER NOT NULL DEFAULT 0,
        finished   INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, chapter_id, day)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX reading_sessions_day ON reading_sessions (day);
      CREATE INDEX reading_sessions_manga ON reading_sessions (manga_id);

      CREATE TABLE collections (
        id          INTEGER PRIMARY KEY,
        name        TEXT NOT NULL COLLATE NOCASE UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        color       TEXT NOT NULL,
        position    INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE collection_items (
        collection_id INTEGER NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
        manga_id      TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        added_at      INTEGER NOT NULL,
        PRIMARY KEY (collection_id, manga_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX collection_items_manga ON collection_items (manga_id);

      CREATE TABLE downloads (
        chapter_id  TEXT PRIMARY KEY REFERENCES chapters (id) ON DELETE CASCADE,
        manga_id    TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        status      TEXT NOT NULL,
        pages_done  INTEGER NOT NULL DEFAULT 0,
        pages_total INTEGER NOT NULL DEFAULT 0,
        bytes       INTEGER NOT NULL DEFAULT 0,
        directory   TEXT,
        error       TEXT,
        added_at    INTEGER NOT NULL,
        finished_at INTEGER
      ) STRICT;
      CREATE INDEX downloads_status ON downloads (status, added_at);

      CREATE TABLE notifications (
        id         INTEGER PRIMARY KEY,
        kind       TEXT NOT NULL,
        title      TEXT NOT NULL,
        body       TEXT NOT NULL,
        manga_id   TEXT,
        chapter_id TEXT,
        created_at INTEGER NOT NULL,
        read       INTEGER NOT NULL DEFAULT 0
      ) STRICT;

      CREATE TABLE sources (
        id         TEXT PRIMARY KEY,
        type       TEXT NOT NULL,
        name       TEXT NOT NULL,
        enabled    INTEGER NOT NULL DEFAULT 1,
        preferred  INTEGER NOT NULL DEFAULT 0,
        position   INTEGER NOT NULL DEFAULT 0,
        languages  TEXT NOT NULL DEFAULT '[]',
        config     TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE tracker_links (
        manga_id  TEXT NOT NULL REFERENCES manga (id) ON DELETE CASCADE,
        tracker   TEXT NOT NULL,
        remote_id INTEGER NOT NULL,
        snapshot  TEXT,
        synced_at INTEGER,
        PRIMARY KEY (manga_id, tracker)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE watched_folders (
        id           INTEGER PRIMARY KEY,
        path         TEXT NOT NULL COLLATE NOCASE UNIQUE,
        enabled      INTEGER NOT NULL DEFAULT 1,
        last_scan_at INTEGER
      ) STRICT;

      CREATE TABLE web_bookmarks (
        id         INTEGER PRIMARY KEY,
        url        TEXT NOT NULL UNIQUE,
        title      TEXT NOT NULL,
        note       TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE goal_awards (
        kind       TEXT NOT NULL,
        period     TEXT NOT NULL,
        awarded_at INTEGER NOT NULL,
        PRIMARY KEY (kind, period)
      ) STRICT, WITHOUT ROWID;

      -- Encrypted by the operating system before it gets here; see main/services/credentials.ts.
      CREATE TABLE credentials (
        name       TEXT PRIMARY KEY,
        value      BLOB NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE response_cache (
        name       TEXT PRIMARY KEY,
        body       TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE key_values (
        name  TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
    `
  },
  {
    version: 2,
    description: 'Chapters on the websites of publishers',
    sql: /* sql */ `
      ALTER TABLE chapters ADD COLUMN access TEXT NOT NULL DEFAULT 'pages';
      UPDATE chapters SET access = 'browser' WHERE external_url IS NOT NULL;
      ALTER TABLE manga ADD COLUMN continue_gap INTEGER NOT NULL DEFAULT 0;

      -- Which of these open inside Kuro comes out at the next look at a series, so that look is due.
      UPDATE manga SET chapters_checked_at = MAX(0, chapters_checked_at - 86400000)
        WHERE source_id = 'mangadex' AND chapters_checked_at IS NOT NULL;

      -- While a website is open, letters belong to it. Changing chapters gets a second key that works there,
      -- unless someone has chosen keys of their own.
      UPDATE key_values SET value = json_set(value, '$.shortcuts.nextChapter', json('["N","Ctrl+N"]'))
        WHERE name = 'settings' AND instr(value, '"Ctrl+N"') = 0
          AND CASE WHEN json_valid(value) THEN json_extract(value, '$.shortcuts.nextChapter') END = '["N"]';
      UPDATE key_values SET value = json_set(value, '$.shortcuts.previousChapter', json('["P","Ctrl+P"]'))
        WHERE name = 'settings' AND instr(value, '"Ctrl+P"') = 0
          AND CASE WHEN json_valid(value) THEN json_extract(value, '$.shortcuts.previousChapter') END = '["P"]';
    `
  },
  {
    version: 3,
    description: 'How much of a series can be read',
    sql: /* sql */ `
      ALTER TABLE chapters ADD COLUMN unavailable INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE manga ADD COLUMN availability TEXT;
      ALTER TABLE manga ADD COLUMN missing_count INTEGER NOT NULL DEFAULT 0;

      -- Chapters without pages were left out so far, so the next look at a series is due.
      UPDATE manga SET chapters_checked_at = MAX(0, chapters_checked_at - 86400000)
        WHERE source_id = 'mangadex' AND chapters_checked_at IS NOT NULL;
    `
  }
]

const latest = (migrations: readonly Migration[]): number => migrations.at(-1)!.version
export const SCHEMA_VERSION = latest(MIGRATIONS)

export class NewerDatabaseError extends Error {
  constructor(found: number, known: number) {
    super(`This library was created by a newer version of Kuro (schema ${found}, this build knows ${known}).`)
    this.name = 'NewerDatabaseError'
  }
}

export function migrate(db: Database, migrations: readonly Migration[] = MIGRATIONS): { from: number; to: number } {
  const from = db.pragma('user_version', { simple: true }) as number
  const to = latest(migrations)
  if (from > to) throw new NewerDatabaseError(from, to)
  for (const migration of migrations) {
    if (migration.version <= from) continue
    db.transaction(() => {
      db.exec(migration.sql)
      db.pragma(`user_version = ${migration.version}`)
    })()
  }
  return { from, to }
}
