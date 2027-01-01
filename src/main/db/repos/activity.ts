import { chapterLabel } from '@shared/chapters'
import { dayKey, parseDay, shiftDay } from '@shared/format'
import type {
  DayStat,
  GoalKind,
  GoalProgress,
  Goals,
  HistoryEntry,
  LibraryStatus,
  MonthSummary,
  PageBookmark,
  SessionTick,
  StatsReport
} from '@shared/types'
import { coverOf, effectiveMetadata, type MangaRow } from '../rows'
import { escapeLike, IN_LIST, list, type Sql } from '../sql'

/** A day counts towards a streak after this much reading, or after finishing any chapter. */
const STREAK_MS = 60_000

interface ActivityRow {
  day: string
  manga_id: string
  ms: number
  pages: number
  chapters: number
}

export class ActivityRepo {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number
  ) {}

  // ─── History ──────────────────────────────────────────────────────────────

  history(offset: number, limit: number, text: string): { items: HistoryEntry[]; total: number } {
    const pattern = `%${escapeLike(text.trim())}%`
    const where = `FROM history h JOIN manga m ON m.id = h.manga_id JOIN chapters c ON c.id = h.chapter_id
      WHERE m.title LIKE @pattern ESCAPE '\\' OR COALESCE(json_extract(m.edits, '$.title'), '') LIKE @pattern ESCAPE '\\'`
    const rows = this.sql.all<
      Pick<MangaRow, 'id' | 'cover_url' | 'custom_cover' | 'cover_rev' | 'title'> & {
        chapter_id: string
        display_title: string
        read_at: number
        page: number
        finished: number
        number: string | null
        volume: string | null
        chapter_title: string | null
        page_count: number | null
        missing: number
      }
    >(
      `SELECT m.id, m.cover_url, m.custom_cover, m.cover_rev, COALESCE(json_extract(m.edits, '$.title'), m.title) AS display_title,
         h.chapter_id, h.read_at, h.page, h.finished, c.number, c.volume, c.title AS chapter_title, c.page_count, c.missing
       ${where} ORDER BY h.read_at DESC LIMIT @limit OFFSET @offset`,
      { pattern, limit, offset }
    )
    return {
      total: this.sql.value<number>(`SELECT COUNT(*) ${where}`, { pattern }) ?? 0,
      items: rows.map((row) => ({
        chapterId: row.chapter_id,
        mangaId: row.id,
        mangaTitle: row.display_title,
        cover: coverOf(row),
        chapterLabel: chapterLabel({ number: row.number, volume: row.volume, title: row.chapter_title }),
        chapterTitle: row.chapter_title,
        readAt: row.read_at,
        page: row.page,
        pageCount: row.page_count,
        finished: row.finished === 1,
        available: row.missing === 0
      }))
    }
  }

  removeHistory(chapterIds: string[]): void {
    this.sql.run(`DELETE FROM history WHERE chapter_id IN ${IN_LIST}`, list(chapterIds))
  }

  /** Clears the log and the "last read" times derived from it. Reading progress is untouched. */
  clearHistory(): void {
    this.sql.transaction(() => {
      this.sql.run('DELETE FROM history')
      this.sql.run('UPDATE manga SET last_read_at = NULL')
    })
  }

  // ─── Page bookmarks ───────────────────────────────────────────────────────

  bookmarks(mangaId: string | null): PageBookmark[] {
    return this.sql
      .all<
        MangaRow & {
          bookmark_id: number
          chapter_id: string
          page: number
          note: string
          bookmarked_at: number
          number: string | null
          volume: string | null
          chapter_title: string | null
        }
      >(
        `SELECT m.*, b.id AS bookmark_id, b.chapter_id, b.page, b.note, b.created_at AS bookmarked_at,
           c.number, c.volume, c.title AS chapter_title
         FROM page_bookmarks b JOIN manga m ON m.id = b.manga_id JOIN chapters c ON c.id = b.chapter_id
         WHERE @mangaId IS NULL OR b.manga_id = @mangaId ORDER BY b.created_at DESC`,
        { mangaId }
      )
      .map((row) => ({
        id: row.bookmark_id,
        mangaId: row.id,
        mangaTitle: effectiveMetadata(row).title,
        cover: coverOf(row),
        chapterId: row.chapter_id,
        chapterLabel: chapterLabel({ number: row.number, volume: row.volume, title: row.chapter_title }),
        page: row.page,
        note: row.note,
        createdAt: row.bookmarked_at
      }))
  }

  pageBookmarks(chapterId: string): number[] {
    return this.sql
      .all<{ page: number }>('SELECT page FROM page_bookmarks WHERE chapter_id = ? ORDER BY page', chapterId)
      .map((row) => row.page)
  }

  toggleBookmark(chapterId: string, page: number): number[] {
    const removed = this.sql.run('DELETE FROM page_bookmarks WHERE chapter_id = ? AND page = ?', chapterId, page).changes
    if (!removed) {
      this.sql.run(
        `INSERT INTO page_bookmarks (manga_id, chapter_id, page, created_at)
         SELECT manga_id, id, ?, ? FROM chapters WHERE id = ?`,
        page,
        this.now(),
        chapterId
      )
    }
    return this.pageBookmarks(chapterId)
  }

  setBookmarkNote(id: number, note: string): void {
    this.sql.run('UPDATE page_bookmarks SET note = ? WHERE id = ?', note, id)
  }

  removeBookmarks(ids: number[]): void {
    this.sql.run(`DELETE FROM page_bookmarks WHERE id IN ${IN_LIST}`, list(ids))
  }

  // ─── Reading sessions ─────────────────────────────────────────────────────

  recordTick(tick: SessionTick): void {
    const now = this.now()
    this.sql.run(
      `INSERT INTO reading_sessions (session_id, chapter_id, manga_id, day, started_at, ended_at, active_ms, pages, finished)
       SELECT @sessionId, id, manga_id, @day, @startedAt, @now, @activeMs, @pages, @finished FROM chapters WHERE id = @chapterId
       ON CONFLICT (session_id, chapter_id, day) DO UPDATE SET ended_at = excluded.ended_at,
         active_ms = active_ms + excluded.active_ms, pages = pages + excluded.pages,
         finished = MAX(finished, excluded.finished)`,
      {
        sessionId: tick.sessionId,
        chapterId: tick.chapterId,
        day: dayKey(now),
        startedAt: now - tick.activeMs,
        now,
        activeMs: tick.activeMs,
        pages: tick.pages,
        finished: tick.finishedChapter ? 1 : 0
      }
    )
  }

  /** Records goals reached for the first time in the current period and returns them. */
  awardGoals(goals: Goals): GoalProgress[] {
    const now = this.now()
    const today = dayKey(now)
    const periods: Record<GoalKind, string> = {
      dailyMinutes: today,
      weeklyChapters: mondayOf(today),
      monthlyChapters: today.slice(0, 7),
      yearlyCompleted: today.slice(0, 4)
    }
    return this.goalProgress(goals).filter(
      (goal) =>
        goal.current >= goal.target &&
        this.sql.run(
          'INSERT OR IGNORE INTO goal_awards (kind, period, awarded_at) VALUES (?, ?, ?)',
          goal.kind,
          periods[goal.kind],
          now
        ).changes > 0
    )
  }

  private goalProgress(goals: Goals): GoalProgress[] {
    const today = dayKey(this.now())
    const since = (day: string) =>
      this.sql.get<{ ms: number; chapters: number }>(
        `SELECT COALESCE(SUM(active_ms), 0) AS ms, COUNT(DISTINCT CASE WHEN finished = 1 THEN chapter_id END) AS chapters
         FROM reading_sessions WHERE day >= ?`,
        day
      )!
    const current: Record<GoalKind, () => number> = {
      dailyMinutes: () => Math.floor(since(today).ms / 60_000),
      weeklyChapters: () => since(mondayOf(today)).chapters,
      monthlyChapters: () => since(`${today.slice(0, 7)}-01`).chapters,
      yearlyCompleted: () =>
        this.sql.value<number>(
          'SELECT COUNT(*) FROM manga WHERE completed_at >= ?',
          parseDay(`${today.slice(0, 4)}-01-01`).getTime()
        ) ?? 0
    }
    return (Object.entries(goals) as [GoalKind, number | null][])
      .filter((entry): entry is [GoalKind, number] => entry[1] !== null && entry[1] > 0)
      .map(([kind, target]) => ({ kind, target, current: current[kind]() }))
  }

  // ─── Statistics ───────────────────────────────────────────────────────────

  report(year: number | null, goals: Goals): StatsReport {
    const now = this.now()
    const today = dayKey(now)
    const activity = this.sql.all<ActivityRow>(
      `SELECT day, manga_id, SUM(active_ms) AS ms, SUM(pages) AS pages, SUM(finished) AS chapters
       FROM reading_sessions GROUP BY day, manga_id`
    )
    const manga = new Map(
      this.sql
        .all<MangaRow>(
          `SELECT * FROM manga WHERE in_library = 1 OR id IN (SELECT DISTINCT manga_id FROM reading_sessions)`
        )
        .map((row) => [row.id, { row, meta: effectiveMetadata(row) }])
    )
    const library = [...manga.values()].filter(({ row }) => row.in_library === 1)

    const days = new Map<string, DayStat>()
    for (const row of activity) {
      const entry = days.get(row.day) ?? { day: row.day, ms: 0, pages: 0, chapters: 0 }
      entry.ms += row.ms
      entry.pages += row.pages
      entry.chapters += row.chapters
      days.set(row.day, entry)
    }
    const dayStat = (day: string): DayStat => days.get(day) ?? { day, ms: 0, pages: 0, chapters: 0 }
    const range = (from: string, length: number) => Array.from({ length }, (_, i) => dayStat(shiftDay(from, i)))

    const totalMs = activity.reduce((sum, row) => sum + row.ms, 0)
    const firstDay = [...days.keys()].sort()[0]
    const daysSinceStart = firstDay
      ? Math.round((parseDay(today).getTime() - parseDay(firstDay).getTime()) / 86_400_000) + 1
      : 0
    const qualifying = new Set(
      [...days.values()].filter((day) => day.ms >= STREAK_MS || day.chapters > 0).map((day) => day.day)
    )
    const ratings = library.map(({ row }) => row.personal_rating).filter((rating): rating is number => rating !== null)

    const msByManga = new Map<string, { ms: number; chapters: number }>()
    for (const row of activity) {
      const entry = msByManga.get(row.manga_id) ?? { ms: 0, chapters: 0 }
      entry.ms += row.ms
      entry.chapters += row.chapters
      msByManga.set(row.manga_id, entry)
    }

    const genres = new Map<string, { name: string; count: number; ms: number }>()
    const authors = new Map<string, { name: string; ms: number; titles: number }>()
    for (const { row, meta } of manga.values()) {
      const ms = msByManga.get(row.id)?.ms ?? 0
      for (const tag of meta.tags) {
        if (tag.group !== 'genre') continue
        const entry = genres.get(tag.name) ?? { name: tag.name, count: 0, ms: 0 }
        entry.count += 1
        entry.ms += ms
        genres.set(tag.name, entry)
      }
      if (ms === 0) continue
      for (const name of meta.authors) {
        const entry = authors.get(name) ?? { name, ms: 0, titles: 0 }
        entry.ms += ms
        entry.titles += 1
        authors.set(name, entry)
      }
    }

    const statuses = new Map<LibraryStatus | 'uncategorised', number>()
    for (const { row } of library) {
      const status = row.library_status ?? 'uncategorised'
      statuses.set(status, (statuses.get(status) ?? 0) + 1)
    }

    const years = [...new Set([Number(today.slice(0, 4)), ...[...days.keys()].map((day) => Number(day.slice(0, 4)))])]
    const yearShown = year ?? Number(today.slice(0, 4))
    const yearLength =
      Math.round((parseDay(`${yearShown + 1}-01-01`).getTime() - parseDay(`${yearShown}-01-01`).getTime()) / 86_400_000)

    const hours = Array.from({ length: 24 }, () => 0)
    for (const row of this.sql.all<{ hour: string; ms: number }>(
      `SELECT strftime('%H', started_at / 1000, 'unixepoch', 'localtime') AS hour, SUM(active_ms) AS ms
       FROM reading_sessions GROUP BY hour`
    )) {
      hours[Number(row.hour)] = row.ms
    }

    return {
      totals: {
        library: library.length,
        completed: library.filter(({ row }) => row.library_status === 'completed').length,
        chaptersRead:
          this.sql.value<number>('SELECT COUNT(DISTINCT chapter_id) FROM reading_sessions WHERE finished = 1') ?? 0,
        chaptersMarked: this.sql.value<number>('SELECT COALESCE(SUM(read_count), 0) FROM manga') ?? 0,
        pagesRead: activity.reduce((sum, row) => sum + row.pages, 0),
        readingMs: totalMs,
        averageDailyMs: daysSinceStart ? totalMs / daysSinceStart : 0,
        activeDays: qualifying.size,
        ...streaks(qualifying, today),
        averageRating: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null,
        ratedCount: ratings.length
      },
      week: range(shiftDay(today, -6), 7),
      month: range(shiftDay(today, -29), 30),
      year: range(`${yearShown}-01-01`, yearLength),
      yearShown,
      years: years.sort((a, b) => b - a),
      hours,
      genres: [...genres.values()].sort((a, b) => b.ms - a.ms || b.count - a.count).slice(0, 12),
      statuses: [...statuses].map(([status, count]) => ({ status, count })),
      topManga: [...msByManga]
        .filter(([id, entry]) => entry.ms > 0 && manga.has(id))
        .sort((a, b) => b[1].ms - a[1].ms)
        .slice(0, 8)
        .map(([id, entry]) => {
          const { row, meta } = manga.get(id)!
          return { id, title: meta.title, cover: coverOf(row), ...entry }
        }),
      topAuthors: [...authors.values()].sort((a, b) => b.ms - a.ms).slice(0, 8),
      goals: this.goalProgress(goals),
      months: this.months(activity, manga)
    }
  }

  private months(
    activity: ActivityRow[],
    manga: Map<string, { row: MangaRow; meta: ReturnType<typeof effectiveMetadata> }>
  ): MonthSummary[] {
    const months = new Map<string, ActivityRow[]>()
    for (const row of activity) {
      const month = row.day.slice(0, 7)
      const rows = months.get(month)
      if (rows) rows.push(row)
      else months.set(month, [row])
    }
    return [...months]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .slice(0, 12)
      .map(([month, rows]) => {
        const byManga = new Map<string, number>()
        const byGenre = new Map<string, number>()
        for (const row of rows) {
          byManga.set(row.manga_id, (byManga.get(row.manga_id) ?? 0) + row.ms)
          for (const tag of manga.get(row.manga_id)?.meta.tags ?? []) {
            if (tag.group === 'genre') byGenre.set(tag.name, (byGenre.get(tag.name) ?? 0) + row.ms)
          }
        }
        const top = [...byManga].sort((a, b) => b[1] - a[1])[0]
        const found = top ? manga.get(top[0]) : undefined
        return {
          month,
          ms: rows.reduce((sum, row) => sum + row.ms, 0),
          pages: rows.reduce((sum, row) => sum + row.pages, 0),
          chapters: rows.reduce((sum, row) => sum + row.chapters, 0),
          activeDays: new Set(rows.map((row) => row.day)).size,
          topManga: found ? { id: found.row.id, title: found.meta.title, cover: coverOf(found.row) } : null,
          topGenre: [...byGenre].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
        }
      })
  }
}

/** ISO weeks start on Monday. */
export function mondayOf(day: string): string {
  const weekday = (parseDay(day).getDay() + 6) % 7
  return shiftDay(day, -weekday)
}

/** A streak survives until the end of today even if today's reading hasn't happened yet. */
export function streaks(days: ReadonlySet<string>, today: string): { currentStreak: number; longestStreak: number } {
  let currentStreak = 0
  for (let day = days.has(today) ? today : shiftDay(today, -1); days.has(day); day = shiftDay(day, -1)) currentStreak++

  let longestStreak = 0
  for (const day of days) {
    if (days.has(shiftDay(day, -1))) continue
    let length = 1
    while (days.has(shiftDay(day, length))) length++
    longestStreak = Math.max(longestStreak, length)
  }
  return { currentStreak, longestStreak }
}
