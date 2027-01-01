import type { LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'

interface NoticeText {
  id: number
  text: string
  icon?: LucideIcon
}

/** Says something briefly on top of the page, such as the new zoom level. */
export type Say = (text: string, icon?: LucideIcon, ms?: number) => void

export function useNotice(): [NoticeText | null, Say] {
  const [notice, setNotice] = useState<NoticeText | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const say = useCallback<Say>((text, icon, ms = 1500) => {
    clearTimeout(timer.current)
    // Keeping the id while it is visible stops a changing number from blinking.
    setNotice((before) => ({ id: before?.id ?? performance.now(), text, icon }))
    timer.current = setTimeout(() => setNotice(null), ms)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [notice, say]
}

export function Notice({ notice, raised }: { notice: NoticeText | null; raised: boolean }) {
  const Icon = notice?.icon
  return (
    <div role="status" className={cn('pointer-events-none absolute inset-x-0 z-20 flex justify-center transition-[bottom]', raised ? 'bottom-24' : 'bottom-12')}>
      <AnimatePresence>
        {notice && (
          <motion.span
            key={notice.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="flex items-center gap-2 rounded-full border border-line-strong px-4 py-2 text-sm text-ink tabular-nums shadow-pop frosted"
          >
            {Icon && <Icon size={16} className="text-accent-text" />}
            {notice.text}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  )
}
