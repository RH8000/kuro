import { describe, expect, it } from 'vitest'
import {
  canOpen,
  chapterLabel,
  compareChapters,
  coverageOf,
  findNeighbours,
  groupChapters,
  isClosed,
  isGone,
  searchChapters,
  pickVersion,
  summariseProgress
} from '@shared/chapters'
import { chapter } from '../helpers'

const numbers = (chapters: { number: string | null }[]) => chapters.map((entry) => entry.number)
/** Chapters on the websites of their publishers, which Kuro can show. */
const PLUS = 'https://mangaplus.shueisha.co.jp/viewer/'
const MILLION = 'https://mangamillion.shueisha.co.jp/en/title/1/chapter/'

describe('chapter ordering', () => {
  it('sorts decimals between whole chapters and one-shots first', () => {
    const sorted = [chapter('11'), chapter('10.5'), chapter('2'), chapter(null), chapter('10')].sort((a, b) =>
      compareChapters(a, b)
    )
    expect(numbers(sorted)).toEqual([null, '2', '10', '10.5', '11'])
  })

  it('orders by volume first when numbering restarts each volume', () => {
    const entries = [
      chapter('1', { id: 'b1', volume: '2' }),
      chapter('2', { id: 'a2', volume: '1' }),
      chapter('1', { id: 'a1', volume: '1' }),
      chapter('9', { id: 'x', volume: null })
    ].sort((a, b) => compareChapters(a, b, true))
    expect(entries.map((entry) => entry.id)).toEqual(['a1', 'a2', 'b1', 'x'])
  })

  it('orders volume-only archives by volume', () => {
    const sorted = [chapter(null, { id: 'v10', volume: '10' }), chapter(null, { id: 'v2', volume: '2' })].sort((a, b) =>
      compareChapters(a, b)
    )
    expect(sorted.map((entry) => entry.id)).toEqual(['v2', 'v10'])
  })

  it('groups translations of the same chapter but never merges unnumbered ones', () => {
    const groups = groupChapters([
      chapter('1', { id: 'a', groups: ['A'] }),
      chapter('1.0', { id: 'b', groups: ['B'] }),
      chapter(null, { id: 'c' }),
      chapter(null, { id: 'd' })
    ])
    expect(groups.map((group) => group.versions.map((entry) => entry.id))).toEqual([['c'], ['d'], ['a', 'b']])
  })
})

describe('finding a chapter', () => {
  const groups = groupChapters([
    chapter('2', { title: 'The rooftop', groups: ['Moon Scans'] }),
    chapter('20', { groups: ['Moon Scans'] }),
    chapter('29.5', { title: 'Rooftop, again' }),
    chapter(null, { title: 'A side story' })
  ])
  const found = (text: string) => searchChapters(groups, text).map((group) => group.number ?? group.versions[0]!.title)

  it('puts the exact number first, whatever the order of the list', () => {
    expect(found('2')).toEqual(['2', '20', '29.5'])
    expect(searchChapters(groups.toReversed(), 'chapter 2').map((group) => group.number)).toEqual(['2', '29.5', '20'])
    expect(found('29')).toEqual(['29.5'])
  })

  it('looks through titles and groups, and leaves everything in place without a search', () => {
    expect(found('rooftop')).toEqual(['2', '29.5'])
    expect(found('moon')).toEqual(['2', '20'])
    expect(found('side')).toEqual(['A side story'])
    expect(found('ch')).toEqual([])
    expect(found('  ')).toHaveLength(4)
  })
})

describe('choosing a version', () => {
  const official = chapter('5', { id: 'official', externalUrl: 'https://publisher.test/5' })
  const older = chapter('5', { id: 'older', groups: ['A'], uploadedAt: 1 })
  const newer = chapter('5', { id: 'newer', groups: ['B'], uploadedAt: 2 })

  it('prefers the group being read, then the newest upload', () => {
    expect(pickVersion([older, newer], ['A'])?.id).toBe('older')
    expect(pickVersion([older, newer])?.id).toBe('newer')
  })

  it('prefers a downloaded version above all', () => {
    expect(pickVersion([{ ...older, download: 'completed' }, newer], ['B'])?.id).toBe('older')
  })

  it('never opens chapters that live on another website', () => {
    expect(pickVersion([official])).toBeNull()
    expect(pickVersion([official, older])?.id).toBe('older')
  })

  it('takes a publisher’s website Kuro can show, but its own reader if there is a choice', () => {
    const site = chapter('5', { id: 'site', externalUrl: `${PLUS}5`, groups: ['MANGA Plus'], uploadedAt: 9 })
    const second = chapter('5', { id: 'second', externalUrl: `${MILLION}5`, groups: ['MANGA MILLION'], uploadedAt: null })
    expect(pickVersion([official, site])?.id).toBe('site')
    expect(pickVersion([site, older])?.id).toBe('older')
    // Someone who is reading on the website goes on there.
    expect(pickVersion([older, site], ['MANGA Plus'])?.id).toBe('site')
    expect(pickVersion([{ ...older, download: 'completed' }, site], ['MANGA Plus'])?.id).toBe('older')
    // Of two websites the source has put the better one first, whichever got the chapter later.
    expect(pickVersion([second, site])?.id).toBe('second')
    expect(pickVersion([site, second])?.id).toBe('site')
    expect(pickVersion([{ ...site, access: 'closed' }])).toBeNull()
  })
})

describe('moving between chapters', () => {
  const list = [
    chapter('1', { id: 'c1a', groups: ['A'] }),
    chapter('1', { id: 'c1b', groups: ['B'] }),
    chapter('2', { id: 'c2a', groups: ['A'], uploadedAt: 1 }),
    chapter('2', { id: 'c2b', groups: ['B'], uploadedAt: 2 }),
    chapter('2.5', { id: 'c25', groups: ['B'] }),
    chapter('6', { id: 'c6', groups: ['A'] }),
    chapter('7', { id: 'c7x', externalUrl: 'https://publisher.test/7' }),
    chapter('2', { id: 'fr', language: 'fr' })
  ]
  const at = (id: string) => findNeighbours(list, list.find((entry) => entry.id === id)!)

  it('skips other uploads of the current chapter and keeps the scanlation group', () => {
    expect(at('c1a').next?.id).toBe('c2a')
    expect(at('c1b').next?.id).toBe('c2b')
    expect(at('c2a').previous?.id).toBe('c1a')
  })

  it('stays in the same language', () => {
    expect(at('fr')).toMatchObject({ previous: null, next: null })
  })

  it('reports missing chapters', () => {
    expect(at('c25').next?.id).toBe('c6')
    expect(at('c25').gap).toBe(3)
    expect(at('c2a').gap).toBe(0)
  })

  it('points to the publisher when the next chapter is external only', () => {
    expect(at('c6')).toMatchObject({ next: null, nextExternal: { id: 'c7x' } })
  })

  it('goes past chapters that are no longer free, and says how many that is', () => {
    const chapters = [
      ...['1', '2', '3'].map((number) => chapter(number, { id: `free-${number}`, externalUrl: `${PLUS}${number}` })),
      ...['4', '5'].map((number) => chapter(number, { id: `closed-${number}`, externalUrl: `${PLUS}${number}`, access: 'closed' })),
      chapter('1200', { id: 'free-1200', externalUrl: `${PLUS}1200` })
    ]
    const from = (id: string) => findNeighbours(chapters, chapters.find((entry) => entry.id === id)!)
    expect(from('free-1')).toMatchObject({ next: { id: 'free-2' }, gap: 0 })
    expect(from('free-3')).toMatchObject({ next: { id: 'free-1200' }, nextExternal: { id: 'closed-4' }, gap: 1196 })
    expect(from('free-1200')).toMatchObject({ previous: { id: 'free-3' }, next: null, nextExternal: null })
    // A chapter keeps its place in the list after it has been closed.
    expect(from('closed-5')).toMatchObject({ previous: { id: 'free-3' }, next: { id: 'free-1200' } })
  })
})

describe('progress', () => {
  it('counts chapters rather than uploads and ignores external ones', () => {
    const summary = summariseProgress([
      chapter('1', { id: 'a', read: true, readAt: 10 }),
      chapter('1', { id: 'b' }),
      chapter('2', { id: 'c' }),
      chapter('3', { id: 'd', externalUrl: 'https://publisher.test/3' })
    ])
    expect(summary).toMatchObject({ total: 2, read: 1, unread: 1, continueWith: { id: 'c' } })
  })

  it('returns to a half-read chapter', () => {
    const summary = summariseProgress([
      chapter('1', { id: 'a', read: true, readAt: 10 }),
      chapter('2', { id: 'b' }),
      chapter('3', { id: 'c', page: 6, readAt: 20 })
    ])
    expect(summary.continueWith?.id).toBe('c')
  })

  it('moves on when later chapters were finished after an abandoned one', () => {
    const summary = summariseProgress([
      chapter('1', { id: 'a', page: 3, readAt: 5 }),
      chapter('2', { id: 'b', read: true, readAt: 50 }),
      chapter('3', { id: 'c' })
    ])
    expect(summary.continueWith?.id).toBe('c')
  })

  it('counts what can be read on a publisher’s website, and goes on counting what was read there', () => {
    const site = (number: string, overrides: Parameters<typeof chapter>[1] = {}) => chapter(number, { id: number, externalUrl: `${PLUS}${number}`, pageCount: null, ...overrides })
    const chapters = [site('1', { read: true, readAt: 10 }), site('2', { access: 'closed', read: true, readAt: 20 }), site('3', { access: 'closed' }), site('4'), site('5')]
    expect(summariseProgress(chapters)).toMatchObject({ total: 4, read: 2, unread: 2, continueWith: { id: '4' } })
    // Kuro doesn't know the page there, only that the chapter was open.
    const opened = chapters.map((entry) => (entry.id === '5' ? { ...entry, offset: 0.0001, readAt: 30 } : entry))
    expect(summariseProgress(opened).continueWith?.id).toBe('5')
  })

  it('knows what going on would leave out', () => {
    const plus = (number: string, overrides: Parameters<typeof chapter>[1] = {}) => chapter(number, { id: number, externalUrl: `${PLUS}${number}`, pageCount: null, ...overrides })
    const closed = ['24', '90', '254'].map((number) => plus(number, { access: 'closed' }))
    const latest = ['255', '256'].map((number) => plus(number))
    const read = (number: string) => plus(number, { read: true, readAt: 10 })
    // The numbers say that it is more than the source lists.
    expect(summariseProgress([read('22'), read('23'), ...closed, ...latest])).toMatchObject({ continueWith: { id: '255' }, skipped: 231 })
    expect(summariseProgress([plus('22'), read('23'), ...closed, read('255'), plus('256')])).toMatchObject({ continueWith: { id: '256' }, skipped: 0 })
    // Nothing has been read yet, so there is no story to lose the thread of.
    expect(summariseProgress([...closed, ...latest])).toMatchObject({ continueWith: { id: '255' }, skipped: 0 })
    // Halfway through one, someone has already decided.
    expect(summariseProgress([read('23'), ...closed, plus('255', { offset: 0.0001, readAt: 20 })])).toMatchObject({ continueWith: { id: '255' }, skipped: 0 })
    // Chapters that nobody has translated are another matter.
    expect(summariseProgress([chapter('1', { read: true, readAt: 10 }), chapter('5')])).toMatchObject({ continueWith: { number: '5' }, skipped: 0 })
  })

  it('has nothing to continue once everything is read', () => {
    expect(summariseProgress([chapter('1', { read: true, readAt: 1 })]).continueWith).toBeNull()
  })
})

describe('how much of a series can be read', () => {
  const gone = (number: string, overrides: Parameters<typeof chapter>[1] = {}) => chapter(number, { id: `gone-${number}`, access: 'gone', ...overrides })

  it('tells complete, partly readable and unreadable series apart', () => {
    expect(coverageOf([chapter('1'), chapter('2'), chapter('2.5'), chapter('3')])).toEqual({ state: 'available', readable: 4, missing: 0 })
    expect(coverageOf([chapter('1'), gone('2'), chapter('3')])).toEqual({ state: 'partial', readable: 2, missing: 1 })
    // Jujutsu Kaisen (Fan Colored): two chapters in the list, and neither of them has pages.
    expect(coverageOf([gone('1'), gone('2')])).toEqual({ state: 'metadata', readable: 0, missing: 2 })
    expect(coverageOf([])).toEqual({ state: 'metadata', readable: 0, missing: 0 })
  })

  it('counts a chapter once, and as readable if anyone has it', () => {
    expect(coverageOf([gone('1'), chapter('1', { id: 'other', groups: ['B'] })])).toEqual({ state: 'available', readable: 1, missing: 0 })
    expect(coverageOf([gone('1'), gone('1', { id: 'twice' }), chapter('2')])).toEqual({ state: 'partial', readable: 1, missing: 1 })
  })

  it('notices chapters that nobody even lists', () => {
    expect(coverageOf([chapter('4'), chapter('5')])).toMatchObject({ state: 'partial', missing: 3 })
    expect(coverageOf([chapter('1.1', { id: 'a' }), chapter('1.2', { id: 'b' }), chapter('2')])).toMatchObject({ state: 'available' })
    expect(coverageOf([chapter(null), chapter('0'), chapter('1')])).toMatchObject({ state: 'available' })
    // Numbers that start again with each volume, and years, don't say what is missing.
    expect(coverageOf([chapter('1', { volume: '1' }), chapter('7', { volume: '2' })], true)).toMatchObject({ state: 'available' })
    expect(coverageOf([chapter('2019'), chapter('2021')])).toMatchObject({ state: 'available' })
  })

  it('counts what a publisher lets people read, and not what it has closed or what is somewhere else', () => {
    const site = (number: string, access?: 'closed') => chapter(number, { id: `site-${number}`, externalUrl: `${PLUS}${number}`, ...(access ? { access } : {}) })
    expect(coverageOf([site('1'), site('2')])).toMatchObject({ state: 'available', readable: 2 })
    expect(coverageOf([site('1'), site('2', 'closed')])).toMatchObject({ state: 'partial', readable: 1, missing: 1 })
    expect(coverageOf([chapter('1', { externalUrl: 'https://publisher.test/1' })])).toMatchObject({ state: 'metadata', missing: 1 })
  })

  it('goes on opening what has been downloaded', () => {
    const saved = gone('2', { download: 'completed' })
    expect([canOpen(saved), canOpen(gone('3')), isClosed({ versions: [saved] }), isClosed({ versions: [gone('3')] })]).toEqual([true, false, false, true])
    expect(pickVersion([gone('2', { id: 'lost' }), saved])).toBe(saved)
    expect(pickVersion([gone('2')])).toBeNull()
    expect(isGone({ versions: [gone('2'), chapter('2', { externalUrl: `${PLUS}2`, access: 'closed' })] })).toBe(false)
  })

  it('keeps the place of chapters that are gone', () => {
    const list = [chapter('1', { read: true, readAt: 5 }), gone('2'), gone('3', { read: true, readAt: 6 }), chapter('4'), gone('5')]
    expect(findNeighbours(list, list[0]!)).toMatchObject({ next: { number: '4' }, nextExternal: { number: '2' }, gap: 2 })
    expect(findNeighbours(list, list[3]!)).toMatchObject({ previous: { number: '1' }, next: null, nextExternal: { number: '5', access: 'gone' } })
    // What was read before it was taken down goes on counting.
    expect(summariseProgress(list)).toMatchObject({ total: 3, read: 2, continueWith: { number: '4' } })
  })
})

describe('labels', () => {
  it.each([
    [{ number: '012.50', volume: null, title: null }, 'Ch. 12.5'],
    [{ number: null, volume: '3', title: 'Extras' }, 'Vol. 3'],
    [{ number: null, volume: null, title: 'Side story' }, 'Side story'],
    [{ number: null, volume: null, title: null }, 'Oneshot']
  ])('%j becomes %s', (input, label) => {
    expect(chapterLabel(input)).toBe(label)
  })
})
