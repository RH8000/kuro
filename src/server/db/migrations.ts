/**
 * The two databases that everyone on a server shares. What is known about sources and titles is kept
 * apart from the accounts, because it can be thrown away and found out again.
 *
 * As with the libraries: never edit a migration that has been released, add a new one.
 */

import type { Migration } from '@main/db/migrations'

export const ACCOUNTS: Migration[] = [
  {
    version: 1,
    description: 'Accounts',
    sql: /* sql */ `
      CREATE TABLE users (
        id           TEXT PRIMARY KEY,
        -- Null for guests, who can have a library without telling anyone who they are.
        name         TEXT,
        -- The same for every way of writing the name.
        name_key     TEXT UNIQUE,
        password     TEXT,
        recovery     TEXT,
        role         TEXT NOT NULL DEFAULT 'reader',
        created_at   INTEGER NOT NULL,
        seen_at      INTEGER NOT NULL,
        -- There is something in the library that somebody would miss.
        used         INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX users_seen ON users (seen_at);

      -- Only a hash of what the browser holds, so nobody can sign in with a copy of this.
      CREATE TABLE sessions (
        token        TEXT PRIMARY KEY,
        id           TEXT NOT NULL UNIQUE,
        user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        device       TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        seen_at      INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX sessions_user ON sessions (user_id);

      CREATE TABLE invites (
        code         TEXT PRIMARY KEY,
        note         TEXT NOT NULL DEFAULT '',
        created_by   TEXT REFERENCES users (id) ON DELETE SET NULL,
        created_at   INTEGER NOT NULL,
        expires_at   INTEGER NOT NULL,
        -- Empty again once a guest is gone, and then the invitation still stands.
        used_by      TEXT REFERENCES users (id) ON DELETE SET NULL,
        used_at      INTEGER
      ) STRICT;

      CREATE TABLE facts (
        name         TEXT PRIMARY KEY,
        value        TEXT NOT NULL
      ) STRICT;
    `
  }
]

export const CATALOGUE: Migration[] = [
  {
    version: 1,
    description: 'Sources and titles',
    sql: /* sql */ `
      CREATE TABLE sources (
        id           TEXT PRIMARY KEY,
        url          TEXT NOT NULL,
        name         TEXT NOT NULL,
        adapter      TEXT,
        state        TEXT NOT NULL,
        reason       TEXT,
        -- The entry in the list of sources, and the source file of a website once Kuro knows its way around.
        entry        TEXT NOT NULL,
        file         TEXT,
        position     INTEGER NOT NULL,
        added_at     INTEGER NOT NULL,
        examined_at  INTEGER,
        examine_at   INTEGER,
        attempts     INTEGER NOT NULL DEFAULT 0,
        succeeded_at INTEGER,
        failures     INTEGER NOT NULL DEFAULT 0,
        out_until    INTEGER,
        -- How far Kuro has come with the source's own list of titles.
        crawl        TEXT
      ) STRICT;

      CREATE TABLE source_errors (
        id           INTEGER PRIMARY KEY,
        source_id    TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
        code         TEXT NOT NULL,
        message      TEXT NOT NULL,
        first_at     INTEGER NOT NULL,
        last_at      INTEGER NOT NULL,
        count        INTEGER NOT NULL DEFAULT 1
      ) STRICT;
      CREATE INDEX source_errors_recent ON source_errors (source_id, last_at DESC);

      CREATE TABLE source_hours (
        source_id    TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
        hour         INTEGER NOT NULL,
        requests     INTEGER NOT NULL DEFAULT 0,
        failures     INTEGER NOT NULL DEFAULT 0,
        total_ms     INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (source_id, hour)
      ) STRICT, WITHOUT ROWID;

      -- One title in the catalogue: one edition of one work, wherever it comes from.
      CREATE TABLE editions (
        id           TEXT PRIMARY KEY,
        kind         TEXT NOT NULL,
        title        TEXT NOT NULL COLLATE NOCASE,
        details      TEXT NOT NULL,
        rating       TEXT NOT NULL,
        status       TEXT NOT NULL,
        demographic  TEXT,
        year         INTEGER,
        language     TEXT,
        score        REAL,
        follows      INTEGER NOT NULL DEFAULT 0,
        created_at   INTEGER NOT NULL,
        -- Languages it is said to come in whose chapters nobody has looked at: '|fr|es|'. At first, '*' stands for all.
        unchecked    TEXT NOT NULL DEFAULT '*',
        checked_at   INTEGER,
        -- Changes with its chapters and with where they can be read.
        revision     TEXT NOT NULL DEFAULT ''
      ) STRICT;
      CREATE INDEX editions_follows ON editions (follows DESC);
      CREATE INDEX editions_score ON editions (score DESC);
      CREATE INDEX editions_created ON editions (created_at DESC);
      CREATE INDEX editions_title ON editions (title);
      CREATE INDEX editions_year ON editions (year DESC);

      -- Editions that turned out to be one and the same. Libraries still know them by their old name.
      CREATE TABLE aliases (
        id           TEXT PRIMARY KEY,
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE names (
        id           INTEGER PRIMARY KEY,
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        -- Letters and digits only. The second leaves out what only says which edition it is.
        plain        TEXT NOT NULL,
        bare         TEXT NOT NULL,
        lang         TEXT NOT NULL,
        UNIQUE (edition_id, plain)
      ) STRICT;
      CREATE INDEX names_bare ON names (bare);
      CREATE INDEX names_plain ON names (plain);
      CREATE VIRTUAL TABLE name_search USING fts5 (plain, content = 'names', content_rowid = 'id', tokenize = 'trigram');
      CREATE TRIGGER names_added AFTER INSERT ON names BEGIN
        INSERT INTO name_search (rowid, plain) VALUES (new.id, new.plain);
      END;
      CREATE TRIGGER names_removed AFTER DELETE ON names BEGIN
        INSERT INTO name_search (name_search, rowid, plain) VALUES ('delete', old.id, old.plain);
      END;

      -- What other websites call a title, such as its number on AniList.
      CREATE TABLE links (
        site         TEXT NOT NULL,
        number       INTEGER NOT NULL,
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        PRIMARY KEY (site, number, edition_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX links_edition ON links (edition_id);

      CREATE TABLE tags (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL
      ) STRICT;

      CREATE TABLE edition_tags (
        tag_id       TEXT NOT NULL,
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        PRIMARY KEY (tag_id, edition_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX edition_tags_edition ON edition_tags (edition_id);

      -- How much of a title can be read in a language. There is no row until somebody has looked.
      CREATE TABLE coverage (
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        language     TEXT NOT NULL,
        state        TEXT NOT NULL,
        readable     INTEGER NOT NULL,
        missing      INTEGER NOT NULL,
        latest_at    INTEGER,
        PRIMARY KEY (edition_id, language)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX coverage_latest ON coverage (language, latest_at DESC);

      -- Who it can be read thanks to: sources, and publishers with websites of their own.
      CREATE TABLE providers (
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        language     TEXT NOT NULL,
        source_id    TEXT NOT NULL,
        readable     INTEGER NOT NULL,
        PRIMARY KEY (edition_id, language, source_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX providers_source ON providers (source_id);

      CREATE TABLE edition_publishers (
        publisher    TEXT NOT NULL,
        edition_id   TEXT NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
        language     TEXT NOT NULL,
        PRIMARY KEY (publisher, edition_id, language)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX edition_publishers_edition ON edition_publishers (edition_id);

      -- One title at one source. Several of them can be the same edition.
      CREATE TABLE listings (
        source_id    TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
        key          TEXT NOT NULL,
        edition_id   TEXT REFERENCES editions (id) ON DELETE SET NULL,
        details      TEXT NOT NULL,
        -- Null while only the name in the source's list is known.
        described_at INTEGER,
        follows      INTEGER NOT NULL DEFAULT 0,
        latest_key   TEXT,
        -- The list of chapters, compressed. Null until it has been fetched.
        chapters     BLOB,
        -- The languages it was fetched in, or null for all there are.
        languages    TEXT,
        chapter_hash TEXT,
        listed       INTEGER NOT NULL DEFAULT 0,
        readable     INTEGER NOT NULL DEFAULT 0,
        seen_at      INTEGER NOT NULL,
        looked_at    INTEGER,
        look_at      INTEGER NOT NULL,
        -- Somebody opened it, so it is worth keeping an eye on.
        wanted_at    INTEGER,
        -- Whether one of its chapters could be opened: 'ok', 'failed' or null.
        proof        TEXT,
        proved_at    INTEGER,
        prove_at     INTEGER,
        failures     INTEGER NOT NULL DEFAULT 0,
        problem      TEXT,
        PRIMARY KEY (source_id, key)
      ) STRICT;
      CREATE INDEX listings_edition ON listings (edition_id);
      CREATE INDEX listings_look ON listings (source_id, look_at);
      CREATE INDEX listings_prove ON listings (source_id, prove_at) WHERE prove_at IS NOT NULL;

      -- Chapters that have been opened, and what came of it.
      CREATE TABLE chapter_checks (
        source_id    TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
        chapter_key  TEXT NOT NULL,
        listing_key  TEXT NOT NULL,
        ok           INTEGER NOT NULL,
        pages        INTEGER,
        sizes        TEXT,
        problem      TEXT,
        checked_at   INTEGER NOT NULL,
        retry_at     INTEGER,
        PRIMARY KEY (source_id, chapter_key)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX chapter_checks_listing ON chapter_checks (source_id, listing_key);

      -- Titles in an order a source has given them, such as what is similar to what.
      CREATE TABLE lists (
        name         TEXT PRIMARY KEY,
        items        TEXT NOT NULL,
        fetched_at   INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE facts (
        name         TEXT PRIMARY KEY,
        value        TEXT NOT NULL
      ) STRICT;
    `
  }
]
