import { X } from 'lucide-react'
import { Dialog as Primitive } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from './Button'

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  /** Small Japanese label beside the title. */
  ja?: string
  description?: ReactNode
  /** Buttons, right-aligned in a bar that stays in view. */
  footer?: ReactNode
  /** Clicking outside or pressing Escape does nothing, for work that should not be lost by accident. */
  sticky?: boolean
  className?: string
  children: ReactNode
}

/** Messages lie on top of dialogs, and dealing with one is no reason to close what is below. */
const isMessage = (target: EventTarget | null) => target instanceof Element && target.closest('[data-toasts]') !== null

export function Dialog({ open, onClose, title, ja, description, footer, sticky, className, children }: DialogProps) {
  return (
    <Primitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-60 bg-black/60 backdrop-blur-[3px] data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        {/* On phones it comes up from the bottom edge, like every other panel there. */}
        <div className="pointer-events-none fixed inset-0 z-60 grid grid-cols-1 place-items-center p-6 max-sm:items-end max-sm:p-0">
          <Primitive.Content
            onInteractOutside={(event) => (sticky || isMessage(event.target)) && event.preventDefault()}
            {...(description ? {} : { 'aria-describedby': undefined })}
            className={cn(
              'pointer-events-auto flex max-h-[min(calc(100vh-3rem),52rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-pop outline-none data-[state=closed]:animate-dialog-out data-[state=open]:animate-dialog-in',
              className,
              'max-sm:max-h-[calc(100dvh-2.5rem)] max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)] max-sm:data-[state=closed]:animate-sheet-out max-sm:data-[state=open]:animate-sheet-in'
            )}
          >
            <header className="flex items-start gap-4 px-6 pt-5 pb-4 max-sm:px-5">
              <div className="min-w-0 flex-1">
                <Primitive.Title className="flex items-baseline gap-2.5 text-lg font-semibold tracking-tight">
                  {title}
                  {ja && <Ja>{ja}</Ja>}
                </Primitive.Title>
                {description && <Primitive.Description className="mt-1 text-sm leading-relaxed text-muted">{description}</Primitive.Description>}
              </div>
              <IconButton icon={X} label="Close" size="sm" onClick={onClose} className="-mt-0.5 -mr-2" />
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6 max-sm:px-5">{children}</div>
            {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg/30 px-6 py-4 max-sm:px-5">{footer}</footer>}
          </Primitive.Content>
        </div>
      </Primitive.Portal>
    </Primitive.Root>
  )
}

/** A small Japanese label. Hidden when the person has switched them off. */
export const Ja = ({ children, className }: { children: string; className?: string }) => (
  <span lang="ja" aria-hidden className={cn('label-ja in-data-[japanese=off]:hidden', className)}>
    {children}
  </span>
)
