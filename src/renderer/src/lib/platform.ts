/** Where Kuro runs, and on what kind of screen. */

import { useSyncExternalStore } from 'react'

/**
 * Whether this is the website. The answer is written into the code when it is built, so neither the
 * website nor the app carries what only the other one needs.
 */
export const isWeb: boolean = __WEB__

/** Phones held upright. The same width as in app.css. */
const phone = window.matchMedia('(width < 40rem)')

const subscribe = (change: () => void) => {
  phone.addEventListener('change', change)
  return () => phone.removeEventListener('change', change)
}

/** Whether there is so little room that the sidebar becomes a bar along the bottom. The app's window never gets that narrow. */
export const useCompact = (): boolean => useSyncExternalStore(subscribe, () => phone.matches)

/** Whether the window can cover the whole screen. iPhones can't do that, except for websites on the Home Screen. */
export const canFillScreen = (): boolean => !isWeb || document.fullscreenEnabled === true

/** Whether fingers are all there is to point with. */
export const isTouch = (): boolean => window.matchMedia('(hover: none)').matches
