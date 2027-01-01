import { Star } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/cn'

interface RatingProps {
  /** Out of ten, in half steps. */
  value: number | null
  onChange: (value: number | null) => void
  size?: number
}

/** Five stars that hold a score out of ten. Each half of a star is one point; the score can be removed. */
export function Rating({ value, onChange, size = 20 }: RatingProps) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? value ?? 0

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[event.key]
    if (step === undefined && event.key !== 'Delete' && event.key !== 'Backspace') return
    event.preventDefault()
    event.stopPropagation()
    const next = step === undefined ? 0 : Math.min(10, Math.max(0, (value ?? 0) + step))
    onChange(next < 0.5 ? null : next)
  }

  return (
    <div className="flex items-center gap-2.5">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Your rating"
        aria-valuemin={0}
        aria-valuemax={10}
        aria-valuenow={value ?? 0}
        aria-valuetext={value === null ? 'Not rated' : `${value} out of 10`}
        className="flex rounded-md"
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const fill = Math.min(1, Math.max(0, shown / 2 - (star - 1)))
          return (
            <span
              key={star}
              className="relative block px-0.5"
              onPointerMove={(event) => {
                const box = event.currentTarget.getBoundingClientRect()
                setHover(star * 2 - (event.clientX - box.left < box.width / 2 ? 1 : 0))
              }}
              onClick={() => onChange(hover === value ? null : hover)}
            >
              <Star size={size} className="text-ink/22" strokeWidth={1.75} />
              <span className="absolute inset-y-0 left-0.5 overflow-hidden" style={{ width: size * fill }}>
                <Star size={size} className={cn('max-w-none fill-current', hover === null ? 'text-accent-soft' : 'text-accent-hover')} strokeWidth={1.75} />
              </span>
            </span>
          )
        })}
      </div>
      <span className="min-w-14 text-sm text-muted tabular-nums">{shown ? `${shown} / 10` : 'Not rated'}</span>
    </div>
  )
}
