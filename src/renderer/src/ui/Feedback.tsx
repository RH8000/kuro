import { CloudOff, RotateCw, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { AppError } from '@shared/errors'
import { cn } from '@/lib/cn'
import { messageOf } from '@/lib/api'
import { Button } from './Button'
import { Ja } from './Dialog'

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('skeleton rounded-lg', className)} />

interface ProgressBarProps {
  /** Between 0 and 1. */
  value: number
  label: string
  className?: string
  tone?: 'accent' | 'success' | 'danger' | 'muted'
}

const TONES = { accent: 'bg-accent', success: 'bg-success', danger: 'bg-danger', muted: 'bg-muted' }

export function ProgressBar({ value, label, className, tone = 'accent' }: ProgressBarProps) {
  const share = Math.min(1, Math.max(0, value))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1 overflow-hidden rounded-full bg-ink/12', className)}
    >
      <div className={cn('h-full origin-left rounded-full transition-transform duration-300', TONES[tone])} style={{ transform: `scaleX(${share})` }} />
    </div>
  )
}

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  ja?: string
  children?: ReactNode
  /** Buttons offering a way forward. */
  actions?: ReactNode
  className?: string
}

export function EmptyState({ icon: Icon, title, ja, children, actions, className }: EmptyStateProps) {
  return (
    <div className={cn('mx-auto flex max-w-md flex-col items-center px-6 py-20 text-center', className)}>
      <div className="mb-5 grid size-14 place-items-center rounded-2xl border border-line bg-card text-accent-text">
        <Icon size={24} strokeWidth={1.75} />
      </div>
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {ja && <Ja className="mt-0.5">{ja}</Ja>}
      {children && <div className="mt-2 text-sm leading-relaxed text-muted">{children}</div>}
      {actions && <div className="mt-6 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  )
}

/** Says what went wrong in the source's own words and offers to try again. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const offline = error instanceof AppError && error.code === 'offline'
  return (
    <EmptyState
      icon={offline ? CloudOff : TriangleAlert}
      title={offline ? 'You’re offline' : 'That didn’t work'}
      className={className}
      actions={
        onRetry && (
          <Button icon={RotateCw} onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      {messageOf(error)}
    </EmptyState>
  )
}

/** Goes at the end of a list whose next part didn't arrive. */
export function RestMissing({ onRetry }: { onRetry: (() => void) | undefined }) {
  if (!onRetry) return null
  return (
    <div role="alert" className="flex items-center justify-center gap-3.5 py-6 text-[0.8125rem] text-muted">
      The rest of the list didn’t load.
      <Button size="sm" icon={RotateCw} onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const BADGES: Record<BadgeTone, string> = {
  neutral: 'bg-ink/8 text-muted',
  accent: 'bg-accent/18 text-accent-text',
  success: 'bg-success/14 text-success',
  warning: 'bg-warning/14 text-warning',
  danger: 'bg-danger/14 text-danger'
}

export const Badge = ({ tone = 'neutral', className, children }: { tone?: BadgeTone; className?: string; children: ReactNode }) => (
  <span className={cn('inline-flex h-5.5 items-center gap-1 rounded-md px-1.5 text-xs font-medium whitespace-nowrap', BADGES[tone], className)}>
    {children}
  </span>
)

/** A coloured dot with a word beside it, for connection states. */
export const StatusDot = ({ tone, children }: { tone: 'success' | 'warning' | 'danger' | 'muted'; children: ReactNode }) => (
  <span className="inline-flex items-center gap-2 text-[0.8125rem] text-muted">
    <span className={cn('size-2 shrink-0 rounded-full', { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', muted: 'bg-faint' }[tone])} />
    {children}
  </span>
)
