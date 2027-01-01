import type { LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface NoticeText {
  id: number
  text: string
  icon?: LucideIcon
  /** The page makes room for it if it has to. Otherwise it is only shown where there is some. */
  needed: boolean
}

interface How {
  icon?: LucideIcon
  ms?: number
  /** Nice to know, but no reason to move the page. */
  quiet?: boolean
}

/** Says something briefly beside or below the page, such as the new zoom level. */
export type Say = (text: string, how?: How) => void

export function useNotice(): [NoticeText | null, Say] {
  const [notice, setNotice] = useState<NoticeText | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const say = useCallback<Say>((text, { icon, ms = 1500, quiet = false } = {}) => {
    clearTimeout(timer.current)
    // Keeping the id while it is visible stops a changing number from blinking.
    setNotice((before) => ({ id: before?.id ?? performance.now(), text, icon, needed: !quiet }))
    timer.current = setTimeout(() => setNotice(null), ms)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [notice, say]
}

/** Where something can be said: in the corner beside the page, or below it. */
export type Spot = 'corner' | 'below'

/** How much of the bottom edge a message below the page takes up. */
export const NOTICE_HEIGHT = 56

const PLACES: Record<Spot, string> = {
  corner: 'left-[max(1rem,env(safe-area-inset-left))] bottom-[max(1rem,env(safe-area-inset-bottom))]',
  below: 'inset-x-0 justify-center px-3'
}

/** Keeps to its spot, above whatever else is at the bottom edge. */
export function Said({ spot, width, above, children }: { spot: Spot; width: number; above: number; children: ReactNode }) {
  return (
    <div
      className={cn('pointer-events-none absolute z-20 flex items-center', PLACES[spot])}
      style={spot === 'below' ? { bottom: above, height: NOTICE_HEIGHT } : { maxWidth: width }}
    >
      {children}
    </div>
  )
}

/** `spot` is null when there is no room for it, and then only screen readers hear of it. */
export function Notice({ notice, spot, width, above }: { notice: NoticeText | null; spot: Spot | null; width: number; above: number }) {
  const Icon = notice?.icon
  return (
    <>
      <p role="status" className="sr-only">
        {notice?.text}
      </p>
      <AnimatePresence>
        {notice && spot && (
          <Said key={notice.id} spot={spot} width={width} above={above}>
            <motion.span
              aria-hidden
              data-hud
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex items-center gap-2 rounded-2xl border border-line-strong bg-raised px-3.5 py-2 text-[0.8125rem] text-ink tabular-nums"
            >
              {Icon && <Icon size={16} className="shrink-0 text-accent-text" />}
              {notice.text}
            </motion.span>
          </Said>
        )}
      </AnimatePresence>
    </>
  )
}
