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
    <div className={cn('mx-auto w-full max-w-440 px-8 pt-[calc(var(--k-topbar)+1.75rem)] pb-16', className)}>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="flex items-baseline gap-3 text-[1.75rem] leading-tight font-semibold tracking-tight">
            {title}
            {ja && <Ja className="text-[0.8125rem]">{ja}</Ja>}
          </h1>
          {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  )
}
