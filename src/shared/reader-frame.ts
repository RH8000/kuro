/**
 * Where the reader's controls go, and what happens to the page while they are there. Nothing may ever lie
 * on a page: controls use the room a page leaves free, and if that isn't enough, the page moves or shrinks
 * for as long as they are needed.
 */

import type { PageSize } from './spreads'

/** Controls beside the page, or above and below it. */
export type Placement = 'sides' | 'ends'

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

/** Beside the page, controls need this much width to be worth it. */
const WIDE = 560

/**
 * Pages are higher than wide, so a wide window has room to spare at the sides and a narrow one above and
 * below. It depends on the window alone: controls that change places with every page would be worse.
 */
export const placementFor = ({ width, height }: PageSize): Placement => (width >= WIDE && width >= height * 0.95 ? 'sides' : 'ends')

/** How everything in the window is drawn to keep the page clear of something: smaller, then moved. */
export interface Shift {
  scale: number
  x: number
  y: number
}

export const NO_SHIFT: Shift = { scale: 1, x: 0, y: 0 }

const between = (value: number, least: number, most: number): number => (least > most ? (least + most) / 2 : Math.min(most, Math.max(least, value)))

/** Moves the page, which is in the middle of the window, out of the way. It only gets smaller when moving isn't enough. */
export function makeRoom(art: PageSize, window: PageSize, { top, right, bottom, left }: Insets): Shift {
  const [width, height] = [Math.max(1, window.width - left - right), Math.max(1, window.height - top - bottom)]
  const fits = Math.min(width / art.width, height / art.height)
  // A page that only just fits is left alone, whatever rounding makes of it.
  const scale = fits > 0.9999 ? 1 : fits
  const [halfWidth, halfHeight] = [(art.width * scale) / 2, (art.height * scale) / 2]
  return {
    scale,
    x: between(window.width / 2, left + halfWidth, window.width - right - halfWidth) - window.width / 2,
    y: between(window.height / 2, top + halfHeight, window.height - bottom - halfHeight) - window.height / 2
  }
}

/** Of several ways to keep clear of the same things, the one that leaves the page largest, and then the one that moves it least. */
export function bestRoom(art: PageSize, window: PageSize, ways: readonly Insets[]): Shift {
  let best = NO_SHIFT
  for (const [index, way] of ways.entries()) {
    const shift = makeRoom(art, window, way)
    const moved = ({ x, y }: Shift) => Math.abs(x) + Math.abs(y)
    if (index === 0 || shift.scale > best.scale + 0.001 || (Math.abs(shift.scale - best.scale) <= 0.001 && moved(shift) < moved(best))) best = shift
  }
  return best
}

/** Where a point of the window lies on what is drawn there. */
export const pointUnder = (point: { x: number; y: number }, window: PageSize, { scale, x, y }: Shift): { x: number; y: number } => ({
  x: (point.x - window.width / 2 - x) / scale + window.width / 2,
  y: (point.y - window.height / 2 - y) / scale + window.height / 2
})
