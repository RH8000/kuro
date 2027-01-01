import { motion, useDragControls } from 'motion/react'
import { Dialog as Primitive } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface SheetProps {
  open: boolean
  onClose: () => void
  /** Read by screen readers, and shown unless `bare` is set. */
  title: string
  bare?: boolean
  className?: string
  children: ReactNode
}

/** How far or how fast a finger has to pull a sheet down before it closes. */
const FAR = 90
const FAST = 480

/** A panel that comes up from the bottom edge, where a thumb can reach it. Phones get one wherever a menu or panel would float elsewhere. */
export function Sheet({ open, onClose, title, bare, className, children }: SheetProps) {
  const drag = useDragControls()
  return (
    <Primitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-80 bg-black/55 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <Primitive.Content asChild aria-describedby={undefined} onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}>
          <motion.div
            drag="y"
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 1 }}
            dragMomentum={false}
            onDragEnd={(_, { offset, velocity }) => (offset.y > FAR || velocity.y > FAST) && onClose()}
            className={cn(
              'fixed inset-x-0 bottom-0 z-80 mx-auto flex max-h-[85dvh] w-full max-w-140 flex-col rounded-t-3xl border-t border-line-strong bg-raised pb-[env(safe-area-inset-bottom)] shadow-pop outline-none data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in',
              className
            )}
          >
            <div onPointerDown={(event) => drag.start(event)} className="shrink-0 touch-none px-5 pt-2.5 pb-2">
              <span aria-hidden className="mx-auto block h-1 w-9 rounded-full bg-ink/20" />
              <Primitive.Title className={cn('pt-3 text-[0.9375rem] font-semibold tracking-tight', bare && 'sr-only')}>{title}</Primitive.Title>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
          </motion.div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
