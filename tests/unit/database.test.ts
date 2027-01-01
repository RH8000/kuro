import { join } from 'node:path'
import BetterSqlite3 from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { KuroDatabase } from '@main/db/database'
import { MIGRATIONS, NewerDatabaseError, SCHEMA_VERSION } from '@main/db/migrations'
import { mondayOf, streaks } from '@main/db/repos/activity'
import { dayKey } from '@shared/format'
import { onCleanup, sourceChapter, sourceManga, tempDir } from '../helpers'

const ID = 'mangadex:series-1'
const NOON = new Date(2026, 5, 17, 12).getTime()

let clock = NOON
let db: KuroDatabase

function open(file = ':memory:'): KuroDatabase {
  const database = new KuroDatabase(file, () => clock)
  onCleanup(() => database.maintenance.close())
  return database
}

beforeEach(() => {
  clock = NOON
  db = open()
  db.manga.upsert(sourceManga(), ['en'])
})

const sync = (...chapters: ReturnType<typeof sourceChapter>[]) => {
  const { added } = db.chapters.sync(ID, 'mangadex', ['en'], chapters)
  db.manga.recount([ID])
  return added
}

describe('migrations', () => {
  it('creates the current schema once', () => {
    const file = join(tempDir(), 'kuro.db')
    const first = new KuroDatabase(file)
    first.system.write('hello', { a: 1 })
    first.maintenance.close()
    const second = open(file)
    expect(second.system.read('hello')).toEqual({ a: 1 })
    expect(second.maintenance.integrity()).toBe('ok')
  })

  it('keeps everything in a library from before chapters could open on a publisher’s website', () => {
    const file = join(tempDir(), 'kuro.db')
    const raw = new BetterSqlite3(file)
    raw.exec(MIGRATIONS[0]!.sql)
    raw.pragma('user_version = 1')
    raw.exec(`
      INSERT INTO manga (id, source_id, source_key, title, alt_titles, status, languages, chapters_checked_at, in_library, created_at, updated_at)
        VALUES ('mangadex:op', 'mangadex', 'op', 'One Piece', '[]', 'ongoing', '["en"]', ${NOON}, 1, ${NOON}, ${NOON});
      INSERT INTO chapters (id, manga_id, source_key, number, language, external_url, position, added_at, read, page)
        VALUES ('mangadex:a', 'mangadex:op', 'a', '1', 'en', 'https://mangaplus.shueisha.co.jp/viewer/1', 0, ${NOON}, 1, 0),
               ('mangadex:b', 'mangadex:op', 'b', '1191', 'en', NULL, 1, ${NOON}, 0, 7);
    `)
    raw.close()

    const after = open(file)
    expect(after.maintenance.integrity()).toBe('ok')
    expect(after.chapters.list('mangadex:op').map(({ id, access, read, page }) => [id, access, read, page])).toEqual([
      ['mangadex:a', 'browser', true, 0],
      ['mangadex:b', 'pages', false, 7]
    ])
    // Where the first one can be read turns out at the next look at the series, which is due at once.
    expect(after.manga.details('mangadex:op')!.chaptersCheckedAt).toBeLessThan(NOON - 80_000_000)
    after.chapters.sync('mangadex:op', 'mangadex', ['en'], [sourceChapter('1', { key: 'a', externalUrl: 'https://mangaplus.shueisha.co.jp/viewer/1' }), sourceChapter('1191', { key: 'b' })])
    expect(after.chapters.get('mangadex:a')!.chapter).toMatchObject({ access: 'site', read: true })
  })

  it('adds the keys that work above a website, but not where someone has chosen their own', () => {
    const upgraded = (settings: string) => {
      const file = join(tempDir(), 'kuro.db')
      const raw = new BetterSqlite3(file)
      raw.exec(MIGRATIONS[0]!.sql)
      raw.pragma('user_version = 1')
      raw.prepare("INSERT INTO key_values (name, value) VALUES ('settings', ?)").run(settings)
      raw.close()
      return open(file).system.read('settings')
    }
    const before = { general: { startPage: 'library' }, shortcuts: { nextChapter: ['N'], previousChapter: ['P'], search: ['Ctrl+F'] } }
    expect(upgraded(JSON.stringify(before))).toEqual({ ...before, shortcuts: { ...before.shortcuts, nextChapter: ['N', 'Ctrl+N'], previousChapter: ['P', 'Ctrl+P'] } })
    const own = { shortcuts: { nextChapter: ['N'], previousChapter: ['Backspace'], search: ['Ctrl+N'] } }
    expect(upgraded(JSON.stringify(own))).toEqual(own)
    // Settings that can't be read are replaced later on. They must not keep the library from opening.
    expect(upgraded('{"shortcuts":')).toBeNull()
  })

  it('refuses a database from a newer version instead of damaging it', () => {
    const file = join(tempDir(), 'kuro.db')
    const raw = new BetterSqlite3(file)
    raw.pragma(`user_version = ${SCHEMA_VERSION + 1}`)
    raw.close()
    expect(() => new KuroDatabase(file)).toThrow(NewerDatabaseError)
  })
})

describe('series', () => {
  it('keeps library state and edits when the source is refreshed', () => {
    db.manga.add(ID, 'reading')
    db.manga.setRating(ID, 9)
    db.manga.setNotes(ID, 'Reread volume 3')
    db.manga.setEdits(ID, { title: 'My Title', tags: ['Favourite Genre'] })
    db.manga.upsert(sourceManga({ title: 'Renamed Upstream', description: 'New text' }), ['fr'])
    expect(db.manga.details(ID)).toMatchObject({
      title: 'My Title',
      description: 'New text',
      tags: ['Favourite Genre'],
      hasMetadataEdits: true,
      inLibrary: true,
      libraryStatus: 'reading',
      personalRating: 9,
      notes: 'Reread volume 3',
      languages: ['en']
    })
    db.manga.setEdits(ID, null)
    expect(db.manga.details(ID)).toMatchObject({ title: 'Renamed Upstream', hasMetadataEdits: false })
  })

  it('changes the cover address only when the artwork changes', () => {
    const before = db.manga.card(ID)!.cover
    db.manga.upsert(sourceManga())
    expect(db.manga.card(ID)!.cover).toBe(before)
    db.manga.upsert(sourceManga({ coverUrl: 'https://example.test/new.jpg' }))
    expect(db.manga.card(ID)!.cover).not.toBe(before)
  })

  it('finds duplicates by id and by any alternative title', () => {
    expect(db.manga.duplicates(ID, ['Example Series'])).toEqual([])
    db.manga.add(ID, null)
    expect(db.manga.duplicates(ID, [])).toMatchObject([{ id: ID, kind: 'exact' }])
    expect(db.manga.duplicates('local:x', ['例のシリーズ'])).toMatchObject([{ id: ID, kind: 'similar' }])
    expect(db.manga.duplicates('local:x', ['Something Else'])).toEqual([])
  })

  it('adds favourites to the library and records completion', () => {
    db.manga.setFavourite([ID], true)
    expect(db.manga.card(ID)).toMatchObject({ inLibrary: true, favourite: true })
    db.manga.setStatus([ID], 'completed')
    expect(db.manga.row(ID)!.completed_at).toBe(NOON)
    db.manga.setStatus([ID], 'reading')
    expect(db.manga.row(ID)!.completed_at).toBeNull()
  })

  it('merges custom tags without case duplicates', () => {
    db.manga.updateCustomTags([ID], ['Cosy', 'cosy', 'Reread'], [])
    db.manga.updateCustomTags([ID], ['Physical'], ['reread'])
    db.manga.add(ID, null)
    expect(db.manga.library()[0]!.customTags).toEqual(['Cosy', 'Physical'])
  })

  it('re-derives titles when the preference changes', () => {
    db.manga.retitle('original')
    expect(db.manga.card(ID)!.title).toBe('例のシリーズ')
    db.manga.retitle('english')
    expect(db.manga.card(ID)!.title).toBe('Example Series')
  })

  it('prunes browsed series but never ones with activity', () => {
    db.manga.upsert(sourceManga({ key: 'browsed' }))
    db.manga.upsert(sourceManga({ key: 'read' }))
    db.chapters.sync('mangadex:read', 'mangadex', ['en'], [sourceChapter('1', { key: 'r1' })])
    db.chapters.saveProgress({ chapterId: 'mangadex:r1', page: 1, offset: 0, pageCount: 9, finished: false }, true)
    db.manga.add(ID, null)
    expect(db.manga.prune(NOON + 1)).toBe(1)
    expect(db.manga.card('mangadex:browsed')).toBeNull()
    expect(db.manga.card('mangadex:read')).not.toBeNull()
    expect(db.manga.card(ID)).not.toBeNull()
  })
})

describe('chapters', () => {
  it('reports only what is new and preserves reading progress', () => {
    expect(sync(sourceChapter('1'), sourceChapter('2'))).toHaveLength(2)
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-2', page: 7, offset: 0.25, pageCount: 20, finished: false }, true)
    const added = sync(sourceChapter('1'), sourceChapter('2', { title: 'Renamed' }), sourceChapter('3'))
    expect(added.map((entry) => entry.number)).toEqual(['3'])
    expect(db.chapters.get('mangadex:ch-2')!.chapter).toMatchObject({ title: 'Renamed', page: 7, offset: 0.25 })
  })

  it('opens a finished chapter again at the first new page, if it is one that grows', () => {
    const at = (pages: number, ...growing: string[]) => {
      const chapters = ['1', '2', '3'].map((number) => sourceChapter(number, { pageCount: number === '3' ? pages : 20 }))
      const { grown } = db.chapters.sync(ID, 'mangadex', ['en'], chapters, growing)
      return grown.map((entry) => entry.number)
    }
    const third = () => db.chapters.get('mangadex:ch-3')!.chapter
    expect(at(5, 'ch-3')).toEqual([])
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-3', page: 4, offset: 0.5, pageCount: 5, finished: true }, true)
    expect(at(5, 'ch-3')).toEqual([])
    expect(third()).toMatchObject({ read: true, page: 4 })
    expect(at(8, 'ch-3')).toEqual(['3'])
    expect(third()).toMatchObject({ read: false, page: 5, offset: 0, pageCount: 8 })
    // Someone who is still in the middle of it stays there.
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-3', page: 6, offset: 0, pageCount: 8, finished: false }, true)
    expect(at(9, 'ch-3')).toEqual(['3'])
    expect(third()).toMatchObject({ read: false, page: 6, pageCount: 9 })
    // Anywhere else, a different number of pages is only a correction.
    db.chapters.setRead(['mangadex:ch-3'], true)
    expect(at(12)).toEqual([])
    expect(third()).toMatchObject({ read: true, pageCount: 12 })
  })

  it('knows which finished downloads have fallen behind', () => {
    sync(sourceChapter('1', { pageCount: 4 }), sourceChapter('2', { pageCount: 4 }))
    const ids = ['mangadex:ch-1', 'mangadex:ch-2']
    db.downloads.enqueue(ids)
    for (const id of ids) db.downloads.complete(id, 4, 100, 'D:/somewhere')
    expect(db.downloads.outgrown(ids)).toEqual([])
    db.chapters.sync(ID, 'mangadex', ['en'], [sourceChapter('1', { pageCount: 6 }), sourceChapter('2', { pageCount: 4 })], ['ch-1'])
    expect(db.downloads.outgrown(ids)).toEqual(['mangadex:ch-1'])
    expect(db.downloads.outgrown(['mangadex:ch-2'])).toEqual([])
  })

  it('drops chapters the source removed unless the reader has used them', () => {
    sync(sourceChapter('1'), sourceChapter('2'), sourceChapter('3'))
    db.chapters.setRead(['mangadex:ch-1'], true)
    db.activity.toggleBookmark('mangadex:ch-2', 4)
    sync(sourceChapter('9'))
    expect(db.chapters.list(ID).map((entry) => entry.number)).toEqual(['1', '2', '9'])
  })

  it('works out where chapters can be read from the whole list, and again whenever it changes', () => {
    const plus = (number: string) => sourceChapter(number, { externalUrl: `https://mangaplus.shueisha.co.jp/viewer/${1_000_000 + Number(number)}`, pageCount: null })
    const access = () => db.chapters.list(ID).map((entry) => `${entry.number} ${entry.access}`)
    sync(...['1', '2', '3', '4', '5', '6', '7'].map(plus), sourceChapter('8'), sourceChapter('9', { externalUrl: 'https://publisher.test/9' }))
    expect(access()).toEqual(['1 site', '2 site', '3 site', '4 closed', '5 site', '6 site', '7 site', '8 pages', '9 browser'])
    expect(db.manga.card(ID)).toMatchObject({ totalCount: 7, unreadCount: 7 })

    // A new chapter closes an older one. What was read before that stays read, and stays counted.
    db.chapters.setRead(['mangadex:ch-5'], true)
    sync(...['1', '2', '3', '4', '5', '6', '7', '10', '11'].map(plus), sourceChapter('8'))
    expect(access()).toEqual(['1 site', '2 site', '3 site', '4 closed', '5 closed', '6 closed', '7 site', '8 pages', '10 site', '11 site'])
    expect(db.manga.card(ID)).toMatchObject({ totalCount: 8, readCount: 1, unreadCount: 7 })

    // Once the series has ended, only the beginning stays free.
    db.manga.upsert(sourceManga({ status: 'completed' }))
    sync(...['1', '2', '3', '4', '10', '11'].map(plus), sourceChapter('8'))
    expect(access()).toEqual(['1 site', '2 site', '3 site', '4 closed', '5 closed', '8 pages', '10 closed', '11 closed'])
  })

  it('continues with a chapter that was opened on a publisher’s website, although nobody knows the page', () => {
    const site = (number: string) => sourceChapter(number, { externalUrl: `https://mangaplus.shueisha.co.jp/viewer/${number}`, pageCount: null })
    sync(site('1'), site('2'), site('3'))
    const opened = (number: string, finished = false) => {
      db.chapters.saveProgress({ chapterId: `mangadex:ch-${number}`, page: 0, offset: finished ? 0 : 0.0001, pageCount: 0, finished }, true)
      db.manga.recount([ID])
    }
    opened('2')
    expect(db.manga.card(ID)).toMatchObject({ continueChapterId: 'mangadex:ch-2', continueProgress: 0, readCount: 0 })
    expect(db.manga.home(10).continueReading).toMatchObject([{ id: ID, continueLabel: 'Ch. 2' }])
    expect(db.chapters.get('mangadex:ch-2')!.chapter).toMatchObject({ pageCount: null, offset: 0.0001 })
    opened('2', true)
    expect(db.manga.card(ID)).toMatchObject({ continueChapterId: 'mangadex:ch-3', continueGap: 0, readCount: 1 })

    // The next one that is free may be far away, which everything that offers to go on has to know.
    sync(...['1', '2', '3', '4', '90', '91', '92'].map(site))
    opened('3', true)
    expect(db.manga.card(ID)).toMatchObject({ continueChapterId: 'mangadex:ch-90', continueLabel: 'Ch. 90', continueGap: 86, readCount: 2 })
    expect(db.manga.overlays([ID])).toMatchObject([{ continueGap: 86 }])
  })

  it('leaves other languages alone', () => {
    db.chapters.sync(ID, 'mangadex', ['fr'], [sourceChapter('1', { key: 'fr-1', language: 'fr' })])
    sync(sourceChapter('1'))
    expect(db.chapters.list(ID)).toHaveLength(2)
    expect(db.chapters.list(ID, ['en'])).toHaveLength(1)
  })

  it('treats a new upload of a finished chapter as read', () => {
    sync(sourceChapter('1'))
    db.chapters.setRead(['mangadex:ch-1'], true)
    sync(sourceChapter('1'), sourceChapter('1', { key: 'alt', groups: ['Group B'] }))
    expect(db.chapters.get('mangadex:alt')!.chapter.read).toBe(true)
  })

  it('updates the counters shown on cards', () => {
    sync(sourceChapter('1'), sourceChapter('2'), sourceChapter('3'))
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 19, offset: 0, pageCount: 20, finished: true }, true)
    db.manga.recount([ID])
    expect(db.manga.card(ID)).toMatchObject({
      totalCount: 3,
      readCount: 1,
      unreadCount: 2,
      continueChapterId: 'mangadex:ch-2',
      continueLabel: 'Ch. 2'
    })
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-2', page: 9, offset: 0, pageCount: 20, finished: false }, true)
    db.manga.recount([ID])
    expect(db.manga.card(ID)).toMatchObject({ continueChapterId: 'mangadex:ch-2', continueProgress: 0.5 })
  })

  it('marks chapters up to a point, including decimals', () => {
    sync(sourceChapter('1'), sourceChapter('1.5'), sourceChapter('2'), sourceChapter('10'))
    expect(db.chapters.setReadUpTo(ID, 'mangadex:ch-2', false)).toBe(3)
    expect(db.chapters.list(ID).filter((entry) => entry.read)).toHaveLength(3)
  })

  it('marks everything before the current chapter when importing midway', () => {
    sync(sourceChapter(null), sourceChapter('1'), sourceChapter('35.5'), sourceChapter('36'))
    expect(db.chapters.setReadBelow(ID, '36')).toBe(3)
    db.manga.recount([ID])
    expect(db.manga.card(ID)).toMatchObject({ unreadCount: 1, continueLabel: 'Ch. 36' })
  })

  it('remembers page sizes sparsely', () => {
    sync(sourceChapter('1'))
    db.chapters.setPageSizes('mangadex:ch-1', [[2, 800, 1200]])
    db.chapters.setPageSizes('mangadex:ch-1', [[0, 1600, 1200]])
    expect(db.chapters.get('mangadex:ch-1')!.pageSizes).toEqual([[1600, 1200], null, [800, 1200]])
  })
})

describe('home', () => {
  it('lists new chapters only after the series was added', () => {
    sync(sourceChapter('1'))
    db.manga.add(ID, 'reading')
    expect(db.manga.home(10).newChapters).toEqual([])
    clock += 3_600_000
    sync(sourceChapter('1'), sourceChapter('2'), sourceChapter('2', { key: 'ch-2b', groups: ['Group B'] }))
    const { newChapters, recentlyAdded, libraryCount } = db.manga.home(10)
    expect(newChapters.map((entry) => entry.label)).toEqual(['Ch. 2'])
    expect(recentlyAdded).toHaveLength(1)
    expect(libraryCount).toBe(1)
  })

  it('offers to continue series that were started', () => {
    sync(sourceChapter('1'), sourceChapter('2'))
    expect(db.manga.home(10).continueReading).toEqual([])
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 3, offset: 0, pageCount: 20, finished: false }, true)
    db.manga.recount([ID])
    expect(db.manga.home(10).continueReading).toMatchObject([{ id: ID, continueLabel: 'Ch. 1' }])
  })
})

describe('history and bookmarks', () => {
  beforeEach(() => {
    sync(sourceChapter('1'), sourceChapter('2'))
  })

  it('keeps one entry per chapter, newest first, and can be searched', () => {
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 1, offset: 0, pageCount: 20, finished: true }, true)
    clock += 1000
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-2', page: 4, offset: 0, pageCount: 20, finished: false }, true)
    clock += 1000
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-2', page: 5, offset: 0, pageCount: 20, finished: false }, true)
    const { items, total } = db.activity.history(0, 10, '')
    expect(total).toBe(2)
    expect(items.map((entry) => [entry.chapterLabel, entry.page, entry.finished])).toEqual([
      ['Ch. 2', 5, false],
      ['Ch. 1', 1, true]
    ])
    expect(db.activity.history(0, 10, 'example').total).toBe(2)
    expect(db.activity.history(0, 10, '100%').total).toBe(0)
  })

  it('does not log anything in private mode', () => {
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 1, offset: 0, pageCount: 20, finished: false }, false)
    expect(db.activity.history(0, 10, '').total).toBe(0)
  })

  it('clears history without losing progress', () => {
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 6, offset: 0, pageCount: 20, finished: false }, true)
    db.activity.clearHistory()
    expect(db.activity.history(0, 10, '').total).toBe(0)
    expect(db.chapters.get('mangadex:ch-1')!.chapter.page).toBe(6)
  })

  it('toggles page bookmarks and stores notes', () => {
    expect(db.activity.toggleBookmark('mangadex:ch-1', 4)).toEqual([4])
    expect(db.activity.toggleBookmark('mangadex:ch-1', 2)).toEqual([2, 4])
    expect(db.activity.toggleBookmark('mangadex:ch-1', 4)).toEqual([2])
    const [bookmark] = db.activity.bookmarks(ID)
    db.activity.setBookmarkNote(bookmark!.id, 'Great panel')
    expect(db.activity.bookmarks(null)).toMatchObject([{ page: 2, note: 'Great panel', chapterLabel: 'Ch. 1' }])
  })
})

describe('statistics', () => {
  const goals = { dailyMinutes: 10, weeklyChapters: 2, monthlyChapters: null, yearlyCompleted: null }
  const tick = (chapterId: string, minutes: number, pages: number, finishedChapter = false, sessionId = 's1') =>
    db.activity.recordTick({ sessionId, chapterId, activeMs: minutes * 60_000, pages, finishedChapter })

  beforeEach(() => {
    sync(sourceChapter('1'), sourceChapter('2'))
    db.manga.add(ID, 'reading')
  })

  it('adds up time, pages and chapters', () => {
    tick('mangadex:ch-1', 4, 12)
    tick('mangadex:ch-1', 2, 8, true)
    tick('mangadex:ch-2', 3, 10)
    db.manga.setRating(ID, 8)
    const { totals, genres, topManga, topAuthors, week, hours } = db.activity.report(null, goals)
    expect(totals).toMatchObject({
      library: 1,
      readingMs: 9 * 60_000,
      pagesRead: 30,
      chaptersRead: 1,
      averageDailyMs: 9 * 60_000,
      currentStreak: 1,
      averageRating: 8
    })
    expect(genres.map((genre) => genre.name).sort()).toEqual(['Comedy', 'Romance'])
    expect(topManga).toMatchObject([{ id: ID, ms: 9 * 60_000, chapters: 1 }])
    expect(topAuthors).toMatchObject([{ name: 'A. Author', titles: 1 }])
    expect(week.at(-1)).toMatchObject({ day: dayKey(NOON), pages: 30 })
    expect(hours.reduce((sum, ms) => sum + ms, 0)).toBe(9 * 60_000)
  })

  it('averages over every day since reading began, not just active ones', () => {
    tick('mangadex:ch-1', 10, 1)
    clock += 4 * 86_400_000
    tick('mangadex:ch-1', 10, 1)
    const { totals } = db.activity.report(null, goals)
    expect(totals.averageDailyMs).toBe(4 * 60_000)
    expect(totals).toMatchObject({ activeDays: 2, currentStreak: 1, longestStreak: 1 })
  })

  it('counts a chapter once however often it is reread', () => {
    tick('mangadex:ch-1', 1, 1, true, 's1')
    tick('mangadex:ch-1', 1, 1, true, 's2')
    expect(db.activity.report(null, goals).totals.chaptersRead).toBe(1)
  })

  it('awards each goal once per period', () => {
    tick('mangadex:ch-1', 9, 1)
    expect(db.activity.awardGoals(goals)).toEqual([])
    tick('mangadex:ch-1', 2, 1)
    expect(db.activity.awardGoals(goals)).toEqual([{ kind: 'dailyMinutes', target: 10, current: 11 }])
    expect(db.activity.awardGoals(goals)).toEqual([])
    clock += 86_400_000
    tick('mangadex:ch-1', 12, 1)
    expect(db.activity.awardGoals(goals)).toHaveLength(1)
  })

  it('works out streaks', () => {
    const days = new Set(['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-15', '2026-06-16'])
    expect(streaks(days, '2026-06-17')).toEqual({ currentStreak: 2, longestStreak: 3 })
    expect(streaks(days, '2026-06-18')).toEqual({ currentStreak: 0, longestStreak: 3 })
    expect(streaks(new Set(), '2026-06-18')).toEqual({ currentStreak: 0, longestStreak: 0 })
    expect(mondayOf('2026-06-21')).toBe('2026-06-15')
    expect(mondayOf('2026-06-15')).toBe('2026-06-15')
  })
})

describe('collections and downloads', () => {
  it('adds collection members to the library and rejects repeated names', () => {
    const collection = db.collections.create('Cosy', '', '#8B5CF6')
    db.collections.setMembers(collection.id, [ID, 'mangadex:unknown'], [])
    expect(db.collections.list()).toMatchObject([{ name: 'Cosy', count: 1 }])
    expect(db.manga.library()[0]!.collectionIds).toEqual([collection.id])
    expect(() => db.collections.create('cosy', '', '#8B5CF6')).toThrow(/already have/)
  })

  it('queues only chapters that can be downloaded, once', () => {
    sync(sourceChapter('1'), sourceChapter('2', { externalUrl: 'https://publisher.test/2' }), sourceChapter('3', { externalUrl: 'https://mangaplus.shueisha.co.jp/viewer/3' }))
    expect(db.downloads.enqueue(['mangadex:ch-1', 'mangadex:ch-2', 'mangadex:ch-3', 'nope'])).toEqual(['mangadex:ch-1'])
    expect(db.downloads.enqueue(['mangadex:ch-1'])).toEqual([])
    const job = db.downloads.nextQueued([])
    expect(job).toMatchObject({ chapterId: 'mangadex:ch-1', label: 'Ch. 1', sourceKey: 'ch-1' })
    expect(db.downloads.nextQueued([job!.chapterId])).toBeNull()
    db.downloads.complete('mangadex:ch-1', 20, 5000, 'D:/kuro/ch1')
    db.manga.recount([ID])
    expect(db.manga.details(ID)!.downloadedCount).toBe(1)
    expect(db.chapters.get('mangadex:ch-1')!.downloadDirectory).toBe('D:/kuro/ch1')
    expect(db.downloads.remove(['mangadex:ch-1'])).toEqual(['D:/kuro/ch1'])
  })
})

describe('exports', () => {
  it('round-trips a library into an empty database', () => {
    sync(sourceChapter('1'), sourceChapter('2'))
    db.manga.add(ID, 'reading')
    db.manga.setRating(ID, 7)
    db.manga.setEdits(ID, { title: 'Edited' })
    db.chapters.saveProgress({ chapterId: 'mangadex:ch-1', page: 19, offset: 0, pageCount: 20, finished: true }, true)
    db.activity.toggleBookmark('mangadex:ch-2', 3)
    const collection = db.collections.create('Cosy', 'Warm', '#8B5CF6')
    db.collections.setMembers(collection.id, [ID], [])
    const data = JSON.parse(JSON.stringify(db.portable.exportLibrary()))

    const other = open()
    expect(other.portable.importLibrary(data)).toEqual({ manga: 1, chapters: 2, collections: 1 })
    expect(other.manga.details(ID)).toMatchObject({
      title: 'Edited',
      libraryStatus: 'reading',
      personalRating: 7,
      totalCount: 2,
      readCount: 1,
      collectionIds: [1]
    })
    expect(other.activity.pageBookmarks('mangadex:ch-2')).toEqual([3])
  })

  it('knows in the new library as well where chapters can be read', () => {
    const plus = ['1', '2', '3', '4', '5', '6', '7'].map((number) => sourceChapter(number, { externalUrl: `https://mangaplus.shueisha.co.jp/viewer/${number}`, pageCount: null }))
    sync(...plus)
    db.manga.add(ID, 'reading')
    db.chapters.setRead(['mangadex:ch-1', 'mangadex:ch-4', 'mangadex:ch-7'], true)
    const other = open()
    other.portable.importLibrary(JSON.parse(JSON.stringify(db.portable.exportLibrary())))
    const access = (database: KuroDatabase) => database.chapters.list(ID).map((entry) => [entry.number, entry.access, entry.read])
    expect(access(other)).toEqual(access(db).filter(([number]) => access(other).some(([known]) => known === number)))
    expect(other.chapters.get('mangadex:ch-1')!.chapter).toMatchObject({ access: 'site', read: true })
  })

  it('never rolls progress back when merging', () => {
    sync(sourceChapter('1'), sourceChapter('2'))
    db.manga.add(ID, 'reading')
    const stale = db.portable.exportLibrary()
    db.chapters.setRead(['mangadex:ch-1', 'mangadex:ch-2'], true)
    db.manga.setStatus([ID], 'completed')
    db.portable.importLibrary(stale)
    expect(db.manga.card(ID)).toMatchObject({ readCount: 2, libraryStatus: 'completed' })
  })
})
