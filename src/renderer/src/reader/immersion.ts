/** Immersion Mode: the page and nothing else. It stays on from chapter to chapter until somebody leaves it. */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { call } from '@/lib/api'
import { canFillScreen } from '@/lib/platform'
import { updateSettings, useSection } from '@/lib/settings'
import { isFullscreen, setFullscreen, useWindow } from '@/lib/window'

export interface Immersion {
  on: boolean
  toggle: () => void
}

const fill = (): Promise<boolean> =>
  call('window.setFullscreen', { fullscreen: true }).then(
    () => true,
    () => false
  )

/** `available` is false while there is nothing to be immersed in, such as the website of a publisher. */
export function useImmersion(available: boolean): Immersion {
  const { immersion, immersionFullscreen } = useSection('reader')
  const on = immersion && available
  const wantsScreen = on && immersionFullscreen && canFillScreen()
  /** Whether the whole screen is only in use because of this. */
  const owns = useRef(false)

  useEffect(() => {
    if (!wantsScreen || isFullscreen()) return
    let waiting = true
    const stop = () => {
      waiting = false
      window.removeEventListener('pointerup', again, true)
      window.removeEventListener('keydown', again, true)
    }
    const again = () => {
      stop()
      void attempt()
    }
    const attempt = async () => {
      owns.current = true
      if (await fill()) return
      owns.current = false
      // Browsers only allow it right after a click or key. A page that was just loaded waits for the first one.
      if (!waiting) return
      window.addEventListener('pointerup', again, true)
      window.addEventListener('keydown', again, true)
    }
    void attempt()
    return stop
  }, [wantsScreen])

  // In browsers, Escape and the gesture for going back end fullscreen without asking. That means this, too.
  useEffect(() => {
    if (!on) return
    return useWindow.subscribe((now, before) => {
      if (!before.fullscreen || now.fullscreen || !owns.current) return
      owns.current = false
      void updateSettings({ reader: { immersion: false } })
    })
  }, [on])

  const toggle = useCallback(() => {
    if (on && owns.current) {
      owns.current = false
      if (isFullscreen()) setFullscreen(false)
    }
    void updateSettings({ reader: { immersion: !on } })
  }, [on])

  return useMemo(() => ({ on, toggle }), [on, toggle])
}
