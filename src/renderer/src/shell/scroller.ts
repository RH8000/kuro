import { createContext, useContext, useLayoutEffect, useState, type RefObject } from 'react'

/** The element that scrolls the current screen, for lists that only draw what is visible. */
export const ScrollerContext = createContext<HTMLElement | null>(null)

export const useScroller = (): HTMLElement | null => useContext(ScrollerContext)

/** Where a list starts on its screen and how wide it is, kept current as things around it change size. */
export function useListBox(list: RefObject<HTMLElement | null>): { margin: number; width: number } {
  const scroller = useScroller()
  const [box, setBox] = useState({ margin: 0, width: 0 })

  useLayoutEffect(() => {
    const element = list.current
    if (!scroller || !element) return
    const measure = () => {
      const { top, width } = element.getBoundingClientRect()
      const margin = Math.round(top - scroller.getBoundingClientRect().top + scroller.scrollTop)
      setBox((before) => (before.margin === margin && before.width === width ? before : { margin, width }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    // Something folding out above the list moves it.
    observer.observe(scroller.firstElementChild!)
    return () => observer.disconnect()
  }, [scroller, list])

  return box
}
