/** Turns raw mouse, wheel and touch input into what the reader understands, and decides when its controls show. */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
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
      if (event.type === 'pointercancel') return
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
      if (!turn) return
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

    window.addEventListener('focus', onFocus)
    element.addEventListener('pointerdown', onDown)
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerup', onUp)
    element.addEventListener('pointercancel', onUp)
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('focus', onFocus)
      element.removeEventListener('pointerdown', onDown)
      element.removeEventListener('pointermove', onMove)
      element.removeEventListener('pointerup', onUp)
      element.removeEventListener('pointercancel', onUp)
      element.removeEventListener('wheel', onWheel)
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
  onPointerMove: (event: { clientY: number }, height: number) => void
}

/** How near the top or bottom edge the pointer has to come for the controls to appear. */
const EDGE = 76

export function useControls(autoHide: boolean, delay: number): Controls {
  const [visible, setVisible] = useState(true)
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
    ({ clientY }: { clientY: number }, height: number) => {
      setResting(false)
      clearTimeout(timers.current.rest)
      timers.current.rest = setTimeout(() => setResting(true), delay)
      if (clientY < EDGE || clientY > height - EDGE) show()
    },
    [show, delay]
  )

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

  return useMemo(() => ({ visible, resting, show, toggle, hold, onPointerMove }), [visible, resting, show, toggle, hold, onPointerMove])
}
