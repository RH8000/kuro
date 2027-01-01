import { Popover as Primitive } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Content that can grow tall scrolls inside its own `min-h-0 overflow-y-auto` box; the panel itself never does. */
interface PopoverProps {
  trigger: ReactElement
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** Distance from the trigger. */
  gap?: number
  /** Leaves the focus alone when closing, for buttons that disappear on their own. */
  forgetFocus?: boolean
  className?: string
}

export function Popover({ trigger, children, open, onOpenChange, align = 'end', side = 'bottom', gap = 8, forgetFocus, className }: PopoverProps) {
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Trigger asChild>{trigger}</Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          align={align}
          side={side}
          sideOffset={gap}
          collisionPadding={12}
          onCloseAutoFocus={(event) => forgetFocus && event.preventDefault()}
          className={cn(
            'z-50 flex flex-col max-h-(--radix-popover-content-available-height) origin-(--radix-popover-content-transform-origin) overflow-hidden rounded-2xl border border-line-strong bg-raised shadow-pop outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in',
            className
          )}
        >
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}

export const PopoverClose = Primitive.Close
