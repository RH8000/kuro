import { dropPath, LOGO_DROP_WIDTH, LOGO_DROPS } from '@shared/logo'
import { cn } from '@/lib/cn'

/** The four drops from the logo, lighting up one after another. Kuro's sign for "working on it". */
export function Drops({ size = 22, className, label }: { size?: number; className?: string; label?: string }) {
  return (
    <svg
      width={size * 1.6}
      height={size * 0.6}
      viewBox="6 77 84 18"
      className={cn('shrink-0', className)}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <g fill="none" stroke="currentColor" strokeWidth={LOGO_DROP_WIDTH} strokeLinecap="round">
        {LOGO_DROPS.map((drop, index) => (
          <path key={index} d={dropPath(drop)} className="animate-[drop-wait_1.2s_ease-in-out_infinite]" style={{ animationDelay: `${index * 0.12}s` }} />
        ))}
      </g>
    </svg>
  )
}

/** A quiet, centred loading state for a page or panel. */
export function Loading({ label = 'Loading', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('grid place-items-center py-24 text-accent', className)}>
      <Drops size={26} label={label} />
    </div>
  )
}
