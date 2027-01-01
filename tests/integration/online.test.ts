/** Importing, reading, downloading and updating, with the real services and a pretend MangaDex. */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { splitId } from '@shared/ids'
import type { IpcEvents } from '@shared/ipc'
import { bookmarkTitle, WEBSITES, websiteDestination, websiteFor } from '@shared/websites'
import type { ImportRequest } from '@shared/types'
import { findAddresses } from '@main/services/importing'
import { tempDir } from '../helpers'
import { startKernel, until, type TestKernel } from '../mock/kernel'
import { mockChapter, mockManga, mockPage, startMangaDex, uuid, type MockManga } from '../mock/mangadex'
import { startServer } from '../mock/server'

const idOf = (name: string) => `mangadex:${uuid(name)}`
const chapterId = (name: string, number: string) => `mangadex:${mockChapter(name, number).id}`
const request = (id: string, overrides: Partial<ImportRequest> = {}): ImportRequest => ({
  id,
  status: 'reading',
  collectionIds: [],
  favourite: false,
  languages: ['en'],
  currentChapter: null,
  edits: null,
  ...overrides
})

const start = async (library: MockManga[] = [mockManga('Quiet Harbour')], folder?: string) => {
  const mangadex = await startMangaDex(library)
  const kernel = await startKernel(mangadex, { folder })
  return { mangadex, kernel }
}

const importOne = async (kernel: TestKernel, name = 'Quiet Harbour', overrides: Partial<ImportRequest> = {}) => {
  const [candidate] = await kernel.importing.resolve(`https://mangadex.org/title/${uuid(name)}`)
  expect(candidate!.state).toBe('ready')
  const [outcome] = await kernel.importing.commit([request(idOf(name), overrides)])
  return outcome!
}

describe('importing from an address', () => {
  it('identifies every website locally without requesting any pages', async () => {
    const { kernel, mangadex } = await start()
    kernel.network.online = false
    const entries = await kernel.importing.resolve([
      'https://mangaplus.shueisha.co.jp/titles/100020', 'https://mangamillion.shueisha.co.jp/en/manga-list',
      'toonkotsu.com/', 'https://weebcentral.com/series/123/Blue-sky', 'https://atsu.moe/manga/At72',
      'https://comickz.co.uk/comic/night-train', 'https://mangafire.to/title/021y3-naruto-pre-serialization',
      'https://www.anime-planet.com/manga/night-train', 'https://mangakatana.com/manga/night-train.1205/c59.5',
      'https://comix.li/title/3r7wv-night-train'
    ].join('\n'))
    expect(entries.map((row) => [row.state, row.sourceName])).toEqual(WEBSITES.map((site) => ['website', site.name]))
    expect(mangadex.requests).toHaveLength(0)
    // The publishers' own websites open inside Kuro, and all the others in the browser.
    expect(entries.map((row) => row.message?.includes('opens inside Kuro'))).toEqual(WEBSITES.map((site) => ['mangaplus', 'mangamillion'].includes(site.id)))
    expect(bookmarkTitle(entries[3]!.input)).toBe('Weeb Central · Blue sky')
    expect(bookmarkTitle(entries[5]!.input)).toBe('ComicK · night train')
    expect(bookmarkTitle(entries[6]!.input)).toBe('MangaFire · naruto pre serialization')
    expect(bookmarkTitle(entries[7]!.input)).toBe('Anime-Planet · night train')
    expect(bookmarkTitle(entries[8]!.input)).toBe('MangaKatana · night train')
    expect(bookmarkTitle('https://mangakatana.com/manga/86.900')).toBe('MangaKatana · 86')
    expect(bookmarkTitle(entries[9]!.input)).toBe('Comix · night train')
    // Sites are recognised with and without "www.", whichever form their own address uses.
    for (const site of WEBSITES) {
      const { hostname } = new URL(site.url)
      const bare = hostname.replace(/^www\./, '')
      expect(websiteFor(`https://${bare}/`)?.id).toBe(site.id)
      expect(websiteFor(`https://www.${bare}/`)?.id).toBe(site.id)
    }
    expect(websiteFor('https://weebcentral.com.example.org/series/12')).toBeUndefined()
    expect(websiteFor('https://name:secret@toonkotsu.com/')).toBeUndefined()
    expect(websiteFor('ftp://toonkotsu.com/')).toBeUndefined()
    const destination = (id: string, text: string) => websiteDestination(WEBSITES.find((site) => site.id === id)!, text)
    expect(destination('mangaplus', 'Love & War')).toBe('https://mangaplus.shueisha.co.jp/search_result?keyword=Love+%26+War')
    expect(destination('mangamillion', 'Love & War')).toBe('https://mangamillion.shueisha.co.jp/en/search?text=Love+%26+War')
    expect(destination('toonkotsu', 'Love & War')).toBe('https://toonkotsu.com/')
    expect(destination('weebcentral', 'A&adult=True')).toBe('https://weebcentral.com/search?adult=False&text=A%26adult%3DTrue')
    expect(destination('atsumaru', 'Night Train')).toBe('https://atsu.moe/explore?search=Night+Train')
    expect(destination('comickz', 'Night Train')).toBe('https://comickz.co.uk/search?q=Night+Train')
    expect(destination('mangafire', 'A & B')).toBe('https://mangafire.to/browse?sort=relevance%3Adesc&keyword=A+%26+B')
    expect(destination('animeplanet', 'Night Train')).toBe('https://www.anime-planet.com/manga/all?name=Night+Train')
    expect(destination('mangakatana', 'Night Train')).toBe('https://mangakatana.com/?search_by=m_name&search=Night+Train')
    expect(destination('comix', 'Night Train')).toBe('https://comix.li/browse?sort=relevance%3Adesc&q=Night+Train')
    for (const site of WEBSITES) {
      expect(websiteDestination(site, '  ')).toBe(site.url)
      if (site.search) expect(bookmarkTitle(websiteDestination(site, 'A & B'))).toBe(`${site.name} · A & B`)
    }
  })

  it('finds addresses however they are pasted', () => {
    expect(
      findAddresses('see https://mangadex.org/title/a, <https://b.test/x>\nmangadex.org/title/c\t"https://d.test/1".')
    ).toEqual(['https://mangadex.org/title/a', 'https://b.test/x', 'https://mangadex.org/title/c', 'https://d.test/1'])
    expect(findAddresses('just some words, and 3.5 of them')).toEqual([])
  })

  it('previews a title, adds it, and is ready to read straight away', async () => {
    const { kernel } = await start()
    const [candidate] = await kernel.importing.resolve(`https://mangadex.org/title/${uuid('Quiet Harbour')}/quiet-harbour`)
    expect(candidate).toMatchObject({
      state: 'ready',
      sourceName: 'MangaDex',
      suggestedLanguage: 'en',
      duplicates: [],
      manga: { title: 'Quiet Harbour', originalTitle: 'Quiet Harbourの話', authors: ['Kamiya Sora'], year: 2023 }
    })
    expect(candidate!.manga!.cover).toMatch(/^kuro-img:\/\/remote\/mangadex/)
    // Looking is not adding.
    expect(await kernel.db.manga.library()).toHaveLength(0)

    const collection = await kernel.db.collections.create('Cosy', '', '#8B5CF6')
    const [outcome] = await kernel.importing.commit([
      request(candidate!.manga!.id, { favourite: true, collectionIds: [collection.id], edits: { title: 'Harbour (mine)' } })
    ])
    expect(outcome).toMatchObject({ ok: true, title: 'Harbour (mine)', chapterId: chapterId('Quiet Harbour', '1') })
    const [item] = await kernel.db.manga.library()
    expect(item).toMatchObject({
      title: 'Harbour (mine)',
      favourite: true,
      libraryStatus: 'reading',
      totalCount: 5,
      unreadCount: 5,
      continueLabel: 'Ch. 1',
      collectionIds: [collection.id]
    })
  })

  it('starts partway through when told which chapter comes next', async () => {
    const { kernel } = await start()
    await kernel.importing.resolve(`https://mangadex.org/title/${uuid('Quiet Harbour')}`)
    expect(await kernel.importing.chapterNumbers(idOf('Quiet Harbour'), 'en')).toEqual(['1', '2', '3', '3.5', '4'])
    const outcome = await importOne(kernel, 'Quiet Harbour', { currentChapter: '3.5' })
    expect(outcome).toMatchObject({ chapterId: chapterId('Quiet Harbour', '3.5'), message: 'Ready at Chapter 3.5.' })
    expect((await kernel.db.manga.library())[0]).toMatchObject({ readCount: 3, unreadCount: 2 })
  })

  it('handles a whole list at once, with one entry per series', async () => {
    const { kernel } = await start([mockManga('One'), mockManga('Two', { rating: 'pornographic' }), mockManga('Three', { rating: 'suggestive' })])
    const candidates = await kernel.importing.resolve(
      [
        `https://mangadex.org/title/${uuid('One')}`,
        `https://mangadex.org/chapter/${mockChapter('One', '2').id}`,
        `https://mangadex.org/title/${uuid('Two')}`,
        `https://mangadex.org/title/${uuid('Three')}`,
        'https://somewhere-else.test/manga/five',
        `https://mangadex.org/title/${uuid('Missing')}`
      ].join('\n')
    )
    expect(candidates.map((candidate) => candidate.state)).toEqual(['ready', 'error', 'error', 'unsupported', 'error'])
    expect(candidates[1]!.message).toContain('rated for adults')
    expect(candidates[2]!.message).toContain('for teens and older')
    expect(candidates[3]!.message).toContain('somewhere-else.test')
    // Most of the National Diet Library is not in Kuro, and its books say so instead of failing.
    expect(await kernel.importing.resolve('https://dl.ndl.go.jp/pid/1234567')).toMatchObject([{ state: 'unsupported' }])
    expect(await kernel.db.manga.row(idOf('Two'))).toBeUndefined()
  })

  it('refuses restricted themes behind a link, whatever the rating says', async () => {
    const { kernel } = await start([mockManga('Hidden', { tags: ['Romance', 'Loli'] })])
    const [candidate] = await kernel.importing.resolve(`https://mangadex.org/title/${uuid('Hidden')}`)
    expect(candidate).toMatchObject({ state: 'error', message: expect.stringContaining('always leaves out') })
    await expect(kernel.catalogue.open(idOf('Hidden'))).rejects.toMatchObject({ code: 'blocked' })
    expect(await kernel.db.manga.row(idOf('Hidden'))).toBeUndefined()
  })

  it('tells a title that only exists on paper from one that can be read', async () => {
    const taken = (name: string, number: string) => mockChapter(name, number, { unavailable: true })
    const { kernel, mangadex } = await start([
      mockManga('Painted', { chapters: [taken('Painted', '1'), taken('Painted', '2')] }),
      mockManga('Half', { chapters: [mockChapter('Half', '1'), taken('Half', '2'), mockChapter('Half', '3')] }),
      mockManga('Whole')
    ])
    // MangaDex lists English chapters for all three, and none of them has been looked at yet.
    const query = { includedTags: [], excludedTags: [], tagMode: 'AND' as const, status: [], demographics: [], year: null, originalLanguages: [], onlyReadable: true, sort: 'popular' as const, offset: 0, limit: 10 }
    expect((await kernel.catalogue.search(query)).items.map((card) => card.availability)).toEqual([null, null, null])

    const painted = await kernel.catalogue.open(idOf('Painted'))
    expect(painted).toMatchObject({ availability: 'metadata', totalCount: 0, missingCount: 2, continueChapterId: null })
    expect((await kernel.catalogue.chapters(painted.id)).map((chapter) => [chapter.number, chapter.access])).toEqual([['1', 'gone'], ['2', 'gone']])
    await expect(kernel.reader.open(chapterId('Painted', '1'))).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('doesn’t have its pages') })
    expect(await kernel.downloads.add([chapterId('Painted', '1')])).toMatchObject({ added: 0, skipped: 1, message: expect.stringContaining('can’t be read') })

    expect(await kernel.catalogue.open(idOf('Half'))).toMatchObject({ availability: 'partial', totalCount: 2, missingCount: 1, unreadCount: 2 })
    expect(await kernel.catalogue.open(idOf('Whole'))).toMatchObject({ availability: 'available', totalCount: 5, missingCount: 0 })
    // From now on the cards say so, too.
    const cards = (await kernel.catalogue.search(query)).items
    expect(cards.map((card) => [card.title, card.availability, card.totalCount])).toEqual([['Painted', 'metadata', 0], ['Half', 'partial', 2], ['Whole', 'available', 5]])

    // The pages come back: that is news, and can be read at once.
    await kernel.db.manga.add(painted.id, 'reading')
    mangadex.library[0] = mockManga('Painted', { latest: uuid('back'), chapters: [mockChapter('Painted', '1'), taken('Painted', '2')] })
    expect(await kernel.updates.check([painted.id])).toMatchObject({ chapters: 1 })
    expect(await kernel.db.manga.details(painted.id)).toMatchObject({ availability: 'partial', totalCount: 1, missingCount: 1 })
    expect((await kernel.reader.open(chapterId('Painted', '1'))).pages).toHaveLength(4)
  })

  it('says when a source is down instead of losing what could be read', async () => {
    const { kernel, mangadex } = await start()
    const id = idOf('Quiet Harbour')
    expect(await kernel.catalogue.open(id)).toMatchObject({ availability: 'available' })
    mangadex.intercept = (path) => (path.endsWith('/feed') ? { status: 503, body: 'maintenance' } : null)
    await expect(kernel.catalogue.refresh(id)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await kernel.db.manga.details(id)).toMatchObject({ availability: 'down', totalCount: 5 })
    // Reading on from the cache doesn't change that, but the next good answer does.
    await kernel.db.manga.recount([id])
    expect(await kernel.db.manga.details(id)).toMatchObject({ availability: 'down' })
    mangadex.intercept = null
    expect(await kernel.catalogue.refresh(id)).toMatchObject({ availability: 'available', totalCount: 5 })
  })

  it('points out titles that are already there', async () => {
    const { kernel, mangadex } = await start()
    await importOne(kernel)
    mangadex.library.push(mockManga('Reupload', { title: { en: 'Quiet Harbour' }, altTitles: [] }))
    const candidates = await kernel.importing.resolve(
      `https://mangadex.org/title/${uuid('Quiet Harbour')} https://mangadex.org/title/${uuid('Reupload')}`
    )
    expect(candidates.map((candidate) => candidate.duplicates.map((match) => match.kind))).toEqual([['exact'], ['similar']])
  })

  it('explains what went wrong when offline', async () => {
    const { kernel } = await start()
    kernel.network.online = false
    const [candidate] = await kernel.importing.resolve(`https://mangadex.org/title/${uuid('Quiet Harbour')}`)
    expect(candidate).toMatchObject({ state: 'error', message: expect.stringContaining('internet connection') })
    await expect(kernel.importing.resolve('nothing here')).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('reading', () => {
  it('returns to the exact page and position, even after a restart', async () => {
    const folder = tempDir()
    const { kernel, mangadex } = await start(undefined, folder)
    const { chapterId: first } = await importOne(kernel)
    const opened = await kernel.reader.open(first!)
    expect(opened).toMatchObject({ origin: 'online', credit: 'Translated by Moonlight Scans · Read on MangaDex' })
    expect(opened.pages).toHaveLength(4)
    expect(opened.chapters.map((chapter) => chapter.number)).toEqual(['1', '2', '3', '3.5', '4'])
    expect((await kernel.reader.page(first!, 2)).contentType).toBe('image/jpeg')
    await kernel.reader.progress({ chapterId: first!, page: 2, offset: 0.37, pageCount: 4, finished: false })
    await kernel.stop()

    const again = await startKernel(mangadex, { folder })
    const [item] = await again.db.manga.library()
    expect(item).toMatchObject({ continueChapterId: first, continueLabel: 'Ch. 1', continueProgress: 0.75 })
    const resumed = await again.reader.open(item!.continueChapterId!)
    expect(resumed.chapter).toMatchObject({ page: 2, offset: 0.37 })
    expect(resumed.pages[2]).toMatchObject({ width: 600, height: 900 })
  })

  it('moves on to the next chapter once one is finished', async () => {
    const { kernel } = await start()
    const { chapterId: first, mangaId } = await importOne(kernel, 'Quiet Harbour', { status: 'plan_to_read' })
    await kernel.reader.progress({ chapterId: first!, page: 3, offset: 0, pageCount: 4, finished: true })
    const details = (await kernel.db.manga.details(mangaId!))!
    expect(details).toMatchObject({ readCount: 1, continueLabel: 'Ch. 2', libraryStatus: 'reading' })
    expect((await kernel.db.activity.history(0, 10, '')).items[0]).toMatchObject({ chapterLabel: 'Ch. 1', finished: true })
  })

  it('completes a finished series after its last chapter', async () => {
    const { kernel } = await start([mockManga('Short', { status: 'completed', chapters: [mockChapter('Short', '1')] })])
    const { chapterId: only, mangaId } = await importOne(kernel, 'Short')
    await kernel.reader.progress({ chapterId: only!, page: 3, offset: 0, pageCount: 4, finished: true })
    expect((await kernel.db.manga.details(mangaId!))!.libraryStatus).toBe('completed')
  })

  it('leaves no trace in private reading mode', async () => {
    const { kernel } = await start()
    const { chapterId: first } = await importOne(kernel)
    await kernel.settings.update({ privacy: { privateMode: true } })
    await kernel.reader.open(first!)
    await kernel.reader.progress({ chapterId: first!, page: 3, offset: 0, pageCount: 4, finished: true })
    await kernel.reader.tick({ sessionId: 's', chapterId: first!, activeMs: 60_000, pages: 4, finishedChapter: true })
    expect((await kernel.db.activity.history(0, 10, '')).total).toBe(0)
    expect((await kernel.db.manga.library())[0]).toMatchObject({ readCount: 0, lastReadAt: null })
    expect((await kernel.db.activity.report(null, kernel.settings.profile.goals)).totals).toMatchObject({ readingMs: 0, pagesRead: 0 })
  })

  it('counts reading time and announces each goal once', async () => {
    const { kernel } = await start()
    const { chapterId: first } = await importOne(kernel)
    await kernel.settings.updateProfile({ goals: { dailyMinutes: 2, weeklyChapters: 1, monthlyChapters: null, yearlyCompleted: null } })
    for (let i = 0; i < 6; i++) {
      await kernel.reader.tick({ sessionId: 's', chapterId: first!, activeMs: 30_000, pages: 1, finishedChapter: i === 5 })
    }
    await expect(
      kernel.reader.tick({ sessionId: 's', chapterId: first!, activeMs: 99_999_999, pages: 0, finishedChapter: false })
    ).rejects.toMatchObject({ code: 'invalid' })
    const { totals, goals } = await kernel.db.activity.report(null, kernel.settings.profile.goals)
    expect(totals).toMatchObject({ readingMs: 180_000, pagesRead: 6, chaptersRead: 1, currentStreak: 1 })
    expect(goals.map((goal) => goal.current)).toEqual([3, 1])
    await until(async () => (await kernel.db.system.notifications()).length === 2, 'goal notifications')
    expect((await kernel.db.system.notifications()).every((entry) => entry.kind === 'goal')).toBe(true)
  })

  it('shows pages it has already seen without a connection', async () => {
    const { kernel } = await start()
    const { chapterId: first } = await importOne(kernel)
    await kernel.reader.open(first!)
    for (let page = 0; page < 4; page++) await kernel.reader.page(first!, page)
    kernel.reader.dropHandles()
    kernel.network.online = false
    expect((await kernel.reader.open(first!)).pages).toHaveLength(4)
    expect((await kernel.reader.page(first!, 1)).bytes.byteLength).toBeGreaterThan(500)
    await expect(kernel.reader.open(chapterId('Quiet Harbour', '2'))).rejects.toMatchObject({ code: 'offline' })
  })

  it('fetches a page again when asked to retry it', async () => {
    const { kernel, mangadex } = await start()
    const { chapterId: first } = await importOne(kernel)
    await kernel.reader.open(first!)
    mangadex.intercept = (path) => (path.startsWith('/node/') ? { status: 500 } : null)
    await expect(kernel.reader.page(first!, 0)).rejects.toMatchObject({ code: 'unavailable' })
    mangadex.intercept = null
    expect(await kernel.reader.retryPages(first!, [0, 2])).toEqual([expect.stringMatching(/\/0\?r=1$/), expect.stringMatching(/\/2\?r=1$/)])
    expect((await kernel.reader.page(first!, 0)).contentType).toBe('image/jpeg')
  })

  it('will not pretend it can open chapters hosted elsewhere', async () => {
    const chapters = [mockChapter('Out', '1', { externalUrl: 'https://publisher.test/1' })]
    const { kernel } = await start([mockManga('Out', { chapters })])
    const outcome = await importOne(kernel, 'Out')
    expect(outcome).toMatchObject({ ok: true, chapterId: null, message: expect.stringContaining('can be read in Kuro') })
    await expect(kernel.reader.open(`mangadex:${chapters[0]!.id}`)).rejects.toMatchObject({ code: 'blocked' })
  })
})

describe('chapters on the website of their publisher', () => {
  const KEY = 'a1c7c817-4e59-43b7-9365-09675a149a6f'
  const ID = `mangadex:${KEY}`
  const plus = (number: string) => mockChapter('One Piece', number, { group: 'MANGA Plus', externalUrl: `https://mangaplus.shueisha.co.jp/viewer/${1_000_000 + Number(number)}` })
  const idFor = (number: string) => `mangadex:${plus(number).id}`
  const begin = async (numbers = ['1', '2', '3', '4', '1200', '1201', '1202'], overrides: Partial<ImportRequest> = {}) => {
    const { kernel, mangadex } = await start([mockManga('One Piece', { id: KEY, title: { en: 'One Piece' }, altTitles: [], chapters: numbers.map(plus) })])
    const [candidate] = await kernel.importing.resolve('https://mangamillion.shueisha.co.jp/en/title/1/chapter/6739')
    expect(candidate).toMatchObject({ state: 'ready', sourceName: 'MangaDex', manga: { id: ID, title: 'One Piece' } })
    const [outcome] = await kernel.importing.commit([request(ID, overrides)])
    const item = async () => (await kernel.db.manga.library())[0]!
    return { kernel, mangadex, outcome: outcome!, item }
  }
  const opened = (chapterId: string, finished = false) => ({ chapterId, page: 0, offset: finished ? 0 : 0.0001, pageCount: 0, finished })

  it('open there, and are remembered like any other', async () => {
    const { kernel, outcome, item } = await begin(undefined, { status: 'plan_to_read' })
    const first = 'mangadex:million-1-1'
    expect(outcome).toMatchObject({ ok: true, chapterId: first, message: 'Ready at Chapter 1.' })
    // 108 on MANGA MILLION and the latest three on MANGA Plus. The fourth is closed there, but not on the other one.
    expect(await item()).toMatchObject({ totalCount: 111, unreadCount: 111, libraryStatus: 'plan_to_read' })

    expect(await kernel.reader.open(first)).toMatchObject({
      origin: 'official',
      pages: [],
      credit: 'Published by Shueisha · Read on MANGA MILLION',
      chapter: { access: 'site', pageCount: null, externalUrl: 'https://mangamillion.shueisha.co.jp/en/title/1/chapter/6736' }
    })
    await expect(kernel.reader.page(first, 0)).rejects.toMatchObject({ code: 'not-found' })
    await kernel.reader.progress(opened(first))
    expect(await item()).toMatchObject({ libraryStatus: 'reading', continueChapterId: first, continueLabel: 'Ch. 1', readCount: 0 })

    await kernel.reader.progress(opened(first, true))
    expect(await item()).toMatchObject({ continueChapterId: 'mangadex:million-1-2', readCount: 1 })
    expect((await kernel.catalogue.chapters(ID)).filter(({ number }) => number === '1').map(({ groups, read }) => [groups[0], read])).toEqual([
      ['MANGA MILLION', true],
      ['MANGA Plus', true]
    ])
    expect((await kernel.db.activity.history(0, 10, '')).items).toMatchObject([{ chapterLabel: 'Ch. 1', finished: true }])
  })

  it('leave no trace in private reading either', async () => {
    const { kernel, outcome, item } = await begin()
    await kernel.settings.update({ privacy: { privateMode: true } })
    await kernel.reader.open(outcome.chapterId!)
    await kernel.reader.progress(opened(outcome.chapterId!))
    expect(await item()).toMatchObject({ lastReadAt: null, readCount: 0 })
    expect((await kernel.catalogue.chapters(ID)).some(({ offset }) => offset > 0)).toBe(false)
  })

  it('are never downloaded, one by one or by themselves', async () => {
    const { kernel, mangadex } = await begin()
    await kernel.settings.update({ downloads: { downloadNewChapters: true } })
    await kernel.downloads.start()
    expect(await kernel.downloads.add(['mangadex:million-1-1', idFor('1202')])).toMatchObject({ added: 0, skipped: 2, message: expect.stringContaining('on the publisher’s website') })
    mangadex.library[0]!.chapters.push(plus('1203'))
    mangadex.library[0]!.latest = uuid('1203')
    expect(await kernel.updates.check(null)).toMatchObject({ chapters: 1 })
    expect((await kernel.downloads.overview()).items).toEqual([])
  })

  it('close when newer ones come out, which are news', async () => {
    const { kernel, mangadex, item } = await begin()
    const access = async (number: string) => (await kernel.catalogue.chapters(ID)).filter((chapter) => chapter.number === number).map((chapter) => chapter.access)
    expect([await access('4'), await access('1200')]).toEqual([['site', 'closed'], ['site']])
    await kernel.reader.progress(opened(idFor('1200'), true))
    expect(await item()).toMatchObject({ readCount: 1, unreadCount: 110, continueChapterId: idFor('1201') })

    mangadex.library[0]!.chapters.push(plus('1203'), plus('1204'))
    mangadex.library[0]!.latest = uuid('1204')
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 2, grown: 0 })
    expect((await kernel.db.system.notifications()).map((note) => note.body)).toEqual(['2 new chapters: Ch. 1203, Ch. 1204'])
    expect([await access('1200'), await access('1201'), await access('1202')]).toEqual([['closed'], ['closed'], ['site']])
    // The one that was read still counts, and the one that no longer can be doesn't wait for anybody.
    expect(await item()).toMatchObject({ totalCount: 112, readCount: 1, continueChapterId: idFor('1202') })
    // Its page is still there, and says that the chapter is closed.
    expect(await kernel.reader.open(idFor('1201'))).toMatchObject({ origin: 'official', chapter: { access: 'closed' } })
  })
})

describe('covers', () => {
  it('keeps covers of library series for offline use, at whichever size is there', async () => {
    const { kernel } = await start()
    const { mangaId } = await importOne(kernel)
    const cover = await kernel.images.cover(mangaId!, 'medium')
    expect(cover.contentType).toBe('image/jpeg')
    kernel.network.online = false
    await kernel.cache.clear()
    expect((await kernel.images.cover(mangaId!, 'medium')).bytes.byteLength).toBe(cover.bytes.byteLength)
    expect((await kernel.images.cover(mangaId!, 'full')).bytes.byteLength).toBe(cover.bytes.byteLength)
  })

  it('fetches a cover again when its file was cut short', async () => {
    const { kernel } = await start()
    const { mangaId } = await importOne(kernel)
    const cover = await kernel.images.cover(mangaId!, 'medium')
    const [folder] = readdirSync(kernel.paths.covers).map((name) => join(kernel.paths.covers, name))
    expect(readdirSync(folder!)).toEqual(['1-medium'])
    writeFileSync(join(folder!, '1-medium'), '')
    writeFileSync(join(folder!, '1-full.part'), cover.bytes.subarray(0, 40))
    expect((await kernel.images.cover(mangaId!, 'medium')).bytes).toEqual(cover.bytes)
    expect(readFileSync(join(folder!, '1-medium')).byteLength).toBe(cover.bytes.byteLength)
    kernel.network.online = false
    await kernel.cache.clear()
    expect((await kernel.images.cover(mangaId!, 'full')).bytes).toEqual(cover.bytes)
  })

  it('only ever fetches pictures that belong to the source', async () => {
    const { kernel } = await start()
    await expect(kernel.images.remote('mangadex', 'http://192.168.0.1/admin.png', 'full')).rejects.toMatchObject({ code: 'blocked' })
    await expect(kernel.images.asset('../kuro.db')).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('downloads', () => {
  const finished = (kernel: TestKernel, count: number) =>
    until(async () => (await kernel.downloads.overview()).items.filter((item) => item.status === 'completed').length === count, 'downloads')

  it('stores chapters as folders of images that work without a connection', async () => {
    const { kernel } = await start()
    const { mangaId } = await importOne(kernel)
    await kernel.downloads.start()
    const ids = ['1', '2', '3'].map((number) => chapterId('Quiet Harbour', number))
    expect((await kernel.reader.open(ids[1]!)).origin).toBe('online')
    expect(await kernel.downloads.add(ids)).toEqual({ added: 3, skipped: 0, message: null })
    await finished(kernel, 3)
    const series = join(kernel.paths.downloads, 'MangaDex', 'Quiet Harbour')
    const folders = readdirSync(series)
    expect(folders).toHaveLength(3)
    expect(folders[0]).toMatch(/^Ch\. 1 \[Moonlight Scans\] [0-9a-f]{6}$/)
    expect(readdirSync(join(series, folders[0]!))).toEqual(['001.jpg', '002.jpg', '003.jpg', '004.jpg'])
    await until(async () => (await kernel.db.system.notifications()).length === 1, 'one notification for all three')
    expect((await kernel.db.system.notifications())[0]).toMatchObject({ kind: 'download_complete', body: '3 chapters ready to read offline.' })
    expect((await kernel.db.manga.library())[0]!.downloadedCount).toBe(3)

    kernel.network.online = false
    const opened = await kernel.reader.open(ids[1]!)
    expect(opened.origin).toBe('download')
    expect((await kernel.reader.page(ids[1]!, 3)).contentType).toBe('image/jpeg')

    // Removing them leaves nothing behind.
    await kernel.downloads.remove(ids)
    expect(existsSync(series)).toBe(false)
    expect((await kernel.db.manga.details(mangaId!))!.downloadedCount).toBe(0)
  })

  it('leaves files it did not write alone', async () => {
    const { kernel } = await start()
    await importOne(kernel)
    await kernel.downloads.start()
    await kernel.downloads.add([chapterId('Quiet Harbour', '1')])
    await finished(kernel, 1)
    const series = join(kernel.paths.downloads, 'MangaDex', 'Quiet Harbour')
    const folder = join(series, readdirSync(series)[0]!)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(folder, 'my notes.txt'), 'keep me')
    await kernel.downloads.remove([chapterId('Quiet Harbour', '1')])
    expect(readdirSync(folder)).toEqual(['my notes.txt'])
  })

  it('does not renumber a download when a middle page has disappeared', async () => {
    const { kernel } = await start()
    const { chapterId: id } = await importOne(kernel)
    await kernel.downloads.start()
    await kernel.downloads.add([id!])
    await finished(kernel, 1)
    const entry = await kernel.db.chapters.get(id!)
    rmSync(join(entry!.downloadDirectory!, '002.jpg'))
    expect((await kernel.reader.open(id!)).origin).toBe('online')
    expect((await kernel.downloads.overview()).items).toHaveLength(0)
  })

  it('pauses, continues from the last saved page, and retries failures', async () => {
    const { kernel, mangadex } = await start([mockManga('Big', { chapters: [mockChapter('Big', '1', { pages: 12 })] })])
    await importOne(kernel, 'Big')
    const id = chapterId('Big', '1')
    let served = 0
    mangadex.intercept = (path) => {
      if (!path.startsWith('/node/')) return null
      served += 1
      return served > 6 ? { status: 500 } : null
    }
    await kernel.downloads.start()
    await kernel.downloads.add([id])
    const status = async () => (await kernel.downloads.overview()).items[0]!
    await until(async () => (await status()).status === 'failed', 'the failure')
    const failed = await status()
    expect(failed.error).toContain('MangaDex')
    expect(failed.pagesDone).toBeGreaterThan(2)
    expect((await kernel.db.system.notifications())[0]!.kind).toBe('download_failed')

    mangadex.intercept = (path) => (path.startsWith('/node/') ? { ...slow } : null)
    const slow = { delayMs: 60_000 }
    await kernel.downloads.retry([id])
    await until(async () => (await status()).status === 'downloading', 'the retry')
    await kernel.downloads.pause([id])
    expect((await status()).status).toBe('paused')

    const before = mangadex.to('/node/').length
    mangadex.intercept = null
    await kernel.downloads.resume([id])
    await until(async () => (await status()).status === 'completed', 'the rest')
    expect(mangadex.to('/node/').length - before).toBe(12 - failed.pagesDone)
  })

  it('falls back to reading online when the files have been deleted', async () => {
    const { kernel } = await start()
    await importOne(kernel)
    await kernel.downloads.start()
    const id = chapterId('Quiet Harbour', '1')
    await kernel.downloads.add([id])
    await finished(kernel, 1)
    rmSync(kernel.paths.downloads, { recursive: true })
    expect((await kernel.reader.open(id)).origin).toBe('online')
    expect((await kernel.downloads.overview()).items).toHaveLength(0)
  })

  it('can delete chapters automatically once they have been read and left', async () => {
    const { kernel } = await start()
    await importOne(kernel)
    await kernel.settings.update({ downloads: { removeAfterReading: true } })
    await kernel.downloads.start()
    const [first, second] = ['1', '2'].map((number) => chapterId('Quiet Harbour', number)) as [string, string]
    await kernel.downloads.add([first, second])
    await finished(kernel, 2)
    await kernel.reader.open(first)
    await kernel.reader.progress({ chapterId: first, page: 3, offset: 0, pageCount: 4, finished: true })
    expect((await kernel.downloads.overview()).items).toHaveLength(2)
    await kernel.reader.open(second)
    await until(async () => (await kernel.downloads.overview()).items.length === 1, 'the finished chapter to go')
  })
})

describe('checking for updates', () => {
  it('announces new chapters, but only news', async () => {
    const { kernel, mangadex } = await start()
    const { mangaId } = await importOne(kernel)
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 0, grown: 0 })
    const quiet = mangadex.to('/feed').length
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 0, grown: 0 })
    // Nothing changed, so the chapter list was not requested again.
    expect(mangadex.to('/feed')).toHaveLength(quiet)

    const [series] = mangadex.library
    series!.chapters.push(mockChapter('Quiet Harbour', '5'), mockChapter('Quiet Harbour', '5', { group: 'Second Group' }))
    series!.latest = uuid('new')
    series!.status = 'hiatus'
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 1, grown: 0 })
    const notes = await kernel.db.system.notifications()
    expect(notes.map((note) => note.body).sort()).toEqual(['1 new chapter: Ch. 5', 'The series has gone on hiatus.'])
    expect((await kernel.db.manga.details(mangaId!))!.unreadCount).toBe(6)
    const { newChapters } = await kernel.db.manga.home(10)
    expect(newChapters).toHaveLength(0) // Added within the first minute, so not "new" yet.
  })

  it('downloads new chapters when asked to', async () => {
    const { kernel, mangadex } = await start()
    await importOne(kernel)
    await kernel.settings.update({ downloads: { downloadNewChapters: true } })
    await kernel.downloads.start()
    mangadex.library[0]!.chapters.push(mockChapter('Quiet Harbour', '5'))
    mangadex.library[0]!.latest = uuid('newer')
    await kernel.updates.check(null)
    await until(async () => (await kernel.downloads.overview()).items[0]?.status === 'completed', 'the download')
  })

  it('does not mistake the backlog of a series for news', async () => {
    const { kernel } = await start()
    const { id } = await kernel.catalogue.fetch('mangadex', uuid('Quiet Harbour'))
    await kernel.db.manga.add(id, 'reading')
    await kernel.settings.update({ downloads: { downloadNewChapters: true } })
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 5, grown: 0 })
    expect((await kernel.downloads.overview()).items).toEqual([])
    expect(await kernel.db.system.notifications()).toEqual([])
  })

  it('keeps reading progress when a chapter is re-uploaded or removed', async () => {
    const { kernel, mangadex } = await start()
    const { mangaId, chapterId: first } = await importOne(kernel)
    await kernel.reader.progress({ chapterId: first!, page: 3, offset: 0, pageCount: 4, finished: true })
    const [series] = mangadex.library
    series!.chapters = series!.chapters.filter((chapter) => chapter.number !== '1' && chapter.number !== '4')
    series!.chapters.push(mockChapter('Quiet Harbour', '1', { group: 'Better Scans' }))
    await kernel.catalogue.refresh(mangaId!)
    const chapters = await kernel.catalogue.chapters(mangaId!)
    expect(chapters.filter((chapter) => chapter.number === '1').map((chapter) => chapter.read)).toEqual([true, true])
    expect(chapters.some((chapter) => chapter.number === '4')).toBe(false)
    expect((await kernel.db.manga.details(mangaId!))!.readCount).toBe(1)
  })

  it('stays calm without a connection', async () => {
    const { kernel } = await start()
    await importOne(kernel)
    kernel.network.online = false
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 0, grown: 0 })
    expect(await kernel.db.system.read('updates.lastCheck')).toBeNull()
    await expect(kernel.updates.check([idOf('Quiet Harbour')])).rejects.toMatchObject({ code: 'offline' })
  })
})

describe('comics that are published page by page', () => {
  afterEach(() => void vi.restoreAllMocks())
  const SERIES = 'peppercarrot:mini-fantasy-theater'
  const LAST = 'peppercarrot:strips-2/en'
  const nameOf = (number: number) => `en_${String(number).padStart(3, '0')}_miniFantasyTheater.jpg`

  /** Twelve strips: a full chapter of ten, and one that has only just begun. */
  const begin = async () => {
    let published = 12
    const server = await startServer(async ({ path }) => {
      const strips = Array.from({ length: published }, (_, index) => nameOf(index + 1))
      if (path.endsWith('/')) return { body: strips.map((name) => `<a href="${name}">`).join('') }
      const name = path.split('/').at(-1)!
      return strips.includes(name) ? { body: await mockPage(strips.indexOf(name) % 16), headers: { 'Content-Type': 'image/jpeg' } } : null
    })
    const kernel = await startKernel(null, { endpoints: { peppercarrot: server.url } })
    const [candidate] = await kernel.importing.resolve('https://www.peppercarrot.com/en/webcomics/miniFantasyTheater.html')
    expect(candidate).toMatchObject({ state: 'ready', manga: { id: SERIES } })
    await kernel.importing.commit([request(SERIES)])
    // Lists are remembered for a minute, so time has to pass before anything can be new.
    const now = Date.now.bind(Date)
    let later = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now() + later)
    const publish = (count: number) => {
      published += count
      later += 5 * 60_000
    }
    const finish = async (chapterId: string, pageCount: number) => {
      await kernel.reader.open(chapterId)
      await kernel.reader.progress({ chapterId, page: pageCount - 1, offset: 0.4, pageCount, finished: true })
      kernel.reader.close(chapterId)
    }
    const series = async () => (await kernel.db.manga.details(SERIES))!
    // The cover is one of the strips too, but a smaller copy of it.
    const pages = () => server.requests.splice(0).filter((entry) => /hi-res\/.*jpg$/.test(entry.path)).map((entry) => entry.path.split('/').at(-1))
    return { kernel, publish, finish, series, pages }
  }

  it('continues at the first new page of a chapter that was already finished', async () => {
    const { kernel, publish, finish, series } = await begin()
    await finish('peppercarrot:strips-1/en', 10)
    await finish(LAST, 2)
    expect(await series()).toMatchObject({ readCount: 2, unreadCount: 0, continueChapterId: null })
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 0, grown: 0 })

    publish(3)
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 0, grown: 1 })
    expect(await series()).toMatchObject({ unreadCount: 1, continueChapterId: LAST, continueLabel: 'Ch. 2' })
    expect((await kernel.db.system.notifications()).map((note) => note.body)).toEqual(['New pages in Ch. 2'])
    // It is open in memory with its old length, which must not get in the way.
    const opened = await kernel.reader.open(LAST)
    expect(opened.pages).toHaveLength(5)
    expect(opened.chapter).toMatchObject({ read: false, page: 2, offset: 0 })
    expect((await kernel.reader.page(LAST, 4)).contentType).toBe('image/jpeg')
    await finish(LAST, 5)

    // A longer break: the chapter fills up and another one starts.
    publish(8)
    expect(await kernel.updates.check(null)).toEqual({ checked: 1, chapters: 1, grown: 1 })
    expect((await kernel.db.system.notifications()).map((note) => note.body)).toContain('1 new chapter: Ch. 3. New pages in Ch. 2')
    expect((await kernel.reader.open(LAST)).chapter).toMatchObject({ pageCount: 10, page: 5 })
  })

  it('adds new pages to a download, and only those', async () => {
    const { kernel, publish, pages, series } = await begin()
    await kernel.downloads.start()
    await kernel.downloads.add([LAST])
    const status = async () => (await kernel.downloads.overview()).items.map((item) => [item.status, item.pagesDone, item.pagesTotal])
    await until(async () => (await status())[0]?.[0] === 'completed', 'the download')
    expect(pages().sort()).toEqual([11, 12].map(nameOf))

    // Opening the page of the series finds the new pages; they are read online until they are saved.
    publish(2)
    await kernel.catalogue.refresh(SERIES)
    expect(await kernel.reader.open(LAST)).toMatchObject({ origin: 'download', pages: { length: 4 } })
    await kernel.reader.page(LAST, 0)
    await kernel.reader.page(LAST, 3)
    expect(pages()).toEqual([nameOf(14)])

    // The next update check completes what is saved, although new chapters are not downloaded by themselves.
    publish(1)
    await kernel.updates.check(null)
    await until(async () => (await status())[0]?.[0] === 'completed' && (await status())[0]?.[1] === 5, 'the new pages')
    expect(await status()).toEqual([['completed', 5, 5]])
    expect(pages().sort()).toEqual([13, 14, 15].map(nameOf))
    kernel.network.online = false
    await kernel.cache.clear()
    expect(await kernel.reader.open(LAST)).toMatchObject({ origin: 'download', pages: { length: 5 } })
    expect((await kernel.reader.page(LAST, 4)).contentType).toBe('image/jpeg')
    expect((await series()).downloadedCount).toBe(1)
  })
})

describe('discovery', () => {
  const library = [
    mockManga('Liked', { tags: ['Romance', 'School Life'], score: 7 }),
    mockManga('Similar', { tags: ['Romance', 'School Life'], score: 9 }),
    mockManga('Different', { tags: ['Horror', 'Action'], score: 9.4, follows: 90_000 }),
    mockManga('Related A', { tags: ['Romance'] }),
    mockManga('Related B', { tags: ['Comedy'] })
  ]

  it('fills shelves, remembers them offline, and names their source', async () => {
    const { kernel } = await start(library)
    const shelf = (await kernel.discovery.shelf('popularWeek', false))!
    expect(shelf).toMatchObject({ sourceName: 'MangaDex', stale: false })
    expect(shelf.items[0]!.title).toBe('Different')
    kernel.network.online = false
    expect(await kernel.discovery.shelf('popularWeek', true)).toMatchObject({ stale: true })
    await expect(kernel.discovery.shelf('latest', false)).rejects.toMatchObject({ code: 'offline' })
  })

  it('recommends what the reader leans towards, and never what they have', async () => {
    const { kernel } = await start(library)
    expect(await kernel.discovery.shelf('recommended', false)).toBeNull()
    await importOne(kernel, 'Liked', { favourite: true })
    await kernel.db.manga.setRating(idOf('Liked'), 9.5)
    const shelf = (await kernel.discovery.shelf('recommended', false))!
    expect(shelf.subtitle).toBe('Because you like Romance and School Life')
    expect(shelf.items[0]!.title).toBe('Similar')
    expect(shelf.items.map((item) => item.title)).not.toContain('Liked')
    const { chapterId: first } = await importOne(kernel, 'Liked')
    await kernel.reader.progress({ chapterId: first!, page: 1, offset: 0, pageCount: 4, finished: false })
    expect(await kernel.discovery.shelf('becauseYouRead', false)).toMatchObject({ anchor: { title: 'Liked' } })
  })

  it('takes the favourite genres of the profile into account at once', async () => {
    const { kernel } = await start(library)
    await kernel.settings.updateProfile({ favouriteGenres: ['Horror'] })
    expect((await kernel.discovery.shelf('recommended', false))!.subtitle).toBe('Because you like Horror')
    await kernel.settings.updateProfile({ favouriteGenres: ['Comedy'] })
    const shelf = (await kernel.discovery.shelf('recommended', false))!
    expect(shelf.subtitle).toBe('Because you like Comedy')
    expect(shelf.items[0]!.title).toBe('Related B')
  })

  it('chooses a featured selection and shows library state on it', async () => {
    const { kernel } = await start(library)
    await importOne(kernel, 'Different')
    const featured = await kernel.discovery.featured(false)
    expect(featured.length).toBeGreaterThanOrEqual(5)
    expect(featured.find((item) => item.title === 'Different')).toMatchObject({ inLibrary: true, banner: null })
  })

  it('asks for each list once, although the banner and the rows want it at the same time', async () => {
    const { kernel, mangadex } = await start(library)
    await kernel.settings.updateProfile({ favouriteGenres: ['Horror', 'Comedy'] })
    const { discovery } = kernel
    await Promise.all([discovery.featured(false), discovery.shelf('popularWeek', false), discovery.shelf('recommended', false)])
    const asked = mangadex.requests.map((request) => request.target)
    expect(asked.length).toBeGreaterThan(4)
    expect(new Set(asked).size).toBe(asked.length)
  })

  it('has a row of famous series that are free, and says which ones the content filter leaves out', async () => {
    const famous = (name: string, id: string, overrides: Partial<MockManga> = {}) => mockManga(name, { id, title: { en: name }, altTitles: [], ...overrides })
    const { kernel } = await start([
      ...library,
      famous('Naruto', '6b1eb93e-473a-4ab3-9922-1a66d2a29a4a', { follows: 70_000 }),
      famous('Spy x Family', '6b958848-c885-4735-9201-12ee77abcb3c', { follows: 80_000 }),
      famous('One Piece', 'a1c7c817-4e59-43b7-9365-09675a149a6f', { follows: 90_000, rating: 'suggestive' })
    ])
    const row = async () => {
      const shelf = await kernel.discovery.shelf('official', false)
      return shelf && { titles: shelf.items.map((item) => item.title), hidden: shelf.hidden }
    }
    expect(await row()).toEqual({ titles: ['Spy x Family', 'Naruto'], hidden: { count: 1, titles: ['One Piece'] } })
    await kernel.settings.update({ sources: { contentFilter: 'teen' } })
    expect(await row()).toEqual({ titles: ['One Piece', 'Spy x Family', 'Naruto'], hidden: null })
    // These chapters are in English, so they are of no use to someone who doesn't read that.
    await kernel.settings.update({ general: { preferredLanguages: ['fr'] } })
    expect(await row()).toBeNull()
  })

  it('only offers genres that may be searched for', async () => {
    const { kernel } = await start(library)
    const names = async () => (await kernel.catalogue.tags(null)).map((tag) => tag.name)
    expect(await names()).toEqual(expect.arrayContaining(['Romance', 'School Life', 'Gore']))
    for (const hidden of ['Sexual Violence', 'Loli', 'Shota', 'Incest']) expect(await names()).not.toContain(hidden)
    await kernel.settings.update({ sources: { hideGore: true } })
    expect(await names()).not.toContain('Gore')
  })

  it('offers what the content filter allows as soon as that changes', async () => {
    const { kernel } = await start(library)
    const find = () =>
      kernel.catalogue.search({
        includedTags: [], excludedTags: [], tagMode: 'AND', status: [], demographics: [], year: null, originalLanguages: [],
        onlyReadable: false, sort: 'relevance', offset: 0, limit: 20, sourceId: 'gaia'
      })
    // The total says how many there are, so the interface can mention the ones that are hidden.
    expect(await find()).toMatchObject({ total: 2, items: [{ title: 'Gaia' }] })
    const refreshes = () => kernel.heard.splice(0).filter(({ event, payload }) => event === 'data:changed' && (payload as IpcEvents['data:changed']).topics.includes('sources')).length
    refreshes()
    await kernel.settings.update({ sources: { contentFilter: 'teen' } })
    expect(refreshes()).toBe(1)
    expect((await find()).items.map((item) => item.id)).toEqual(['gaia:gaia', 'gaia:scarlet'])
    await kernel.settings.update({ reader: { brightness: 90 } })
    expect(refreshes()).toBe(0)
  })

  it('explains itself when every online source is switched off', async () => {
    const { kernel } = await start(library)
    await kernel.sources.update('mangadex', { enabled: false })
    expect(await kernel.discovery.shelf('trending', false)).toBeNull()
    await expect(kernel.catalogue.random()).rejects.toMatchObject({ code: 'unavailable' })
    await expect(kernel.importing.resolve(`https://mangadex.org/title/${uuid('Liked')}`)).resolves.toMatchObject([
      { state: 'error', message: expect.stringContaining('switched off') }
    ])
  })
})

describe('storage', () => {
  it('reports what is used and clears only what can be fetched again', async () => {
    const { kernel } = await start()
    const { chapterId: first, mangaId } = await importOne(kernel)
    await kernel.reader.open(first!)
    await kernel.reader.page(first!, 0)
    await kernel.images.cover(mangaId!, 'medium')
    await kernel.downloads.start()
    await kernel.downloads.add([chapterId('Quiet Harbour', '2')])
    await until(async () => (await kernel.downloads.overview()).items[0]?.status === 'completed', 'the download')
    const report = await kernel.storage.report()
    expect(report.cacheBytes).toBeGreaterThan(0)
    expect(report.coversBytes).toBeGreaterThan(0)
    expect(report.downloadsBytes).toBeGreaterThan(0)
    expect(report.freeBytes).toBeGreaterThan(0)
    expect(report.perManga).toMatchObject([{ id: mangaId, chapters: 1 }])
    expect(await kernel.storage.clearCache()).toBeGreaterThan(0)
    const after = await kernel.storage.report()
    expect(after.cacheBytes).toBe(0)
    expect(after.downloadsBytes).toBe(report.downloadsBytes)
  })

  it('keeps the image cache under its limit', async () => {
    const { kernel } = await start()
    const { default: sharp } = await import('sharp')
    await kernel.settings.update({ storage: { cacheLimitMb: 64 } })
    const noise = await sharp({ create: { width: 1600, height: 1600, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 }, background: '#888' } }).png().toBuffer()
    const image = { bytes: new Uint8Array(noise), contentType: 'image/png' }
    const wanted = Math.ceil((80 * 1024 * 1024) / noise.byteLength)
    for (let index = 0; index < wanted; index++) await kernel.cache.put(`page/${index}`, image)
    await until(() => kernel.cache.bytes <= 64 * 1024 * 1024, 'the cache to shrink')
    // The newest pictures are the ones worth keeping.
    expect(await kernel.cache.get(`page/${wanted - 1}`)).not.toBeNull()
    expect(await kernel.cache.get('page/0')).toBeNull()
  })
})

describe('what stays on this computer', () => {
  it('never writes titles or searches to the log', async () => {
    const { startLog, log } = await import('@main/core/log')
    const folder = tempDir()
    startLog(folder)
    log.warn('test', 'request failed', new Error('GET https://api.mangadex.org/manga?title=secret failed'))
    const text = readFileSync(join(folder, 'kuro.log'), 'utf8')
    expect(text).toContain('https://api.mangadex.org/')
    expect(text).not.toContain('secret')
    expect(statSync(join(folder, 'kuro.log')).size).toBeGreaterThan(0)
  })

  it('splits ids at the first colon only', () => {
    expect(splitId('opds-1:http://a.test:80/x')).toEqual({ sourceId: 'opds-1', key: 'http://a.test:80/x' })
  })
})
