/** The catalogue that everyone on the website shares: where it comes from, what it says can be read, and reading it. */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeSourceFile } from '@main/web/format'
import type { DiscoverQuery } from '@shared/types'
import { READER, startEngine, type TestEngine } from '../mock/engine'
import { until, type TestKernel } from '../mock/kernel'
import { mockChapter, mockManga, startMangaDex, uuid } from '../mock/mangadex'
import { startServer, type MockReply } from '../mock/server'
import { siteComics, startComicSite, startDataSite, startStripSite } from '../mock/websites'

const query = (overrides: Partial<DiscoverQuery> = {}): DiscoverQuery => ({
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

/** Opens a chapter and fetches all of its pages, the way the reader does. */
const read = async (kernel: TestKernel, chapterId: string) => {
  const { pages, credit, origin } = await kernel.reader.open(chapterId)
  const images = await Promise.all(pages.map(({ index }) => kernel.reader.page(chapterId, index)))
  return { count: pages.length, credit, origin, types: [...new Set(images.map(({ contentType }) => contentType))] }
}

const titlesOf = async (kernel: TestKernel, overrides: Partial<DiscoverQuery> = {}) => (await kernel.catalogue.search(query(overrides))).items.map(({ title }) => title)

/** Jujutsu Kaisen as it really is on MangaDex: the original with a few chapters, and two coloured editions. */
const jujutsu = () => {
  const gone = (name: string, count: number) => Array.from({ length: count }, (_, index) => mockChapter(name, String(index + 1), { unavailable: true, pages: 0 }))
  return [
    mockManga('Jujutsu Kaisen', { author: 'Akutami Gege', artist: 'Akutami Gege', follows: 90_000, links: { al: '101517' }, chapters: [...gone('Jujutsu Kaisen', 20), ...['21', '22'].map((number) => mockChapter('Jujutsu Kaisen', number))] }),
    mockManga('Jujutsu Kaisen (Fan Colored)', { author: 'Akutami Gege', artist: 'Akutami Gege', follows: 40_000, tags: ['Fan Colored'], links: { al: '101517' }, chapters: gone('Jujutsu Kaisen (Fan Colored)', 2) }),
    mockManga('Jujutsu Kaisen (Official Colored)', { author: 'Akutami Gege', artist: 'Akutami Gege', follows: 30_000, links: { al: '101517' } })
  ]
}

describe('a catalogue from the list of sources', () => {
  it('only calls readable what somebody has really opened', async () => {
    const empty = mockManga('Empty Promise', { chapters: [] })
    const broken = mockManga('Broken Record')
    const mangadex = await startMangaDex([...jujutsu(), mockManga('Quiet Garden'), empty, broken])
    const lost = new Set(broken.chapters.map(({ id }) => id))
    mangadex.intercept = (path) => (lost.has(path.split('/').at(-1)!) && path.startsWith('/at-home/') ? { status: 404, body: {} } : null)
    const engine = await startEngine(mangadex)
    const coverage = (title: string) => engine.catalogue.present([engine.titled(title)], READER)[0]!.coverage
    expect(coverage('Quiet Garden')).toEqual({ state: 'available', readable: 5, missing: 0 })
    expect(coverage('Jujutsu Kaisen')).toEqual({ state: 'partial', readable: 2, missing: 20 })
    // MangaDex says that this one can be read in English.
    expect(coverage('Jujutsu Kaisen (Fan Colored)')).toEqual({ state: 'metadata', readable: 0, missing: 2 })
    expect(coverage('Jujutsu Kaisen (Official Colored)')).toMatchObject({ state: 'available' })
    expect(coverage('Empty Promise')).toMatchObject({ state: 'metadata', readable: 0 })
    // Its chapters are listed with pages, but none of them opens.
    expect(coverage('Broken Record')).toMatchObject({ state: 'metadata', readable: 0 })
    expect(engine.store.counts('mangadex')).toMatchObject({ titles: 6, looked: 6 })
    // Opening one chapter of each was enough to know, and nobody asked for more than that.
    expect(mangadex.to(`/at-home/server/${uuid('Quiet Garden/1/en/Moonlight Scans')}`)).toHaveLength(1)
    expect(mangadex.requests.every(({ headers }) => headers['user-agent'] === 'Kuro/1.0.0' && !headers.via)).toBe(true)
  })

  it('never lists what Kuro keeps out everywhere', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), mockManga('Not For Us', { rating: 'pornographic' }), mockManga('Nor This', { tags: ['Loli'] }), mockManga('For Teens', { rating: 'suggestive' })])
    const engine = await startEngine(mangadex)
    expect(engine.store.totals().editions).toBe(2)
    const kernel = await engine.kernel()
    expect(await titlesOf(kernel, { text: 'For Teens' })).toEqual([])
    expect(await kernel.catalogue.hidden(query({ text: 'For Teens' }))).toEqual({ count: 1, titles: ['For Teens'] })
    await kernel.settings.update({ sources: { contentFilter: 'teen' } })
    expect(await titlesOf(kernel, { text: 'For Teens' })).toEqual(['For Teens'])
    expect(await titlesOf(kernel, { text: 'Not For Us' })).toEqual([])
  })
})

describe('reading from it', () => {
  it('works from a search to the last page', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), ...jujutsu()])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const { items, total } = await kernel.catalogue.search(query({ text: 'jujutsu kaisen' }))
    expect(total).toBe(3)
    expect(items.map(({ title, availability, totalCount, missingCount }) => [title, availability, totalCount, missingCount])).toEqual([
      ['Jujutsu Kaisen', 'partial', 2, 20],
      ['Jujutsu Kaisen (Fan Colored)', 'metadata', 0, 2],
      ['Jujutsu Kaisen (Official Colored)', 'available', 5, 0]
    ])
    expect(items[0]!.id).toBe(`kuro:mangadex.${uuid('Jujutsu Kaisen')}`)

    const details = await kernel.catalogue.open(items[2]!.id)
    expect(details).toMatchObject({ title: 'Jujutsu Kaisen (Official Colored)', availability: 'available', totalCount: 5 })
    const chapters = await kernel.catalogue.chapters(details.id)
    expect(chapters.map(({ number }) => number)).toEqual(['1', '2', '3', '3.5', '4'])
    expect(await read(kernel, chapters[1]!.id)).toEqual({ count: 4, credit: 'Translated by Moonlight Scans · Read on MangaDex', origin: 'online', types: ['image/jpeg'] })
    // The next person gets the same pages without MangaDex being asked again.
    const seen = mangadex.to('/node/').length
    const other = await engine.kernel()
    await other.catalogue.open(details.id)
    await read(other, chapters[1]!.id)
    expect(mangadex.to('/node/')).toHaveLength(seen)
    // And their place in it is their own.
    await kernel.reader.progress({ chapterId: chapters[1]!.id, page: 3, offset: 0, pageCount: 4, finished: true })
    expect((await kernel.catalogue.open(details.id)).readCount).toBe(1)
    expect((await other.catalogue.open(details.id)).readCount).toBe(0)
  })

  it('says so when nobody has the pages', async () => {
    const mangadex = await startMangaDex(jujutsu())
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const details = await kernel.catalogue.open(`kuro:mangadex.${uuid('Jujutsu Kaisen (Fan Colored)')}`)
    expect(details).toMatchObject({ availability: 'metadata', totalCount: 0, missingCount: 2, continueChapterId: null })
    const [chapter] = await kernel.catalogue.chapters(details.id)
    expect(chapter!.access).toBe('gone')
    await expect(kernel.reader.open(chapter!.id)).rejects.toMatchObject({ message: expect.stringContaining('No source has the pages of this chapter') })
  })

  it('shows covers by title, and nothing else by address', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const [card] = (await kernel.catalogue.search(query({ text: 'Quiet Garden' }))).items
    const ref = new URL(card!.cover!).searchParams.get('u')!
    expect(ref).toMatch(/^cover:mangadex\//)
    expect((await kernel.images.remote('kuro', ref, 'small')).contentType).toBe('image/jpeg')
    await expect(kernel.images.remote('kuro', 'https://uploads.mangadex.org/covers/x/y.jpg', 'small')).rejects.toMatchObject({ code: 'blocked' })
    await expect(kernel.images.remote('kuro', 'cover:mangadex/nothing/00000000', 'small')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('fills Home', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString()
    const fresh = (name: string, ago: number, follows: number) => mockManga(name, { created: day(ago), follows, chapters: [mockChapter(name, '1', { publishedAt: day(ago) })] })
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), fresh('New Moon', 3, 50), fresh('Newer Moon', 1, 20), mockManga('Long Gone', { status: 'completed', score: 9.9 }), ...jujutsu()])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const shelf = async (id: Parameters<typeof kernel.discovery.shelf>[0]) => (await kernel.discovery.shelf(id, false))?.items.map(({ title }) => title)
    expect(await shelf('trending')).toEqual(['New Moon', 'Newer Moon'])
    expect((await shelf('newReleases'))!.slice(0, 2)).toEqual(['Newer Moon', 'New Moon'])
    expect((await shelf('latest'))!.slice(0, 2)).toEqual(['Newer Moon', 'New Moon'])
    expect(await shelf('completed')).toEqual(['Long Gone'])
    // What can't be read has no place there.
    for (const id of ['trending', 'newReleases', 'latest', 'popularWeek'] as const) expect(await shelf(id)).not.toContain('Jujutsu Kaisen (Fan Colored)')
    expect((await kernel.catalogue.tags(null)).map(({ name }) => name)).toContain('Romance')
    expect((await kernel.catalogue.random()).availability).not.toBe('metadata')
  })

  it('finds what somebody has pasted the address of', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), mockManga('Not For Us', { rating: 'pornographic' })])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const id = uuid('Quiet Garden')
    const resolve = async (address: string) => (await kernel.importing.resolve(address))[0]!
    expect(await resolve(`https://mangadex.org/title/${id}/quiet-garden`)).toMatchObject({ state: 'ready', manga: { id: `kuro:mangadex.${id}`, title: 'Quiet Garden' } })
    expect(await resolve(`https://mangadex.org/chapter/${uuid('Quiet Garden/2/en/Moonlight Scans')}`)).toMatchObject({ state: 'ready', manga: { id: `kuro:mangadex.${id}` } })
    expect(await resolve(`https://mangadex.org/title/${uuid('Not For Us')}`)).toMatchObject({ state: 'error' })
    const [outcome] = await kernel.importing.commit([{ id: `kuro:mangadex.${id}`, languages: ['en'], status: 'reading', favourite: false, collectionIds: [], currentChapter: '3', edits: null }])
    expect(outcome).toMatchObject({ ok: true, title: 'Quiet Garden', message: expect.stringContaining('Ready at') })
  })

  it('looks at what nobody has asked about yet as soon as somebody does', async () => {
    const french = mockManga('Petit Jardin', { chapters: [mockChapter('Petit Jardin', '1', { language: 'fr' }), mockChapter('Petit Jardin', '2', { language: 'fr', unavailable: true })] })
    const mangadex = await startMangaDex([french])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    await kernel.settings.update({ general: { preferredLanguages: ['fr'] } })
    const id = `kuro:mangadex.${french.id}`
    expect((await kernel.catalogue.search(query({ text: 'Petit Jardin' }))).items[0]!.availability).toBeNull()
    expect(await engine.catalogue.availability([`mangadex.${french.id}`], { ...READER, languages: ['fr'] })).toEqual(new Map([[`mangadex.${french.id}`, { state: 'partial', readable: 1, missing: 1 }]]))
    expect(await kernel.catalogue.open(id)).toMatchObject({ availability: 'partial', totalCount: 1, missingCount: 1, selectedLanguages: ['fr'] })
  })
})

describe('two sources with the same title', () => {
  /** A website and MangaDex, which both have Harbour Lights. */
  const both = async (overrides: Parameters<typeof mockManga>[1] = {}) => {
    const site = await startComicSite({ comics: siteComics(8) })
    const harbour = mockManga('Harbour Lights', { author: 'Ada Lindqvist', artist: 'Ada Lindqvist', year: 2018, links: {}, chapters: ['1', '2', '3', '8'].map((number) => mockChapter('Harbour Lights', number)), ...overrides })
    const mangadex = await startMangaDex([harbour, mockManga('Quiet Garden')])
    const engine = await startEngine(mangadex, ['https://mangadex.org', `${site.url}/comics`])
    return { site, mangadex, engine, harbour }
  }

  it('lists it once, with the chapters of both', async () => {
    const { engine, harbour } = await both()
    const edition = engine.titled('Harbour Lights')
    expect(edition.id).toBe(`mangadex.${harbour.id}`)
    expect(engine.catalogue.sourcesOf(edition.id).map(({ name }) => name)).toEqual(['MangaDex', 'Lantern Comics'])
    const kernel = await engine.kernel()
    expect(await titlesOf(kernel, { text: 'Harbour Lights' })).toEqual(['Harbour Lights'])
    const details = await kernel.catalogue.open(`kuro:${edition.id}`)
    // 1, 2, 3 and 8 on MangaDex, 1 to 5.5 on the website. Nobody lists 6 and 7.
    expect(details).toMatchObject({ availability: 'partial', totalCount: 7, missingCount: 2 })
    const chapters = await kernel.catalogue.chapters(details.id)
    const from = async (number: string) => Promise.all(chapters.filter((chapter) => chapter.number === number).map(async ({ id }) => (await read(kernel, id)).credit))
    expect(await from('8')).toEqual(['Translated by Moonlight Scans · Read on MangaDex'])
    expect(await from('5')).toEqual([expect.stringMatching(/^Read on 127/)])
  })

  it('reads from the other one when the first fails', async () => {
    const { engine, mangadex, site } = await both()
    const kernel = await engine.kernel()
    const { id } = await kernel.catalogue.open(`kuro:${engine.titled('Harbour Lights').id}`)
    const chapter = (await kernel.catalogue.chapters(id)).find(({ number, groups }) => number === '2' && groups.length > 0)!
    mangadex.intercept = (path) => (path.startsWith('/at-home/') ? { status: 404, body: {} } : null)
    expect(await read(kernel, chapter.id)).toMatchObject({ count: 4, credit: expect.stringMatching(/^Read on 127/) })
    // What doesn't open is no longer counted on, for anyone.
    expect(engine.store.broken('mangadex', uuid('Harbour Lights')).size).toBe(1)
    // With both gone, it says why instead of showing nothing.
    site.intercept = (path) => (path.includes('/chapter-') ? { status: 404, body: '' } : null)
    const other = (await kernel.catalogue.chapters(id)).find(({ number, groups }) => number === '3' && groups.length > 0)!
    await expect(kernel.reader.open(other.id)).rejects.toMatchObject({ message: expect.stringMatching(/No other source offers it/) })
  })

  it('goes on in the middle of a chapter', async () => {
    const site = await startComicSite({ comics: siteComics(8) })
    const mirror = await startComicSite({ comics: siteComics(8), name: 'Lantern Mirror' })
    const engine = await startEngine(null, [`${site.url}/comics`, `${mirror.url}/comics`])
    const kernel = await engine.kernel()
    const { id } = await kernel.catalogue.open(`kuro:${engine.titled('Harbour Lights').id}`)
    const [, , chapter] = await kernel.catalogue.chapters(id)
    const { pages } = await kernel.reader.open(chapter!.id)
    await kernel.reader.page(chapter!.id, 0)
    engine.network.down.add(site.pictures.url)
    expect((await kernel.reader.page(chapter!.id, pages.length - 1)).contentType).toBe('image/jpeg')
    expect(mirror.pictures.to('/pages/')).not.toHaveLength(0)
  })

  it('keeps an edition of its own apart', async () => {
    const { engine } = await both({ title: { en: 'Harbour Lights (Fan Colored)' }, altTitles: [], tags: ['Fan Colored'] })
    expect(engine.titled('Harbour Lights').id).toMatch(/^web-/)
    expect(engine.titled('Harbour Lights (Fan Colored)').id).toMatch(/^mangadex\./)
  })

  it('keeps the library together when a source goes away and comes back', async () => {
    const { engine, site, harbour } = await both()
    const kernel = await engine.kernel()
    const id = `kuro:mangadex.${harbour.id}`
    await kernel.catalogue.open(id)
    const last = (await kernel.catalogue.chapters(id)).find(({ number }) => number === '5')!
    await kernel.reader.progress({ chapterId: last.id, page: 2, offset: 0, pageCount: 4, finished: false })
    await engine.publish([`${site.url}/comics`])
    expect(engine.hub.all().map(({ name }) => name)).toEqual(['Lantern Comics'])
    // The title goes on under the same name, with what is left of it.
    expect(engine.titled('Harbour Lights').id).toBe(`mangadex.${harbour.id}`)
    expect(await kernel.catalogue.refresh(id)).toMatchObject({ availability: 'available', totalCount: 6 })
    expect((await kernel.catalogue.chapters(id)).find(({ number }) => number === '5')).toMatchObject({ id: last.id, page: 2 })
    await engine.publish(['https://mangadex.org', `${site.url}/comics`])
    await engine.settled()
    expect(engine.catalogue.sourcesOf(`mangadex.${harbour.id}`).map(({ name }) => name)).toEqual(['MangaDex', 'Lantern Comics'])
  })
})

describe('changes to the list on GitHub', () => {
  const stateOf = (engine: TestEngine) => engine.store.sources().map(({ name, state }) => [name, state])

  it('take on a new website by themselves', async () => {
    const site = await startComicSite()
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    expect(await titlesOf(kernel, { text: 'Kite Weather' })).toEqual([])
    await engine.publish(['https://mangadex.org', site.url])
    await engine.settled()
    expect(stateOf(engine)).toEqual([['MangaDex', 'active'], ['Lantern Comics', 'active']])
    expect(engine.store.counts(engine.hub.all()[1]!.id)).toMatchObject({ titles: 30, looked: 30 })
    const [card] = (await kernel.catalogue.search(query({ text: 'Kite Weather' }))).items
    expect(card).toMatchObject({ title: 'Kite Weather', availability: 'available' })
    await kernel.catalogue.open(card!.id)
    const [chapter] = await kernel.catalogue.chapters(card!.id)
    expect(await read(kernel, chapter!.id)).toMatchObject({ types: ['image/jpeg'] })
    // And let go of it again.
    await engine.publish(['https://mangadex.org'])
    expect(stateOf(engine)).toEqual([['MangaDex', 'active']])
    expect(await titlesOf(kernel, { text: 'Kite Weather' })).toEqual([])
    expect(engine.store.totals().editions).toBe(1)
  })

  it('say what is wrong with a website that can’t be read', async () => {
    const html = (body: string): MockReply => ({ body: `<html><head><title>Just some page</title></head><body>${body}</body></html>`, headers: { 'Content-Type': 'text/html' } })
    const blog = await startServer(({ path }) => (path === '/robots.txt' ? null : html('<h1>My garden</h1><p>Today I planted tomatoes, and nothing else happened all day.</p>'.repeat(20))))
    const script = await startServer(({ path }) => (path === '/robots.txt' ? null : html('<div id="root"></div><script src="/app.js"></script>')))
    const closed = await startServer(({ path }) => (path === '/robots.txt' ? { body: 'User-agent: *\nDisallow: /', headers: { 'Content-Type': 'text/plain' } } : html('Hello')))
    const engine = await startEngine(null, [blog.url, script.url, closed.url, 'https://mangaplus.shueisha.co.jp/updates', 'https://mangafire.to', 'https://hentai-example.com'], { waits: false })
    await until(() => engine.store.sources().length === 6 && engine.store.sources().every(({ state }) => state !== 'pending'), 'all of them to be looked at')
    expect(engine.store.sources().map(({ state, reason }) => [state, reason])).toEqual([
      ['needs-adapter', expect.stringContaining('found no chapters')],
      ['needs-adapter', expect.stringContaining('puts its pages together with a script')],
      ['rejected', expect.stringContaining('asks apps to stay away')],
      ['rejected', expect.stringContaining('MANGA Plus shows its chapters on its own website')],
      ['rejected', expect.stringContaining('Nothing shows that the people who made the comics')],
      ['rejected', expect.stringContaining('website for adults')]
    ])
    expect(closed.requests.map(({ path }) => path)).toEqual(['/robots.txt'])
  })

  it('use a source file that lies next to the list', async () => {
    const site = await startDataSite()
    const engine = await startEngine(null, [site.url], { waits: false })
    await until(() => engine.store.sources()[0]?.state === 'needs-adapter', 'the website to be looked at')
    mkdirSync(join(engine.folder, 'adapters'))
    writeFileSync(join(engine.folder, 'adapters', 'paper-boat.json'), writeSourceFile(site.file))
    await engine.publish([{ url: site.url, adapter: 'adapters/paper-boat.json' }])
    await engine.settled()
    expect(stateOf(engine)).toEqual([['Paper Boat', 'active']])
    const kernel = await engine.kernel()
    const [card] = (await kernel.catalogue.search(query({ text: 'Night Ferry' }))).items
    expect(card).toMatchObject({ title: 'Night Ferry', availability: 'available', totalCount: 3 })
    await kernel.catalogue.open(card!.id)
    expect(await read(kernel, (await kernel.catalogue.chapters(card!.id))[0]!.id)).toMatchObject({ count: 3, credit: 'Shared by Paper Boat Studio.' })
    // A source file about another website doesn't get anyone in.
    await engine.publish([{ url: 'http://127.0.0.1:9/', adapter: 'adapters/paper-boat.json' }])
    await until(() => engine.store.sources()[0]?.state === 'needs-adapter', 'the website to be looked at')
    expect(engine.store.sources()[0]!.reason).toContain('Its source file is about')
  })

  it('leave everything as it is when the list is broken', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    const engine = await startEngine(mangadex)
    await engine.publish('{ "sources": [ "https://mangadex.org", ')
    expect(stateOf(engine)).toEqual([['MangaDex', 'active']])
    expect(engine.registry.status.error).toContain('not valid JSON')
    await engine.publish(['https://mangadex.org', { url: 'http://192.168.0.1/' }])
    expect(stateOf(engine)).toEqual([['MangaDex', 'active']])
    expect(engine.registry.status).toMatchObject({ error: null, problems: [{ entry: 2, url: 'http://192.168.0.1/' }] })
  })

  it('are noticed there, and asked for cheaply', async () => {
    const strips = await startStripSite()
    const list = (...sources: unknown[]) => JSON.stringify({ version: 1, sources })
    const commit = '0123456789abcdef0123456789abcdef01234567'
    // GitHub shows everyone the old list for a few minutes more, but the new one to whoever knows its number.
    let shown = list()
    let status = 200
    const github = await startServer(({ path, headers }) => {
      if (path === `/RH8000/kuro/${commit}/sources.json`) return { body: list(strips.url) }
      if (path !== '/RH8000/kuro/main/sources.json') return null
      const tag = `"${shown.length}"`
      if (status !== 200) return { status }
      return headers['if-none-match'] === tag ? { status: 304 } : { body: shown, headers: { ETag: tag } }
    })
    const engine = await startEngine(null, [], { github: github.url, waits: false })
    await until(() => engine.registry.status.checkedAt !== null, 'the list to be read')
    expect(engine.store.sources()).toEqual([])
    expect(await engine.registry.check()).toBe(false)
    expect(github.requests.at(-1)!.headers).toMatchObject({ 'if-none-match': expect.any(String), 'user-agent': 'Kuro/1.0.0' })

    expect(await engine.registry.check(commit)).toBe(true)
    await engine.settled()
    expect(stateOf(engine)).toEqual([['Teapot & Fox', 'active']])
    // The old copy doesn't undo that.
    expect(await engine.registry.check()).toBe(false)
    expect(stateOf(engine)).toEqual([['Teapot & Fox', 'active']])
    shown = list(strips.url)
    expect(await engine.registry.check()).toBe(false)
    // An error there is no reason to take anything away.
    status = 503
    expect(await engine.registry.check()).toBe(false)
    expect(engine.registry.status.error).toContain('answered with error 503')
    expect(stateOf(engine)).toEqual([['Teapot & Fox', 'active']])
    // Once it is no longer just an old copy, going back to it counts.
    status = 200
    shown = list()
    engine.later(20)
    expect(await engine.registry.check()).toBe(true)
    expect(stateOf(engine)).toEqual([])
    // Nothing else is ever asked for, whatever somebody says a commit is called.
    await engine.registry.check('../../../elsewhere')
    expect(new Set(github.requests.map(({ path }) => path))).toEqual(new Set(['/RH8000/kuro/main/sources.json', `/RH8000/kuro/${commit}/sources.json`]))
  })

  it('switch a source off and on', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    const strips = await startStripSite()
    const engine = await startEngine(mangadex, ['https://mangadex.org', strips.url])
    expect(engine.store.totals().editions).toBe(2)
    await engine.publish([{ url: 'https://mangadex.org', enabled: false }, strips.url])
    expect(stateOf(engine)).toEqual([['MangaDex', 'disabled'], ['Teapot & Fox', 'active']])
    expect(engine.store.totals().editions).toBe(1)
    await engine.publish(['https://mangadex.org', strips.url])
    await engine.settled()
    expect(engine.store.totals().editions).toBe(2)
  })

  it('are still there after a restart, and nothing is asked for twice', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    const site = await startComicSite({ comics: siteComics(6) })
    const first = await startEngine(mangadex, ['https://mangadex.org', site.url])
    const { folder } = first
    await first.stop()
    const [asked, visited] = [mangadex.requests.length, site.requests.length]
    const second = await startEngine(mangadex, ['https://mangadex.org', site.url], { folder })
    expect(second.store.totals()).toMatchObject({ editions: 7, checked: 7 })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect([mangadex.requests.length, site.requests.length]).toEqual([asked, visited])
  })
})

describe('a source that fails', () => {
  it('is left alone, and its titles say so until it is back', async () => {
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), mockManga('Second Garden', { links: {} })])
    const engine = await startEngine(mangadex)
    const kernel = await engine.kernel()
    const [card] = (await kernel.catalogue.search(query({ text: 'Quiet Garden' }))).items
    mangadex.intercept = () => ({ status: 503, body: {} })
    engine.later(3 * 60)
    for (let attempt = 0; attempt < 6; attempt++) await engine.looker.look('mangadex', uuid('Quiet Garden')).catch(() => undefined)
    expect(engine.health.isOut('mangadex')).toBe(true)
    expect(engine.store.errors('mangadex')[0]).toMatchObject({ message: expect.stringMatching(/503|answer/) })
    expect((await kernel.catalogue.search(query({ text: 'Quiet Garden' }))).items[0]).toMatchObject({ availability: 'down', totalCount: 5 })
    expect(engine.catalogue.down([splitKey(card!.id)], READER)).toEqual(new Set([splitKey(card!.id)]))
    // Nobody is sent there in the meantime, apart from one attempt a minute.
    const asked = mangadex.requests.length
    await expect(kernel.catalogue.search(query({ text: 'Second Garden' }))).resolves.toMatchObject({ total: 1 })
    expect(mangadex.requests.length).toBe(asked)
    // It is asked again by itself, and then everything is as before.
    mangadex.intercept = null
    engine.later(4 * 60)
    await until(() => !engine.health.isOut('mangadex'), 'MangaDex to be back', 15_000)
    expect((await kernel.catalogue.search(query({ text: 'Quiet Garden' }))).items[0]).toMatchObject({ availability: 'available' })
  })

  it('doesn’t stop the others', async () => {
    const site = await startComicSite({ comics: siteComics(6) })
    const mangadex = await startMangaDex([mockManga('Quiet Garden')])
    mangadex.intercept = () => ({ status: 500, body: 'oops' })
    const engine = await startEngine(mangadex, ['https://mangadex.org', site.url], { waits: false })
    await until(() => engine.store.totals().checked === 6, 'the website to be read', 15_000)
    const kernel = await engine.kernel()
    expect((await kernel.discovery.shelf('newReleases', false))!.items).not.toHaveLength(0)
    await until(() => engine.health.isOut('mangadex'), 'MangaDex to be left alone', 15_000)
  })

  it('is looked at again when its website has been rebuilt', async () => {
    const site = await startComicSite({ comics: siteComics(12) })
    const before = await startEngine(null, [site.url])
    const { folder } = before
    const { id } = before.store.sources()[0]!
    await before.stop()
    // Every page is there, but looks like nothing Kuro knows.
    site.intercept = (path) => (path === '/robots.txt' ? null : { body: '<html><body><p>We are rebuilding our website. Please come back later, and thank you for your patience.</p></body></html>'.repeat(3), headers: { 'Content-Type': 'text/html' } })
    const engine = await startEngine(null, [site.url], { folder, waits: false })
    const kernel = await engine.kernel()
    engine.later(20 * 24 * 60)
    await until(() => engine.store.source(id)?.state === 'failing', 'Kuro to notice', 15_000)
    // What was there stays, because it may well come back. Until then, nobody is told that it can be read.
    expect(engine.store.counts(id).titles).toBe(12)
    expect((await kernel.catalogue.search(query({ text: 'Kite Weather' }))).items[0]).toMatchObject({ availability: 'down' })
    await engine.registry.examine(id)
    expect(engine.store.source(id)).toMatchObject({ state: 'failing', reason: expect.stringContaining('found no') })
    site.intercept = null
    await engine.registry.examine(id)
    expect(engine.store.source(id)).toMatchObject({ state: 'active', reason: null })
    await engine.settled()
    expect((await kernel.catalogue.search(query({ text: 'Kite Weather' }))).items[0]).toMatchObject({ availability: 'available' })
  })
})

const splitKey = (id: string): string => id.slice(id.indexOf(':') + 1)
