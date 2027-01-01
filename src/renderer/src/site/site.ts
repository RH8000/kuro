/**
 * The website of a publisher, which the main process lays over Kuro's page. This side decides what
 * to open and where, and hears what became of it.
 */

import { useEffect, useState, type RefCallback } from 'react'
import { create } from 'zustand'
import type { SiteState } from '@shared/ipc'
import { call, listen } from '@/lib/api'
import { useDialog } from '@/lib/dialogs'
import { attempt } from '@/lib/toast'
import { useMenuOpen } from '@/ui/Menu'

const useSiteState = create<{ state: SiteState | null }>()(() => ({ state: null }))
listen('site:state', (state) => useSiteState.setState({ state }))

// The website has the keyboard while someone reads there. Kuro's own shortcuts are passed on, and
// from here they go the same way as if they had been pressed on Kuro's page.
listen('site:key', (press) => void window.dispatchEvent(new KeyboardEvent('keydown', { ...press, bubbles: true, cancelable: true })))

const quietly = (work: Promise<unknown>) => void work.catch(() => undefined)

export const giveKeyboard = (to: 'site' | 'kuro'): void => quietly(call('site.keyboard', { to }))

export interface Site {
  /** Null until the website has been asked for. */
  state: SiteState | null
  /** Goes on the element whose place the website takes. */
  area: RefCallback<HTMLElement>
  /** Something of Kuro's has to be seen instead. */
  covered: boolean
}

/** Shows a website for as long as the component is there. A new address opens in the same view. */
export function useSite(address: string, hidden = false): Site {
  const state = useSiteState((site) => site.state)
  const [area, setArea] = useState<HTMLElement | null>(null)
  const dialog = useDialog(({ open }) => open !== null)
  const menu = useMenuOpen()
  const covered = hidden || dialog || menu

  useEffect(() => {
    void attempt(call('site.open', { url: address }))
  }, [address])

  useEffect(
    () => () => {
      useSiteState.setState({ state: null })
      quietly(call('site.close'))
    },
    []
  )

  useEffect(() => {
    if (!area) return
    if (covered) {
      quietly(call('site.place', { insets: null }))
      return
    }
    const place = () => {
      const { top, right, bottom, left } = area.getBoundingClientRect()
      const inside = (inset: number) => Math.max(0, inset)
      quietly(call('site.place', { insets: { top: inside(top), right: inside(window.innerWidth - right), bottom: inside(window.innerHeight - bottom), left: inside(left) } }))
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(area)
    return () => observer.disconnect()
  }, [area, covered])

  return { state, area: setArea, covered }
}
