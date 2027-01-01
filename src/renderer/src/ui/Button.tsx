import type { LucideIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Drops } from './Drops'
import { Tooltip } from './Tooltip'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'glass'
export type ButtonSize = 'sm' | 'md' | 'lg'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'border border-line bg-card text-ink hover:border-line-strong hover:bg-card-hover',
  ghost: 'text-muted hover:bg-ink/6 hover:text-ink',
  danger: 'bg-danger/14 text-danger hover:bg-danger/22',
  // For use on top of artwork.
  glass: 'border border-ink/12 bg-ink/9 text-ink backdrop-blur-md hover:bg-ink/16'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-[0.8125rem]',
  md: 'h-9 gap-2 rounded-[10px] px-3.5 text-sm',
  lg: 'h-11 gap-2.5 rounded-xl px-5 text-[0.9375rem]'
}

const BASE =
  'no-drag inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45'

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type'> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: LucideIcon
  /** Shows activity and ignores clicks. */
  busy?: boolean
  /** Sends the form it is in. */
  submit?: boolean
  children: ReactNode
}

export function Button({ variant = 'secondary', size = 'md', icon: Icon, busy, submit, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button type={submit ? 'submit' : 'button'} className={cn(BASE, VARIANTS[variant], SIZES[size], className)} disabled={disabled || busy} {...props}>
      {busy ? <Drops size={size === 'lg' ? 18 : 15} /> : Icon && <Icon size={size === 'lg' ? 18 : 16} strokeWidth={2} />}
      {children}
    </button>
  )
}

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'children'> {
  icon: LucideIcon
  /** Read by screen readers and shown as the tooltip. */
  label: string
  shortcut?: string
  variant?: ButtonVariant
  size?: ButtonSize
  active?: boolean
  iconClassName?: string
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right'
  /** Uses the plain tooltip of Windows, which a website on top of the page can't cover. */
  plainTooltip?: boolean
}

const ICON_SIZES: Record<ButtonSize, string> = { sm: 'size-8 rounded-lg', md: 'size-9 rounded-[10px]', lg: 'size-11 rounded-xl' }

export function IconButton({
  icon: Icon,
  label,
  shortcut,
  variant = 'ghost',
  size = 'md',
  active,
  className,
  iconClassName,
  tooltipSide,
  plainTooltip,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={plainTooltip ? [label, shortcut && `(${shortcut})`].filter(Boolean).join(' ') : undefined}
      className={cn(BASE, VARIANTS[variant], ICON_SIZES[size], active && 'bg-accent/16 text-accent-text hover:bg-accent/22 hover:text-accent-text', className)}
      {...props}
    >
      <Icon size={size === 'sm' ? 16 : size === 'lg' ? 20 : 18} strokeWidth={2} className={iconClassName} />
    </button>
  )
  if (plainTooltip) return button
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      {button}
    </Tooltip>
  )
}
