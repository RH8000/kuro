import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layoutStrip, pagesInView, placeAt, positionOf, type Place } from '@shared/page-layout'
import { PageImage } from './PageImage'
import { closingArt, useGlide, type Point, type StageProps } from './stage'

/** Pages kept ready behind the window, for scrolling back a little. */
const BEHIND = 2
/** What follows the last page when the next chapter opens by itself: just enough to have meant it. */
const SEAM = 0.35

/** A place and how far below the top of the window it is. It stays there when sizes change. */
interface Anchor {
  place: Place
  line: number
}

/** The whole chapter underneath each other, with or without gaps. */
export function Strip({ ref, urls, sizes, options, viewport, pixelRatio, begin, smooth, preload, filter, endScreen, seamless, onReport, onArt, onEdge, onSize, onFailed, onRetry }: StageProps) {
  const { mode, maxWidth, zoom, pageGap } = options
  const continuous = mode === 'continuous'
  const count = urls.length
  const layout = useMemo(
    () => layoutStrip(sizes, { viewport, maxWidth, zoom, gap: continuous ? pageGap : 0, widenSpreads: continuous, pixelRatio }),
    [sizes, viewport, maxWidth, zoom, continuous, pageGap, pixelRatio]
  )

  const ending = viewport.height * (seamless ? SEAM : 1)

  const box = useRef<HTMLDivElement>(null)
  const [beginning] = useState((): Anchor => {
    const { page, offset, fromEnd } = begin()
    return fromEnd ? { place: { page: count - 1, offset: 1 }, line: viewport.height } : { place: { page, offset }, line: 0 }
  })
  const anchor = useRef(beginning)
  const across = useRef<{ share: number; line: number } | null>(null)
  /** Where a smooth movement is heading, so pressing again adds to it. */
  const heading = useRef<{ top: number; until: number } | null>(null)
  const glide = useGlide(
    useCallback(() => box.current, []),
    smooth
  )

  const rangeAt = useCallback(
    (top: number): [number, number] => {
      const [from, to] = [placeAt(layout, top).page, placeAt(layout, top + viewport.height).page]
      return [Math.max(0, from - Math.min(preload, BEHIND)), Math.min(count - 1, to + preload)]
    },
    [layout, viewport.height, count, preload]
  )
  const [range, setRange] = useState<[number, number]>(() => rangeAt(Math.max(0, positionOf(layout, beginning.place) - beginning.line)))

  const follow = useCallback(() => {
    const element = box.current
    if (!element) return
    const { scrollTop: top, clientHeight: view } = element
    const next = rangeAt(top)
    setRange((current) => (current[0] === next[0] && current[1] === next[1] ? current : next))
    const complete = top + view >= layout.height - 4
    const middle = placeAt(layout, top + view / 2).page
    // A short last page can still be in view long after the closing screen has begun to appear.
    const ended = seamless ? top + view >= layout.height + ending - 2 : top + view * 0.12 >= layout.height
    onArt(ended && !seamless ? closingArt(viewport) : { width: Math.min(viewport.width, layout.width), height: viewport.height })
    onReport({
      place: placeAt(layout, top),
      from: middle,
      to: complete ? count - 1 : middle,
      visible: ended ? [] : pagesInView(layout, top, view),
      complete,
      ended
    })
  }, [layout, viewport, ending, seamless, rangeAt, count, onReport, onArt])

  // Runs whenever the strip is laid out again: a picture arrived, the window was resized, or the zoom changed.
  useLayoutEffect(() => {
    const element = box.current!
    const { place, line } = anchor.current
    const top = Math.max(0, positionOf(layout, place) - line)
    if (Math.abs(element.scrollTop - top) > 0.6) element.scrollTop = top
    const width = Math.max(viewport.width, layout.width)
    const sideways = across.current ?? { share: 0.5, line: viewport.width / 2 }
    if (width > viewport.width) element.scrollLeft = sideways.share * width - sideways.line
    across.current = null
    anchor.current = { place: placeAt(layout, element.scrollTop), line: 0 }
    follow()
  }, [layout, viewport, follow])

  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const onScroll = () => {
    const element = box.current!
    anchor.current = { place: placeAt(layout, element.scrollTop), line: 0 }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      follow()
    })
  }

  const moveTo = (top: number) => {
    const element = box.current!
    const target = Math.min(element.scrollHeight - element.clientHeight, Math.max(0, top))
    heading.current = { top: target, until: performance.now() + 400 }
    element.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' })
  }
  /** From where a movement that is still running will end, or from where the page is now. */
  const position = () => {
    const going = heading.current
    return going && performance.now() < going.until ? going.top : box.current!.scrollTop
  }

  const room = (direction: 1 | -1): number => {
    const { scrollHeight, clientHeight, scrollTop } = box.current!
    return direction > 0 ? scrollHeight - clientHeight - scrollTop : scrollTop
  }

  useImperativeHandle(ref, () => ({
    step: (direction) => {
      const element = box.current!
      const from = position()
      const end = element.scrollHeight - element.clientHeight
      if (direction < 0 ? from <= 1 : from >= end - 1) onEdge(direction)
      // The closing screen is worth stopping at, even if that makes the last step a short one.
      else if (direction > 0 && from < layout.height - 1 && from + viewport.height * 0.86 > layout.height - viewport.height * 0.35) {
        const rest = layout.height - viewport.height
        moveTo(from < rest - 4 ? rest : end)
      } else moveTo(from + direction * viewport.height * 0.86)
    },
    turn: (direction) => {
      const from = position()
      const { page, offset } = placeAt(layout, from + 2)
      if (direction > 0) moveTo(page + 1 < count ? layout.tops[page + 1]! : layout.height)
      else if (from <= 1) onEdge(-1)
      // Goes to the top of this page first, unless that is where it already is.
      else moveTo(layout.tops[offset * layout.heights[page]! > 24 || from >= layout.height ? page : Math.max(0, page - 1)]!)
    },
    goTo: (page) => {
      heading.current = null
      // Jumping to one of the last pages should not reveal the closing screen below them.
      box.current!.scrollTop = page >= count ? layout.height : Math.min(layout.tops[Math.max(0, page)]!, Math.max(0, layout.height - viewport.height))
    },
    scroll: (direction) => {
      if (room(direction) > 1) glide.start(direction)
    },
    stopScrolling: glide.stop,
    canScroll: (direction) => room(direction) > 1,
    hold: ({ x, y }: Point) => {
      const element = box.current!
      anchor.current = { place: placeAt(layout, element.scrollTop + y), line: y }
      across.current = { share: (element.scrollLeft + x) / Math.max(viewport.width, layout.width), line: x }
    },
    pan: (dx, dy) => {
      const element = box.current!
      heading.current = null
      element.scrollLeft -= dx
      element.scrollTop -= dy
      return true
    }
  }))

  const width = Math.max(viewport.width, layout.width)
  const mounted = Array.from({ length: Math.max(0, range[1] - range[0] + 1) }, (_, step) => range[0] + step).filter((index) => index < count)
  return (
    <div ref={box} onScroll={onScroll} className="absolute inset-0 overflow-auto [overflow-anchor:none] no-scrollbar">
      <div style={{ width }}>
        <div className="relative" style={{ height: layout.height }}>
          {mounted.map((index) => (
            <div key={index} className="absolute" style={{ top: layout.tops[index], left: (width - layout.widths[index]!) / 2 }}>
              <PageImage
                key={urls[index]}
                url={urls[index]!}
                index={index}
                width={layout.widths[index]!}
                height={layout.heights[index]!}
                filter={filter}
                onSize={onSize}
                onFailed={onFailed}
                onRetry={onRetry}
              />
            </div>
          ))}
        </div>
        <div className="sticky left-0" style={{ width: viewport.width, height: ending }}>
          {endScreen}
        </div>
      </div>
    </div>
  )
}
