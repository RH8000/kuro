/** The source adapters against servers that answer in each provider's real format. */

import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, mergeSettings, type SettingsPatch } from '@shared/settings'
import type { DiscoverQuery } from '@shared/types'
import { GaiaSource } from '@main/sources/gaia'
import { MangaDexSource, cleanDescription } from '@main/sources/mangadex'
import { NdlSource } from '@main/sources/ndl'
import { PepperCarrotSource } from '@main/sources/peppercarrot'
import { mockChapter, mockManga, mockPage, startMangaDex, tagId, uuid, type MockManga } from '../mock/mangadex'
import { startServer, type MockReply } from '../mock/server'

/** Real ids, because Kuro knows which chapters of these MANGA MILLION gives away. */
const ONE_PIECE = 'a1c7c817-4e59-43b7-9365-09675a149a6f'
const NARUTO = '6b1eb93e-473a-4ab3-9922-1a66d2a29a4a'
const JUJUTSU_KAISEN = 'c52b2ce3-7f95-469c-96b0-479524fb7a1a'
const HUNTER_X_HUNTER = 'db692d58-4b13-4174-ae8c-30c515c0689c'
const named = (name: string, overrides: Partial<MockManga> = {}): MockManga => mockManga(name, { title: { en: name }, altTitles: [], ...overrides })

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
  limit: 20,
  ...overrides
})

describe('MangaDex', () => {
  const connect = async (library: MockManga[], patch: SettingsPatch = {}) => {
    const server = await startMangaDex(library)
    let settings = mergeSettings(DEFAULT_SETTINGS, patch)
    const change = (next: SettingsPatch) => {
      settings = mergeSettings(settings, next)
    }
    const source = new MangaDexSource(
      { fetch: (url, init) => fetch(url.replace('https://uploads.mangadex.org', server.url), init), settings: () => settings },
      { api: server.url, reportUrl: `${server.url}/report` }
    )
    return { server, source, change }
  }

  it('recognises every kind of address', async () => {
    const { source } = await connect([])
    const id = 'c4ca02fb-8378-433b-8049-fbbea5d25cba'
    const match = (url: string) => source.matchUrl(new URL(url))
    expect(match(`https://mangadex.org/title/${id}`)).toEqual({ kind: 'manga', key: id })
    expect(match(`https://mangadex.org/title/${id.toUpperCase()}/some-name?tab=chapters`)).toEqual({ kind: 'manga', key: id })
    expect(match(`https://www.mangadex.org/chapter/${id}/3`)).toEqual({ kind: 'chapter', key: id })
    expect(match('https://mangadex.org/title/123/old-title')).toEqual({ kind: 'manga', key: 'legacy-123' })
    expect(match('https://mangadex.org/user/me')).toBeNull()
    expect(match(`https://mangadex.org.evil.test/title/${id}`)).toBeNull()
    // The same series on MANGA MILLION, whose chapters Kuro lists with it.
    expect(match('https://mangamillion.shueisha.co.jp/en/title/1')).toEqual({ kind: 'manga', key: ONE_PIECE })
    expect(match('https://mangamillion.shueisha.co.jp/en/title/9999')).toBeNull()
  })

  it('reads everything the details page shows', async () => {
    const { source, server } = await connect([mockManga('Moonlit Library')])
    const manga = await source.getManga(uuid('Moonlit Library'))
    expect(manga).toMatchObject({
      title: 'Moonlit Library',
      originalTitle: 'Moonlit Libraryの話',
      authors: ['Kamiya Sora'],
      artists: ['Aoki Ren'],
      year: 2023,
      status: 'ongoing',
      demographic: 'shounen',
      contentRating: 'safe',
      externalIds: { anilist: 101, mal: 202 },
      rating: 8.2,
      follows: 4200,
      url: `https://mangadex.org/title/${uuid('Moonlit Library')}`
    })
    expect(manga.altTitles[0]).toEqual({ lang: 'ja-ro', title: 'Moonlit Library no Hanashi' })
    expect(manga.description).toBe(
      'The story of Moonlit Library, told slowly and with great care, over many chapters that nobody ever wants to end.'
    )
    expect(manga.tags.map((tag) => tag.name)).toEqual(['Romance', 'Comedy'])
    expect(server.requests.every((request) => request.headers['user-agent']?.startsWith('Kuro/'))).toBe(true)
  })

  it('collects chapters over several pages of results', async () => {
    const chapters = Array.from({ length: 640 }, (_, index) => mockChapter('Long One', String(index + 1)))
    const { source, server } = await connect([mockManga('Long One', { chapters })])
    expect(await source.getChapters(uuid('Long One'), ['en'])).toHaveLength(640)
    expect(server.to('/feed')).toHaveLength(2)
  })

  it('keeps external chapters as links, and leaves out blocked groups', async () => {
    const { source } = await connect(
      [
        mockManga('Mixed', {
          chapters: [
            mockChapter('Mixed', '1'),
            mockChapter('Mixed', '2', { externalUrl: 'https://publisher.test/2', group: 'Publisher' }),
            mockChapter('Mixed', '3', { group: 'Please Remove Us' }),
            mockChapter('Mixed', '4', { language: 'fr' })
          ]
        })
      ],
      { sources: { blockedGroups: ['please remove us'] } }
    )
    const chapters = await source.getChapters(uuid('Mixed'), ['en'])
    expect(chapters.map((chapter) => [chapter.number, chapter.externalUrl])).toEqual([
      ['1', null],
      ['2', 'https://publisher.test/2']
    ])
    expect(chapters[0]).toMatchObject({ groups: ['Moonlight Scans'], pageCount: 4, language: 'en' })
  })

  it('calls the website of a publisher by its own name, and leaves it out under either one', async () => {
    const weekly = mockChapter('Weekly', '1', { group: 'MangaPlus', externalUrl: 'https://mangaplus.shueisha.co.jp/viewer/5' })
    const credits = async (...blockedGroups: string[]) => {
      const { source } = await connect([mockManga('Weekly', { chapters: [weekly] })], { sources: { blockedGroups } })
      return (await source.getChapters(uuid('Weekly'), ['en'])).map((chapter) => chapter.groups)
    }
    expect(await credits()).toEqual([['MANGA Plus']])
    expect(await credits('mangaplus')).toEqual([])
    expect(await credits('MANGA Plus')).toEqual([])
  })

  it('lists the chapters MANGA MILLION gives away before its own', async () => {
    const library = [named('Naruto', { id: NARUTO, chapters: [mockChapter('Naruto', '700'), mockChapter('Naruto', '1', { language: 'fr' })] })]
    const { source } = await connect(library)
    const chapters = await source.getChapters(NARUTO, ['en'])
    expect(chapters).toHaveLength(28)
    expect(chapters[0]).toMatchObject({ number: '1', groups: ['MANGA MILLION'], pageCount: null, externalUrl: 'https://mangamillion.shueisha.co.jp/en/title/115/chapter/6016' })
    expect(chapters.at(-1)).toMatchObject({ number: '700', groups: ['Moonlight Scans'], externalUrl: null })
    expect((await source.getChapters(NARUTO, ['fr'])).map((chapter) => chapter.groups)).toEqual([['Moonlight Scans']])

    // MangaDex itself may have nothing in English at all.
    const { source: bare } = await connect([named('Naruto', { id: NARUTO, chapters: [] })])
    expect((await bare.getManga(NARUTO)).availableLanguages).toEqual(['en'])
    const { source: without } = await connect(library, { sources: { blockedGroups: ['Manga Million'] } })
    expect((await without.getChapters(NARUTO, ['en'])).map((chapter) => chapter.number)).toEqual(['700'])
  })

  it('delivers pages and reports on the volunteer servers that sent them', async () => {
    const { source, server } = await connect([mockManga('Reader')])
    const chapter = await source.openChapter(mockChapter('Reader', '1').id, 'original')
    expect(chapter.pageCount).toBe(4)
    const page = await chapter.page(2)
    expect(page.bytes.byteLength).toBeGreaterThan(500)
    await expect.poll(() => server.to('/report').length).toBe(1)
    expect(JSON.parse(server.to('/report')[0]!.body)).toMatchObject({
      success: true,
      cached: true,
      bytes: page.bytes.byteLength
    })
  })

  it('asks for another server when a page fails or arrives damaged', async () => {
    const { source, server } = await connect([mockManga('Reader')])
    let failures = 2
    server.intercept = (path) => {
      if (!path.startsWith('/node/') || failures === 0) return null
      failures -= 1
      return failures === 1 ? { status: 500 } : { body: 'these are not the pixels you are looking for' }
    }
    const chapter = await source.openChapter(mockChapter('Reader', '1').id, 'original')
    expect((await chapter.page(0)).contentType).toBe('image/jpeg')
    expect(server.to('/at-home/server').length).toBe(3)
    await expect.poll(() => server.to('/report').map((request) => (JSON.parse(request.body) as { success: boolean }).success)).toEqual([
      false,
      false,
      true
    ])
  })

  it('always filters by rating and never lists restricted themes', async () => {
    const library = [
      mockManga('Fine'),
      mockManga('Teen', { rating: 'suggestive' }),
      mockManga('Adult', { rating: 'erotica' }),
      mockManga('Restricted', { tags: ['Sexual Violence'] }),
      mockManga('Bloody', { tags: ['Gore', 'Action'] })
    ]
    const titles = async (patch: SettingsPatch) => {
      const { source } = await connect(library, patch)
      return (await source.search(query())).items.map((item) => item.title)
    }
    expect(await titles({})).toEqual(['Fine', 'Bloody'])
    expect(await titles({ sources: { contentFilter: 'teen' } })).toEqual(['Fine', 'Teen', 'Bloody'])
    expect(await titles({ sources: { contentFilter: 'teen', hideGore: true } })).toEqual(['Fine', 'Teen'])
  })

  it('searches with included and excluded genres', async () => {
    const { source, server } = await connect([
      mockManga('Sweet', { tags: ['Romance', 'Comedy'] }),
      mockManga('Scary', { tags: ['Romance', 'Horror'] })
    ])
    const found = await source.search(query({ includedTags: [tagId('Romance')], excludedTags: [tagId('Horror')], text: ' ' }))
    expect(found.items.map((item) => item.title)).toEqual(['Sweet'])
    const sent = server.requests.find((request) => request.path === '/manga')!.query
    // Sorting by relevance makes no sense without a search text.
    expect(sent.get('order[followedCount]')).toBe('desc')
    expect(sent.getAll('contentRating[]')).toEqual(['safe'])
  })

  it('finds a famous series by what readers call it, before the comics fans made of it', async () => {
    const { source, server } = await connect(
      [
        named('One Piece dj - Treasure', { follows: 900 }),
        named('One Piece Party', { follows: 4000 }),
        // Somebody else's, with the very same title.
        named('One Piece', { follows: 12 }),
        named('ONE PIECE', { id: ONE_PIECE, rating: 'suggestive', follows: 90_000 }),
        named('Jujutsu Kaisen', { id: JUJUTSU_KAISEN, rating: 'suggestive', follows: 80_000 })
      ],
      { sources: { contentFilter: 'teen' } }
    )
    const find = async (text: string, overrides: Partial<DiscoverQuery> = {}) => (await source.search(query({ text, ...overrides }))).items.map((item) => item.title)
    const asked = () => server.requests.splice(0).filter((request) => request.path === '/manga').map((request) => request.query.get('title'))
    const all = ['ONE PIECE', 'One Piece', 'One Piece Party', 'One Piece dj - Treasure']
    expect(await find('onepiece')).toEqual(all)
    expect(asked()).toEqual(['One Piece', 'One Piece'])
    expect(await find('jjk')).toEqual(['Jujutsu Kaisen'])
    asked()
    // MangaDex knows nothing by half a word, but Kuro has a list of famous series.
    expect(await find('onepi')).toEqual(['ONE PIECE'])
    expect(asked()).toEqual(['onepi', 'onepi', null])
    expect(await find('one pi')).toEqual(all)
    asked()
    // Whoever wants another order gets that, and later pages just go on.
    expect(await find('one piece', { sort: 'popular' })).toEqual(['ONE PIECE', 'One Piece Party', 'One Piece dj - Treasure', 'One Piece'])
    expect(await find('one piece', { offset: 2 })).toEqual(['One Piece', 'ONE PIECE'])
    expect(asked()).toEqual(['one piece', 'one piece'])
  })

  it('puts the series most people mean before what others have made of it', async () => {
    const { source } = await connect([
      named('Sousou no Frieren Anthology', { follows: 2300 }),
      named('Old Man Himmel & Frieren', { altTitles: [{ en: 'Frieren' }], tags: ['Doujinshi'], follows: 8 }),
      named('Frieren: Beyond Journey’s End', { follows: 201_000 }),
      named('Kawaki’s Childhood', { altTitles: [{ en: 'Boruto' }], tags: ['Fan Colored'], follows: 137 }),
      named('Boruto: Naruto Next Generations', { id: '46e530ce-0766-4cbd-b005-5e6fb0ba5e71', follows: 20_000 })
    ])
    const find = async (text: string) => (await source.search(query({ text }))).items.map((item) => item.title)
    expect(await find('frieren')).toEqual(['Frieren: Beyond Journey’s End', 'Sousou no Frieren Anthology', 'Old Man Himmel & Frieren'])
    expect(await find('boruto')).toEqual(['Boruto: Naruto Next Generations', 'Kawaki’s Childhood'])
  })

  it('finds the best-known series by a word of its name, even if MangaDex has others first', async () => {
    const library = [
      named('The Flag of Titans', { follows: 900 }),
      named('Titan', { follows: 40 }),
      named('Short Play on Titan', { follows: 10 }),
      named('Exploring Saturn', { altTitles: [{ en: 'A Trip to Titan' }], follows: 300_000 }),
      named('Attack on Titan', { follows: 50_000 }),
      named('A Titan Moved In Next Door', { follows: 200_000 }),
      // In the middle of a word, and in a language nobody here reads.
      named('Constitutional Law', { altTitles: [{ en: 'The Antitan' }], follows: 400_000 }),
      named('Painting the Kitchen', { altTitles: [{ id: 'Titanium Putih' }], follows: 500_000 })
    ]
    const { source } = await connect(library)
    const found = await source.search(query({ text: 'titan', limit: 2 }))
    // The famous one, the one with that very title, what has the word in it by followers, and then the one that has it in another title.
    expect(found.items.map((item) => item.title)).toEqual(['Attack on Titan', 'Titan', 'A Titan Moved In Next Door', 'The Flag of Titans', 'Short Play on Titan', 'Exploring Saturn'])
    expect(found.total).toBe(8)
    // From the second page on everything comes as MangaDex has it.
    expect((await source.search(query({ text: 'titan', offset: 2, limit: 2 }))).items.map((item) => item.title)).toEqual(['Short Play on Titan', 'Exploring Saturn'])
    // The same goes for what the content filter keeps out.
    const { source: strict } = await connect(library.map((manga) => ({ ...manga, rating: 'suggestive' })))
    expect(await strict.hidden(query({ text: 'titan', sort: 'latest' }))).toEqual({ count: 8, titles: ['Attack on Titan', 'Titan'] })
    // That a title is the one someone typed counts for more than followers.
    const sequels = await connect([named('Dragon Ball Super', { follows: 90_000 }), named('Dragon Ball', { follows: 40_000 })])
    expect((await sequels.source.search(query({ text: 'dragonball' }))).items.map((item) => item.title)).toEqual(['Dragon Ball', 'Dragon Ball Super'])
  })

  it('asks MangaDex once for what a search shows and what it leaves out', async () => {
    const { source, server, change } = await connect([
      named('Hunter x Hunter', { id: HUNTER_X_HUNTER, rating: 'suggestive', follows: 90_000 }),
      named('Hunter’s Diary'),
      ...Array.from({ length: 3 }, (_, index) => named(`Hunter ${index}`, { rating: 'suggestive' }))
    ])
    await source.tags()
    const asked = () => server.requests.splice(0).map(({ path }) => path)
    asked()
    const show = async () => (await source.search(query({ text: 'hunter' }))).items.map((item) => item.title)
    expect(await show()).toEqual(['Hunter’s Diary'])
    // Ratings would take longer than all the rest, and no card shows them.
    expect(asked()).toEqual(['/manga', '/manga'])
    expect(await source.hidden(query({ text: 'hunter' }))).toEqual({ count: 4, titles: ['Hunter x Hunter'] })
    expect(asked()).toEqual([])
    // Nothing of it is shown before the filter allows it, and then the same answer does.
    change({ sources: { contentFilter: 'teen' } })
    expect((await show())[0]).toBe('Hunter x Hunter')
    expect(asked()).toEqual(['/manga'])
    // An answer that didn't come isn't kept.
    server.intercept = (path) => (path === '/manga' ? { status: 400 } : null)
    await expect(source.search(query({ text: 'diary' }))).rejects.toThrow()
    server.intercept = null
    expect((await source.search(query({ text: 'diary' }))).items.map((item) => item.title)).toEqual(['Hunter’s Diary'])
  })

  it('counts what a search leaves out, even if it doesn’t fit in one answer', async () => {
    const { source } = await connect(Array.from({ length: 35 }, (_, index) => named(`Hero ${index}`, { rating: index < 33 ? 'suggestive' : 'safe' })))
    expect(await source.hidden(query({ text: 'hero' }))).toEqual({ count: 33, titles: [] })
  })

  it('says what the content filter keeps out of a search, but doesn’t show it', async () => {
    const library = [named('One Piece Party'), named('One Piece Red', { rating: 'erotica' }), named('One Piece Log', { rating: 'suggestive' }), named('ONE PIECE', { id: ONE_PIECE, rating: 'suggestive', tags: ['Action', 'Gore'] })]
    const { source } = await connect(library)
    expect((await source.search(query({ text: 'one piece' }))).items.map((item) => item.title)).toEqual(['One Piece Party'])
    // Only the one someone most likely means is named, and nothing for adults is even mentioned.
    expect(await source.hidden(query({ text: 'one piece' }))).toEqual({ count: 2, titles: ['ONE PIECE'] })
    expect(await source.hidden(query({ text: 'party' }))).toBeNull()
    const { source: mild } = await connect(library, { sources: { hideGore: true } })
    expect(await mild.hidden(query({ text: 'one piece' }))).toEqual({ count: 1, titles: [] })
    const { source: teen } = await connect(library, { sources: { contentFilter: 'teen' } })
    expect(await teen.hidden(query({ text: 'one piece' }))).toBeNull()
  })

  it('lists what a publisher gives away', async () => {
    const weekly = mockChapter('Weekly', '1', { group: 'MANGA Plus', externalUrl: 'https://mangaplus.shueisha.co.jp/viewer/5' })
    const { source, server } = await connect([named('Naruto', { id: NARUTO, chapters: [] }), named('Elsewhere'), named('Weekly', { chapters: [weekly] }), named('ONE PIECE', { id: ONE_PIECE, rating: 'suggestive' })])
    const from = async (publisher: DiscoverQuery['publisher']) => (await source.search(query({ publisher, onlyReadable: true }))).items.map((item) => item.title)
    expect(await from('mangamillion')).toEqual(['Naruto'])
    expect(await from('mangaplus')).toEqual(['Weekly'])
    expect(await source.hidden(query({ publisher: 'mangamillion' }))).toEqual({ count: 1, titles: ['ONE PIECE'] })
    const [million, plus] = server.requests.filter((request) => request.path === '/manga').map((request) => request.query)
    expect(million!.getAll('ids[]')).toHaveLength(73)
    // MangaDex doesn't know that there is anything to read of these.
    expect(million!.has('hasAvailableChapters')).toBe(false)
    expect(plus!.get('hasAvailableChapters')).toBe('true')
  })

  it('follows old links to where the title lives now', async () => {
    const { source } = await connect([mockManga('Moved')])
    expect((await source.getManga('legacy-1')).title).toBe('Moved')
    await expect(source.getManga('legacy-99')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('still shows a series when its ratings are unavailable', async () => {
    const { source, server } = await connect([mockManga('Unrated')])
    server.intercept = (path) => (path === '/statistics/manga' ? { status: 500 } : null)
    expect(await source.getManga(uuid('Unrated'))).toMatchObject({ title: 'Unrated', rating: null })
  })

  it('stays within five requests a second', async () => {
    const { source, server } = await connect([mockManga('Busy')])
    await Promise.all(Array.from({ length: 9 }, () => source.mangaOfChapter(mockChapter('Busy', '1').id)))
    const times = server.requests.map((request) => request.at)
    expect(times).toHaveLength(9)
    for (const start of times) {
      expect(times.filter((time) => time >= start && time < start + 1000).length).toBeLessThanOrEqual(5)
    }
  })

  it('turns descriptions into plain text', () => {
    expect(cleanDescription('A **bold** tale.\r\n\r\n\r\n\r\nWith [links](https://x.test) and *stress*.')).toBe(
      'A bold tale.\n\nWith links and stress.'
    )
    expect(cleanDescription('Story.\n___\nAlternative names')).toBe('Story.')
    expect(cleanDescription('5 * 3 = 15 and 2*2')).toBe('5 * 3 = 15 and 2*2')
  })
})

describe('Pepper&Carrot', () => {
  const connect = async () => {
    const page = await mockPage(1)
    const episodes = [
      { name: 'ep01_Potion-of-Flight', total_pages: 2, translated_languages: ['en', 'fr', 'cn'], pages: { title: 't.jpg', '1': 'E01P01.jpg', '2': 'E01P02.jpg', credits: 'c.jpg', cover: 'x.jpg' } },
      { name: 'ep02_Rainbow-potions', total_pages: 2, translated_languages: ['en'], pages: { title: 't.jpg', '1': 'E02P01.jpg', '2': 'E02P02.jpg', credits: 'c.jpg' } },
      { name: '../../etc', total_pages: 1, translated_languages: ['en'], pages: { '1': 'x.jpg' } }
    ]
    const strips = [...Array.from({ length: 23 }, (_, index) => ['en', index + 1]), ['mx', 2], ['fr', 1], ['fr', 12]] as [string, number][]
    const listing = strips.map(([code, number]) => `<a href="${code}_${String(number).padStart(3, '0')}_miniFantasyTheater.jpg">`)
    const server = await startServer(({ path }) => {
      if (path.endsWith('.json')) return { body: episodes }
      if (path.endsWith('/')) return { body: `<html><a href="../">Up</a>${listing.join('')}<a href="source.kra">` }
      return { body: page, headers: { 'Content-Type': 'image/jpeg' } }
    })
    return { server, source: new PepperCarrotSource({ fetch, settings: () => DEFAULT_SETTINGS }, server.url) }
  }

  it('lists episodes per language using Kuro’s language codes', async () => {
    const { source } = await connect()
    const manga = await source.getManga('pepper-and-carrot')
    expect(manga.availableLanguages).toEqual(['en', 'fr', 'zh'])
    const chapters = await source.getChapters('pepper-and-carrot', ['en', 'zh'])
    expect(chapters.map((chapter) => [chapter.key, chapter.title, chapter.pageCount])).toEqual([
      ['ep01_Potion-of-Flight/en', 'Potion of Flight', 4],
      ['ep02_Rainbow-potions/en', 'Rainbow potions', 4],
      ['ep01_Potion-of-Flight/cn', 'Potion of Flight', 4]
    ])
  })

  it('fetches the right files for each quality', async () => {
    const { source, server } = await connect()
    await (await source.openChapter('ep01_Potion-of-Flight/en', 'original')).page(1)
    await (await source.openChapter('ep01_Potion-of-Flight/en', 'saver')).page(3)
    expect(server.requests.map((request) => request.path).filter((path) => path.endsWith('.jpg'))).toEqual([
      '/ep01_Potion-of-Flight/hi-res/en_E01P01.jpg',
      '/ep01_Potion-of-Flight/low-res/en_c.jpg'
    ])
  })

  it('puts ten short strips in a chapter, in every language they exist in', async () => {
    const { source, server } = await connect()
    expect(await source.getManga('mini-fantasy-theater')).toMatchObject({
      title: 'MiniFantasyTheater',
      availableLanguages: ['en', 'es-la', 'fr'],
      latestKey: '23'
    })
    const chapters = await source.getChapters('mini-fantasy-theater', ['en', 'es-la', 'fr'])
    expect(chapters.map((chapter) => [chapter.key, chapter.number, chapter.title, chapter.pageCount])).toEqual([
      ['strips-1/en', '1', 'Strips 1–10', 10],
      ['strips-2/en', '2', 'Strips 11–20', 10],
      ['strips-3/en', '3', 'Strips 21–23', 3],
      ['strips-1/mx', '1', 'Strip 2', 1],
      ['strips-1/fr', '1', 'Strip 1', 1],
      ['strips-2/fr', '2', 'Strip 12', 1]
    ])
    expect((await (await source.openChapter('strips-3/en', 'original')).page(1)).contentType).toBe('image/jpeg')
    await (await source.openChapter('strips-2/fr', 'saver')).page(0)
    expect(server.to('.jpg').map((request) => request.path)).toEqual([
      '/miniFantasyTheater/hi-res/en_022_miniFantasyTheater.jpg',
      '/miniFantasyTheater/low-res/fr_012_miniFantasyTheater.jpg'
    ])
    await expect(source.openChapter('strips-9/en', 'original')).rejects.toMatchObject({ code: 'not-found' })
    // The last of these chapters gets longer over time. Episodes are published whole.
    expect(source.grows('strips-3/en')).toBe(true)
    expect(source.grows('ep01_Potion-of-Flight/en')).toBe(false)
    expect(await source.latestKeys(['mini-fantasy-theater'])).toEqual(new Map([['mini-fantasy-theater', '23']]))
  })

  it('knows which comic an address belongs to', async () => {
    const { source } = await connect()
    const match = (path: string) => source.matchUrl(new URL(path, 'https://www.peppercarrot.com'))
    expect(match('/en/webcomic/ep01_Potion-of-Flight.html')).toEqual({ kind: 'chapter', key: 'ep01_Potion-of-Flight/en' })
    expect(match('/fr/miniFantasyTheater/012.html')).toEqual({ kind: 'chapter', key: 'strips-2/fr' })
    expect(match('/en/webcomics/miniFantasyTheater.html')).toEqual({ kind: 'manga', key: 'mini-fantasy-theater' })
    expect(match('/en/')).toEqual({ kind: 'manga', key: 'pepper-and-carrot' })
    expect(match('https://peppercarrot.com.evil.test/en/')).toBeNull()
    expect(await source.mangaOfChapter('strips-2/fr')).toBe('mini-fantasy-theater')
    expect(await source.mangaOfChapter('ep01_Potion-of-Flight/en')).toBe('pepper-and-carrot')
    expect(source.credit('mini-fantasy-theater')).toContain('CC BY-SA 4.0')
  })

  it('searches its two comics without asking anyone', async () => {
    const { source, server } = await connect()
    const titles = async (overrides: Partial<DiscoverQuery>) => (await source.search(query(overrides))).items.map((item) => item.title)
    expect(await titles({})).toEqual(['Pepper & Carrot', 'MiniFantasyTheater'])
    expect(await titles({ text: 'pepper and carrot' })).toEqual(['Pepper & Carrot'])
    expect(await titles({ text: 'Révoy fantasy' })).toEqual(['MiniFantasyTheater'])
    expect(await titles({ includedTags: ['4-Koma', 'Magic'] })).toEqual(['MiniFantasyTheater'])
    expect(await titles({ includedTags: ['4-Koma', 'Adventure'], tagMode: 'OR' })).toEqual(['Pepper & Carrot', 'MiniFantasyTheater'])
    expect(await titles({ excludedTags: ['Magic'] })).toEqual([])
    expect(await titles({ status: ['completed'] })).toEqual([])
    expect(await source.search(query({ offset: 1, limit: 1 }))).toMatchObject({ total: 2, items: [{ key: 'mini-fantasy-theater' }] })
    expect(server.requests).toHaveLength(0)
  })
})

describe('Gaia and Scarlet', () => {
  const NOTICE = '<div style="padding: 10px">Click on the comic page to see a larger version of it!</div>'

  const connect = async () => {
    const image = await mockPage(1)
    const numbered = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name} ${String(index + 1).padStart(3, '0')}`)
    const lists: Record<string, string[]> = {
      gaia: ['Cover', ...numbered('The Red Hall', 104), 'Shadowdancers Cover', ...numbered('Shadowdancers', 2), 'Shadowdancers 003 + 004', 'Elsewhere 001'],
      scarlet: ['Cover', ...numbered('The Machine of Eternal Summer', 3), 'Machine Girl Cover', ...numbered('Machine Girl', 2)]
    }
    const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const server = await startServer(({ path, query: params }): MockReply | null => {
      const [, comic = '', kind = '', page = ''] = path.split('/')
      if (path.endsWith('.jpg')) return { body: image, headers: { 'Content-Type': 'image/jpeg' } }
      if (kind === 'page') {
        const source = page.startsWith('elsewhere') ? 'https://elsewhere.test/ad.jpg' : `/gaia/comics/${page}.jpg?v=1&amp;w=2`
        return {
          body: `<img src="/gaia/logo.jpg"><div id="comic">${page === 'shadowdancers-003-004' ? NOTICE : ''}<a href="/big.jpg"><img alt="" src="${source}"></a></div>
            <div id="comic-foot"></div><img src="/gaia/advert.jpg">`
        }
      }
      const titles = lists[comic]
      if (!titles || kind !== 'wp-json') return null
      const size = Number(params.get('per_page'))
      const from = (Number(params.get('page') ?? 1) - 1) * size
      const ordered = params.get('order') === 'desc' ? titles.toReversed() : titles
      return {
        headers: { 'x-wp-totalpages': String(Math.ceil(titles.length / size)) },
        body: ordered.slice(from, from + size).map((title) => ({
          date_gmt: '2024-02-05T06:00:00',
          link: `${server.url}/${comic}/page/${slug(title)}/`,
          title: { rendered: title.replace('+', '&#043;') },
          ...(comic === 'scarlet' && { content: { rendered: `<p><img loading="lazy" src="/scarlet/uploads/${slug(title)}.jpg"></p>` } })
        }))
      }
    })
    return { server, lists, source: new GaiaSource({ fetch, settings: () => DEFAULT_SETTINGS }, server.url) }
  }

  it('makes chapters out of a long list of single pages', async () => {
    const { source, server } = await connect()
    const chapters = await source.getChapters('gaia')
    expect(chapters.map((chapter) => [chapter.key, chapter.number, chapter.title, chapter.pageCount])).toEqual([
      ['gaia/the-red-hall', '1', 'The Red Hall', 105],
      ['gaia/shadowdancers', '2', 'Shadowdancers', 4],
      ['gaia/elsewhere', '3', 'Elsewhere', 1]
    ])
    expect(chapters[0]).toMatchObject({ language: 'en', groups: ['Oliver Knörzer', 'Puri Andini'], uploadedAt: Date.UTC(2024, 1, 5, 6) })
    expect(server.requests.map((request) => request.query.get('page'))).toEqual(['1', '2'])
    expect(await source.getManga('gaia')).toMatchObject({ title: 'Gaia', status: 'completed', contentRating: 'safe', latestKey: `${server.url}/gaia/page/elsewhere-001/` })
  })

  it('finds the picture on each page of the website, past the notes above it', async () => {
    const { source, server } = await connect()
    const chapter = await source.openChapter('gaia/shadowdancers')
    expect((await chapter.page(1)).contentType).toBe('image/jpeg')
    await chapter.page(3)
    await chapter.page(3)
    expect(server.requests.filter((request) => !request.path.includes('wp-json')).map((request) => request.target)).toEqual([
      '/gaia/page/shadowdancers-001/',
      '/gaia/comics/shadowdancers-001.jpg?v=1&w=2',
      '/gaia/page/shadowdancers-003-004/',
      '/gaia/comics/shadowdancers-003-004.jpg?v=1&w=2',
      // It is remembered where the picture was.
      '/gaia/comics/shadowdancers-003-004.jpg?v=1&w=2'
    ])
    // Nothing is ever fetched from another website.
    await expect((await source.openChapter('gaia/elsewhere')).page(0)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(source.openChapter('gaia/missing')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('reads Scarlet straight from its list, and knows that it is still growing', async () => {
    const { source, server, lists } = await connect()
    expect((await source.getChapters('scarlet')).map((chapter) => [chapter.title, chapter.pageCount])).toEqual([
      ['The Machine of Eternal Summer', 4],
      ['Machine Girl', 3]
    ])
    await (await source.openChapter('scarlet/machine-girl')).page(2)
    expect(server.to('.jpg').map((request) => request.path)).toEqual(['/scarlet/uploads/machine-girl-002.jpg'])
    expect(source.grows('scarlet/machine-girl')).toBe(true)
    expect(source.grows('gaia/shadowdancers')).toBe(false)
    lists.scarlet!.push('Machine Girl 003')
    const latest = await source.latestKeys(['scarlet', 'gaia'])
    expect(latest.get('scarlet')).toBe(`${server.url}/scarlet/page/machine-girl-003/`)
    expect(latest.get('gaia')).toBe(`${server.url}/gaia/page/elsewhere-001/`)
  })

  it('recognises the addresses of both comics, but not the other one on the same website', async () => {
    const { source } = await connect()
    const match = (url: string) => source.matchUrl(new URL(url))?.key ?? null
    expect(match('https://www.sandraandwoo.com/gaia/2011/11/01/the-red-hall-001/')).toBe('gaia')
    expect(match('https://sandraandwoo.com/scarlet')).toBe('scarlet')
    expect(match('https://www.gaiacomic.com/')).toBe('gaia')
    expect(match('https://www.scarletcomic.com/about')).toBe('scarlet')
    expect(match('https://www.sandraandwoo.com/2008/10/19/0000/')).toBeNull()
    expect(match('https://gaiacomic.com.evil.test/gaia/')).toBeNull()
    expect(source.credit('gaia')).toContain('Puri Andini')
    expect(source.credit('scarlet')).toContain('Elli Puukangas')
  })
})

describe('the National Diet Library', () => {
  const connect = async (rights = 'PDM') => {
    const image = await mockPage(1)
    const server = await startServer(({ path }) =>
      path.endsWith('/manifest.json')
        ? { body: { metadata: [{ label: 'Title', value: 'こぐまのコロスケ' }, { label: 'Access Restrictions', value: rights }] } }
        : { body: image, headers: { 'Content-Type': 'image/jpeg' } }
    )
    return { server, source: new NdlSource({ fetch, settings: () => DEFAULT_SETTINGS }, server.url) }
  }

  it('offers two books and refuses everything else in the library', async () => {
    const { source, server } = await connect()
    const { items } = await source.search(query())
    expect(items.map((item) => [item.key, item.contentRating, item.originalLanguage, item.status])).toEqual([
      ['1169003', 'safe', 'ja', 'completed'],
      ['1717943', 'safe', 'ja', 'completed']
    ])
    expect((await source.search(query({ text: 'sho-chan' }))).items).toMatchObject([{ key: '1717943' }])
    expect((await source.search(query({ text: 'こぐまのコロスケ' }))).items).toMatchObject([{ key: '1169003' }])
    const match = (url: string) => source.matchUrl(new URL(url))
    expect(match('https://dl.ndl.go.jp/pid/1169003/1/12')).toEqual({ kind: 'manga', key: '1169003' })
    expect(match('https://dl.ndl.go.jp/info:ndljp/pid/1717943')).toEqual({ kind: 'manga', key: '1717943' })
    expect(match('https://dl.ndl.go.jp/pid/11690031')).toBeNull()
    expect(match('https://dl.ndl.go.jp.evil.test/pid/1169003')).toBeNull()
    await expect(source.getManga('11690031')).rejects.toMatchObject({ code: 'not-found' })
    await expect(source.openChapter('11690031/1', 'original')).rejects.toMatchObject({ code: 'not-found' })
    expect(server.requests).toHaveLength(0)
  })

  it('shows the open book without the desk around it', async () => {
    const { source, server } = await connect()
    const parts = await source.getChapters('1169003')
    expect(parts.map((part) => part.pageCount)).toEqual([16, 9, 9, 9, 9, 9, 8])
    expect(parts[1]).toMatchObject({ number: '2', title: 'Playing Trains · きしゃごっこのまき', groups: ['Yoshimoto Sanpei'], language: 'ja' })
    const first = await source.openChapter('1169003/1', 'original')
    expect(first.pageCount).toBe(16)
    await first.page(0)
    await first.page(1)
    await (await source.openChapter('1169003/7', 'saver')).page(7)
    expect(server.to('.jpg').map((request) => request.path)).toEqual([
      '/1169003/R0000001/pct:5,3.6,44.7,91.8/1100,/0/default.jpg',
      '/1169003/R0000002/pct:1,2.5,95.5,94.5/2200,/0/default.jpg',
      '/1169003/R0000063/pct:1,2.5,95.5,94.5/1400,/0/default.jpg'
    ])
    await expect(first.page(16)).rejects.toMatchObject({ code: 'not-found' })
    await expect(source.openChapter('1169003/8', 'original')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('stops showing a book the library no longer lists as free', async () => {
    const { source } = await connect('Copyrighted')
    await expect(source.openChapter('1169003/1', 'original')).rejects.toMatchObject({ code: 'blocked' })
  })
})
