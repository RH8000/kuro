import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Ja } from '@/ui/Dialog'

interface PageProps {
  title: string
  ja?: string
  description?: ReactNode
  actions?: ReactNode
  className?: string
  children: ReactNode
}

/** The frame shared by every screen that starts with a heading. */
export function Page({ title, ja, description, actions, className, children }: PageProps) {
  return (
    <div className={cn('mx-auto w-full max-w-440 px-gutter pt-[calc(var(--k-topbar)+1.75rem)] pb-16 max-sm:pt-[calc(var(--k-topbar)+0.75rem)] max-sm:pb-10', className)}>
      {/* On phones, the buttons stay next to the title if they fit there, and the description gets the whole width. */}
      <header className="mb-7 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-6 gap-y-1.5 max-sm:mb-5 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:justify-between max-sm:gap-x-4 max-sm:gap-y-2.5">
        <h1 className="flex items-baseline gap-3 text-[1.75rem] leading-tight font-semibold tracking-tight max-sm:text-2xl">
          {title}
          {ja && <Ja className="shrink-0 text-[0.8125rem] whitespace-nowrap">{ja}</Ja>}
        </h1>
        {actions && <div className="flex flex-wrap items-center justify-end gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1">{actions}</div>}
        {description && <p className="col-start-1 max-w-2xl text-sm leading-relaxed text-muted max-sm:basis-full">{description}</p>}
      </header>
      {children}
    </div>
  )
}
