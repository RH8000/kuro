import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { dismissToast, useToasts, type Toast } from '@/lib/toast'

const ICONS = { info: Info, success: CircleCheck, error: CircleAlert }
const TONES: Record<Toast['kind'], string> = { info: 'text-accent-text', success: 'text-success', error: 'text-danger' }

/** Short messages, on top of everything else including dialogs. */
export function Toasts() {
  const items = useToasts((state) => state.items)
  return createPortal(
    <div data-toasts aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-100 flex w-88 flex-col gap-2 max-sm:inset-x-3 max-sm:bottom-[calc(var(--k-bottombar)+0.75rem)] max-sm:w-auto">
      <AnimatePresence initial={false}>
        {items.map((item) => {
          const Icon = ICONS[item.kind]
          return (
            <motion.div
              key={item.id}
              layout
              role={item.kind === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, transition: { duration: 0.14 } }}
              transition={{ type: 'spring', stiffness: 480, damping: 36 }}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-line-strong bg-raised py-3 pr-2 pl-3.5 shadow-pop"
            >
              <Icon size={18} className={cn('mt-0.5 shrink-0', TONES[item.kind])} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{item.title}</p>
                {item.body && <p className="mt-0.5 line-clamp-3 text-[0.8125rem] leading-snug text-muted">{item.body}</p>}
                {item.action && (
                  <button
                    type="button"
                    onClick={() => {
                      item.action?.run()
                      dismissToast(item.id)
                    }}
                    className="mt-1.5 text-[0.8125rem] font-medium text-accent-text hover:underline"
                  >
                    {item.action.label}
                  </button>
                )}
              </div>
              <button type="button" aria-label="Dismiss" onClick={() => dismissToast(item.id)} className="grid size-7 shrink-0 place-items-center rounded-lg text-faint hover:bg-ink/6 hover:text-ink">
                <X size={15} />
              </button>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>,
    document.body
  )
}
