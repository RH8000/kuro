/** Works out which pages are shown together in the paged reading modes. */

import type { PageLayout, WidePageMode } from './settings'

export interface PageSize {
  width: number
  height: number
}

export interface Slot {
  page: number
  /** Which half to show when a wide page has been split in two. */
  part: 'whole' | 'left' | 'right'
}

/** One screen of the reader. Slots are listed in reading order. */
export interface Spread {
  slots: Slot[]
}

export interface SpreadOptions {
  layout: Exclude<PageLayout, 'auto'>
  coverAlone: boolean
  widePages: WidePageMode
  rightToLeft: boolean
}

export const isWide = (size: PageSize | null | undefined): boolean => !!size && size.width > size.height * 1.05

export function buildSpreads(sizes: readonly (PageSize | null | undefined)[], options: SpreadOptions): Spread[] {
  const spreads: Spread[] = []
  const whole = (page: number): Slot => ({ page, part: 'whole' })
  let page = 0
  while (page < sizes.length) {
    const wide = isWide(sizes[page])
    if (wide && options.widePages === 'split') {
      const order = options.rightToLeft ? (['right', 'left'] as const) : (['left', 'right'] as const)
      const halves = order.map((part): Slot => ({ page, part }))
      if (options.layout === 'double') spreads.push({ slots: halves })
      else for (const half of halves) spreads.push({ slots: [half] })
      page += 1
      continue
    }
    const partner = page + 1
    const pairable =
      options.layout === 'double' &&
      partner < sizes.length &&
      !(page === 0 && options.coverAlone) &&
      (options.widePages === 'fit' || (!wide && !isWide(sizes[partner])))
    spreads.push({ slots: pairable ? [whole(page), whole(partner)] : [whole(page)] })
    page += pairable ? 2 : 1
  }
  return spreads
}

/** Finds the first screen that contains a page. */
export function spreadIndexOf(spreads: readonly Spread[], page: number): number {
  const index = spreads.findIndex((spread) => spread.slots.some((slot) => slot.page === page))
  return index < 0 ? 0 : index
}

/** Resolves "auto" using the shape of the reading area. */
export function resolveLayout(layout: PageLayout, viewport: PageSize): 'single' | 'double' {
  if (layout !== 'auto') return layout
  return viewport.width > viewport.height * 1.15 ? 'double' : 'single'
}
