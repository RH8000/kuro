/** The reader's geometry: how large pages are drawn, and which part of a scrolled chapter is on screen. */

import type { FitMode, ReaderMode } from './settings'
import type { PageSize, Slot } from './spreads'

/** Languages whose comics are printed to be read from right to left. */
const RIGHT_TO_LEFT = new Set(['ja', 'zh-hk', 'ar', 'he', 'fa', 'ur'])

/**
 * How a series is read when nobody has chosen otherwise for it. Series drawn as one long strip say
 * so, and are unreadable any other way. Right to left suits manga, but turns a comic from most
 * other places back to front.
 */
export function modeFor(usual: ReaderMode, series: { longStrip: boolean; originalLanguage: string | null } | null): ReaderMode {
  if (series?.longStrip) return 'webtoon'
  if (usual === 'rtl' && series?.originalLanguage && !RIGHT_TO_LEFT.has(series.originalLanguage)) return 'ltr'
  return usual
}

/** A picture this much higher than wide would shrink to a line if all of it had to fit the window. */
export const isTall = ({ width, height }: PageSize): boolean => height > width * 2.5

/**
 * Whether pages are pieces of one long strip, which is so when most of what there is to see is in tall
 * ones. One of those among others proves nothing, unless it is long enough to be a chapter by itself.
 */
export function areOneStrip(pages: readonly PageSize[]): boolean {
  const tall = pages.filter(isTall)
  const length = (some: readonly PageSize[]) => sum(some.map(({ width, height }) => height / width))
  const isUsual = tall.length > 1 ? tall.length * 3 > pages.length : length(tall) > 8
  return isUsual && length(tall) > length(pages) * 0.6
}

/** The shape of a printed manga page, assumed until the real one is known. */
const TYPICAL: PageSize = { width: 700, height: 1000 }

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** Whole device pixels keep neighbouring pages from showing a hairline between them. */
const snap = (value: number, pixelRatio: number): number => Math.max(1, Math.round(value * pixelRatio)) / pixelRatio

// ─── One screen at a time ───────────────────────────────────────────────────

/** The size of what a slot shows, which is half of the page when a wide one has been split. */
export function slotSize(size: PageSize | null | undefined, part: Slot['part']): PageSize | null {
  if (!size) return null
  return part === 'whole' ? size : { width: size.width / 2, height: size.height }
}

export interface FitOptions {
  fit: FitMode
  zoom: number
  /** Device pixels per CSS pixel. "Original" size means one image pixel for each of them. */
  pixelRatio: number
}

export interface FittedSpread extends PageSize {
  pages: PageSize[]
}

/** Pages shown together share a height, so a drawing across both joins up in the middle. */
export function fitSpread(sizes: readonly (PageSize | null | undefined)[], viewport: PageSize, { fit, zoom, pixelRatio }: FitOptions): FittedSpread {
  const known = sizes.map((size) => size ?? TYPICAL)
  const ratios = known.map((size) => size.width / size.height)
  const byWidth = viewport.width / sum(ratios)
  const heights: Record<FitMode, number> = {
    screen: Math.min(viewport.height, byWidth),
    width: byWidth,
    height: viewport.height,
    original: Math.max(...known.map((size) => size.height)) / pixelRatio
  }
  const height = snap(heights[fit] * zoom, pixelRatio)
  const pages = ratios.map((ratio) => ({ width: snap(heights[fit] * zoom * ratio, pixelRatio), height }))
  return { width: sum(pages.map((page) => page.width)), height, pages }
}

// ─── One long strip ─────────────────────────────────────────────────────────

export interface StripOptions {
  viewport: PageSize
  maxWidth: number
  zoom: number
  gap: number
  /** Lets drawings that cover two pages use more of the window than a single page does. */
  widenSpreads: boolean
  pixelRatio: number
}

export interface StripLayout {
  tops: number[]
  widths: number[]
  heights: number[]
  /** Width of the widest page and height of everything together. */
  width: number
  height: number
}

export function layoutStrip(sizes: readonly (PageSize | null | undefined)[], options: StripOptions): StripLayout {
  const { viewport, maxWidth, zoom, gap, widenSpreads, pixelRatio } = options
  const width = Math.min(viewport.width, maxWidth) * zoom
  const spreadWidth = widenSpreads ? Math.max(width, Math.min(viewport.width, maxWidth * 1.7) * zoom) : width
  const usual = usualRatio(sizes)
  const layout: StripLayout = { tops: [], widths: [], heights: [], width: 0, height: 0 }
  let top = 0
  for (const [index, size] of sizes.entries()) {
    const ratio = size ? size.width / size.height : usual
    const pageWidth = snap(ratio > 1.05 ? spreadWidth : width, pixelRatio)
    const height = snap(pageWidth / ratio, pixelRatio)
    if (index > 0) top += gap
    layout.tops.push(top)
    layout.widths.push(pageWidth)
    layout.heights.push(height)
    layout.width = Math.max(layout.width, pageWidth)
    top += height
  }
  layout.height = top
  return layout
}

/** Pages that haven't loaded are expected to look like the ones that have. */
function usualRatio(sizes: readonly (PageSize | null | undefined)[]): number {
  const ratios = sizes.flatMap((size) => (size ? size.width / size.height : [])).sort((a, b) => a - b)
  return ratios[Math.floor(ratios.length / 2)] ?? TYPICAL.width / TYPICAL.height
}

/** A page, and the fraction of it that lies above some line. */
export interface Place {
  page: number
  offset: number
}

export function placeAt({ tops, heights }: StripLayout, y: number): Place {
  let [low, high] = [0, tops.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (tops[middle]! <= y) low = middle
    else high = middle - 1
  }
  const offset = (y - (tops[low] ?? 0)) / (heights[low] ?? 1)
  return { page: Math.max(0, low), offset: Math.min(1, Math.max(0, offset)) }
}

/** Pages someone can read right now: the one in the middle, and any other whose centre is in view. */
export function pagesInView(layout: StripLayout, top: number, height: number): number[] {
  const [first, middle, last] = [placeAt(layout, top), placeAt(layout, top + height / 2), placeAt(layout, top + height)]
  const from = Math.min(middle.page, first.offset <= 0.5 ? first.page : first.page + 1)
  const to = Math.max(middle.page, last.offset >= 0.5 ? last.page : last.page - 1)
  return Array.from({ length: to - from + 1 }, (_, step) => from + step)
}

export function positionOf({ tops, heights }: StripLayout, { page, offset }: Place): number {
  const index = Math.min(Math.max(0, page), tops.length - 1)
  return index < 0 ? 0 : tops[index]! + heights[index]! * offset
}
