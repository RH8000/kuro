import { Search, X } from 'lucide-react'
import type { ComponentProps, ReactNode, Ref } from 'react'
import { useId } from 'react'
import { cn } from '@/lib/cn'

export const FIELD =
  'w-full rounded-[10px] border border-line bg-bg/60 px-3 text-sm text-ink outline-none transition-[border-color,background-color] placeholder:text-faint hover:border-line-strong focus:border-accent-soft disabled:opacity-50'

export function TextInput({ className, ...props }: ComponentProps<'input'>) {
  return <input type="text" spellCheck={false} autoComplete="off" className={cn(FIELD, 'h-9', className)} {...props} />
}

export function TextArea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea spellCheck={false} className={cn(FIELD, 'min-h-22 resize-y py-2 leading-relaxed', className)} {...props} />
}

interface SearchInputProps extends Omit<ComponentProps<'input'>, 'onChange' | 'value'> {
  value: string
  onChange: (value: string) => void
  ref?: Ref<HTMLInputElement>
}

export function SearchInput({ value, onChange, className, ...props }: SearchInputProps) {
  return (
    <div className={cn('relative', className)}>
      <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(FIELD, 'h-9 pl-9', value && 'pr-8')}
        {...props}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear"
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-md text-faint hover:text-ink"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string | null
  className?: string
  children: (id: string) => ReactNode
}

const LABEL = 'text-[0.8125rem] font-medium text-muted'
const HINT = 'text-xs leading-relaxed'

/** A labelled form control with room for a hint or an error. */
export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId()
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className={cn(HINT, 'text-danger')}>
          {error}
        </p>
      ) : (
        hint && <p className={cn(HINT, 'text-faint')}>{hint}</p>
      )}
    </div>
  )
}

/** The same for a set of choices that share one label. */
export function FieldGroup({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className={LABEL}>
        {label}
      </p>
      {children}
      {hint && <p className={cn(HINT, 'text-faint')}>{hint}</p>}
    </div>
  )
}
