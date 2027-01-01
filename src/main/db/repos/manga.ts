import { canOpen, chapterLabel, coverageOf, summariseProgress } from '@shared/chapters'
import { titleKey } from '@shared/filenames'
import { KURO_SOURCE, LOCAL_SOURCE, makeId } from '@shared/ids'
import type { ReaderSettings, TitlePreference } from '@shared/settings'
import { chooseTitle, originalTitleOf } from '@shared/titles'
import type {
  DuplicateMatch,
  HomeLibrary,
  LibraryItem,
  LibraryStatus,
  LocalizedTitle,
  MangaCard,
  MangaDetails,
  MetadataEdit,
  SourceManga,
  TrackerId
} from '@shared/types'
import {
  coverOf,
  effectiveMetadata,
  parseJson,
  toCard,
  toChapter,
  toExternalIds,
  toLibraryItem,
  type ChapterRow,
  type MangaRow
} from '../rows'
import { IN_LIST, list, type Sql } from '../sql'

/** Library facts laid over cards that came straight from a provider. */
export type LibraryOverlay = Pick<
  MangaCard,
  | 'inLibrary'
  | 'favourite'
  | 'libraryStatus'
  | 'availability'
  | 'missingCount'
  | 'totalCount'
  | 'readCount'
  | 'unreadCount'
  | 'continueChapterId'
  | 'continueLabel'
  | 'continueProgress'
  | 'continueGap'
  | 'lastReadAt'
  | 'addedAt'
  | 'lastChapterAt'
> & { id: string }

export interface UpdateCandidate {
  id: string
  sourceId: string
  key: string
  title: string
  cover: string | null
  latestKey: string | null
  languages: string[]
  status: string
  notify: boolean
  checkedAt: number | null
}

/** One title's contribution to the taste profile behind recommendations. */
export interface TasteInput {
  id: string
  title: string
  sourceId: string
  key: string
  tags: { id: string; name: string }[]
  inLibrary: boolean
  favourite: boolean
  rating: number | null
  status: LibraryStatus | null
  ms: number
  lastReadAt: number | null
}

export class MangaRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  /** Stores what a source says about a series without touching anything the reader has set. */
  upsert(manga: SourceManga, languages: string[] = [], localPath: string | null = null): string {
    const id = makeId(manga.sourceId, manga.key)
    const now = this.now()
    const existing = this.row(id)
    const coverChanged = existing !== undefined && existing.cover_url !== manga.coverUrl
    const titles = [manga.title, ...manga.altTitles.map((entry) => entry.title)]
    const keys = [...new Set(titles.map(titleKey).filter((key) => key.length > 2))]
    this.sql.run(
      `INSERT INTO manga (
         id, source_id, source_key, title, alt_titles, original_title, title_keys, description, authors, artists,
         year, status, demographic, content_rating, original_language, available_languages, tags, cover_url, cover_rev,
         url, external_ids, rating, follows, latest_key, volume_order, long_strip, local_path, languages,
         created_at, updated_at
       ) VALUES (
         @id, @sourceId, @key, @title, @altTitles, @originalTitle, @titleKeys, @description, @authors, @artists,
         @year, @status, @demographic, @contentRating, @originalLanguage, @availableLanguages, @tags, @coverUrl, 1,
         @url, @externalIds, @rating, @follows, @latestKey, @volumeOrder, @longStrip, @localPath, @languages,
         @now, @now
       )
       ON CONFLICT (id) DO UPDATE SET
         title = excluded.title, alt_titles = excluded.alt_titles, original_title = excluded.original_title,
         title_keys = excluded.title_keys, description = excluded.description, authors = excluded.authors,
         artists = excluded.artists, year = excluded.year, status = excluded.status,
         demographic = excluded.demographic, content_rating = excluded.content_rating,
         original_language = excluded.original_language, available_languages = excluded.available_languages,
         tags = excluded.tags, cover_url = excluded.cover_url, cover_rev = cover_rev + @coverChanged,
         url = excluded.url, external_ids = excluded.external_ids,
         rating = COALESCE(excluded.rating, rating), follows = COALESCE(excluded.follows, follows),
         volume_order = excluded.volume_order, long_strip = MAX(long_strip, excluded.long_strip),
         local_path = COALESCE(excluded.local_path, local_path), updated_at = excluded.updated_at`,
      {
        id,
        sourceId: manga.sourceId,
        key: manga.key,
        title: manga.title,
        altTitles: JSON.stringify(manga.altTitles),
        originalTitle: manga.originalTitle,
        titleKeys: `|${keys.join('|')}|`,
        description: manga.description,
        authors: JSON.stringify(manga.authors),
        artists: JSON.stringify(manga.artists),
        year: manga.year,
        status: manga.status,
        demographic: manga.demographic,
        contentRating: manga.contentRating,
        originalLanguage: manga.originalLanguage,
        availableLanguages: JSON.stringify(manga.availableLanguages),
        tags: JSON.stringify(manga.tags),
        coverUrl: manga.coverUrl,
        coverChanged: coverChanged ? 1 : 0,
        url: manga.url,
        externalIds: JSON.stringify(manga.externalIds),
        rating: manga.rating,
        follows: manga.follows,
        latestKey: manga.latestKey,
        volumeOrder: manga.volumeOrder ? 1 : 0,
        longStrip: manga.longStrip ? 1 : 0,
        localPath,
        languages: JSON.stringify(languages),
        now
      }
    )
    return id
  }

  row(id: string): MangaRow | undefined {
    return this.sql.get<MangaRow>('SELECT * FROM manga WHERE id = ?', id)
  }

  card(id: string): MangaCard | null {
    const row = this.row(id)
    return row ? toCard(row) : null
  }

  details(id: string): MangaDetails | null {
    const row = this.row(id)
    if (!row) return null
    const meta = effectiveMetadata(row)
    const collections = this.sql
      .all<{ collection_id: number }>('SELECT collection_id FROM collection_items WHERE manga_id = ?', id)
      .map((entry) => entry.collection_id)
    const trackers = this.sql.all<{ tracker: TrackerId; remote_id: number; synced_at: number | null }>(
      'SELECT tracker, remote_id, synced_at FROM tracker_links WHERE manga_id = ?',
      id
    )
    return {
      ...toLibraryItem(row, collections),
      description: meta.description,
      altTitles: parseJson<LocalizedTitle[]>(row.alt_titles, []),
      originalTitle: meta.originalTitle,
      artists: meta.artists,
      originalLanguage: row.original_language,
      availableLanguages: parseJson<string[]>(row.available_languages, []),
      tagDetails: meta.tags,
      notes: row.notes,
      selectedLanguages: parseJson<string[]>(row.languages, []),
      readerSettings: parseJson<Partial<ReaderSettings> | null>(row.reader_settings, null),
      externalIds: toExternalIds(row.external_ids),
      trackers: trackers.map((link) => ({ tracker: link.tracker, remoteId: link.remote_id, syncedAt: link.synced_at })),
      chaptersCheckedAt: row.chapters_checked_at,
      hasMetadataEdits: meta.edited,
      hasCustomCover: row.custom_cover !== null && row.source_id !== LOCAL_SOURCE,
      notifyUpdates: row.notify_updates === 1,
      longStrip: row.long_strip === 1,
      volumeOrder: row.volume_order === 1,
      canDownload: row.source_id !== LOCAL_SOURCE && row.source_id !== KURO_SOURCE,
      isLocal: row.source_id === LOCAL_SOURCE
    }
  }

  library(): LibraryItem[] {
    const memberships = new Map<string, number[]>()
    for (const { manga_id, collection_id } of this.sql.all<{ manga_id: string; collection_id: number }>(
      'SELECT manga_id, collection_id FROM collection_items'
    )) {
      const ids = memberships.get(manga_id)
      if (ids) ids.push(collection_id)
      else memberships.set(manga_id, [collection_id])
    }
    return this.sql
      .all<MangaRow>('SELECT * FROM manga WHERE in_library = 1')
      .map((row) => toLibraryItem(row, memberships.get(row.id) ?? []))
  }

  overlays(ids: string[]): LibraryOverlay[] {
    return this.sql.all<MangaRow>(`SELECT * FROM manga WHERE id IN ${IN_LIST}`, list(ids)).map((row) => {
      const card = toCard(row)
      return {
        id: card.id,
        inLibrary: card.inLibrary,
        favourite: card.favourite,
        libraryStatus: card.libraryStatus,
        availability: card.availability,
        missingCount: card.missingCount,
        totalCount: card.totalCount,
        readCount: card.readCount,
        unreadCount: card.unreadCount,
        continueChapterId: card.continueChapterId,
        continueLabel: card.continueLabel,
        continueProgress: card.continueProgress,
        continueGap: card.continueGap,
        lastReadAt: card.lastReadAt,
        addedAt: card.addedAt,
        lastChapterAt: card.lastChapterAt
      }
    })
  }

  home(limit: number): HomeLibrary {
    const cards = (where: string, order: string) =>
      this.sql.all<MangaRow>(`SELECT * FROM manga WHERE ${where} ORDER BY ${order} LIMIT ?`, limit).map((row) => toCard(row))
    const fresh = this.sql.all<ChapterRow>(
      `SELECT c.* FROM chapters c JOIN manga m ON m.id = c.manga_id
       WHERE m.in_library = 1 AND c.read = 0 AND c.missing = 0 AND c.added_at > m.added_at + 60000
         AND (c.access = 'pages' OR (c.access = 'site' AND c.uploaded_at IS NOT NULL))
       ORDER BY c.added_at DESC, CAST(c.number AS REAL) DESC LIMIT 200`
    )
    const seen = new Set<string>()
    const newChapters: HomeLibrary['newChapters'] = []
    for (const row of fresh) {
      const key = `${row.manga_id}/${row.number ?? row.id}`
      if (seen.has(key) || newChapters.length >= limit) continue
      seen.add(key)
      const manga = this.card(row.manga_id)
      if (manga) newChapters.push({ manga, chapter: toChapter(row), label: chapterLabel(row) })
    }
    return {
      continueReading: cards('last_read_at IS NOT NULL AND continue_chapter_id IS NOT NULL', 'last_read_at DESC'),
      recentlyUpdated: cards('in_library = 1 AND last_chapter_at IS NOT NULL', 'last_chapter_at DESC'),
      newChapters,
      recentlyAdded: cards('in_library = 1', 'added_at DESC'),
      favourites: cards('in_library = 1 AND favourite = 1', 'COALESCE(last_read_at, added_at) DESC'),
      libraryCount: this.sql.value<number>('SELECT COUNT(*) FROM manga WHERE in_library = 1') ?? 0
    }
  }

  // ─── Library state ────────────────────────────────────────────────────────

  add(id: string, status: LibraryStatus | null): void {
    this.sql.run(
      `UPDATE manga SET in_library = 1, added_at = COALESCE(CASE WHEN in_library = 1 THEN added_at END, ?),
         library_status = ? WHERE id = ?`,
      this.now(),
      status,
      id
    )
  }

  remove(ids: string[]): void {
    this.sql.transaction(() => {
      this.sql.run(`DELETE FROM collection_items WHERE manga_id IN ${IN_LIST}`, list(ids))
      this.sql.run(
        `UPDATE manga SET in_library = 0, library_status = NULL, favourite = 0, added_at = NULL WHERE id IN ${IN_LIST}`,
        list(ids)
      )
    })
  }

  setStatus(ids: string[], status: LibraryStatus | null): void {
    const now = this.now()
    this.sql.run(
      `UPDATE manga SET library_status = @status, in_library = 1, added_at = COALESCE(added_at, @now),
         completed_at = CASE WHEN @status = 'completed' THEN COALESCE(completed_at, @now) ELSE NULL END
       WHERE id IN (SELECT value FROM json_each(@ids))`,
      { status, now, ids: list(ids) }
    )
  }

  /** Favouriting something also keeps it in the library. */
  setFavourite(ids: string[], favourite: boolean): void {
    this.sql.run(
      `UPDATE manga SET favourite = @favourite,
         in_library = CASE WHEN @favourite = 1 THEN 1 ELSE in_library END,
         added_at = CASE WHEN @favourite = 1 THEN COALESCE(added_at, @now) ELSE added_at END
       WHERE id IN (SELECT value FROM json_each(@ids))`,
      { favourite: favourite ? 1 : 0, now: this.now(), ids: list(ids) }
    )
  }

  setRating(id: string, rating: number | null): void {
    this.sql.run('UPDATE manga SET personal_rating = ? WHERE id = ?', rating, id)
  }

  setNotes(id: string, notes: string): void {
    this.sql.run('UPDATE manga SET notes = ? WHERE id = ?', notes, id)
  }

  setNotify(id: string, notify: boolean): void {
    this.sql.run('UPDATE manga SET notify_updates = ? WHERE id = ?', notify ? 1 : 0, id)
  }

  setLanguages(id: string, languages: string[]): void {
    this.sql.run('UPDATE manga SET languages = ? WHERE id = ?', JSON.stringify(languages), id)
  }

  setReader(id: string, settings: Partial<ReaderSettings> | null): void {
    const value = settings && Object.keys(settings).length ? JSON.stringify(settings) : null
    this.sql.run('UPDATE manga SET reader_settings = ? WHERE id = ?', value, id)
  }

  /** Remembers what the pages of a series have shown, which its source may not know. */
  noteLongStrip(id: string): void {
    this.sql.run('UPDATE manga SET long_strip = 1 WHERE id = ?', id)
  }

  setEdits(id: string, edits: MetadataEdit | null): void {
    const value = edits && Object.keys(edits).length ? JSON.stringify(edits) : null
    this.sql.run('UPDATE manga SET edits = ? WHERE id = ?', value, id)
  }

  updateCustomTags(ids: string[], add: string[], remove: string[]): void {
    const removed = new Set(remove.map((tag) => tag.toLowerCase()))
    this.sql.transaction(() => {
      for (const id of ids) {
        const row = this.row(id)
        if (!row) continue
        const tags = parseJson<string[]>(row.custom_tags, []).filter((tag) => !removed.has(tag.toLowerCase()))
        for (const tag of add) {
          if (!tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) tags.push(tag)
        }
        this.sql.run('UPDATE manga SET custom_tags = ? WHERE id = ?', JSON.stringify(tags), id)
      }
    })
  }

  setCustomCover(id: string, file: string | null): string | null {
    const previous = this.row(id)?.custom_cover ?? null
    this.sql.run('UPDATE manga SET custom_cover = ?, cover_rev = cover_rev + 1 WHERE id = ?', file, id)
    return previous
  }

  setChecked(id: string, latestKey: string | null): void {
    this.sql.run('UPDATE manga SET chapters_checked_at = ?, latest_key = ? WHERE id = ?', this.now(), latestKey, id)
  }

  /** The source of a series doesn't answer. What could be read before counts as down until the next look at it succeeds. */
  setDown(id: string): void {
    this.sql.run(`UPDATE manga SET availability = 'down' WHERE id = ? AND availability IN ('available', 'partial')`, id)
  }

  touchRead(id: string): void {
    this.sql.run('UPDATE manga SET last_read_at = ? WHERE id = ?', this.now(), id)
  }

  /** Re-derives display titles after the title preference changes. */
  retitle(preference: TitlePreference): void {
    this.sql.transaction(() => {
      for (const row of this.sql.all<MangaRow>('SELECT * FROM manga')) {
        const titles = parseJson<LocalizedTitle[]>(row.alt_titles, [])
        if (titles.length === 0) continue
        const title = chooseTitle(titles, preference, row.original_language)
        if (title !== row.title) {
          this.sql.run(
            'UPDATE manga SET title = ?, original_title = ? WHERE id = ?',
            title,
            originalTitleOf(titles, row.original_language) ?? row.original_title,
            row.id
          )
        }
      }
    })
  }

  /** Refreshes the cached counters shown on cards. `looked` says that the source has just listed the chapters. */
  recount(ids: string[], looked = false): void {
    this.sql.transaction(() => {
      for (const id of ids) {
        const row = this.row(id)
        if (!row) continue
        const languages = parseJson<string[]>(row.languages, [])
        const chapters = this.sql
          .all<ChapterRow>(
            `SELECT c.*, d.status AS download_status FROM chapters c
             LEFT JOIN downloads d ON d.chapter_id = c.id WHERE c.manga_id = ? AND c.missing = 0`,
            id
          )
          .filter((chapter) => languages.length === 0 || chapter.path !== null || languages.includes(chapter.language))
        const known = chapters.map(toChapter)
        const volumeOrder = row.volume_order === 1
        const progress = summariseProgress(known, volumeOrder)
        // Files are all there is of a local series. Before the first look at a source, an empty list says nothing.
        const coverage = row.source_id === LOCAL_SOURCE || (!looked && row.chapters_checked_at === null && known.length === 0) ? null : coverageOf(known, volumeOrder)
        // Reading on from the cache doesn't mean that the source is back.
        const availability = !looked && row.availability === 'down' ? row.availability : (coverage?.state ?? null)
        const next = progress.continueWith
        const fraction = next?.pageCount && next.page > 0 ? Math.min(1, (next.page + 1) / next.pageCount) : 0
        // The websites of publishers don't always say when a chapter came out. When Kuro heard of it is no substitute.
        const latest = chapters
          .filter((chapter) => canOpen(chapter))
          .reduce((max, chapter) => Math.max(max, chapter.uploaded_at ?? (chapter.access === 'pages' ? chapter.added_at : 0)), 0)
        this.sql.run(
          `UPDATE manga SET total_count = ?, read_count = ?, downloaded_count = ?, continue_chapter_id = ?,
             continue_label = ?, continue_progress = ?, continue_gap = ?, last_chapter_at = ?, availability = ?,
             missing_count = ? WHERE id = ?`,
          progress.total,
          progress.read,
          chapters.filter((chapter) => chapter.download_status === 'completed').length,
          next?.id ?? null,
          next ? chapterLabel(next) : null,
          fraction,
          progress.skipped,
          latest || null,
          availability,
          coverage?.missing ?? 0,
          id
        )
      }
    })
  }

  // ─── Lookups for other services ───────────────────────────────────────────

  updateCandidates(ids: string[] | null, statuses: LibraryStatus[], skipFinished: boolean): UpdateCandidate[] {
    const rows = ids
      ? this.sql.all<MangaRow>(`SELECT * FROM manga WHERE id IN ${IN_LIST} AND source_id <> ?`, list(ids), LOCAL_SOURCE)
      : this.sql
          .all<MangaRow>('SELECT * FROM manga WHERE in_library = 1 AND source_id <> ?', LOCAL_SOURCE)
          .filter(
            (row) =>
              (row.library_status === null || statuses.includes(row.library_status)) &&
              !(skipFinished && row.status === 'completed' && row.chapters_checked_at !== null)
          )
    return rows.map((row) => ({
      id: row.id,
      sourceId: row.source_id,
      key: row.source_key,
      title: effectiveMetadata(row).title,
      cover: coverOf(row),
      latestKey: row.latest_key,
      languages: parseJson<string[]>(row.languages, []),
      status: row.status,
      notify: row.notify_updates === 1,
      checkedAt: row.chapters_checked_at
    }))
  }

  tasteInputs(): TasteInput[] {
    return this.sql
      .all<MangaRow & { ms: number }>(
        `SELECT m.*, COALESCE(s.ms, 0) AS ms FROM manga m
         LEFT JOIN (SELECT manga_id, SUM(active_ms) AS ms FROM reading_sessions GROUP BY manga_id) s ON s.manga_id = m.id
         WHERE m.in_library = 1 OR s.ms > 0`
      )
      .map((row) => {
        const meta = effectiveMetadata(row)
        return {
          id: row.id,
          title: meta.title,
          sourceId: row.source_id,
          key: row.source_key,
          tags: meta.tags.map((tag) => ({ id: tag.id, name: tag.name })),
          inLibrary: row.in_library === 1,
          favourite: row.favourite === 1,
          rating: row.personal_rating,
          status: row.library_status,
          ms: row.ms,
          lastReadAt: row.last_read_at
        }
      })
  }

  duplicates(id: string | null, titles: string[]): DuplicateMatch[] {
    const matches = new Map<string, DuplicateMatch>()
    const add = (row: MangaRow, kind: DuplicateMatch['kind']) => {
      if (matches.has(row.id)) return
      matches.set(row.id, {
        id: row.id,
        title: effectiveMetadata(row).title,
        cover: coverOf(row),
        sourceId: row.source_id,
        kind
      })
    }
    if (id) {
      const exact = this.row(id)
      if (exact?.in_library === 1) add(exact, 'exact')
    }
    for (const key of new Set(titles.map(titleKey))) {
      if (key.length < 4) continue
      for (const row of this.sql.all<MangaRow>(
        `SELECT * FROM manga WHERE in_library = 1 AND id <> ? AND title_keys LIKE ? LIMIT 5`,
        id ?? '',
        `%|${key}|%`
      )) {
        add(row, 'similar')
      }
    }
    return [...matches.values()]
  }

  findByExternalId(tracker: TrackerId, remoteId: number): string | null {
    const field = tracker === 'anilist' ? '$.anilist' : '$.mal'
    return (
      this.sql.value<string>(
        `SELECT m.id FROM manga m WHERE json_extract(m.external_ids, ?) = ? ORDER BY m.in_library DESC LIMIT 1`,
        field,
        remoteId
      ) ?? null
    )
  }

  localByPath(path: string): string | null {
    return this.sql.value<string>('SELECT id FROM manga WHERE local_path = ? COLLATE NOCASE', path) ?? null
  }

  /** Deletes series outright, with their chapters and history. Used for local files only. */
  deleteSeries(ids: string[]): { localPath: string | null; customCover: string | null }[] {
    return this.sql.transaction(() => {
      const rows = this.sql.all<MangaRow>(`SELECT * FROM manga WHERE id IN ${IN_LIST}`, list(ids))
      this.sql.run(`DELETE FROM manga WHERE id IN ${IN_LIST}`, list(ids))
      return rows.map((row) => ({ localPath: row.local_path, customCover: row.custom_cover }))
    })
  }

  /** Forgets series that were only browsed and never read, saved or annotated. */
  prune(olderThan: number): number {
    return this.sql.run(
      `DELETE FROM manga WHERE in_library = 0 AND updated_at < ?
         AND personal_rating IS NULL AND notes = ''
         AND NOT EXISTS (SELECT 1 FROM history h WHERE h.manga_id = manga.id)
         AND NOT EXISTS (SELECT 1 FROM reading_sessions s WHERE s.manga_id = manga.id)
         AND NOT EXISTS (SELECT 1 FROM downloads d WHERE d.manga_id = manga.id)
         AND NOT EXISTS (SELECT 1 FROM page_bookmarks b WHERE b.manga_id = manga.id)`,
      olderThan
    ).changes
  }

  coverFiles(): string[] {
    return this.sql
      .all<{ custom_cover: string }>('SELECT custom_cover FROM manga WHERE custom_cover IS NOT NULL')
      .map((row) => row.custom_cover)
  }
}
