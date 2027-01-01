import { describe, expect, it } from 'vitest'
import { areOneStrip, fitSpread, layoutStrip, modeFor, pagesInView, placeAt, positionOf, slotSize } from '@shared/page-layout'
import { ReadingSession } from '@shared/reading-session'
import type { SessionTick } from '@shared/types'

const MINUTE = 60_000

function sitting(idleMinutes = 2) {
  const time = { now: 1000 }
  const ticks: SessionTick[] = []
  const session = new ReadingSession({
    id: 's1',
    idleAfter: () => idleMinutes * MINUTE,
    now: () => time.now,
    send: (tick) => ticks.push(tick)
  })
  return { session, ticks, pass: (ms: number) => (time.now += ms) }
}

describe('reading time', () => {
  it('counts while someone is there and reports in steps', () => {
    const { session, ticks, pass } = sitting()
    session.open('a')
    pass(5000)
    session.setPresent(true)
    pass(30_000)
    session.report()
    pass(15_000)
    session.report()
    expect(ticks.map((tick) => tick.activeMs)).toEqual([30_000, 15_000])
    expect(session.summary().sitting.ms).toBe(45_000)
  })

  it('stops when nothing has moved for a while and goes on at the next movement', () => {
    const { session, ticks, pass } = sitting()
    session.open('a')
    session.setPresent(true)
    pass(10 * MINUTE)
    expect(session.isRunning()).toBe(false)
    session.activity()
    expect(session.isRunning()).toBe(true)
    pass(1 * MINUTE)
    session.report()
    // Two minutes before the clock stopped, one after it started again.
    expect(ticks).toEqual([{ sessionId: 's1', chapterId: 'a', activeMs: 3 * MINUTE, pages: 0, finishedChapter: false }])
  })

  it('does not count time spent in another window, whatever moves there', () => {
    const { session, pass } = sitting()
    session.open('a')
    session.setPresent(true)
    pass(MINUTE)
    session.setPresent(false)
    pass(MINUTE)
    session.activity()
    pass(30 * MINUTE)
    session.setPresent(true)
    pass(MINUTE)
    expect(session.summary().sitting.ms).toBe(2 * MINUTE)
  })

  it('gives each chapter its own time, and counts pages and chapters once', () => {
    const { session, ticks, pass } = sitting()
    session.open('a')
    session.setPresent(true)
    session.showPages([0])
    pass(4000)
    session.showPages([1, 2])
    pass(16_000)
    session.showPages([1])
    session.finishChapter()
    session.finishChapter()
    pass(5000)
    session.open('b')
    session.showPages([0])
    pass(10_000)
    expect(session.summary()).toEqual({
      chapter: { ms: 10_000, pages: 1, chapters: 1 },
      sitting: { ms: 35_000, pages: 4, chapters: 1 }
    })
    expect(ticks).toEqual([
      { sessionId: 's1', chapterId: 'a', activeMs: 20_000, pages: 3, finishedChapter: true },
      { sessionId: 's1', chapterId: 'a', activeMs: 5000, pages: 0, finishedChapter: false },
      { sessionId: 's1', chapterId: 'b', activeMs: 10_000, pages: 1, finishedChapter: false }
    ])
  })

  it('ignores pages that only flashed by', () => {
    const { session, ticks, pass } = sitting()
    session.open('a')
    session.showPages([0])
    pass(3000)
    for (const page of [1, 2, 3]) {
      session.showPages([page])
      pass(80)
    }
    // Page 4 stays while the ones around it change, as in a long strip.
    for (const pages of [[3, 4], [4], [4, 5], [4, 5, 6]]) {
      session.showPages(pages)
      pass(200)
    }
    session.report()
    expect(ticks.map((tick) => tick.pages)).toEqual([2])
    expect(session.summary().chapter.pages).toBe(2)
  })

  it('sends nothing when there is nothing to say', () => {
    const { session, ticks, pass } = sitting()
    session.report()
    session.open('a')
    pass(MINUTE)
    session.report()
    expect(ticks).toEqual([])
  })
})

describe('the usual way to read a series', () => {
  const from = (originalLanguage: string | null, longStrip = false) => ({ originalLanguage, longStrip })

  it('does not turn comics from elsewhere back to front', () => {
    for (const language of ['ja', 'zh-hk', 'ar', 'he', null]) expect(modeFor('rtl', from(language))).toBe('rtl')
    for (const language of ['en', 'fr', 'zh', 'ko', 'pt-br']) expect(modeFor('rtl', from(language))).toBe('ltr')
    expect(modeFor('rtl', null)).toBe('rtl')
  })

  it('leaves any other choice alone, except for long strips', () => {
    for (const mode of ['ltr', 'vertical', 'continuous', 'webtoon'] as const) {
      expect(modeFor(mode, from('en'))).toBe(mode)
      expect(modeFor(mode, from('ja'))).toBe(mode)
    }
    expect(modeFor('rtl', from('ko', true))).toBe('webtoon')
    expect(modeFor('ltr', from('ja', true))).toBe('webtoon')
  })
})

describe('a series drawn as one long strip', () => {
  const pages = (...ratios: number[]) => ratios.map((ratio) => ({ width: 800, height: Math.round(800 * ratio) }))

  it('is known by its pages', () => {
    expect(areOneStrip(pages(9, 12, 6))).toBe(true)
    // It may begin with a title, or end in a few short pieces.
    expect(areOneStrip(pages(1.5, 8, 8))).toBe(true)
    expect(areOneStrip(pages(11, 1.2, 0.9))).toBe(true)
    expect(areOneStrip(pages(15))).toBe(true)
  })

  it('is not mistaken for a manga with a long page in it, or for nothing at all', () => {
    expect(areOneStrip(pages(1.45, 1.45, 1.45))).toBe(false)
    expect(areOneStrip(pages(3.2, 1.45, 1.45))).toBe(false)
    expect(areOneStrip(pages(3.2))).toBe(false)
    // A tall opening before short strips makes most of the length, and still is only one of many.
    expect(areOneStrip(pages(3.7, 0.35, 0.7))).toBe(false)
    expect(areOneStrip(pages(0.7, 0.35, 0.7))).toBe(false)
    expect(areOneStrip([])).toBe(false)
  })
})

describe('fitting pages to the window', () => {
  const viewport = { width: 1600, height: 900 }
  const tall = { width: 1000, height: 1500 }

  it('fits one page every way', () => {
    const fit = (mode: 'screen' | 'width' | 'height' | 'original', zoom = 1, pixelRatio = 1) => {
      const { width, height } = fitSpread([tall], viewport, { fit: mode, zoom, pixelRatio })
      return [width, height]
    }
    expect(fit('screen')).toEqual([600, 900])
    expect(fit('height')).toEqual([600, 900])
    expect(fit('width')).toEqual([1600, 2400])
    expect(fit('original')).toEqual([1000, 1500])
    expect(fit('original', 1, 2)).toEqual([500, 750])
    expect(fit('screen', 2)).toEqual([1200, 1800])
  })

  it('gives two pages the same height and stays inside the window', () => {
    const { pages, width, height } = fitSpread([tall, { width: 2000, height: 2000 }], { width: 1000, height: 900 }, { fit: 'screen', zoom: 1, pixelRatio: 1 })
    expect(pages[0]!.height).toBe(pages[1]!.height)
    expect(width).toBeLessThanOrEqual(1000)
    expect(height).toBe(600)
  })

  it('lands on whole device pixels', () => {
    const { pages } = fitSpread([{ width: 1001, height: 1433 }], { width: 1333, height: 777 }, { fit: 'screen', zoom: 1.1, pixelRatio: 1.25 })
    expect(pages[0]!.width * 1.25).toBeCloseTo(Math.round(pages[0]!.width * 1.25), 6)
    expect(pages[0]!.height * 1.25).toBeCloseTo(Math.round(pages[0]!.height * 1.25), 6)
  })

  it('shows half of a page that was split', () => {
    expect(slotSize({ width: 2000, height: 1500 }, 'left')).toEqual({ width: 1000, height: 1500 })
    expect(slotSize(null, 'whole')).toBeNull()
  })
})

describe('the long strip', () => {
  const options = { viewport: { width: 1200, height: 800 }, maxWidth: 800, zoom: 1, gap: 10, widenSpreads: false, pixelRatio: 1 }
  const slice = { width: 400, height: 600 }

  it('stacks pages at the chosen width', () => {
    const layout = layoutStrip([slice, slice, slice], options)
    expect(layout.widths).toEqual([800, 800, 800])
    expect(layout.tops).toEqual([0, 1210, 2420])
    expect(layout.height).toBe(3620)
  })

  it('never grows wider than the window unless zoomed', () => {
    expect(layoutStrip([slice], { ...options, viewport: { width: 500, height: 800 } }).width).toBe(500)
    expect(layoutStrip([slice], { ...options, zoom: 2 }).width).toBe(1600)
  })

  it('expects unknown pages to look like the known ones', () => {
    const layout = layoutStrip([null, { width: 400, height: 1600 }, null], options)
    expect(layout.heights).toEqual([3200, 3200, 3200])
  })

  it('gives drawings across two pages more room when asked to', () => {
    const wide = { width: 1600, height: 1000 }
    expect(layoutStrip([wide], { ...options, widenSpreads: true }).widths).toEqual([1200])
    expect(layoutStrip([wide], options).widths).toEqual([800])
  })

  it('knows which pages can be read at some point of the strip', () => {
    // Three pages of 1200 with gaps of 10, seen through a window of 800.
    const long = layoutStrip([slice, slice, slice], options)
    expect(pagesInView(long, 0, 800)).toEqual([0])
    expect(pagesInView(long, 900, 800)).toEqual([1])
    // Short slices: several fit on the screen, and one that only peeks in doesn't count.
    const short = layoutStrip(Array.from({ length: 8 }, () => ({ width: 800, height: 300 })), { ...options, gap: 0 })
    expect(pagesInView(short, 0, 800)).toEqual([0, 1, 2])
    expect(pagesInView(short, 200, 800)).toEqual([1, 2])
    expect(pagesInView(short, 1600, 800)).toEqual([5, 6, 7])
  })

  it('finds a place and returns to it, even after the layout changed', () => {
    const before = layoutStrip([slice, slice, slice, slice], options)
    const place = placeAt(before, 1810)
    expect(place).toEqual({ page: 1, offset: 0.5 })
    const after = layoutStrip([slice, slice, slice, slice], { ...options, maxWidth: 400, gap: 0 })
    expect(positionOf(after, place)).toBe(900)
    expect(placeAt(before, 1205)).toEqual({ page: 0, offset: 1 })
    expect(placeAt(before, -50)).toEqual({ page: 0, offset: 0 })
    expect(placeAt(before, 99_999)).toEqual({ page: 3, offset: 1 })
    expect(positionOf(before, { page: 99, offset: 0 })).toBe(before.tops[3])
  })
})
