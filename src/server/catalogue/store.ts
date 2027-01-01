/** Everything that is known about sources and titles, as it is kept on disk. What to make of it is decided elsewhere. */

import { createHash } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { IN_LIST, list, type Sql } from '@main/db/sql'
import type { ErrorCode } from '@shared/ipc'
import type { PublisherId } from '@shared/publishers'
import { plainTitle } from '@shared/titles'
import type { Availability, ContentRating, Demographic, MangaStatus, SourceChapter, SourceManga, Tag, TagGroup } from '@shared/types'
import type { SourceFile } from '@main/web/format'
import type { RegistryEntry } from '../registry/format'
import { namesOf, type EditionKind } from './match'
import type { LanguageCoverage } from './merge'

export type SourceState =
  /** Waiting to be looked at for the first time. */
  | 'pending'
  | 'active'
  /** It answers, but Kuro can't make sense of it any more. */
  | 'failing'
  /** Kuro can't find its way around by itself. */
  | 'needs-adapter'
  /** Kuro doesn't read from it, whatever it looks like. */
  | 'rejected'
  | 'disabled'

/** How far Kuro has come with a source's own list of titles. */
export interface Crawl {
  /** When it went through the whole list for the last time, and how many titles there were. */
  doneAt: number | null
  titles: number
  /** The list goes on, but this is as far as Kuro follows it. */
  cut: boolean
  /** Where a run that isn't finished goes on. */
  offset: number
  startedAt: number | null
  /** When each of its shorter lists was fetched. */
  lists: Record<string, number>
}

export const NO_CRAWL: Crawl = { doneAt: null, titles: 0, cut: false, offset: 0, startedAt: null, lists: {} }

export interface SourceRecord {
  id: string
  url: string
  name: string
  /** What reads it: one of the adapters that come with Kuro, `web` for a website Kuro found its way around, or nothing. */
  adapter: string | null
  state: SourceState
  reason: string | null
  entry: RegistryEntry
  file: SourceFile | null
  position: number
  addedAt: number
  examinedAt: number | null
  examineAt: number | null
  attempts: number
  succeededAt: number | null
  failures: number
  outUntil: number | null
  crawl: Crawl
}

export interface SourceError {
  code: ErrorCode
  message: string
  firstAt: number
  lastAt: number
  count: number
}

export interface Listing {
  sourceId: string
  key: string
  editionId: string | null
  details: SourceManga
  describedAt: number | null
  latestKey: string | null
  /** Null until the chapters have been fetched. */
  chapterHash: string | null
  /** The languages they were fetched in, or null for all there are. */
  languages: string[] | null
  seenAt: number
  lookedAt: number | null
  lookAt: number
  wantedAt: number | null
  proof: 'ok' | 'failed' | null
  provedAt: number | null
  proveAt: number | null
  failures: number
  problem: string | null
}

interface ListingRow {
  source_id: string
  key: string
  edition_id: string | null
  details: string
  described_at: number | null
  latest_key: string | null
  chapter_hash: string | null
  languages: string | null
  seen_at: number
  looked_at: number | null
  look_at: number
  wanted_at: number | null
  proof: Listing['proof']
  proved_at: number | null
  prove_at: number | null
  failures: number
  problem: string | null
}

const LISTING = `source_id, key, edition_id, details, described_at, latest_key, chapter_hash, languages, seen_at, looked_at, look_at,
  wanted_at, proof, proved_at, prove_at, failures, problem`

const toListing = (row: ListingRow): Listing => ({
  sourceId: row.source_id,
  key: row.key,
  editionId: row.edition_id,
  details: JSON.parse(row.details) as SourceManga,
  describedAt: row.described_at,
  latestKey: row.latest_key,
  chapterHash: row.chapter_hash,
  languages: row.languages === null ? null : (JSON.parse(row.languages) as string[]),
  seenAt: row.seen_at,
  lookedAt: row.looked_at,
  lookAt: row.look_at,
  wantedAt: row.wanted_at,
  proof: row.proof,
  provedAt: row.proved_at,
  proveAt: row.prove_at,
  failures: row.failures,
  problem: row.problem
})

export interface Edition {
  id: string
  kind: EditionKind
  details: SourceManga
  follows: number
  createdAt: number
  /** Languages nobody has looked at yet: '|fr|es|', or '*' for all of them. */
  unchecked: string
  checkedAt: number | null
  revision: string
}

interface EditionRow {
  id: string
  kind: string
  details: string
  follows: number
  created_at: number
  unchecked: string
  checked_at: number | null
  revision: string
}

const EDITION = 'e.id, e.kind, e.details, e.follows, e.created_at, e.unchecked, e.checked_at, e.revision'

const toEdition = (row: EditionRow): Edition => ({
  id: row.id,
  kind: row.kind,
  details: JSON.parse(row.details) as SourceManga,
  follows: row.follows,
  createdAt: row.created_at,
  unchecked: row.unchecked,
  checkedAt: row.checked_at,
  revision: row.revision
})

export interface CoverageRow {
  editionId: string
  language: string
  state: Availability
  readable: number
  missing: number
  latestAt: number | null
}

export interface ChapterCheck {
  ok: boolean
  pages: number | null
  sizes: ([number, number] | null)[]
  problem: string | null
  checkedAt: number
  retryAt: number | null
}

export interface EditionQuery {
  /** Only these, in whatever order the rest asks for. */
  ids?: readonly string[]
  included?: readonly string[]
  excluded?: readonly string[]
  mode?: 'AND' | 'OR'
  status?: readonly MangaStatus[]
  demographics?: readonly Demographic[]
  year?: number | null
  /** What it was first published in. */
  originals?: readonly string[]
  publisher?: PublisherId | null
  ratings: readonly ContentRating[]
  /** Only what can be read in one of these languages. */
  readIn?: readonly string[]
  /** Also what nobody has looked at yet. */
  unknownToo?: boolean
  /** Sources that don't answer at the moment. */
  out?: readonly string[]
  createdSince?: number
  /** With chapters since then, in the languages it is read in. */
  updatedSince?: number
  order?: 'popular' | 'rating' | 'latest' | 'newest' | 'title' | 'year' | 'random'
  limit: number
  offset?: number
}

/** Results are put in order by what is known best first, and never come in a different one the next time. */
const ORDERS: Record<NonNullable<EditionQuery['order']>, string> = {
  popular: 'e.follows DESC, e.id',
  rating: 'e.score DESC NULLS LAST, e.follows DESC, e.id',
  latest: 'latest_at DESC NULLS LAST, e.follows DESC, e.id',
  newest: 'e.created_at DESC, e.follows DESC, e.id',
  title: 'e.title, e.id',
  year: 'e.year DESC NULLS LAST, e.follows DESC, e.id',
  random: 'random()'
}

const pack = (value: unknown): Buffer => deflateRawSync(Buffer.from(JSON.stringify(value)))
const unpack = <T>(bytes: Buffer): T => JSON.parse(inflateRawSync(bytes).toString()) as T

/** What a source lists for one title. */
export interface ChapterList {
  chapters: SourceChapter[]
  /** Keys of the ones that still gain pages. */
  growing: string[]
}

const MAX_ERRORS = 50

export class Store {
  constructor(
    readonly sql: Sql,
    private readonly now: () => number = Date.now
  ) {}

  // ─── Sources ──────────────────────────────────────────────────────────────

  sources(): SourceRecord[] {
    return this.sql
      .all<Record<string, never> & { id: string }>('SELECT * FROM sources ORDER BY position, id')
      .map((row) => this.toSource(row))
  }

  source(id: string): SourceRecord | null {
    const row = this.sql.get<Record<string, never> & { id: string }>('SELECT * FROM sources WHERE id = ?', id)
    return row ? this.toSource(row) : null
  }

  private toSource(row: Record<string, unknown>): SourceRecord {
    const json = <T>(value: unknown, fallback: T): T => (typeof value === 'string' ? (JSON.parse(value) as T) : fallback)
    return {
      id: row.id as string,
      url: row.url as string,
      name: row.name as string,
      adapter: row.adapter as string | null,
      state: row.state as SourceState,
      reason: row.reason as string | null,
      entry: json<RegistryEntry>(row.entry, { url: row.url as string }),
      file: json<SourceFile | null>(row.file, null),
      position: row.position as number,
      addedAt: row.added_at as number,
      examinedAt: row.examined_at as number | null,
      examineAt: row.examine_at as number | null,
      attempts: row.attempts as number,
      succeededAt: row.succeeded_at as number | null,
      failures: row.failures as number,
      outUntil: row.out_until as number | null,
      crawl: { ...NO_CRAWL, ...json<Partial<Crawl>>(row.crawl, {}) }
    }
  }

  saveSource(source: SourceRecord): void {
    this.sql.run(
      `INSERT INTO sources (id, url, name, adapter, state, reason, entry, file, position, added_at, examined_at, examine_at,
         attempts, succeeded_at, failures, out_until, crawl)
       VALUES (@id, @url, @name, @adapter, @state, @reason, @entry, @file, @position, @addedAt, @examinedAt, @examineAt,
         @attempts, @succeededAt, @failures, @outUntil, @crawl)
       ON CONFLICT (id) DO UPDATE SET url = excluded.url, name = excluded.name, adapter = excluded.adapter, state = excluded.state,
         reason = excluded.reason, entry = excluded.entry, file = excluded.file, position = excluded.position,
         examined_at = excluded.examined_at, examine_at = excluded.examine_at, attempts = excluded.attempts,
         succeeded_at = excluded.succeeded_at, failures = excluded.failures, out_until = excluded.out_until, crawl = excluded.crawl`,
      { ...source, entry: JSON.stringify(source.entry), file: source.file ? JSON.stringify(source.file) : null, crawl: JSON.stringify(source.crawl) }
    )
  }

  updateSource(id: string, patch: Partial<SourceRecord>): SourceRecord | null {
    const before = this.source(id)
    if (!before) return null
    const next = { ...before, ...patch }
    this.saveSource(next)
    return next
  }

  saveHealth(id: string, { succeededAt, failures, outUntil }: Pick<SourceRecord, 'succeededAt' | 'failures' | 'outUntil'>): void {
    this.sql.run('UPDATE sources SET succeeded_at = ?, failures = ?, out_until = ? WHERE id = ?', succeededAt, failures, outUntil, id)
  }

  /** Forgets all that a source had. Titles that no other source has go with it, and the others are returned. */
  removeTitles(id: string): string[] {
    return this.sql.transaction(() => {
      const touched = this.sql.all<{ edition_id: string }>('SELECT DISTINCT edition_id FROM listings WHERE source_id = ? AND edition_id IS NOT NULL', id).map((row) => row.edition_id)
      this.sql.run('DELETE FROM listings WHERE source_id = ?', id)
      this.sql.run('DELETE FROM chapter_checks WHERE source_id = ?', id)
      this.sql.run('DELETE FROM editions WHERE NOT EXISTS (SELECT 1 FROM listings l WHERE l.edition_id = editions.id)')
      return this.editions(touched).map((edition) => edition.id)
    })
  }

  removeSource(id: string): string[] {
    return this.sql.transaction(() => {
      const touched = this.removeTitles(id)
      this.sql.run('DELETE FROM sources WHERE id = ?', id)
      return touched
    })
  }

  noteError(sourceId: string, code: string, message: string): void {
    const now = this.now()
    const last = this.sql.get<{ id: number }>('SELECT id FROM source_errors WHERE source_id = ? AND message = ? AND last_at > ?', sourceId, message, now - 86_400_000)
    if (last) {
      this.sql.run('UPDATE source_errors SET last_at = ?, count = count + 1 WHERE id = ?', now, last.id)
      return
    }
    this.sql.run('INSERT INTO source_errors (source_id, code, message, first_at, last_at) SELECT id, ?, ?, ?, ? FROM sources WHERE id = ?', code, message.slice(0, 500), now, now, sourceId)
    this.sql.run(
      'DELETE FROM source_errors WHERE source_id = ? AND id NOT IN (SELECT id FROM source_errors WHERE source_id = ? ORDER BY last_at DESC LIMIT ?)',
      sourceId,
      sourceId,
      MAX_ERRORS
    )
  }

  errors(sourceId: string, limit = MAX_ERRORS): SourceError[] {
    return this.sql
      .all<{ code: ErrorCode; message: string; first_at: number; last_at: number; count: number }>('SELECT * FROM source_errors WHERE source_id = ? ORDER BY last_at DESC LIMIT ?', sourceId, limit)
      .map(({ code, message, first_at, last_at, count }) => ({ code, message, firstAt: first_at, lastAt: last_at, count }))
  }

  noteTraffic(sourceId: string, hour: number, requests: number, failures: number, totalMs: number): void {
    this.sql.run(
      `INSERT INTO source_hours (source_id, hour, requests, failures, total_ms) SELECT id, ?, ?, ?, ? FROM sources WHERE id = ?
       ON CONFLICT (source_id, hour) DO UPDATE SET requests = requests + excluded.requests, failures = failures + excluded.failures, total_ms = total_ms + excluded.total_ms`,
      hour,
      requests,
      failures,
      Math.round(totalMs),
      sourceId
    )
    this.sql.run('DELETE FROM source_hours WHERE source_id = ? AND hour < ?', sourceId, hour - 24 * 14)
  }

  traffic(sourceId: string, sinceHour: number): { requests: number; failures: number; averageMs: number | null } {
    const row = this.sql.get<{ requests: number | null; failures: number | null; total: number | null }>(
      'SELECT SUM(requests) AS requests, SUM(failures) AS failures, SUM(total_ms) AS total FROM source_hours WHERE source_id = ? AND hour >= ?',
      sourceId,
      sinceHour
    )
    const [requests, failures] = [row?.requests ?? 0, row?.failures ?? 0]
    const answered = requests - failures
    return { requests, failures, averageMs: answered > 0 ? Math.round((row?.total ?? 0) / answered) : null }
  }

  counts(sourceId: string): { titles: number; looked: number; listed: number; readable: number; opened: number } {
    const row = this.sql.get<{ titles: number; looked: number; listed: number | null; readable: number | null }>(
      // Chapters on websites of publishers can't be opened here, so their list has to do.
      `SELECT COUNT(*) AS titles, COUNT(looked_at) AS looked, SUM(listed) AS listed,
         SUM(CASE WHEN proof = 'ok' OR (looked_at IS NOT NULL AND prove_at IS NULL) THEN readable ELSE 0 END) AS readable
       FROM listings WHERE source_id = ?`,
      sourceId
    )!
    const opened = this.sql.value<number>('SELECT COUNT(*) FROM chapter_checks WHERE source_id = ? AND ok = 1', sourceId) ?? 0
    return { titles: row.titles, looked: row.looked, listed: row.listed ?? 0, readable: row.readable ?? 0, opened }
  }

  // ─── Listings ─────────────────────────────────────────────────────────────

  listing(sourceId: string, key: string): Listing | null {
    const row = this.sql.get<ListingRow>(`SELECT ${LISTING} FROM listings WHERE source_id = ? AND key = ?`, sourceId, key)
    return row ? toListing(row) : null
  }

  /** What the sources have of an edition, in the order the sources are listed in. */
  listingsOf(editionId: string): Listing[] {
    return this.sql
      .all<ListingRow>(
        `SELECT ${LISTING.split(',').map((column) => `l.${column.trim()}`).join(', ')} FROM listings l JOIN sources s ON s.id = l.source_id
         WHERE l.edition_id = ? AND s.state IN ('active', 'failing') ORDER BY s.position, l.source_id, l.key`,
        editionId
      )
      .map(toListing)
  }

  /** Writes down what a source says about a title. A change in it makes the next look at its chapters due. */
  describe(manga: SourceManga, full: boolean): { isNew: boolean; changed: boolean } {
    const now = this.now()
    const before = this.sql.get<{ details: string; described_at: number | null; latest_key: string | null }>(
      'SELECT details, described_at, latest_key FROM listings WHERE source_id = ? AND key = ?',
      manga.sourceId,
      manga.key
    )
    const known = before && (JSON.parse(before.details) as SourceManga)
    // A list only has names and covers. What the page of a title said is worth more.
    const next: SourceManga =
      known && !full && before.described_at !== null
        ? { ...known, title: known.title, coverUrl: manga.coverUrl ?? known.coverUrl }
        : { ...manga, rating: manga.rating ?? known?.rating ?? null, follows: manga.follows ?? known?.follows ?? null }
    const details = JSON.stringify(next)
    const changed = details !== before?.details
    const moved = before !== undefined && manga.latestKey !== null && manga.latestKey !== before.latest_key
    this.sql.run(
      `INSERT INTO listings (source_id, key, details, described_at, follows, latest_key, seen_at, look_at)
       VALUES (@sourceId, @key, @details, @describedAt, @follows, @latestKey, @now, @now)
       ON CONFLICT (source_id, key) DO UPDATE SET details = excluded.details, described_at = COALESCE(excluded.described_at, described_at),
         follows = excluded.follows, latest_key = COALESCE(excluded.latest_key, latest_key), seen_at = excluded.seen_at,
         look_at = CASE WHEN @moved = 1 THEN MIN(look_at, @now) ELSE look_at END`,
      {
        sourceId: manga.sourceId,
        key: manga.key,
        details,
        describedAt: full ? now : null,
        follows: next.follows ?? 0,
        latestKey: manga.latestKey,
        now,
        moved: moved ? 1 : 0
      }
    )
    return { isNew: before === undefined, changed }
  }

  removeListing(sourceId: string, key: string): void {
    this.sql.run('DELETE FROM listings WHERE source_id = ? AND key = ?', sourceId, key)
    this.sql.run('DELETE FROM chapter_checks WHERE source_id = ? AND listing_key = ?', sourceId, key)
  }

  patchListing(sourceId: string, key: string, patch: Partial<Pick<Listing, 'editionId' | 'lookedAt' | 'lookAt' | 'wantedAt' | 'proof' | 'provedAt' | 'proveAt' | 'failures' | 'problem'>>): void {
    const columns: Record<string, string> = {
      editionId: 'edition_id',
      lookedAt: 'looked_at',
      lookAt: 'look_at',
      wantedAt: 'wanted_at',
      proof: 'proof',
      provedAt: 'proved_at',
      proveAt: 'prove_at',
      failures: 'failures',
      problem: 'problem'
    }
    const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
    if (entries.length === 0) return
    this.sql.run(`UPDATE listings SET ${entries.map(([name]) => `${columns[name]} = ?`).join(', ')} WHERE source_id = ? AND key = ?`, ...entries.map(([, value]) => value), sourceId, key)
  }

  /** `languages` are the ones they were fetched in, or null for all there are. */
  setChapters(sourceId: string, key: string, list: ChapterList, languages: string[] | null, readable: number): string {
    const hash = createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 16)
    this.sql.run(
      'UPDATE listings SET chapters = ?, chapter_hash = ?, languages = ?, listed = ?, readable = ? WHERE source_id = ? AND key = ?',
      pack(list),
      hash,
      languages && JSON.stringify(languages),
      list.chapters.length,
      readable,
      sourceId,
      key
    )
    return hash
  }

  chapters(sourceId: string, key: string): ChapterList | null {
    const bytes = this.sql.value<Buffer | null>('SELECT chapters FROM listings WHERE source_id = ? AND key = ?', sourceId, key)
    return bytes ? unpack<ChapterList>(bytes) : null
  }

  /** Titles that are due for a look, the ones readers care about first. */
  dueLooks(sourceId: string, limit: number): Listing[] {
    return this.sql
      .all<ListingRow>(
        `SELECT ${LISTING} FROM listings WHERE source_id = ? AND look_at <= ?
         ORDER BY looked_at IS NOT NULL, wanted_at IS NULL, follows DESC, look_at LIMIT ?`,
        sourceId,
        this.now(),
        limit
      )
      .map(toListing)
  }

  dueProofs(sourceId: string, limit: number): Listing[] {
    return this.sql
      .all<ListingRow>(
        `SELECT ${LISTING} FROM listings WHERE source_id = ? AND prove_at <= ?
         ORDER BY proved_at IS NOT NULL, wanted_at IS NULL, follows DESC, prove_at LIMIT ?`,
        sourceId,
        this.now(),
        limit
      )
      .map(toListing)
  }

  /** How many titles of a source have been seen since then. */
  listed(sourceId: string, since: number): number {
    return this.sql.value<number>('SELECT COUNT(*) FROM listings WHERE source_id = ? AND seen_at >= ?', sourceId, since) ?? 0
  }

  /** Makes every title of a source due, with the ones somebody reads first. */
  lookAgain(sourceId: string): void {
    this.sql.run('UPDATE listings SET look_at = MIN(look_at, ?), described_at = NULL WHERE source_id = ? AND edition_id IS NOT NULL', this.now(), sourceId)
    this.sql.run('UPDATE listings SET look_at = MIN(look_at, ?) WHERE source_id = ? AND edition_id IS NULL', this.now(), sourceId)
  }

  /** Titles a source had once, but that weren't there any more when its whole list was read. */
  vanished(sourceId: string, before: number): string[] {
    return this.sql.all<{ key: string }>('SELECT key FROM listings WHERE source_id = ? AND seen_at < ? AND wanted_at IS NULL', sourceId, before).map(({ key }) => key)
  }

  // ─── Editions ─────────────────────────────────────────────────────────────

  /** The name an edition goes by now. */
  resolve(id: string): string {
    return this.sql.value<string>('SELECT edition_id FROM aliases WHERE id = ?', id) ?? id
  }

  edition(id: string): Edition | null {
    const row = this.sql.get<EditionRow>(`SELECT ${EDITION} FROM editions e WHERE e.id = ?`, this.resolve(id))
    return row ? toEdition(row) : null
  }

  editions(ids: readonly string[]): Edition[] {
    const rows = new Map(this.sql.all<EditionRow>(`SELECT ${EDITION} FROM editions e WHERE e.id IN ${IN_LIST}`, list(ids)).map((row) => [row.id, row]))
    return ids.flatMap((id) => (rows.has(id) ? [toEdition(rows.get(id)!)] : []))
  }

  /** Writes an edition together with everything it can be found by. */
  saveEdition(id: string, kind: EditionKind, details: SourceManga, createdAt: number): void {
    const now = this.now()
    this.sql.transaction(() => {
      this.sql.run(
        `INSERT INTO editions (id, kind, title, details, rating, status, demographic, year, language, score, follows, created_at)
         VALUES (@id, @kind, @title, @details, @rating, @status, @demographic, @year, @language, @score, @follows, @createdAt)
         ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, title = excluded.title, details = excluded.details, rating = excluded.rating,
           status = excluded.status, demographic = excluded.demographic, year = excluded.year, language = excluded.language,
           score = excluded.score, follows = excluded.follows, created_at = excluded.created_at`,
        {
          id,
          kind,
          title: details.title,
          details: JSON.stringify(details),
          rating: details.contentRating,
          status: details.status,
          demographic: details.demographic,
          year: details.year,
          language: details.originalLanguage,
          score: details.rating,
          follows: details.follows ?? 0,
          createdAt: createdAt || now
        }
      )
      const names = namesOf(details)
      const known = new Set(this.sql.all<{ plain: string }>('SELECT plain FROM names WHERE edition_id = ?', id).map(({ plain }) => plain))
      const wanted = new Set(names.map(({ plain }) => plain))
      for (const plain of known) if (!wanted.has(plain)) this.sql.run('DELETE FROM names WHERE edition_id = ? AND plain = ?', id, plain)
      for (const name of names) if (!known.has(name.plain)) this.sql.run('INSERT INTO names (edition_id, plain, bare, lang) VALUES (?, ?, ?, ?)', id, name.plain, name.bare, name.lang)
      this.sql.run('DELETE FROM links WHERE edition_id = ?', id)
      for (const [site, number] of Object.entries(details.externalIds)) if (number) this.sql.run('INSERT OR IGNORE INTO links (site, number, edition_id) VALUES (?, ?, ?)', site, number, id)
      this.sql.run('DELETE FROM edition_tags WHERE edition_id = ?', id)
      for (const tag of details.tags) {
        this.sql.run(
          `INSERT INTO tags (id, name, kind) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET kind = CASE WHEN kind = 'genre' THEN excluded.kind ELSE kind END`,
          tag.id,
          tag.name,
          tag.group
        )
        this.sql.run('INSERT OR IGNORE INTO edition_tags (tag_id, edition_id) VALUES (?, ?)', tag.id, id)
      }
    })
  }

  removeEdition(id: string): void {
    this.sql.run('DELETE FROM editions WHERE id = ?', id)
  }

  addAlias(id: string, editionId: string): void {
    this.sql.run('UPDATE aliases SET edition_id = ? WHERE edition_id = ?', editionId, id)
    this.sql.run('INSERT OR REPLACE INTO aliases (id, edition_id) VALUES (?, ?)', id, editionId)
  }

  /** Editions that share a name or a number with a title, without those the source has listed itself. */
  candidates(title: SourceManga): { edition: Edition; linked: boolean }[] {
    const bare = list([...new Set(namesOf(title).map((name) => name.bare))])
    const named = this.sql.all<{ id: string }>(`SELECT DISTINCT edition_id AS id FROM names WHERE bare IN ${IN_LIST} LIMIT 60`, bare).map(({ id }) => id)
    const linked = new Set(
      Object.entries(title.externalIds).flatMap(([site, number]) =>
        this.sql.all<{ id: string }>('SELECT edition_id AS id FROM links WHERE site = ? AND number = ? LIMIT 20', site, number).map(({ id }) => id)
      )
    )
    const own = new Set(
      this.sql
        .all<{ id: string }>(`SELECT DISTINCT edition_id AS id FROM listings WHERE source_id = ? AND key <> ? AND edition_id IN ${IN_LIST}`, title.sourceId, title.key, list([...named, ...linked]))
        .map(({ id }) => id)
    )
    const ids = [...new Set([...named, ...linked])].filter((id) => !own.has(id))
    return this.editions(ids).map((edition) => ({ edition, linked: linked.has(edition.id) }))
  }

  // ─── What can be read ─────────────────────────────────────────────────────

  /** `unchecked` are languages it is said to come in that nobody has looked at. */
  saveCoverage(editionId: string, rows: readonly LanguageCoverage[], unchecked: readonly string[], revision: string): void {
    this.sql.transaction(() => {
      for (const table of ['coverage', 'providers', 'edition_publishers']) this.sql.run(`DELETE FROM ${table} WHERE edition_id = ?`, editionId)
      for (const { language, state, readable, missing, latestAt, sources, publishers } of rows) {
        this.sql.run('INSERT INTO coverage (edition_id, language, state, readable, missing, latest_at) VALUES (?, ?, ?, ?, ?, ?)', editionId, language, state, readable, missing, latestAt)
        for (const [sourceId, count] of sources) this.sql.run('INSERT INTO providers (edition_id, language, source_id, readable) VALUES (?, ?, ?, ?)', editionId, language, sourceId, count)
        for (const publisher of publishers) this.sql.run('INSERT INTO edition_publishers (publisher, edition_id, language) VALUES (?, ?, ?)', publisher, editionId, language)
      }
      this.sql.run('UPDATE editions SET checked_at = ?, unchecked = ?, revision = ? WHERE id = ?', this.now(), unchecked.length ? `|${unchecked.join('|')}|` : '', revision, editionId)
    })
  }

  /** Nobody knows any more what can be read of it. */
  clearCoverage(editionId: string): void {
    for (const table of ['coverage', 'providers', 'edition_publishers']) this.sql.run(`DELETE FROM ${table} WHERE edition_id = ?`, editionId)
    this.sql.run(`UPDATE editions SET checked_at = NULL, unchecked = '*' WHERE id = ?`, editionId)
  }

  coverage(ids: readonly string[], languages: readonly string[]): CoverageRow[] {
    return this.sql
      .all<{ edition_id: string; language: string; state: Availability; readable: number; missing: number; latest_at: number | null }>(
        `SELECT * FROM coverage WHERE edition_id IN ${IN_LIST}${languages.length ? ` AND language IN ${IN_LIST}` : ''}`,
        list(ids),
        ...(languages.length ? [list(languages)] : [])
      )
      .map((row) => ({ editionId: row.edition_id, language: row.language, state: row.state, readable: row.readable, missing: row.missing, latestAt: row.latest_at }))
  }

  /** Who has chapters of some titles that can be read, by title and language. */
  providers(ids: readonly string[]): Map<string, string[]> {
    const rows = this.sql.all<{ edition_id: string; language: string; source_id: string }>(`SELECT edition_id, language, source_id FROM providers WHERE edition_id IN ${IN_LIST}`, list(ids))
    const found = new Map<string, string[]>()
    for (const { edition_id, language, source_id } of rows) {
      const name = `${edition_id}\n${language}`
      found.set(name, [...(found.get(name) ?? []), source_id])
    }
    return found
  }

  /** Titles that share the most with one, for when no source knows what is similar to it. */
  alike(id: string, limit: number): string[] {
    return this.sql
      .all<{ id: string }>(
        `SELECT t.edition_id AS id FROM edition_tags t JOIN editions e ON e.id = t.edition_id
         WHERE t.tag_id IN (SELECT tag_id FROM edition_tags WHERE edition_id = @id) AND t.edition_id <> @id
         GROUP BY t.edition_id ORDER BY COUNT(*) DESC, e.follows DESC LIMIT @limit`,
        { id, limit }
      )
      .map((row) => row.id)
  }

  // ─── Finding titles ───────────────────────────────────────────────────────

  private conditions(query: EditionQuery): { where: string; params: unknown[] } {
    const parts: string[] = []
    const params: unknown[] = []
    const add = (sql: string, ...values: unknown[]) => {
      parts.push(sql)
      params.push(...values)
    }
    add(`e.rating IN ${IN_LIST}`, list(query.ratings))
    if (query.ids) add(`e.id IN ${IN_LIST}`, list(query.ids))
    const included = query.included ?? []
    if (included.length) {
      const tagged = `(SELECT COUNT(*) FROM edition_tags t WHERE t.edition_id = e.id AND t.tag_id IN ${IN_LIST})`
      if (query.mode === 'OR') add(`${tagged} > 0`, list(included))
      else add(`${tagged} = ?`, list(included), new Set(included).size)
    }
    if (query.excluded?.length) add(`NOT EXISTS (SELECT 1 FROM edition_tags t WHERE t.edition_id = e.id AND t.tag_id IN ${IN_LIST})`, list(query.excluded))
    if (query.status?.length) add(`e.status IN ${IN_LIST}`, list(query.status))
    if (query.demographics?.length) add(`e.demographic IN ${IN_LIST}`, list(query.demographics))
    if (query.year) add('e.year = ?', query.year)
    if (query.originals?.length) add(`e.language IN ${IN_LIST}`, list(query.originals))
    if (query.publisher) add(`EXISTS (SELECT 1 FROM edition_publishers p WHERE p.edition_id = e.id AND p.publisher = ?${query.readIn?.length ? ` AND p.language IN ${IN_LIST}` : ''})`, query.publisher, ...(query.readIn?.length ? [list(query.readIn)] : []))
    if (query.createdSince) add('e.created_at >= ?', query.createdSince)
    if (query.readIn) {
      const readable = `EXISTS (SELECT 1 FROM providers p WHERE p.edition_id = e.id AND p.language IN ${IN_LIST} AND p.source_id NOT IN ${IN_LIST})`
      const unknown = ["e.unchecked = '*'", ...query.readIn.map(() => 'instr(e.unchecked, ?) > 0')].join(' OR ')
      if (query.unknownToo) add(`(${unknown} OR ${readable})`, ...query.readIn.map((language) => `|${language}|`), list(query.readIn), list(query.out ?? []))
      else add(readable, list(query.readIn), list(query.out ?? []))
    }
    if (query.updatedSince) {
      add(`EXISTS (SELECT 1 FROM coverage c WHERE c.edition_id = e.id AND c.latest_at >= ?${query.readIn ? ` AND c.language IN ${IN_LIST}` : ''})`, query.updatedSince, ...(query.readIn ? [list(query.readIn)] : []))
    }
    return { where: parts.join(' AND '), params }
  }

  find(query: EditionQuery): Edition[] {
    const { where, params } = this.conditions(query)
    const inLanguages = query.readIn?.length ? ` AND c.language IN ${IN_LIST}` : ''
    const latest = query.order === 'latest' ? `, (SELECT MAX(c.latest_at) FROM coverage c WHERE c.edition_id = e.id${inLanguages}) AS latest_at` : ''
    return this.sql
      .all<EditionRow>(
        `SELECT ${EDITION}${latest} FROM editions e WHERE ${where} ORDER BY ${ORDERS[query.order ?? 'popular']} LIMIT ? OFFSET ?`,
        ...(latest && inLanguages ? [list(query.readIn!)] : []),
        ...params,
        query.limit,
        query.offset ?? 0
      )
      .map(toEdition)
  }

  count(query: Omit<EditionQuery, 'limit' | 'offset' | 'order'>): number {
    const { where, params } = this.conditions({ ...query, limit: 0 })
    return this.sql.value<number>(`SELECT COUNT(*) FROM editions e WHERE ${where}`, ...params) ?? 0
  }

  /** Titles with all the words of a text in one of their names, which may be written together or apart. */
  named(text: string, limit: number): string[] {
    const words = text.split(/[^\p{L}\p{N}]+/u).map(plainTitle).filter(Boolean)
    const whole = words.join('')
    if (!whole) return []
    if (whole.length < 3) {
      // Too short for the index, so only the beginnings of names count.
      return this.sql.all<{ id: string }>('SELECT DISTINCT edition_id AS id FROM names WHERE plain >= ? AND plain < ? LIMIT ?', whole, `${whole}\u{10ffff}`, limit).map(({ id }) => id)
    }
    const long = words.filter((word) => word.length >= 3)
    const short = words.filter((word) => word.length < 3)
    const match = long.length ? long.map(quoted).join(' AND ') : quoted(whole)
    return this.sql
      .all<{ id: string }>(
        `SELECT DISTINCT n.edition_id AS id FROM name_search s JOIN names n ON n.id = s.rowid
         WHERE name_search MATCH ?${(long.length ? short : []).map(() => ' AND instr(n.plain, ?) > 0').join('')} LIMIT ?`,
        match,
        ...(long.length ? short : []),
        limit
      )
      .map(({ id }) => id)
  }

  /** Titles with a name that looks like a text, for when somebody is off by a few letters. */
  similar(text: string, limit: number): { id: string; likeness: number }[] {
    const wanted = trigrams(plainTitle(text))
    if (wanted.size < 3) return []
    const rows = this.sql.all<{ id: string; plain: string }>(
      `SELECT n.edition_id AS id, n.plain FROM name_search s JOIN names n ON n.id = s.rowid WHERE name_search MATCH ? ORDER BY bm25(name_search) LIMIT 300`,
      [...wanted].map(quoted).join(' OR ')
    )
    const best = new Map<string, number>()
    for (const { id, plain } of rows) {
      const own = trigrams(plain)
      const common = [...wanted].filter((part) => own.has(part)).length
      const likeness = (2 * common) / (wanted.size + own.size)
      if (likeness >= 0.5) best.set(id, Math.max(best.get(id) ?? 0, likeness))
    }
    return [...best].map(([id, likeness]) => ({ id, likeness })).toSorted((a, b) => b.likeness - a.likeness).slice(0, limit)
  }

  tags(): Tag[] {
    return this.sql
      .all<{ id: string; name: string; kind: TagGroup }>('SELECT * FROM tags t WHERE EXISTS (SELECT 1 FROM edition_tags e WHERE e.tag_id = t.id) ORDER BY name COLLATE NOCASE')
      .map(({ id, name, kind }) => ({ id, name, group: kind }))
  }

  totals(): { editions: number; checked: number; readable: number; chapters: number } {
    const count = (sql: string) => this.sql.value<number>(sql) ?? 0
    return {
      editions: count('SELECT COUNT(*) FROM editions'),
      checked: count('SELECT COUNT(*) FROM editions WHERE checked_at IS NOT NULL'),
      readable: count('SELECT COUNT(DISTINCT edition_id) FROM providers'),
      chapters: count('SELECT SUM(readable) FROM coverage')
    }
  }

  // ─── Chapters that have been opened ───────────────────────────────────────

  check(sourceId: string, chapterKey: string): ChapterCheck | null {
    const row = this.sql.get<{ ok: number; pages: number | null; sizes: string | null; problem: string | null; checked_at: number; retry_at: number | null }>(
      'SELECT * FROM chapter_checks WHERE source_id = ? AND chapter_key = ?',
      sourceId,
      chapterKey
    )
    return (
      row && {
        ok: row.ok === 1,
        pages: row.pages,
        sizes: row.sizes ? (JSON.parse(row.sizes) as ChapterCheck['sizes']) : [],
        problem: row.problem,
        checkedAt: row.checked_at,
        retryAt: row.retry_at
      }
    ) ?? null
  }

  saveCheck(sourceId: string, listingKey: string, chapterKey: string, check: { ok: boolean; pages: number | null; problem?: string | null; retryAt?: number | null }): void {
    this.sql.run(
      `INSERT INTO chapter_checks (source_id, chapter_key, listing_key, ok, pages, problem, checked_at, retry_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source_id, chapter_key) DO UPDATE SET ok = excluded.ok, sizes = CASE WHEN excluded.pages IS pages THEN sizes ELSE NULL END,
         pages = COALESCE(excluded.pages, pages), problem = excluded.problem, checked_at = excluded.checked_at, retry_at = excluded.retry_at`,
      sourceId,
      chapterKey,
      listingKey,
      check.ok ? 1 : 0,
      check.pages,
      check.problem ?? null,
      this.now(),
      check.retryAt ?? null
    )
  }

  saveSizes(sourceId: string, chapterKey: string, sizes: ChapterCheck['sizes']): void {
    this.sql.run('UPDATE chapter_checks SET sizes = ? WHERE source_id = ? AND chapter_key = ?', JSON.stringify(sizes), sourceId, chapterKey)
  }

  /** Chapters of a title that didn't open the last time, and that it is too early to try again. */
  broken(sourceId: string, listingKey: string): Set<string> {
    return new Set(
      this.sql
        .all<{ chapter_key: string }>('SELECT chapter_key FROM chapter_checks WHERE source_id = ? AND listing_key = ? AND ok = 0 AND retry_at > ?', sourceId, listingKey, this.now())
        .map((row) => row.chapter_key)
    )
  }

  // ─── Lists and facts ──────────────────────────────────────────────────────

  list(name: string): { items: string[]; fetchedAt: number } | null {
    const row = this.sql.get<{ items: string; fetched_at: number }>('SELECT items, fetched_at FROM lists WHERE name = ?', name)
    return row ? { items: JSON.parse(row.items) as string[], fetchedAt: row.fetched_at } : null
  }

  saveList(name: string, items: readonly string[]): void {
    this.sql.run('INSERT INTO lists (name, items, fetched_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET items = excluded.items, fetched_at = excluded.fetched_at', name, JSON.stringify(items), this.now())
  }

  fact<T>(name: string): T | null {
    const value = this.sql.value<string>('SELECT value FROM facts WHERE name = ?', name)
    return value === undefined ? null : (JSON.parse(value) as T)
  }

  saveFact(name: string, value: unknown): void {
    this.sql.run('INSERT INTO facts (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', name, JSON.stringify(value))
  }
}

const quoted = (text: string): string => `"${text.replaceAll('"', '""')}"`

function trigrams(text: string): Set<string> {
  const letters = [...text]
  return new Set(letters.slice(2).map((_, index) => letters.slice(index, index + 3).join('')))
}
