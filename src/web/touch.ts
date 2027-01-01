/**
 * Opens with a long press what a right click opens with a mouse. Android does that by itself;
 * iPhones and iPads don't tell a page about it, so the time is taken here.
 */

const PRESS_MS = 520
/** A finger never lies perfectly still. */
const TOLERANCE = 10
/** Long enough for the finger to be lifted again. */
const QUIET_MS = 700

export function startTouch(): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let from = { x: 0, y: 0 }
  /** When a menu was last opened. What the same finger does after that means nothing. */
  let openedAt = -Infinity

  const stop = () => clearTimeout(timer)

  window.addEventListener(
    'touchstart',
    (event) => {
      stop()
      const [touch] = event.touches
      if (event.touches.length !== 1 || !touch || !(event.target instanceof Element)) return
      const { target } = event
      // Text that can be marked has a use for long presses of its own.
      if (target.closest('input, textarea, .selectable')) return
      from = { x: touch.clientX, y: touch.clientY }
      timer = setTimeout(() => {
        const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: from.x, clientY: from.y, button: 2 })
        // Nobody has anything to show here, so the press goes on as if nothing had happened.
        if (target.dispatchEvent(menu)) return
        openedAt = performance.now()
      }, PRESS_MS)
    },
    { passive: true }
  )
  window.addEventListener(
    'touchmove',
    ({ touches: [touch] }) => {
      if (touch && Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > TOLERANCE) stop()
    },
    { passive: true }
  )
  window.addEventListener('touchcancel', stop, { passive: true })
  window.addEventListener(
    'touchend',
    (event) => {
      stop()
      if (performance.now() - openedAt < QUIET_MS && event.cancelable) event.preventDefault()
    },
    { passive: false }
  )
  // Where the browser does it, one menu is enough.
  window.addEventListener('contextmenu', (event) => event.isTrusted && stop(), true)
  window.addEventListener(
    'click',
    (event) => {
      if (performance.now() - openedAt >= QUIET_MS) return
      event.preventDefault()
      event.stopPropagation()
    },
    true
  )
}
