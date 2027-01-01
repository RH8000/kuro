/** Measures how much room the controls take up, so that the page can keep out of their way. */

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
import type { Insets, Placement } from '@shared/reader-frame'
import { NO_INSETS } from '@shared/reader-frame'
import type { PageSize } from '@shared/spreads'
import { isTouch } from '@/lib/platform'

export interface HudSize {
  /** What the controls need at the edges where they are. */
  insets: Insets
  /** The window's own buttons in the upper right corner. A website has none. */
  captions: PageSize
}

const rail = () => `${isTouch() ? 66 : 58}px`

/** An element nobody sees, which has the sizes only the browser can work out. */
export const PROBE: CSSProperties = {
  position: 'absolute',
  visibility: 'hidden',
  pointerEvents: 'none',
  boxSizing: 'content-box',
  height: 0,
  width: 'max(0px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)))',
  paddingTop: 'var(--k-topbar)',
  paddingBottom: 'var(--k-hudbar)',
  paddingLeft: `calc(${rail()} + env(safe-area-inset-left, 0px))`,
  paddingRight: `calc(${rail()} + env(safe-area-inset-right, 0px))`
}

export function useHudSize(probe: RefObject<HTMLElement | null>, placement: Placement, window: PageSize | null): HudSize {
  const [size, setSize] = useState<HudSize>({ insets: NO_INSETS, captions: { width: 0, height: 0 } })
  useLayoutEffect(() => {
    if (!probe.current) return
    const style = getComputedStyle(probe.current)
    const [top, right, bottom, left, width] = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft, style.width].map(Number.parseFloat) as [number, number, number, number, number]
    setSize({
      insets: placement === 'sides' ? { top: 0, right, bottom: 0, left } : { top, right: 0, bottom, left: 0 },
      captions: { width, height: top }
    })
  }, [probe, placement, window])
  return size
}
