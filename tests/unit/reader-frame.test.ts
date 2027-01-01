import { describe, expect, it } from 'vitest'
import { bestRoom, makeRoom, NO_INSETS, NO_SHIFT, placementFor, pointUnder, type Insets, type Shift } from '@shared/reader-frame'
import type { PageSize } from '@shared/spreads'

/** Where the page ends up in the window. */
const boxOf = (art: PageSize, window: PageSize, { scale, x, y }: Shift) => {
  const [width, height] = [art.width * scale, art.height * scale]
  const [left, top] = [window.width / 2 + x - width / 2, window.height / 2 + y - height / 2]
  return { left, top, right: left + width, bottom: top + height }
}

const fits = (ratio: number, { width, height }: PageSize): PageSize => {
  const tall = Math.min(height, width / ratio)
  return { width: tall * ratio, height: tall }
}

describe('room for the controls', () => {
  it('puts them where windows have room to spare', () => {
    expect(placementFor({ width: 1920, height: 1080 })).toBe('sides')
    expect(placementFor({ width: 844, height: 390 })).toBe('sides')
    expect(placementFor({ width: 667, height: 375 })).toBe('sides')
    expect(placementFor({ width: 390, height: 844 })).toBe('ends')
    expect(placementFor({ width: 820, height: 1180 })).toBe('ends')
    expect(placementFor({ width: 480, height: 400 })).toBe('ends')
  })

  it('leaves a page alone that is clear of them already', () => {
    const desktop = { width: 1920, height: 1080 }
    expect(makeRoom(fits(0.7, desktop), desktop, { ...NO_INSETS, left: 56, right: 56 })).toEqual(NO_SHIFT)
    const phone = { width: 390, height: 844 }
    expect(makeRoom(fits(0.7, phone), phone, { ...NO_INSETS, top: 56, bottom: 56 })).toEqual(NO_SHIFT)
  })

  it('moves a page before making it smaller', () => {
    const window = { width: 1280, height: 800 }
    const shift = makeRoom({ width: 560, height: 800 }, window, { ...NO_INSETS, left: 470, right: 56 })
    expect(shift).toEqual({ scale: 1, x: 110, y: 0 })
  })

  it('never lets anything lie on a page, whatever its shape and the size of the window', () => {
    const windows = [[320, 568], [390, 844], [844, 390], [768, 1024], [1024, 768], [1280, 800], [1920, 1080], [2560, 1080]].map(([width, height]) => ({ width: width!, height: height! }))
    const insets: Insets[] = [{ top: 56, right: 0, bottom: 56, left: 0 }, { top: 0, right: 56, bottom: 0, left: 56 }, { top: 0, right: 56, bottom: 60, left: 200 }]
    for (const window of windows) {
      for (const inset of insets) {
        for (const art of [0.3, 0.7, 1, 1.42, 3].map((ratio) => fits(ratio, window)).concat(window)) {
          const shift = makeRoom(art, window, inset)
          const box = boxOf(art, window, shift)
          expect(shift.scale).toBeGreaterThan(0)
          expect(shift.scale).toBeLessThanOrEqual(1)
          expect(box.left).toBeGreaterThanOrEqual(inset.left - 0.2)
          expect(box.top).toBeGreaterThanOrEqual(inset.top - 0.2)
          expect(box.right).toBeLessThanOrEqual(window.width - inset.right + 0.2)
          expect(box.bottom).toBeLessThanOrEqual(window.height - inset.bottom + 0.2)
        }
      }
    }
  })

  it('takes the way that leaves the page largest', () => {
    const window = { width: 1280, height: 800 }
    // The window's own buttons can be avoided from the side or from below.
    const ways = [{ top: 0, right: 140, bottom: 0, left: 56 }, { top: 56, right: 56, bottom: 0, left: 56 }]
    expect(bestRoom({ width: 560, height: 800 }, window, ways)).toEqual(NO_SHIFT)
    expect(bestRoom({ width: 1136, height: 800 }, window, ways)).toMatchObject({ scale: (1280 - 196) / 1136 })
    expect(bestRoom({ width: 1168, height: 800 }, window, ways).scale).toBeCloseTo(744 / 800)
  })

  it('finds what is under a finger while the page is drawn smaller', () => {
    const window = { width: 400, height: 800 }
    const shift = { scale: 0.8, x: 10, y: -20 }
    expect(pointUnder({ x: 210, y: 380 }, window, shift)).toEqual({ x: 200, y: 400 })
    expect(pointUnder({ x: 290, y: 380 }, window, shift)).toEqual({ x: 300, y: 400 })
    expect(pointUnder({ x: 12, y: 34 }, window, NO_SHIFT)).toEqual({ x: 12, y: 34 })
  })
})
