import { Tooltip as Primitive } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { closedTooltip } from '@/lib/shortcuts'

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <Primitive.Provider delayDuration={450} skipDelayDuration={200}>
    {children}
  </Primitive.Provider>
)

interface TooltipProps {
  label: ReactNode
  shortcut?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: ReactElement
}

export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  return (
    <Primitive.Root>
      <Primitive.Trigger asChild>{children}</Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          side={side}
          sideOffset={7}
          collisionPadding={10}
          onEscapeKeyDown={(event) => closedTooltip.add(event)}
          className="z-90 flex max-w-72 origin-(--radix-tooltip-content-transform-origin) items-center gap-2 rounded-lg border border-line-strong bg-raised px-2.5 py-1.5 text-xs text-ink shadow-pop data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-pop-in"
        >
          {label}
          {shortcut && <Keys label={shortcut} />}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}

/** Key caps for a shortcut written as "Ctrl F". */
export const Keys = ({ label }: { label: string }) => (
  <span className="flex items-center gap-0.5">
    {label.split(' ').map((key) => (
      <kbd key={key} className="min-w-4.5 rounded-[5px] border border-line-strong bg-ink/6 px-1 text-center font-sans text-[0.6875rem] leading-4 text-muted">
        {key}
      </kbd>
    ))}
  </span>
)
