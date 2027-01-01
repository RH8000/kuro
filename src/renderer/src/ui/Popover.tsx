import { Popover as Primitive } from 'radix-ui'
import { cloneElement, createContext, use, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useCompact } from '@/lib/platform'
import { Sheet } from './Sheet'

interface TriggerProps {
  onClick?: (event: MouseEvent) => void
  'aria-haspopup'?: 'dialog'
  'aria-expanded'?: boolean
  'data-state'?: 'open' | 'closed'
}

/** Content that can grow tall scrolls inside its own `min-h-0 overflow-y-auto` box; the panel itself never does. */
interface PopoverProps {
  trigger: ReactElement<TriggerProps>
  /** Heads the sheet that phones show in its place. */
  title: string
  /** The content has a heading of its own. */
  titled?: boolean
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

const Close = createContext<() => void>(() => undefined)

/** Closes the popover it is in, after doing whatever its button does. */
export function PopoverClose({ children }: { children: ReactElement<TriggerProps> }) {
  const close = use(Close)
  return cloneElement(children, {
    onClick: (event) => {
      children.props.onClick?.(event)
      close()
    }
  })
}

export function Popover({ trigger, title, titled, children, open, onOpenChange, align = 'end', side = 'bottom', gap = 8, forgetFocus, className }: PopoverProps) {
  const compact = useCompact()
  const [own, setOwn] = useState(false)
  const isOpen = open ?? own
  const change = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  const content = <Close value={() => change(false)}>{children}</Close>

  if (compact) {
    return (
      <>
        {cloneElement(trigger, {
          'aria-haspopup': 'dialog',
          'aria-expanded': isOpen,
          'data-state': isOpen ? 'open' : 'closed',
          onClick: (event) => {
            trigger.props.onClick?.(event)
            change(!isOpen)
          }
        })}
        <Sheet open={isOpen} onClose={() => change(false)} title={title} bare={titled}>
          {/* There is only one width on a phone. */}
          <div className={cn(className, 'w-full max-w-none')}>{content}</div>
        </Sheet>
      </>
    )
  }
  return (
    <Primitive.Root open={isOpen} onOpenChange={change}>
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
          {content}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
