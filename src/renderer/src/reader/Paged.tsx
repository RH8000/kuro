import { AnimatePresence, motion, type Variants } from 'motion/react'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { fitSpread, slotSize, type FittedSpread } from '@shared/page-layout'
import { buildSpreads, resolveLayout, type PageSize, type Slot, type Spread } from '@shared/spreads'
import { cn } from '@/lib/cn'
import { PageImage } from './PageImage'
import { closingArt, useGlide, usePreload, type Point, type StageProps } from './stage'

/** A page and, when it was split, which half of it. */
interface At {
  page: number
  half: 0 | 1
}

/** Which corner of a large page to begin at, or how much of it was already above the window. */
interface Corner {
  x: 'start' | 'end'
  y: 'start' | 'end' | number
}

function spreadOf(spreads: readonly Spread[], { page, half }: At): number {
  const shows = (index: number) => spreads[index]?.slots.some((slot) => slot.page === page) ?? false
  const first = spreads.findIndex((_spread, index) => shows(index))
  if (first < 0) return 0
  return half && shows(first + 1) ? first + 1 : first
}

const isSplit = ({ slots }: Spread): boolean => slots.length === 1 && slots[0]!.part !== 'whole'

/** The new page settles in on top of the old one, which only leaves once it is covered. */
const TURN: Variants = {
  enter: ([x, y]: [number, number]) => ({ opacity: 0, x, y }),
  here: { opacity: 1, x: 0, y: 0 },
  leave: { opacity: 0, transition: { duration: 0.2, ease: [0.8, 0, 0.9, 0.4] } }
}

const TRAVEL = 34
/** What the variants are told: where the new page comes from, and how long the change may take. */
const AT_ONCE = { duration: 0 }

/** One screen at a time: single pages, or two side by side like an open book. */
export function Paged({ ref, urls, sizes, options, viewport, pixelRatio, begin, smooth, preload, filter, endScreen, animation, seamless, onReport, onArt, onTurned, onEdge, onSize, onFailed, onRetry }: StageProps) {
  const { mode, layout, coverAlone, widePages, fit, zoom } = options
  const rightToLeft = mode === 'rtl'
  const count = urls.length

  const spreads = useMemo(
    () => buildSpreads(sizes, { layout: mode === 'vertical' ? 'single' : resolveLayout(layout, viewport), coverAlone, widePages, rightToLeft }),
    [sizes, mode, layout, viewport, coverAlone, widePages, rightToLeft]
  )
  /** Null is the closing screen. */
  const [at, setAt] = useState<At | null>(() => {
    const { page, offset, fromEnd } = begin()
    return fromEnd ? { page: count - 1, half: 1 } : { page, half: offset >= 0.5 ? 1 : 0 }
  })
  const [corner, setCorner] = useState<Corner>(() => {
    const { offset, fromEnd } = begin()
    return fromEnd ? { x: 'end', y: 'end' } : { x: 'start', y: offset }
  })
  const [shift, setShift] = useState<[number, number]>([0, 0])

  const index = at ? spreadOf(spreads, at) : spreads.length
  const spread = spreads[index] ?? null
  const first = spread?.slots[0]
  const key = first ? `${first.page}:${first.part}` : 'end'

  const fitted = useMemo(
    () => spread && fitSpread(spread.slots.map((slot) => slotSize(sizes[slot.page], slot.part)), viewport, { fit, zoom, pixelRatio }),
    [spread, sizes, viewport, fit, zoom, pixelRatio]
  )

  const panels = useRef(new Map<string, HTMLDivElement>())
  const held = useRef<Point | null>(null)
  const box = useCallback(() => panels.current.get(key) ?? null, [key])
  const glide = useGlide(box, smooth)

  const nearby = useMemo(() => {
    if (!spread) return [count - 1]
    const pages = spread.slots.map((slot) => slot.page)
    const last = Math.max(...pages)
    // What comes next matters most, then the way back.
    const near = [...pages, ...Array.from({ length: preload }, (_, step) => last + 1 + step), Math.min(...pages) - 1]
    return near.filter((page) => page >= 0 && page < count)
  }, [spread, count, preload])
  usePreload(urls, nearby, onSize)

  useLayoutEffect(() => {
    onArt(fitted ? { width: Math.min(fitted.width, viewport.width), height: Math.min(fitted.height, viewport.height) } : closingArt(viewport))
  }, [fitted, viewport, onArt])

  const report = useCallback(() => {
    if (!spread || !fitted) {
      onReport({ place: { page: count - 1, offset: 0 }, from: count - 1, to: count - 1, visible: [], complete: true, ended: true })
      return
    }
    const element = box()
    const pages = spread.slots.map((slot) => slot.page)
    const top = element?.scrollTop ?? 0
    const second = isSplit(spread) && spreads[index - 1]?.slots[0]!.page === pages[0]
    onReport({
      place: { page: Math.min(...pages), offset: isSplit(spread) ? (second ? 0.5 : 0) : Math.min(1, top / fitted.height) },
      from: Math.min(...pages),
      to: Math.max(...pages),
      visible: pages,
      complete: index === spreads.length - 1 && top + viewport.height >= fitted.height - 12,
      ended: false
    })
  }, [spread, fitted, spreads, index, count, viewport.height, onReport, box])
  useEffect(report, [report])

  const show = (next: number, direction: 1 | -1 | 0) => {
    const target = spreads[next]
    const slot = target?.slots[0]
    setAt(slot ? { page: slot.page, half: isSplit(target!) && spreads[next - 1]?.slots[0]!.page === slot.page ? 1 : 0 } : null)
    setCorner(direction < 0 ? { x: 'end', y: 'end' } : { x: 'start', y: 'start' })
    const travel = animation === 'slide' ? direction * TRAVEL : 0
    setShift(mode === 'vertical' ? [0, travel] : [rightToLeft ? -travel : travel, 0])
    if (next !== index) onTurned()
  }

  const turn = (direction: 1 | -1) => {
    const next = index + direction
    if (next < 0 || next > spreads.length || (seamless && next === spreads.length)) onEdge(direction)
    else show(next, direction)
  }

  /** How much of a tall page is left in that direction. */
  const room = (direction: 1 | -1): number => {
    const element = box()
    if (!element) return 0
    return direction > 0 ? element.scrollHeight - element.clientHeight - element.scrollTop : element.scrollTop
  }

  useImperativeHandle(ref, () => ({
    turn,
    step: (direction) => {
      const element = box()
      const left = room(direction)
      if (element && left > 4) element.scrollBy({ top: direction * Math.min(left, element.clientHeight * 0.86), behavior: smooth ? 'smooth' : 'auto' })
      else turn(direction)
    },
    goTo: (page) => show(page >= count ? spreads.length : spreadOf(spreads, { page: Math.max(0, page), half: 0 }), 0),
    scroll: (direction, repeated) => {
      if (room(direction) > 1) glide.start(direction)
      // A page that fits has nowhere to scroll, and holding the key at the end of one should not race on.
      else if (!repeated) turn(direction)
    },
    stopScrolling: glide.stop,
    canScroll: (direction) => room(direction) > 1,
    hold: (point) => {
      if (box()) held.current = point
    },
    pan: (dx, dy) => {
      const element = box()
      if (!element) return false
      const movable = element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
      element.scrollLeft -= dx
      element.scrollTop -= dy
      return movable
    }
  }))

  return (
    <AnimatePresence initial={false} custom={shift}>
      <motion.div key={key} custom={shift} variants={TURN} initial="enter" animate="here" exit={animation === 'none' ? { opacity: 0, transition: AT_ONCE } : 'leave'} transition={animation === 'none' ? AT_ONCE : { duration: 0.15, ease: 'easeOut' }} className="absolute inset-0">
        {spread && fitted ? (
          <Panel
            panels={panels}
            name={key}
            fitted={fitted}
            viewport={viewport}
            // Half a page is remembered as half of its height, which says nothing about scrolling.
            corner={isSplit(spread) && typeof corner.y === 'number' ? { ...corner, y: 'start' } : corner}
            rightToLeft={rightToLeft}
            heldRef={held}
            onScrolled={report}
          >
            {spread.slots.map((slot, position) => (
              <Page key={`${slot.part}:${urls[slot.page]}`} slot={slot} url={urls[slot.page]!} size={fitted.pages[position]!} filter={filter} onSize={onSize} onFailed={onFailed} onRetry={onRetry} />
            ))}
          </Panel>
        ) : (
          endScreen
        )}
      </motion.div>
    </AnimatePresence>
  )
}

interface PageProps extends Pick<StageProps, 'filter' | 'onSize' | 'onFailed' | 'onRetry'> {
  slot: Slot
  url: string
  size: PageSize
}

const Page = ({ slot, size, ...props }: PageProps) => <PageImage {...props} index={slot.page} part={slot.part} width={size.width} height={size.height} sync />

interface PanelProps {
  panels: RefObject<Map<string, HTMLDivElement>>
  name: string
  fitted: FittedSpread
  viewport: PageSize
  corner: Corner
  rightToLeft: boolean
  /** A point that has to stay where it is when the pages change size next. */
  heldRef: RefObject<Point | null>
  onScrolled: () => void
  children: ReactNode
}

/** Holds one screen and scrolls when the pages are larger than the window. */
function Panel({ panels, name, fitted, viewport, corner, rightToLeft, heldRef, onScrolled, children }: PanelProps) {
  const box = useRef<HTMLDivElement>(null)
  const begin = useRef(corner)
  const scroll = useRef({ left: 0, top: 0, touched: false })
  const before = useRef({ fitted, viewport })

  useLayoutEffect(() => {
    const [map, element] = [panels.current, box.current!]
    map.set(name, element)
    return () => {
      if (map.get(name) === element) map.delete(name)
    }
  }, [panels, name])

  useLayoutEffect(() => {
    const element = box.current!
    const last = before.current
    before.current = { fitted, viewport }
    const at = scroll.current
    if (!at.touched && !heldRef.current) {
      const { x, y } = begin.current
      element.scrollLeft = (x === 'start') === rightToLeft ? element.scrollWidth : 0
      element.scrollTop = y === 'end' ? element.scrollHeight : y === 'start' ? 0 : y * fitted.height
    } else {
      // The pages changed size. Whatever was under the pointer, or in the middle, stays where it is.
      const point = heldRef.current ?? { x: last.viewport.width / 2, y: last.viewport.height / 2 }
      const follow = (from: number, spot: number, view: [number, number], size: [number, number]) => {
        const share = (from + spot - Math.max(0, (view[0] - size[0]) / 2)) / size[0]
        return share * size[1] + Math.max(0, (view[1] - size[1]) / 2) - spot
      }
      element.scrollLeft = follow(at.left, point.x, [last.viewport.width, viewport.width], [last.fitted.width, fitted.width])
      element.scrollTop = follow(at.top, point.y, [last.viewport.height, viewport.height], [last.fitted.height, fitted.height])
    }
    heldRef.current = null
    at.left = element.scrollLeft
    at.top = element.scrollTop
  }, [fitted, viewport, rightToLeft, heldRef])

  return (
    <div
      ref={box}
      onScroll={(event) => {
        const { scrollLeft, scrollTop } = event.currentTarget
        const at = scroll.current
        if (Math.abs(scrollLeft - at.left) < 1 && Math.abs(scrollTop - at.top) < 1) return
        scroll.current = { left: scrollLeft, top: scrollTop, touched: true }
        onScrolled()
      }}
      className="size-full overflow-auto no-scrollbar"
    >
      <div
        className={cn('flex items-center justify-center', rightToLeft && 'flex-row-reverse')}
        style={{ width: Math.max(viewport.width, fitted.width), height: Math.max(viewport.height, fitted.height) }}
      >
        {children}
      </div>
    </div>
  )
}
