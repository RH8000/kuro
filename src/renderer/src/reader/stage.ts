/** What the two ways of showing a chapter have in common: turning pages, and one long strip. */

import { useCallback, useEffect, useMemo, useRef, type ReactNode, type Ref } from 'react'
import type { Place } from '@shared/page-layout'
import type { ReaderSettings, TurnAnimation } from '@shared/settings'
import type { PageSize } from '@shared/spreads'

export interface Point {
  x: number
  y: number
}

/** Where a chapter opens. */
export interface Beginning extends Place {
  /** With the end of the last page instead, for someone coming back from the next chapter. */
  fromEnd: boolean
}

/** What is on screen, reported whenever it changes. */
export interface PlaceReport {
  /** Where to come back to. */
  place: Place
  /** First and last page, as shown to the person. */
  from: number
  to: number
  /** Everything that can be read right now, which in a strip can be several short pages. */
  visible: number[]
  /** The last page has been seen right to its end. */
  complete: boolean
  /** The closing screen is showing. */
  ended: boolean
}

export interface StageHandle {
  /** One screenful: moves along a tall page first, then turns. */
  step: (direction: 1 | -1) => void
  /** Straight to the next or previous page, however much of this one is left. */
  turn: (direction: 1 | -1) => void
  /** The number after the last page is the closing screen. */
  goTo: (page: number) => void
  /** Moves a little, or steadily while a key is held. */
  scroll: (direction: 1 | -1, repeated: boolean) => void
  stopScrolling: () => void
  /** Is there more of this page in that direction? */
  canScroll: (direction: 1 | -1) => boolean
  /** Whatever is at this point stays there through the next change of size. */
  hold: (point: Point) => void
  /** Drags the page along with the pointer. Returns false when it already fits. */
  pan: (dx: number, dy: number) => boolean
}

export interface StageProps {
  ref: Ref<StageHandle>
  urls: readonly string[]
  sizes: readonly (PageSize | null)[]
  options: ReaderSettings
  animation: TurnAnimation
  /** Goes straight on to the next chapter, without a closing screen in between. */
  seamless: boolean
  viewport: PageSize
  pixelRatio: number
  /** Asked once, when the pages are laid out for the first time. */
  begin: () => Beginning
  smooth: boolean
  /** How many pages to fetch before they are needed. */
  preload: number
  filter: string | undefined
  endScreen: ReactNode
  onReport: (report: PlaceReport) => void
  /** How much of the window the page takes up, which is always around its middle. */
  onArt: (size: PageSize) => void
  /** A different page is showing, because someone turned to it. */
  onTurned: () => void
  /** Someone tried to go past the beginning or the closing screen. */
  onEdge: (direction: 1 | -1) => void
  onSize: (index: number, size: PageSize) => void
  onFailed: (index: number) => void
  onRetry: (index: number) => void
}

/** What the closing screen needs to be clear of: its panel, not the empty space around it. */
export const closingArt = ({ width, height }: PageSize): PageSize => ({ width: Math.min(width, 496), height: Math.max(1, height - 144) })

/** Fetches pictures before they are shown, and keeps them in memory while they are near. */
export function usePreload(urls: readonly string[], indexes: readonly number[], onSize: StageProps['onSize']): void {
  const held = useRef(new Map<string, HTMLImageElement>())
  const report = useRef(onSize)
  useEffect(() => {
    report.current = onSize
  })
  const wanted = indexes.join()
  useEffect(() => {
    const keep = new Set<string>()
    for (const index of wanted ? wanted.split(',').map(Number) : []) {
      const url = urls[index]
      if (!url) continue
      keep.add(url)
      if (held.current.has(url)) continue
      const image = new Image()
      image.decoding = 'async'
      image.addEventListener('load', () => report.current(index, { width: image.naturalWidth, height: image.naturalHeight }))
      image.src = url
      held.current.set(url, image)
    }
    for (const [url, image] of held.current) {
      if (keep.has(url)) continue
      // Gives up on pages nobody is waiting for any more.
      if (!image.complete) image.src = ''
      held.current.delete(url)
    }
  }, [urls, wanted])
  useEffect(() => {
    const images = held.current
    return () => images.clear()
  }, [])
}

/** Screen heights per second while an arrow key is held. */
const GLIDE_SPEED = 1.5

/** Steady movement while a key is held, easing in and out instead of jumping with each key repeat. */
export function useGlide(element: () => HTMLElement | null, smooth: boolean) {
  const state = useRef({ direction: 0, speed: 0, frame: 0, time: 0, top: 0 })
  const target = useRef(element)
  useEffect(() => {
    target.current = element
  })

  const stop = useCallback(() => {
    state.current.direction = 0
  }, [])

  const start = useCallback(
    (direction: 1 | -1) => {
      const box = target.current()
      if (!box) return
      if (!smooth) {
        box.scrollTop += direction * box.clientHeight * 0.12
        return
      }
      const glide = state.current
      glide.direction = direction
      if (glide.frame) return
      glide.time = performance.now()
      glide.top = box.scrollTop
      const move = (now: number) => {
        const current = target.current()
        const seconds = Math.min(0.04, (now - glide.time) / 1000)
        glide.time = now
        if (!current) {
          glide.frame = 0
          return
        }
        glide.speed += (glide.direction * current.clientHeight * GLIDE_SPEED - glide.speed) * Math.min(1, seconds * 11)
        if (glide.direction === 0 && Math.abs(glide.speed) < 14) {
          glide.speed = 0
          glide.frame = 0
          return
        }
        // Something else moved the page, such as the wheel or a picture above that arrived.
        if (Math.abs(current.scrollTop - glide.top) > 2) glide.top = current.scrollTop
        glide.top = Math.min(current.scrollHeight - current.clientHeight, Math.max(0, glide.top + glide.speed * seconds))
        current.scrollTop = glide.top
        glide.frame = requestAnimationFrame(move)
      }
      glide.frame = requestAnimationFrame(move)
    },
    [smooth]
  )

  useEffect(() => {
    const glide = state.current
    window.addEventListener('keyup', stop)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('keyup', stop)
      window.removeEventListener('blur', stop)
      cancelAnimationFrame(glide.frame)
      glide.frame = 0
    }
  }, [stop])

  return useMemo(() => ({ start, stop }), [start, stop])
}
