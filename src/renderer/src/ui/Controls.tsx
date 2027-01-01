import { Check, ChevronDown, Minus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Checkbox as CheckboxPrimitive, Select as SelectPrimitive, Slider as SliderPrimitive, Switch as SwitchPrimitive, ToggleGroup } from 'radix-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { FIELD } from './Field'
import { Tooltip } from './Tooltip'

// ─── Switch ─────────────────────────────────────────────────────────────────

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}

export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
      className="relative h-6 w-10.5 shrink-0 rounded-full bg-ink/14 transition-colors hover:bg-ink/20 disabled:opacity-45 data-[state=checked]:bg-accent"
    >
      <SwitchPrimitive.Thumb className="block size-4.5 translate-x-0.75 rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-5.25 data-[state=checked]:bg-on-accent" />
    </SwitchPrimitive.Root>
  )
}

// ─── Checkbox ───────────────────────────────────────────────────────────────

interface CheckboxProps {
  checked: boolean | 'indeterminate'
  onChange: (checked: boolean) => void
  label: string
  className?: string
  children?: ReactNode
}

export function Checkbox({ checked, onChange, label, className, children }: CheckboxProps) {
  const box = (
    <CheckboxPrimitive.Root
      checked={checked}
      onCheckedChange={(value) => onChange(value === true)}
      aria-label={label}
      className="grid size-4.5 shrink-0 place-items-center rounded-[5px] border border-line-strong bg-bg/60 text-on-accent transition-colors hover:border-accent-soft data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent"
    >
      <CheckboxPrimitive.Indicator>
        {checked === 'indeterminate' ? <Minus size={12} strokeWidth={3} /> : <Check size={12} strokeWidth={3} />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
  if (!children) return <span className={className}>{box}</span>
  return (
    // The control inside carries its own label, so this only widens the area that can be clicked.
    <label className={cn('flex items-center gap-2.5 text-sm text-ink', className)}>
      {box}
      {children}
    </label>
  )
}

// ─── Slider ─────────────────────────────────────────────────────────────────

interface SliderProps {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  /** Called once when the handle is let go, for work that should not run on every step. */
  onCommit?: (value: number) => void
  label: string
  format?: (value: number) => string
  className?: string
  disabled?: boolean
}

export function Slider({ value, min, max, step = 1, onChange, onCommit, label, format, className, disabled }: SliderProps) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <SliderPrimitive.Root
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([next]) => onChange(next!)}
        onValueCommit={([next]) => onCommit?.(next!)}
        className="group relative flex h-6 flex-1 touch-none items-center data-[disabled]:opacity-45"
      >
        <SliderPrimitive.Track className="relative h-1 flex-1 overflow-hidden rounded-full bg-ink/14">
          <SliderPrimitive.Range className="absolute h-full bg-accent" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          aria-label={label}
          className="block size-3.5 rounded-full bg-ink shadow-md transition-transform group-hover:scale-115 focus-visible:scale-115"
        />
      </SliderPrimitive.Root>
      {format && <span className="w-13 shrink-0 text-right text-xs text-muted tabular-nums">{format(value)}</span>}
    </div>
  )
}

/** A slider whose value is only passed on when the handle is released. */
export function LazySlider({ value, onChange, ...props }: Omit<SliderProps, 'onCommit'>) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return <Slider {...props} value={draft} onChange={setDraft} onCommit={onChange} />
}

// ─── Select ─────────────────────────────────────────────────────────────────

export interface Option<T extends string> {
  value: T
  label: string
  hint?: string
}

interface SelectProps<T extends string> {
  value: T
  options: readonly Option<T>[]
  onChange: (value: T) => void
  label: string
  className?: string
  id?: string
  disabled?: boolean
}

export function Select<T extends string>({ value, options, onChange, label, className, id, disabled }: SelectProps<T>) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} aria-label={label} className={cn(FIELD, 'flex h-9 w-52 items-center justify-between gap-2', className)}>
        <span className="truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon>
          <ChevronDown size={15} className="text-faint" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          className="z-80 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) overflow-hidden rounded-xl border border-line-strong bg-raised shadow-pop data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
        >
          <SelectPrimitive.Viewport className="max-h-80 p-1">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="relative flex min-h-8 items-center gap-6 rounded-lg py-1 pr-9 pl-2.5 text-sm outline-none data-[highlighted]:bg-ink/8 data-[state=checked]:text-accent-text"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                {option.hint && <span className="ml-auto text-xs text-faint">{option.hint}</span>}
                <SelectPrimitive.ItemIndicator className="absolute right-2.5">
                  <Check size={15} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

// ─── Segmented control ──────────────────────────────────────────────────────

interface SegmentedProps<T extends string> {
  value: T
  options: readonly { value: T; label: string; icon?: LucideIcon }[]
  onChange: (value: T) => void
  label: string
  /** Shows only the icons, with the labels as tooltips. */
  iconsOnly?: boolean
  className?: string
}

export function Segmented<T extends string>({ value, options, onChange, label, iconsOnly, className }: SegmentedProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => next && onChange(next as T)}
      aria-label={label}
      className={cn('inline-flex h-9 shrink-0 items-center gap-0.5 rounded-[10px] border border-line bg-bg/60 p-0.75', className)}
    >
      {options.map(({ value: option, label: text, icon: Icon }) => {
        const item = (
          <ToggleGroup.Item
            key={option}
            value={option}
            aria-label={text}
            className={cn(
              'inline-flex h-full items-center justify-center gap-1.5 rounded-[7px] text-[0.8125rem] font-medium text-muted transition-colors hover:text-ink aria-checked:bg-ink/10 aria-checked:text-ink',
              iconsOnly ? 'w-8' : 'grow px-3 whitespace-nowrap'
            )}
          >
            {Icon && <Icon size={16} />}
            {!iconsOnly && text}
          </ToggleGroup.Item>
        )
        return iconsOnly ? (
          <Tooltip key={option} label={text}>
            {item}
          </Tooltip>
        ) : (
          item
        )
      })}
    </ToggleGroup.Root>
  )
}

// ─── Chips ──────────────────────────────────────────────────────────────────

interface ChipProps {
  selected?: boolean
  /** Struck through: used for genres that should not appear. */
  excluded?: boolean
  onClick: () => void
  onContextMenu?: () => void
  title?: string
  children: ReactNode
  className?: string
}

export function Chip({ selected, excluded, onClick, onContextMenu, title, children, className }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected || excluded || false}
      title={title}
      onClick={onClick}
      onContextMenu={(event) => {
        if (!onContextMenu) return
        event.preventDefault()
        onContextMenu()
      }}
      className={cn(
        'inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-card/60 px-2.5 text-[0.8125rem] text-muted transition-colors hover:border-line-strong hover:text-ink',
        selected && 'border-accent/60 bg-accent/16 text-accent-text hover:border-accent hover:text-accent-text',
        excluded && 'border-danger/40 bg-danger/10 text-danger line-through hover:border-danger/60 hover:text-danger',
        className
      )}
    >
      {children}
    </button>
  )
}
