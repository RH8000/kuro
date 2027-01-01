/** Turns raw mouse, wheel and touch input into what the reader understands, and decides when its controls show. */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { placementFor } from '@shared/reader-frame'
import type { PageSize } from '@shared/spreads'
import { FLOATING } from '@/lib/shortcuts'
import type { Point } from './stage'

/** Clicking these does what they say instead of turning the page. */
const INTERACTIVE = 'button, a, input, [role=slider], [data-panel]'

/** Movement before a press becomes a drag. */
const DRAG_START = 6
/** Wheel events closer together than this belong to one movement of the hand. */
const SAME_GESTURE = 60

export interface GestureHandlers {
  onTap: (point: Point, size: PageSize) => void
  /** Moves the page with the pointer. Returns false when there is nothing to move. */
  onPan: (dx: number, dy: number) => boolean
  /** A finger swept across a page that already fits. */
  onSwipe: (dx: number, dy: number) => void
  onZoom: (factor: number, point: Point) => void
  /** Two fingers moved apart or together. */
  onPinch: (factor: number, point: Point) => void
  /** The browser itself is scrolling the page. */
  onScroll: () => void
  /** Turns pages with the wheel. Left out when the wheel should only scroll. */
  onWheel?: (direction: 1 | -1) => void
  /** Can the page still scroll that way? */
  canScroll: (direction: 1 | -1) => boolean
}

export function useGestures(area: RefObject<HTMLElement | null>, handlers: GestureHandlers): void {
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })

  useEffect(() => {
    const element = area.current
    if (!element) return
    const pointAt = (event: MouseEvent): Point => {
      const box = element.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }

    let press: { id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean; panned: boolean; time: number } | null = null
    // The click that brings the window to the front should not turn the page as well.
    let focusedAt = -Infinity
    const onFocus = () => {
      focusedAt = performance.now()
    }

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || performance.now() - focusedAt < 120) return
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return
      // While a panel is open, a click only closes it.
      if (document.querySelector(FLOATING)) return
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, panned: false, time: event.timeStamp }
    }
    const onMove = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return
      if (!press.moved) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START) return
        press.moved = true
        element.setPointerCapture(event.pointerId)
        element.dataset.dragging = ''
      }
      if (latest.current.onPan(event.clientX - press.lastX, event.clientY - press.lastY)) press.panned = true
      press.lastX = event.clientX
      press.lastY = event.clientY
    }
    const onUp = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return
      const { moved, panned, x, y, time } = press
      press = null
      delete element.dataset.dragging
      if (event.type === 'pointercancel') {
        if (event.pointerType === 'touch') latest.current.onScroll()
        return
      }
      if (!moved) {
        if (event.timeStamp - time < 700) latest.current.onTap(pointAt(event), { width: element.clientWidth, height: element.clientHeight })
      } else if (!panned && event.pointerType !== 'mouse') latest.current.onSwipe(event.clientX - x, event.clientY - y)
    }

    const wheel = { last: 0, sum: 0, spent: false, scrolledAt: -Infinity }
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault()
        latest.current.onZoom(Math.exp(-event.deltaY * 0.0015), pointAt(event))
        return
      }
      const { onWheel: turn, canScroll } = latest.current
      if (!turn) {
        latest.current.onScroll()
        return
      }
      const delta = event.deltaY || event.deltaX
      const direction = delta > 0 ? 1 : -1
      const now = event.timeStamp
      if (now - wheel.last > SAME_GESTURE) {
        wheel.sum = 0
        wheel.spent = false
      }
      wheel.last = now
      const own = event.target instanceof Element ? event.target.closest('[data-scrolls]') : null
      const room = own ? (direction > 0 ? own.scrollHeight - own.clientHeight - own.scrollTop : own.scrollTop) : 0
      if (room > 1 || canScroll(direction)) {
        wheel.scrolledAt = now
        return
      }
      event.preventDefault()
      // Reaching the end of a tall page is a place to stop, not a reason to rush on.
      if (now - wheel.scrolledAt < 220) {
        wheel.scrolledAt = now
        return
      }
      wheel.sum += delta
      // A touchpad sends dozens of events for one movement, which should turn one page.
      if (wheel.spent || Math.abs(wheel.sum) < 36) return
      wheel.spent = true
      turn(direction)
    }

    let pinch = 0
    const onTouch = (event: TouchEvent) => {
      const [first, second] = event.touches
      if (!first || !second || event.touches.length > 2) {
        pinch = 0
        return
      }
      // Two fingers never turn a page, whatever they do next.
      press = null
      delete element.dataset.dragging
      if (!event.cancelable) return
      event.preventDefault()
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)
      const box = element.getBoundingClientRect()
      if (pinch > 0) latest.current.onPinch(distance / pinch, { x: (first.clientX + second.clientX) / 2 - box.left, y: (first.clientY + second.clientY) / 2 - box.top })
      pinch = distance
    }
    const TOUCHES = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const

    window.addEventListener('focus', onFocus)
    element.addEventListener('pointerdown', onDown)
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerup', onUp)
    element.addEventListener('pointercancel', onUp)
    element.addEventListener('wheel', onWheel, { passive: false })
    for (const type of TOUCHES) element.addEventListener(type, onTouch, { passive: false })
    return () => {
      window.removeEventListener('focus', onFocus)
      element.removeEventListener('pointerdown', onDown)
      element.removeEventListener('pointermove', onMove)
      element.removeEventListener('pointerup', onUp)
      element.removeEventListener('pointercancel', onUp)
      element.removeEventListener('wheel', onWheel)
      for (const type of TOUCHES) element.removeEventListener(type, onTouch)
    }
  }, [area])
}

export interface Controls {
  visible: boolean
  /** True once the pointer has rested for as long as the controls take to hide. */
  resting: boolean
  show: () => void
  toggle: () => void
  /** Keeps the controls up while something needs them, such as an open menu. */
  hold: (reason: string, active: boolean) => void
  onPointerMove: (point: Point, window: PageSize) => void
  /** Reading goes on, so they can go unless something needs them. */
  settle: () => void
}

/** How near an edge with controls the pointer has to come for them to appear, and how near any other. */
const NEAR = 76
const EDGE = 26

/** With `quiet`, they wait until somebody asks for them. */
export function useControls(autoHide: boolean, delay: number, quiet: boolean): Controls {
  const [visible, setVisible] = useState(!quiet || !autoHide)
  const [resting, setResting] = useState(false)
  const timers = useRef<{ hide?: ReturnType<typeof setTimeout>; rest?: ReturnType<typeof setTimeout> }>({})
  const holds = useRef(new Set<string>())

  const arm = useCallback(() => {
    clearTimeout(timers.current.hide)
    if (!autoHide || holds.current.size > 0) return
    timers.current.hide = setTimeout(() => setVisible(false), delay)
  }, [autoHide, delay])

  const show = useCallback(() => {
    setVisible(true)
    arm()
  }, [arm])

  const hold = useCallback(
    (reason: string, active: boolean) => {
      if (active) {
        holds.current.add(reason)
        clearTimeout(timers.current.hide)
      } else if (holds.current.delete(reason)) arm()
    },
    [arm]
  )

  const toggle = useCallback(() => {
    clearTimeout(timers.current.hide)
    setVisible((before) => !before)
    arm()
  }, [arm])

  const onPointerMove = useCallback(
    ({ x, y }: Point, { width, height }: PageSize) => {
      setResting(false)
      clearTimeout(timers.current.rest)
      timers.current.rest = setTimeout(() => setResting(true), delay)
      const [beside, above] = placementFor({ width, height }) === 'sides' ? [NEAR, EDGE] : [EDGE, NEAR]
      if (x < beside || x > width - beside || y < above || y > height - above) show()
    },
    [show, delay]
  )

  const settle = useCallback(() => {
    if (!autoHide || holds.current.size > 0) return
    clearTimeout(timers.current.hide)
    setVisible(false)
  }, [autoHide])

  useEffect(() => {
    if (!autoHide) setVisible(true)
    arm()
    const running = timers.current
    // Someone who only uses the keyboard never moves the pointer out of the way.
    running.rest = setTimeout(() => setResting(true), delay)
    return () => {
      clearTimeout(running.hide)
      clearTimeout(running.rest)
    }
  }, [autoHide, arm, delay])

  return useMemo(() => ({ visible, resting, show, toggle, hold, onPointerMove, settle }), [visible, resting, show, toggle, hold, onPointerMove, settle])
}
