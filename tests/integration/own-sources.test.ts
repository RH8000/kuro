/** Sources people add themselves: finding out how a website works, reading from it, and what stays closed. */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { imageSize } from '@main/net/images'
import { applyPendingRestore } from '@main/services/backups'
import type { DiscoverQuery, SourceDraft } from '@shared/types'
import { modeFor } from '@shared/page-layout'
import { publisherOf } from '@shared/publishers'
import { SUGGESTIONS } from '@shared/suggestions'
import { WEBSITES, websiteFor } from '@shared/websites'
import { onCleanup, tempDir } from '../helpers'
import { connect, fakeShell } from '../mock/doorway'
import { startKernel, type TestKernel } from '../mock/kernel'
import { mockPage } from '../mock/mangadex'
import { startServer, type MockReply } from '../mock/server'
import { startComicSite, startDataSite, startStorySite, startStripSite } from '../mock/websites'

const query = (sourceId: string, overrides: Partial<DiscoverQuery> = {}): DiscoverQuery => ({
  sourceId,
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: false,
  sort: 'relevance',
  offset: 0,
  limit: 30,
  ...overrides
})

const start = async (options: Parameters<typeof startKernel>[1] = {}, shell = fakeShell()) => {
  // Time only goes back to normal once everything has stopped.
  onCleanup(() => void vi.useRealTimers())
  const kernel = await startKernel(null, options)
  const doorway = connect(kernel, shell)
  const look = (text: string) => doorway.value('sources.look', { text })
  const add = async (text: string, name = '') => doorway.value('sources.add', { token: (await look(text)).token, name })
  return { kernel, ...doorway, look, add }
}

const worked = ({ checks }: SourceDraft) => Object.fromEntries(checks.map(({ id, ok, detail }) => [id, ok ? detail : `failed: ${detail}`]))
const later = (minutes: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + minutes * 60_000 })
const page = (body: string, head = ''): MockReply => ({ body: `<html lang="en"><head>${head}</head><body>${body}</body></html>`, headers: { 'Content-Type': 'text/html' } })
const text = 'Some words that every page has, so that it does not look like an empty one waiting for a script. '.repeat(6)

/** Opens a chapter and fetches all of its pages, the way the reader does. */
const read = async (kernel: TestKernel, chapterId: string) => {
  const { pages, credit } = await kernel.reader.open(chapterId)
  const images = await Promise.all(pages.map(({ index }) => kernel.reader.page(chapterId, index)))
  return { count: pages.length, credit, types: [...new Set(images.map(({ contentType }) => contentType))] }
}

describe('a website with many series', () => {
  it('is understood from the address of one of them, and read from right away', async () => {
    const site = await startComicSite()
    const { kernel, value, look } = await start()
    const draft = await look(site.addressOf('Harbour Lights'))
    expect(draft).toMatchObject({ origin: 'website', name: 'Lantern Comics', language: 'en', single: false, replaces: null })
    expect(worked(draft)).toEqual({ list: '12 series on the first page', search: 'Finds “Harbour Lights”', series: 'Harbour Lights', chapters: '6 chapters', pages: '3 pages in Chapter 4' })
    expect(draft.sample).toMatchObject({ title: 'Harbour Lights', chapters: 6, first: 'Chapter 1', last: 'Chapter 5.5', pages: 3 })
    expect(draft.titles.map(({ title }) => title).slice(0, 2)).toEqual(['Paper Lanterns', 'The Clockmaker’s Cat'])
    // The preview shows real pictures, and nothing has been added so far.
    expect(draft.sample!.pictures).toHaveLength(3)
    expect(kernel.sourceMaker.preview(new URL(draft.sample!.pictures[0]!).pathname.slice(1)).bytes.length).toBeGreaterThan(100)
    expect((await value('sources.list', undefined)).some(({ type }) => type === 'web')).toBe(false)

    const seen = site.requests.length
    const { id, sources, mangaId } = await value('sources.add', { token: draft.token, name: 'My lanterns' })
    expect(sources.find((source) => source.id === id)).toMatchObject({
      type: 'web', name: 'My lanterns', builtIn: false, enabled: true, preferred: false, onlySeries: null, languages: [], status: { ok: true },
      description: expect.stringContaining('Comics in English from 127.0.0.1')
    })
    expect(await value('manga.get', { id: mangaId! })).toMatchObject({
      title: 'Harbour Lights',
      authors: ['Ada Lindqvist'],
      year: 2018,
      status: 'ongoing',
      tags: ['Romance', 'Drama'],
      description: expect.stringMatching(/^Harbour Lights follows a small town/),
      totalCount: 6
    })
    const chapters = await value('manga.chapters', { id: mangaId! })
    expect(chapters.map(({ number, title }) => [number, title])).toEqual([
      ['1', 'A Letter Without a Name'], ['2', 'What the Fog Kept'], ['3', 'Sparks'], ['4', 'The Third Knock'], ['5', 'Borrowed Light'], ['5.5', 'The Long Way Home']
    ])
    expect(new Date(chapters[0]!.uploadedAt!).toISOString()).toMatch(/^2026-02-05/)
    // All of that was on the page Kuro had looked at a moment before, so it didn't ask for it again.
    expect(site.requests).toHaveLength(seen)
    expect(await read(kernel, chapters[1]!.id)).toEqual({ count: 4, credit: expect.stringMatching(/^Read on 127/), types: ['image/jpeg'] })

    // It asked for the website's wishes first, said who it is, and where it saw each picture.
    expect(site.requests[0]!.path).toBe('/robots.txt')
    expect(site.to('/robots.txt')).toHaveLength(1)
    expect(new Set([...site.requests, ...site.pictures.requests].map(({ headers }) => headers['user-agent']))).toEqual(new Set(['Kuro/1.0.0']))
    expect(new Set(site.pictures.requests.map(({ headers }) => headers.referer))).toEqual(new Set([`${site.url}/`]))
    // Not one page was asked for that leads to an account.
    expect(site.to('/account')).toHaveLength(0)
  })

  it('can be browsed to the end, and searched', async () => {
    const site = await startComicSite()
    const { value, add } = await start()
    const { id, mangaId } = await add(site.url)
    // Whoever adds a whole website wants to look around on it first.
    expect(mangaId).toBeNull()
    const pages = [0, 30, 60, 90].map((offset) => value('discover.search', query(id, { offset })))
    const [first, second, third, end] = await Promise.all(pages)
    expect([first, second, third, end].map((result) => result!.items.length)).toEqual([12, 12, 6, 0])
    expect(new Set([first, second, third].flatMap((result) => result!.items.map((item) => item.id))).size).toBe(site.comics.length)
    expect(first!.total).toBeGreaterThan(30)
    expect(end!.total).toBeLessThanOrEqual(90)
    expect(first!.items[0]).toMatchObject({ title: 'Paper Lanterns', cover: expect.stringMatching(/^kuro-img:\/\/remote\//), inLibrary: false })

    const find = async (words: string) => (await value('discover.search', query(id, { text: words }))).items.map(({ title }) => title)
    expect(await find('the paper')).toEqual(['The Paper Knight'])
    // The popular ones beside an empty result are not results.
    expect(await find('nothing like this')).toEqual([])
  })

  it('opens from the address of a chapter, and recognises its own links from then on', async () => {
    const site = await startComicSite()
    const { value, look } = await start()
    const chapter = site.addressOf('Second Moon', '3')
    const [before] = await value('import.resolve', { text: chapter })
    expect(before).toMatchObject({ state: 'unsupported', addable: true, message: expect.stringContaining('Add it as a source') })
    const { token } = await look(chapter)
    const { id, mangaId } = await value('sources.add', { token, name: '' })
    expect((await value('manga.get', { id: mangaId! })).title).toBe('Second Moon')

    const resolved = await value('import.resolve', { text: `${chapter}\n${site.addressOf('Kite Weather')}\n${site.url}/about` })
    expect(resolved.map(({ state, manga, chapterKey }) => [state, manga?.title, chapterKey])).toEqual([
      ['ready', 'Second Moon', '/comic/second-moon/chapter-3'],
      ['ready', 'Kite Weather', null],
      ['unsupported', undefined, null]
    ])
    const [outcome] = await value('import.commit', { items: [{ id: `${id}:/comic/kite-weather`, status: 'reading', collectionIds: [], favourite: false, languages: ['en'], currentChapter: '3', edits: null }] })
    expect(outcome).toMatchObject({ ok: true, title: 'Kite Weather', message: 'Ready at Chapter 3.' })
  })

  it('brings new chapters to the library', async () => {
    const site = await startComicSite()
    const { value, add } = await start()
    const { mangaId } = await add(site.addressOf('Paper Lanterns'))
    await value('library.add', { id: mangaId!, status: 'reading' })
    site.comics[0]!.chapters.push({ number: '5', title: 'Sparks', date: 'June 9, 2026' })
    later(60)
    expect(await value('library.checkUpdates', { ids: [mangaId!] })).toEqual({ checked: 1, chapters: 1, grown: 0 })
    expect((await value('manga.chapters', { id: mangaId! })).map(({ number }) => number)).toEqual(['1', '2', '3', '4', '5'])
  })

  it('has manga read from right to left, but not comics that come out one strip at a time', async () => {
    const names = ['Owl Post', 'Tin Boat', 'Moss and Ember', 'Nine Kettles', 'Low Sun']
    const slugOf = (name: string) => name.toLowerCase().replaceAll(' ', '-')
    const strips = await startServer(async ({ path }) => {
      if (path.endsWith('.jpg')) return { body: await mockPage(Number(/\d+/.exec(path)?.[0] ?? 0) % 16, 900, 600), headers: { 'Content-Type': 'image/jpeg' } }
      if (path === '/') return page(`<p>${text}</p><div class="grid">${names.map((name) => `<div class="card"><a href="/comics/${slugOf(name)}/"><img src="/covers/${slugOf(name)}.jpg" alt="${name}">${name}</a></div>`).join('')}</div>`, '<title>Harbour Comics</title>')
      const [, , slug, number] = path.split('/')
      const name = names.find((other) => slugOf(other) === slug)
      if (!name) return null
      if (!number) return page(`<h1>${name}</h1><p>${text}</p><ul class="strips">${Array.from({ length: 30 }, (_, index) => `<li><a href="/comics/${slug}/${index + 1}/">Page ${index + 1}</a></li>`).join('')}</ul>`, `<title>${name} – Harbour Comics</title>`)
      return page(`<h1>${name}</h1><p>${text}</p><div id="comic"><img src="/strips/${slug}/${number}.jpg" alt="${name}" width="900" height="600"></div>${Number(number) < 30 ? `<a rel="next" href="/comics/${slug}/${Number(number) + 1}/">Next</a>` : ''}`, `<title>${name} ${number} – Harbour Comics</title>`)
    })
    const lanterns = await startComicSite()
    const aboutOne = (title: string) => startServer(async ({ path }) => {
      if (path.endsWith('.jpg')) return { body: await mockPage(3), headers: { 'Content-Type': 'image/jpeg' } }
      if (path === '/') return page(`<h1>Low Tide</h1><p>${text}</p><ul>${Array.from({ length: 8 }, (_, index) => `<li><a href="/chapter-${index + 1}/">Chapter ${index + 1}</a></li>`).join('')}</ul>`, `<title>${title}</title>`)
      return page(`<h1>Low Tide</h1><p>${text}</p><div class="reading-content">${[1, 2, 3, 4].map((at) => `<img src="/scans${path}${at}.jpg" alt="">`).join('')}</div>`, `<title>${title}</title>`)
    })
    const { kernel, value, look } = await start()
    const modeOf = async (mangaId: string) => {
      await value('manga.get', { id: mangaId })
      const [first] = await value('manga.chapters', { id: mangaId })
      const { manga, pages } = await kernel.reader.open(first!.id)
      return [modeFor('rtl', manga), pages.length]
    }
    const draft = await look(`${strips.url}/comics/tin-boat/`)
    expect(draft).toMatchObject({ single: false, sample: { title: 'Tin Boat', chapters: 2, pages: 5 } })
    // Choosing the list that was chosen already changes nothing about that.
    const { token } = await value('sources.choose', { token: draft.token, kind: 'chapters', index: 0 })
    expect(await modeOf((await value('sources.add', { token, name: '' })).mangaId!)).toEqual(['ltr', 25])
    const whole = await value('sources.add', { token: (await look(lanterns.addressOf('Harbour Lights'))).token, name: '' })
    expect(await modeOf(whole.mangaId!)).toEqual(['rtl', 3])
    // A website about one comic is a webcomic, unless it says that it is a manga.
    for (const [title, mode] of [['Low Tide', 'ltr'], ['Read Low Tide Manga Online', 'rtl']] as const) {
      const single = await value('sources.add', { token: (await look((await aboutOne(title)).url)).token, name: '' })
      expect(await modeOf(single.mangaId!), title).toEqual([mode, 4])
    }
  })

  it('scrolls what is drawn as one long strip, even if the website does not say so', async () => {
    const site = await startComicSite({ shape: [700, 5600] })
    const { kernel, value } = await start()
    const { mangaId } = await value('sources.add', { token: (await value('sources.look', { text: site.addressOf('Moth Season') })).token, name: '' })
    await value('manga.get', { id: mangaId! })
    const chapters = await value('manga.chapters', { id: mangaId! })
    const { manga, pages } = await kernel.reader.open(chapters[0]!.id)
    expect(modeFor('rtl', manga)).toBe('webtoon')
    // What it had to look at is ready to be drawn, and only that.
    expect(pages.map(({ width, height }) => [width, height])).toEqual([[700, 5600], [700, 5600], [700, 5600]])
    expect(site.pictures.to('/pages/moth-season/1/').map(({ path }) => path.slice(-6)).sort()).toEqual(['01.jpg', '02.jpg', '03.jpg'])
    await kernel.reader.page(chapters[0]!.id, 0)
    expect(site.pictures.to('/pages/moth-season/1/01.jpg')).toHaveLength(1)
  })

  it('can be corrected when Kuro picked the wrong links', async () => {
    const list = (kind: string, name: string, count: number) => `<h2>${name}s</h2><ul>${Array.from({ length: count }, (_, index) => `<li><a href="/${kind}/${index + 1}">${name} ${index + 1}</a></li>`).join('')}</ul>`
    const site = await startServer(async ({ path }) => {
      if (path.endsWith('.jpg')) return { body: await mockPage(3), headers: { 'Content-Type': 'image/jpeg' } }
      const [, kind, number] = path.split('/')
      if (path === '/') return page(`<p>${text}</p>${list('part', 'Chapter', 8)}${list('sketch', 'Sketch', 6)}${list('friend', 'Friend', 5)}`, '<title>Low Tide</title>')
      if (kind === 'friend') return page(`<p>${text}</p>`)
      return number ? page(`<div class="comic">${[1, 2, 3].map((at) => `<img src="/art/${kind}-${number}-${at}.jpg" alt="">`).join('')}</div>`) : null
    })
    const { value, look, call } = await start()
    const draft = await look(site.url)
    expect(draft.sample).toMatchObject({ title: 'Low Tide', chapters: 8, pages: 3 })
    expect(draft.choices.chapters.map(({ chosen }) => chosen)).toEqual([true, false, false])
    const which = (words: string) => draft.choices.chapters.findIndex(({ label }) => label.includes(words))
    // Behind the names of friends there is nothing to read, and what was found before stays good.
    expect(await call('sources.choose', { token: draft.token, kind: 'chapters', index: which('Friend') })).toMatchObject({ ok: false, error: { code: 'not-found', message: expect.stringContaining('nothing has changed') } })
    const other = await value('sources.choose', { token: draft.token, kind: 'chapters', index: which('Sketch') })
    expect(other.choices.chapters.findIndex(({ chosen }) => chosen)).toBe(which('Sketch'))
    expect(other.sample).toMatchObject({ chapters: 6, pages: 3 })
    const again = await value('sources.choose', { token: other.token, kind: 'chapters', index: 0 })
    expect(worked(again)).toEqual(worked(draft))
    expect(await call('sources.add', { token: draft.token, name: '' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('out of date') } })
    expect(await call('sources.add', { token: again.token, name: '' })).toMatchObject({ ok: true })
  })
})

describe('a website about a single comic', () => {
  it('becomes one series whose strips are read together, and grows with it', async () => {
    const site = await startStripSite(60)
    const { kernel, value, look } = await start()
    const draft = await look(`${site.url}/latest`)
    expect(draft).toMatchObject({ name: 'Teapot & Fox', single: true, titles: [], sample: { title: 'Teapot & Fox', chapters: 3, pages: 25 } })
    const { id, sources, mangaId } = await value('sources.add', { token: draft.token, name: draft.name })
    expect(sources.find((source) => source.id === id)).toMatchObject({ onlySeries: mangaId, description: expect.stringMatching(/^One comic in English from/) })
    expect(await value('manga.get', { id: mangaId! })).toMatchObject({ title: 'Teapot & Fox', authors: ['Ines Falk Berger'], totalCount: 3 })
    const pages = async () => (await value('manga.chapters', { id: mangaId! })).map(({ number, title, pageCount }) => [number, title, pageCount])
    expect(await pages()).toEqual([['1', 'Pages 1–25', 25], ['2', 'Pages 26–50', 25], ['3', 'Pages 51–60', 10]])
    const [, , last] = await value('manga.chapters', { id: mangaId! })
    expect(await read(kernel, last!.id)).toMatchObject({ count: 10, types: ['image/jpeg'] })
    // Its pages are only asked for when they are read.
    expect(site.to('/strip/30').length).toBeLessThanOrEqual(1)

    await value('library.add', { id: mangaId!, status: 'reading' })
    await value('reader.progress', { chapterId: last!.id, page: 9, offset: 0, pageCount: 10, finished: true })
    site.strips = 78
    later(60)
    expect(await value('library.checkUpdates', { ids: [mangaId!] })).toEqual({ checked: 1, chapters: 1, grown: 1 })
    expect(await pages()).toEqual([['1', 'Pages 1–25', 25], ['2', 'Pages 26–50', 25], ['3', 'Pages 51–75', 25], ['4', 'Pages 76–78', 3]])
    // Someone who was up to date goes on with the first strip that is new.
    expect((await value('manga.chapters', { id: mangaId! }))[2]).toMatchObject({ read: false, page: 10 })
    expect((await read(kernel, last!.id)).count).toBe(25)
  })

  it('goes on from page to page where only the beginnings of chapters are listed', async () => {
    const site = await startStorySite()
    const { kernel, value, look } = await start()
    const draft = await look(`${site.url}/comic.php`)
    expect(draft).toMatchObject({ name: 'Lantern Keepers', single: true, sample: { chapters: 3, first: 'Snow', last: 'Thaw' } })
    const { mangaId } = await value('sources.add', { token: draft.token, name: '' })
    await value('library.add', { id: mangaId!, status: 'reading' })
    const [snow, , thaw] = await value('manga.chapters', { id: mangaId! })

    // Finding its pages takes a while, so the reader is told how far that has come.
    const found: number[] = []
    onCleanup(kernel.events.subscribe((event, payload) => {
      if (event === 'reader:finding' && (payload as { chapterId: string }).chapterId === snow!.id) found.push((payload as { pages: number }).pages)
    }))
    // The pieces of the first strip have become one picture.
    expect(await read(kernel, snow!.id)).toMatchObject({ count: 7, types: ['image/webp', 'image/jpeg'] })
    expect(found).toEqual([2, 3, 4, 5, 6, 7])
    expect(imageSize((await kernel.reader.page(snow!.id, 0)).bytes)).toEqual({ width: 700, height: 1200 })
    expect(imageSize((await kernel.reader.page(snow!.id, 1)).bytes)).toEqual({ width: 700, height: 400 })
    for (const day of [2, 3, 4, 5, 6, 7]) expect(site.requests.filter(({ query }) => query.get('date') === `2026010${day}`).length, `day ${day}`).toBe(1)

    // The last chapter is still coming out.
    expect((await read(kernel, thaw!.id)).count).toBe(4)
    await value('reader.progress', { chapterId: thaw!.id, page: 3, offset: 0, pageCount: 4, finished: true })
    site.days = 21
    later(60)
    expect(await value('library.checkUpdates', { ids: [mangaId!] })).toEqual({ checked: 1, chapters: 0, grown: 1 })
    expect((await value('manga.chapters', { id: mangaId! })).map(({ title, pageCount, page, read: done }) => [title, pageCount, page, done])).toEqual([['Snow', 7, 0, false], ['Fog', null, 0, false], ['Thaw', 7, 4, false]])
  })

  it('is read from the start, even if it is old and gives nothing a name', async () => {
    const people = ['Ada', 'Ben', 'Cleo', 'Dov', 'Emi', 'Finn', 'Gus', 'Hana']
    const nameOf = (number: number) => `${people[number % 8]} writes to ${people[(number + 1 + Math.floor(number / 8)) % 8]} ${'again '.repeat(Math.floor(number / 8))}`.trim()
    const banner = `<table><tr>${['top', 'news', 'forum'].map((name) => `<td><img src="/design/${name}.gif"></td>`).join('')}</tr></table><p>${text}</p>`
    const file = (number: number) => `clay${String(number).padStart(4, '0')}`
    const site = await startServer(async ({ path }) => {
      if (path.endsWith('.gif')) return { body: await mockPage(Number(/\d+/.exec(path)?.[0] ?? 0) % 16, 700, 900), headers: { 'Content-Type': 'image/jpeg' } }
      const numbers = Array.from({ length: 40 }, (_, index) => 40 - index)
      if (path === '/comics/all.html') return page(`${banner}${numbers.map((number) => `${number} - <a href="/comics/${file(number)}.html">${nameOf(number)}</a><br>`).join('')}`, '<title>Clay Harbour</title>')
      const number = Number(/^\/comics\/clay(\d{4})\.html$/.exec(path)?.[1])
      return number ? page(`${banner}<table><tr><td><center><img src="/comics/clay/${file(number)}.gif"></center></td></tr></table>`, `<title>${number} ${nameOf(number)}</title>`) : null
    })
    const { kernel, value, look } = await start()
    const { mangaId } = await value('sources.add', { token: (await look(`${site.url}/comics/all.html`)).token, name: '' })
    expect((await value('manga.get', { id: mangaId! })).title).toBe('Clay Harbour')
    const chapters = await value('manga.chapters', { id: mangaId! })
    expect(chapters.map(({ title, pageCount }) => [title, pageCount])).toEqual([['Pages 1–25', 25], ['Pages 26–40', 15]])
    const seen = site.requests.length
    await kernel.reader.open(chapters[0]!.id)
    const pictures = site.requests.slice(seen).filter(({ path }) => path.endsWith('.gif')).map(({ path }) => path.slice(-8, -4))
    expect(pictures.sort()).toEqual(['0001', '0002', '0003'])
  })

  it('goes by the name someone gives it', async () => {
    const site = await startStripSite(30)
    const { value, look } = await start()
    const { id, mangaId } = await value('sources.add', { token: (await look(site.url)).token, name: ' Fox Tea ' })
    expect((await value('manga.get', { id: mangaId! })).title).toBe('Fox Tea')
    await value('sources.update', { id, name: 'Tea for Foxes' })
    expect(await value('discover.search', query(id))).toMatchObject({ items: [{ title: 'Tea for Foxes' }] })
    expect(await value('sources.review', { id })).toMatchObject({ name: 'Tea for Foxes', sample: { title: 'Tea for Foxes' } })
  })

  it('shares its website with others without getting in their way', async () => {
    const strip = (name: string, number: number) => page(`<h1>${name}</h1><p>${text}</p><div id="comic"><img src="/art/${name}-${number}.jpg" alt="${name}" width="900" height="600"></div><a rel="next" href="/${name}/${number + 1}">Next</a>`, `<title>${name} ${number}</title>`)
    const site = await startServer(async ({ path }) => {
      if (path.endsWith('.jpg')) return { body: await mockPage(3, 900, 600), headers: { 'Content-Type': 'image/jpeg' } }
      const [, name = '', number] = path.split('/')
      if (!['owl', 'heron'].includes(name)) return null
      if (number) return strip(name, Number(number))
      return page(`<h1>${name}</h1><p>${text}</p><ul>${Array.from({ length: 30 }, (_, index) => `<li><a href="/${name}/${index + 1}">Page ${index + 1}</a></li>`).join('')}</ul>`, `<title>${name}</title>`)
    })
    const { value, add } = await start()
    const first = await add(`${site.url}/owl/`)
    const second = await add(`${site.url}/heron/`)
    expect(second.id).not.toBe(first.id)
    expect(second.sources.filter(({ type }) => type === 'web')).toHaveLength(2)
    expect(await add(`${site.url}/owl/`)).toMatchObject({ id: first.id })
    const titles = await Promise.all([first, second].map(async ({ mangaId }) => (await value('manga.get', { id: mangaId! })).title))
    expect(titles).toEqual(['owl', 'heron'])
  })
})

describe('a comic Kuro suggests', () => {
  it('has a website of its own that nothing else in Kuro is about', () => {
    expect(new Set(SUGGESTIONS.map(({ address }) => new URL(address).hostname)).size).toBe(SUGGESTIONS.length)
    for (const { name, address, description } of SUGGESTIONS) {
      expect([websiteFor(address), publisherOf(address)], name).toEqual([undefined, null])
      expect(description.length, name).toBeLessThanOrEqual(500)
    }
  })

  it('is added with a name, a description and a rating that its website doesn’t give', async () => {
    const site = await startStripSite(24)
    const [{ address, name, description }] = SUGGESTIONS as [(typeof SUGGESTIONS)[number]]
    // Only this one comic is where it is on the internet. Everything else would fail.
    const { look, value } = await start({ fetch: (url, init) => fetch(url.replace(new URL(address).origin, site.url), init) })
    const draft = await look(address)
    expect(draft).toMatchObject({ name, description, single: true, sample: { title: name, pages: expect.any(Number) } })
    expect(draft.sample!.pages).toBeGreaterThan(0)
    const { id, sources, mangaId } = await value('sources.add', { token: draft.token, name: draft.name })
    expect(sources.find((source) => source.id === id)).toMatchObject({ name, description, homepage: address, status: { ok: true } })
    expect(await value('manga.get', { id: mangaId! })).toMatchObject({ title: name, contentRating: 'safe' })
    expect((await value('manga.chapters', { id: mangaId! })).length).toBeGreaterThan(0)
    // Choosing something else on the website doesn't take the name away again.
    const again = await look(address)
    const { choices } = again
    expect(choices.pictures.length).toBeGreaterThan(0)
    expect(await value('sources.choose', { token: again.token, kind: 'pictures', index: 0 })).toMatchObject({ name, description })
  })

  it('keeps its own name when its website is called something else', async () => {
    const site = await startStripSite(24)
    const { address, name, by, description } = SUGGESTIONS.find((suggestion) => suggestion.name === 'The Order of the Stick')!
    const { origin } = new URL(address)
    // There, the list of strips is the page someone begins with, and it is called “Archive”.
    const { kernel, look, value } = await start({ fetch: (url, init) => fetch(url === address ? `${site.url}/archive` : url.replace(origin, site.url), init) })
    await kernel.settings.update({ sources: { contentFilter: 'teen' } })
    const draft = await look(address)
    expect(draft).toMatchObject({ name, description, single: true, sample: { title: name } })
    const { mangaId } = await value('sources.add', { token: draft.token, name: draft.name })
    expect(await value('manga.get', { id: mangaId! })).toMatchObject({ title: name, authors: [by], contentRating: 'suggestive' })
  })

  it('waits for the content filter if it isn’t for everyone, just like a source file that says so', async () => {
    const site = await startStripSite(24)
    const { address, name } = SUGGESTIONS.find((suggestion) => suggestion.rating === 'teen' && new URL(suggestion.address).pathname === '/')!
    const { origin } = new URL(address)
    const { kernel, call, look } = await start({ fetch: (url, init) => fetch(url.replace(origin, site.url), init) })
    const file = JSON.stringify({ kind: 'kuro-source', version: 1, id: 'lamp-lighter', name: 'Lamplighter', site: site.url, rating: 'teen', titles: [{ title: 'Lamplighter', address: `${site.url}/archive` }] })
    const refused = { ok: false, error: { code: 'blocked', message: expect.stringContaining('for teens and older') } }
    for (const text of [address, `${origin}/some/strip/7`, file]) expect(await call('sources.look', { text })).toMatchObject(refused)
    expect(site.requests).toHaveLength(0)
    await kernel.settings.update({ sources: { contentFilter: 'teen' } })
    expect(await look(address)).toMatchObject({ name })
    expect(await look(file)).toMatchObject({ name: 'Lamplighter' })
  })
})

describe('a source file', () => {
  it('describes websites Kuro could not work out by itself', async () => {
    const site = await startDataSite()
    const { kernel, value, look } = await start()
    const draft = await look(JSON.stringify(site.file))
    expect(draft).toMatchObject({ origin: 'file', name: 'Paper Boat', madeBy: 'Mika', language: 'en', choices: { chapters: [], pictures: [] } })
    expect(worked(draft)).toEqual({ list: '2 series on the first page', search: 'Finds “Paper Boats”', series: 'Paper Boats', chapters: '3 chapters', pages: '3 pages in Chapter 2' })
    const { id } = await value('sources.add', { token: draft.token, name: draft.name })
    const list = await Promise.all([0, 30, 60].map((offset) => value('discover.search', query(id, { offset }))))
    expect(list.flatMap(({ items }) => items.map(({ title }) => title))).toEqual(['Paper Boats', 'Night Ferry', 'Low Tide'])
    const manga = await value('manga.get', { id: `${id}:/api/series/low-tide` })
    expect(manga).toMatchObject({ title: 'Low Tide', authors: ['Ines Falk'], status: 'completed', description: 'All about Low Tide.' })
    const chapters = await value('manga.chapters', { id: manga.id })
    expect(chapters.map(({ number, uploadedAt }) => [number, new Date(uploadedAt!).toISOString()])).toEqual([1, 2, 3].map((number) => [String(number), `2026-0${number}-10T08:00:00.000Z`]))
    expect(await read(kernel, chapters[2]!.id)).toEqual({ count: 3, credit: 'Shared by Paper Boat Studio.', types: ['image/jpeg'] })
  })

  it('can come from a link or from this computer, and says what is wrong with it', async () => {
    const site = await startDataSite()
    const host = await startServer(({ path }) => (path === '/paper-boat.json' ? { body: site.file } : path === '/list.json' ? { body: [{ name: 'Tachiyomi: One', pkg: 'eu.one', apk: 'one.apk' }] } : null))
    const chosen: string[] = []
    const folder = tempDir()
    const { value, call, look } = await start({}, fakeShell({ pickFiles: async () => chosen }))
    expect(await look(`${host.url}/paper-boat.json`)).toMatchObject({ origin: 'file', name: 'Paper Boat', link: `${host.url}/paper-boat.json` })
    expect(await call('sources.look', { text: `${host.url}/list.json` })).toMatchObject({ ok: false, error: { message: expect.stringContaining('Android') } })
    expect(await value('sources.pickFile', undefined)).toBeNull()
    chosen.push(join(folder, 'source.json'))
    writeFileSync(chosen[0]!, JSON.stringify({ ...site.file, chapters: { adress: '/x' } }))
    expect(await call('sources.pickFile', undefined)).toMatchObject({ ok: false, error: { message: expect.stringContaining('chapters.adress') } })
    writeFileSync(chosen[0]!, JSON.stringify(site.file))
    expect(await value('sources.pickFile', undefined)).toMatchObject({ origin: 'file', link: null, sample: { pages: 3 } })
  })

  it('may be added even if the website is having a bad day, but not as if it worked', async () => {
    const site = await startDataSite()
    const { value, look } = await start()
    const draft = await look(JSON.stringify({ ...site.file, pages: { items: 'scans.*.file' } }))
    expect(draft.checks.find(({ id }) => id === 'pages')).toMatchObject({ ok: false, detail: expect.stringContaining('no pages') })
    const { id, sources } = await value('sources.add', { token: draft.token, name: '' })
    expect(sources.find((source) => source.id === id)!.status).toBeNull()
    expect(await value('sources.test', { id })).toMatchObject({ ok: true })
  })

  it('is what an added website turns into, and everything read from it survives its absence', async () => {
    const site = await startComicSite()
    const folder = tempDir()
    const file = join(folder, 'lantern.json')
    const { kernel, value, call, add } = await start({}, fakeShell({ saveFile: async () => file, pickFiles: async () => [file] }))
    const { id, mangaId } = await add(site.addressOf('Harbour Lights'))
    await value('library.add', { id: mangaId!, status: 'reading' })
    const [first] = await value('manga.chapters', { id: mangaId! })
    await value('reader.progress', { chapterId: first!.id, page: 1, offset: 0, pageCount: 3, finished: false })

    // Renamed, saved to a file and removed.
    const review = await value('sources.review', { id })
    expect(review).toMatchObject({ replaces: { id }, sample: { title: 'Harbour Lights', pages: 3 } })
    await value('sources.add', { token: review.token, name: 'Lanterns' })
    expect(await value('sources.export', { id })).toEqual({ ok: true, message: 'Source exported.' })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ kind: 'kuro-source', name: 'Lanterns', browse: { url: '/comics?page={page}' }, chapters: { address: '{series}/*' } })
    await value('sources.remove', { id })
    expect(await value('library.list', undefined)).toMatchObject([{ id: mangaId, title: 'Harbour Lights' }])
    expect(await call('reader.open', { chapterId: first!.id })).toMatchObject({ ok: false, error: { message: expect.stringContaining('Add it again in Sources') } })

    // Back from the file, and on the same page as before.
    const draft = await value('sources.pickFile', undefined)
    expect(draft).toMatchObject({ name: 'Lanterns', replaces: null })
    expect(await value('sources.add', { token: draft!.token, name: draft!.name })).toMatchObject({ id })
    expect((await value('reader.open', { chapterId: first!.id })).chapter.page).toBe(1)
    expect((await read(kernel, first!.id)).count).toBe(3)
  })

  it('works the way the guide shows it', async () => {
    const guide = readFileSync('docs/SOURCES.md', 'utf8')
    const [data, strips] = [await startDataSite(), await startStripSite(60)]
    const comics = await startComicSite()
    const examples = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map(([, example]) =>
      example!.replaceAll('https://comics.example.com', comics.url).replaceAll('https://fox.example.com', strips.url).replaceAll('https://boat.example.com', data.url)
    )
    const { look } = await start()
    const results = []
    for (const example of examples) results.push(worked(await look(example)))
    expect(results).toEqual([
      { list: '12 series on the first page', series: 'Paper Lanterns', chapters: '4 chapters', pages: '5 pages in Chapter 3' },
      { list: '12 series on the first page', search: 'Finds “Paper Lanterns”', series: 'Paper Lanterns', chapters: '4 chapters', pages: '5 pages in Chapter 3' },
      { series: 'Teapot & Fox', chapters: '3 chapters', pages: '25 pages in Chapter 2' },
      { list: '2 series on the first page', series: 'Paper Boats', chapters: '3 chapters', pages: '3 pages in Chapter 2' }
    ])
  })

  it('is still there after a restart, and part of every backup', async () => {
    const site = await startDataSite()
    const folder = tempDir()
    const first = await start({ folder })
    const { id } = await first.add(JSON.stringify(site.file))
    await first.value('sources.update', { id, enabled: false })
    await first.kernel.stop()
    const again = await start({ folder })
    expect((await again.value('sources.list', undefined)).find((source) => source.id === id)).toMatchObject({ name: 'Paper Boat', enabled: false })
    expect(await again.call('discover.search', query(id))).toMatchObject({ ok: false, error: { message: expect.stringContaining('switched off') } })
    await again.value('sources.update', { id, enabled: true })
    expect((await again.value('discover.search', query(id))).items).toHaveLength(2)

    const backup = await again.kernel.backups.create()
    await again.value('sources.remove', { id })
    await again.kernel.backups.stageRestore(backup)
    await again.kernel.stop()
    await applyPendingRestore(again.kernel.paths)
    const restored = await start({ folder })
    expect((await restored.value('discover.search', query(id))).items).toHaveLength(2)
  })
})

describe('what stays closed', () => {
  it('leaves websites alone that may not own what they show, and adult ones altogether', async () => {
    const { kernel, call } = await start()
    kernel.network.online = false
    for (const { url, name } of WEBSITES) {
      const answers = [await call('sources.look', { text: url }), await call('sources.look', { text: JSON.stringify({ kind: 'kuro-source', version: 1, id: 'x', name: 'X', site: url, series: { address: '/manga/*' } }) })]
      const reason = publisherOf(url) ? 'part of Kuro already' : 'stays in your browser'
      for (const answer of answers) expect(answer, name).toMatchObject({ ok: false, error: { code: 'blocked', message: expect.stringContaining(reason) } })
    }
    for (const address of ['https://some-hentai.test/', 'https://18comic.test/one', 'nsfw-comics.test']) {
      expect(await call('sources.look', { text: address }), address).toMatchObject({ ok: false, error: { code: 'blocked', message: expect.stringContaining('for adults') } })
    }
    // A computer whose number happens to be 180 is not one of them.
    expect(await call('sources.look', { text: 'http://192.168.18.180/comics' })).toMatchObject({ ok: false, error: { code: 'offline' } })
    expect(await call('sources.look', { text: 'https://mangadex.org/title/x' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('already part of Kuro') } })
    for (const nothing of ['', '   ', 'my favourite comic', 'comics', 'ftp://comics.test/']) expect(await call('sources.look', { text: nothing }), nothing).toMatchObject({ ok: false, error: { code: 'invalid' } })
  })

  it('takes a website at its word when it wants no programs, no strangers or nobody under 18', async () => {
    const { call } = await start()
    const refusal = async (address: string) => {
      const answer = await call('sources.look', { text: address })
      if (answer.ok) throw new Error('It was let in.')
      return `${answer.error.code}: ${answer.error.message}`
    }
    const closed = await startComicSite({ robots: 'User-agent: *\nDisallow: /' })
    expect(await refusal(closed.addressOf('Harbour Lights'))).toMatch(/^blocked: .*asks apps to stay away/)
    expect(closed.requests.map(({ path }) => path)).toEqual(['/robots.txt'])

    const answers: Record<string, MockReply> = {
      '/refuses': { status: 403, body: 'No.' },
      '/asks': page('<p>One moment.</p>', '<title>Just a moment...</title>'),
      '/adults': page(`<p>${text}</p>`, '<title>Comics</title><meta name="rating" content="RTA-5042-1996-1400-1577-RTA">'),
      '/script': page('<div id="app"></div><script src="/app.js"></script>'),
      '/nothing': page(`<p>${text}</p><a href="/about">About</a>`),
      '/members': { status: 302, headers: { Location: '/user/login/?next=/members' } },
      '/user/login/': page('<form><input type="password"></form>'),
      '/picture.jpg': { body: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), headers: { 'Content-Type': 'image/jpeg' } }
    }
    const other = await startServer(({ path }) => answers[path] ?? null)
    expect(await refusal(`${other.url}/refuses`)).toMatch(/^blocked: .*only lets web browsers in/)
    expect(await refusal(`${other.url}/asks`)).toMatch(/^blocked: .*prove that they are people/)
    expect(await refusal(`${other.url}/adults`)).toMatch(/^blocked: .*for adults/)
    expect(await refusal(`${other.url}/script`)).toMatch(/^unavailable: .*with a script/)
    expect(await refusal(`${other.url}/members`)).toMatch(/^blocked: .*signed in or confirmed their age/)
    expect(other.to('/user/login/')).toHaveLength(0)
    expect(await refusal(`${other.url}/nothing`)).toMatch(/^not-found: .*no chapters/)
    expect(await refusal(`${other.url}/picture.jpg`)).toMatch(/^invalid: .*leads to a file/)
    expect(await refusal(`${other.url}/missing`)).toMatch(/^not-found: /)
    expect(other.requests.length).toBeLessThan(20)
  })

  it('does not take a banner for a page, or a list of strips for a chapter', async () => {
    const banner = '<div id="art"><img src="/banner.jpg" alt=""></div>'
    const site = await startServer(async ({ path }) => {
      if (path.endsWith('.jpg')) return { body: await mockPage(3, 900, 400), headers: { 'Content-Type': 'image/jpeg' } }
      const [, kind, name] = path.split('/')
      if (path === '/') return page(`${banner}<p>${text}</p><ul>${['rain', 'fog', 'snow', 'thaw'].map((part, index) => `<li><a href="/chapter/${part}">Chapter ${index + 1}</a></li>`).join('')}</ul>`, '<title>Weather</title>')
      if (kind === 'chapter') return page(`${banner}<p>${text}</p><div>${[1, 2, 3].map((strip) => `<a href="/strip/${name}-${strip}"><img src="/small/${name}-${strip}.jpg" alt=""></a>`).join('')}</div>`)
      return null
    })
    const { call } = await start()
    expect(await call('sources.look', { text: site.url })).toMatchObject({ ok: false, error: { code: 'not-found', message: expect.stringContaining('another list of links') } })
  })

  it('never lets a website on the internet reach into the home network', async () => {
    const router = await startServer(() => page(`<h1>Router</h1><p>${text}</p>`))
    const site = await startComicSite()
    const fetchAs = (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url)
      if (!url.startsWith('https://lantern.test')) return fetch(url, init)
      return pathname === '/moved' ? Promise.resolve(new Response(null, { status: 302, headers: { Location: `${router.url}/admin` } })) : fetch(url.replace('https://lantern.test', site.url), init)
    }
    const { kernel, call } = await start({ fetch: fetchAs })
    expect(await call('sources.look', { text: 'https://lantern.test/moved' })).toMatchObject({ ok: false, error: { code: 'blocked', message: expect.stringContaining('inside your own network') } })
    expect(router.requests).toHaveLength(0)
    // The same goes for its pictures, which here are said to be on this computer.
    expect(await call('sources.look', { text: 'https://lantern.test/comic/harbour-lights' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('no pages in them') } })
    expect(site.pictures.requests).toHaveLength(0)
    expect(kernel.sources.webEntries()).toHaveLength(0)
  })

  it('stops when told to, and never asks for more than it needs', async () => {
    const site = await startComicSite()
    const { kernel, call, value, look } = await start()
    site.intercept = async (path) => {
      if (path === '/comics') await new Promise((resolve) => setTimeout(resolve, 300))
      return null
    }
    const looking = call('sources.look', { text: site.addressOf('Harbour Lights') })
    await expect.poll(() => site.to('/comics').length).toBe(1)
    await value('sources.stopLooking', { keep: false })
    expect(await looking).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    const stopped = site.requests.length
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(site.requests).toHaveLength(stopped)
    // A second look ends the first instead of adding to it.
    const [one, two] = await Promise.all([call('sources.look', { text: site.url }), look(site.addressOf('Moth Season'))])
    expect(one).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    expect(two.sample?.title).toBe('Moth Season')
    expect(site.requests.length).toBeLessThan(40)

    // Stopping another try goes back to what was there before it, with its pictures.
    site.intercept = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      return null
    }
    const before = site.requests.length
    const other = call('sources.choose', { token: two.token, kind: 'chapters', index: 1 })
    await expect.poll(() => site.requests.length).toBeGreaterThan(before)
    await value('sources.stopLooking', { keep: true })
    expect(await other).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    for (const picture of two.sample!.pictures) expect(kernel.sourceMaker.preview(new URL(picture).pathname.slice(1)).bytes.length).toBeGreaterThan(100)
    expect(await call('sources.add', { token: two.token, name: 'Moths' })).toMatchObject({ ok: true })
  })
})
