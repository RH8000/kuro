import { describe, expect, it } from 'vitest'
import { accessOf, chapterPage, closedChapters, publisherOf, PUBLISHERS, seriesOnPage, showsChapter } from '@shared/publishers'
import { beginnings, isFamous, plainTitle, wholeTitle } from '@shared/titles'
import { websiteDestination, WEBSITES } from '@shared/websites'
import { findSeries, MILLION_SERIES, millionChapters, seriesAt } from '@main/sources/mangamillion'
import { chapter } from '../helpers'

const PLUS = 'https://mangaplus.shueisha.co.jp'
const MILLION = 'https://mangamillion.shueisha.co.jp'
const ONE_PIECE = 'a1c7c817-4e59-43b7-9365-09675a149a6f'

describe('the websites of publishers', () => {
  it('are only their own, encrypted ones', () => {
    for (const { home, name } of PUBLISHERS) expect(publisherOf(home)?.name).toBe(name)
    const others = [
      null,
      '',
      'mangaplus.shueisha.co.jp',
      'http://mangaplus.shueisha.co.jp/viewer/1',
      `${PLUS}:8443/viewer/1`,
      'https://www.mangaplus.shueisha.co.jp/',
      'https://mangaplus.shueisha.co.jp.evil.test/viewer/1',
      'https://me:secret@mangaplus.shueisha.co.jp/',
      'https://shueisha.co.jp/',
      'https://www.viz.com/shonenjump',
      'javascript:alert(1)'
    ]
    for (const address of others) expect(publisherOf(address), String(address)).toBeNull()
  })

  it('say with their address which chapter a page is about', () => {
    expect(chapterPage(`${PLUS}/viewer/1000486`)).toBe('mangaplus/1000486')
    expect(chapterPage(`${PLUS}/viewer/1000486/?lang=eng#p3`)).toBe('mangaplus/1000486')
    expect(chapterPage(`${MILLION}/en/title/1/chapter/6736`)).toBe('mangamillion/6736')
    // The same chapter in another language is the same chapter.
    expect(chapterPage(`${MILLION}/pt-br/title/1/chapter/6736`)).toBe('mangamillion/6736')
    for (const address of [`${PLUS}/titles/100020`, `${PLUS}/updates`, `${MILLION}/en/title/1`, 'https://publisher.test/viewer/1000486', null]) expect(chapterPage(address)).toBeNull()
  })

  it('say with their title whether it can be read, and what of', () => {
    expect(seriesOnPage(`${PLUS}/viewer/1031266`, '[#1202] One Piece | MANGA Plus')).toBe('One Piece')
    expect(seriesOnPage(`${PLUS}/viewer/1031266`, ' [One-Shot] Look Back | MANGA Plus ')).toBe('Look Back')
    expect(seriesOnPage(`${PLUS}/viewer/1031266`, '[#1] [Oshi No Ko] | MANGA Plus')).toBe('[Oshi No Ko]')
    expect(seriesOnPage(`${MILLION}/en/title/1/chapter/6736`, '#001 of One Piece | MANGA MILLION')).toBe('One Piece')
    // What the pages of closed chapters, and pages that are still loading, are called.
    for (const title of ['MANGA Plus by SHUEISHA', 'MANGA Plus', '']) expect(showsChapter(`${PLUS}/viewer/1000489`, title), title).toBe(false)
    expect(showsChapter(`${MILLION}/en/title/1/chapter/6736`, 'One Piece | MANGA MILLION')).toBe(false)
    expect(showsChapter(`${PLUS}/titles/100020`, '[#1202] One Piece | MANGA Plus')).toBe(false)
  })

  it('come first among the links to other websites, with a search of their own', () => {
    expect(WEBSITES.slice(0, 2).map(({ id }) => id)).toEqual(['mangaplus', 'mangamillion'])
    for (const site of WEBSITES.slice(0, 2)) expect(publisherOf(websiteDestination(site, 'One Piece'))?.id).toBe(site.id)
  })
})

describe('chapters that are no longer free', () => {
  const on = (path: string, numbers: string[], language = 'en') =>
    numbers.map((number) => chapter(number, { id: `${language}/${number}`, language, externalUrl: `${PLUS}/${path}/${1_000_000 + Number(number) * 10}` }))
  const closed = (chapters: ReturnType<typeof chapter>[], ended = false) => [...closedChapters(chapters, ended)]

  it('are the ones between the first three and the latest three', () => {
    const onePiece = on('viewer', ['1', '2', '3', '4', '1148', '1195', '1199', '1200', '1201', '1202', '1202.5'])
    expect(closed(onePiece)).toEqual(['en/4', 'en/1148', 'en/1195', 'en/1199'])
    // Specials close together with the chapters around them.
    expect(closed(on('viewer', ['1', '3.5', '7', '7.5', '8', '9', '10']))).toEqual(['en/3.5', 'en/7', 'en/7.5'])
  })

  it('are all but the first three once a series has ended', () => {
    expect(closed(on('viewer', ['1', '2', '3', '4', '283', '284']), true)).toEqual(['en/4', 'en/283', 'en/284'])
  })

  it('are counted separately for each language', () => {
    const chapters = [...on('viewer', ['1', '2', '3', '4', '5', '6', '7', '8']), ...on('viewer', ['1', '2', '3', '4', '5', '6'], 'fr')]
    expect(closed(chapters)).toEqual(['en/4', 'en/5'])
  })

  it('are not guessed for other websites, and not before there are enough chapters to tell', () => {
    expect(closed([chapter('4', { externalUrl: 'https://publisher.test/4' }), chapter('5'), chapter('90', { externalUrl: `${MILLION}/en/title/1/chapter/9` })])).toEqual([])
    expect(closed(on('viewer', ['8', '9']))).toEqual([])
    expect(closed([chapter(null, { externalUrl: `${PLUS}/viewer/7` }), ...on('viewer', ['1', '2', '3', '4', '5', '6', '7'])])).toEqual(['en/4'])
  })

  it('decide with the address where a chapter can be read', () => {
    expect(accessOf(null, false)).toBe('pages')
    expect(accessOf(null, false, true)).toBe('gone')
    expect(accessOf('https://publisher.test/1', false)).toBe('browser')
    // Kuro would not know what is open there.
    expect(accessOf(`${PLUS}/titles/100020`, false)).toBe('browser')
    expect(accessOf(`${PLUS}/viewer/1000486`, false)).toBe('site')
    expect(accessOf(`${PLUS}/viewer/1000489`, true)).toBe('closed')
    // MangaDex lists some chapters with nothing but the front page. That doesn't make them free.
    const unknown = on('viewer', ['1', '2', '3', '235', '255', '256', '257']).map((entry) => (entry.number === '235' || entry.number === '257' ? { ...entry, externalUrl: `${PLUS}/` } : entry))
    const shut = closedChapters(unknown, false)
    expect(unknown.map(({ id, externalUrl }) => accessOf(externalUrl, shut.has(id)))).toEqual(['site', 'site', 'site', 'closed', 'site', 'site', 'browser'])
  })
})

describe('the list of MANGA MILLION', () => {
  it('has every series and every chapter once, each with a page of its own', () => {
    expect(new Set(MILLION_SERIES).size).toBe(73)
    for (const id of MILLION_SERIES) expect(id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    const chapters = MILLION_SERIES.flatMap(millionChapters)
    expect(chapters).toHaveLength(1693)
    expect(new Set(chapters.map(({ key }) => key)).size).toBe(1693)
    expect(new Set(chapters.map(({ externalUrl }) => chapterPage(externalUrl))).size).toBe(1693)
    for (const { externalUrl, language, groups } of chapters) expect([publisherOf(externalUrl)?.name, language]).toEqual([groups[0], 'en'])
  })

  it('knows the chapters of a series in order', () => {
    const onePiece = millionChapters(ONE_PIECE)
    expect(onePiece.map(({ number }) => number)).toEqual(Array.from({ length: 108 }, (_, index) => String(index + 1)))
    expect([onePiece[0]!.externalUrl, onePiece[107]!.externalUrl]).toEqual([`${MILLION}/en/title/1/chapter/6736`, `${MILLION}/en/title/1/chapter/7057`])
    expect(millionChapters('ba7908db-5c9e-4f78-9fc1-3b3581f752e9')).toMatchObject([{ key: 'million-7-story', number: null }])
    expect(millionChapters('another-series')).toEqual([])
  })

  it('finds a series by any of the words it begins with, and by its address', () => {
    for (const text of ['one piece', 'ONE PIECE', 'onepiece', 'piece', 'one pi']) expect(findSeries(text), text).toContain(ONE_PIECE)
    expect(findSeries('my hero academia')).toHaveLength(2)
    expect(findSeries('naruto')).toHaveLength(2)
    // Too little to go by, or something else entirely.
    for (const text of ['', 'on', 'ece', 'piece of cake', 'berserk']) expect(findSeries(text), text).toEqual([])
    expect(seriesAt(new URL(`${MILLION}/en/title/1`))).toBe(ONE_PIECE)
    expect(seriesAt(new URL(`${MILLION}/fr/title/1/chapter/6736`))).toBe(ONE_PIECE)
    for (const address of [`${MILLION}/en/title/11`, `${MILLION}/en/title/1x`, `${MILLION}/en`, `${PLUS}/en/title/1`]) expect(seriesAt(new URL(address)), address).toBeNull()
  })
})

describe('short titles', () => {
  it.each([
    ['jjk', 'Jujutsu Kaisen'],
    [' JJK ', 'Jujutsu Kaisen'],
    ['onepiece', 'One Piece'],
    ['Chainsawman', 'Chainsaw Man'],
    ['spy x family', 'spy x family'],
    ['Spy Family', 'Spy x Family'],
    ['haikyuu', 'Haikyu!!'],
    ['rezero', 'Re:Zero'],
    ['HellsParadise', 'Hell’s Paradise'],
    // Everything else is searched for the way it was written.
    ['dandadan', 'dandadan'],
    ['One piece party', 'One piece party'],
    ['  ', '']
  ])('%j means %j', (text, title) => {
    expect(wholeTitle(text)).toBe(title)
  })

  it('belong to the series that everybody has heard of', () => {
    for (const title of ['One-Punch Man', 'TOKYO GHOUL', 'The Seven Deadly Sins', 'Hell’s Paradise']) expect(isFamous(title), title).toBe(true)
    for (const title of ['One Piece Party', 'Theseven Deadly Sins Too', '', 'The']) expect(isFamous(title), title).toBe(false)
    expect(beginnings('Dr. STONE: 4D')).toEqual(['drstone4d', 'stone4d', '4d'])
  })

  it('are compared by their letters and digits only', () => {
    expect(plainTitle('Dr. STONE')).toBe('drstone')
    expect(plainTitle('Pokémon: Adventures!')).toBe('pokemonadventures')
    expect(plainTitle('進撃の巨人')).toBe('進撃の巨人'.normalize('NFKD'))
  })
})
