import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { isTouch } from '@/lib/platform'
import { Ja } from '@/ui/Dialog'
import { IconButton } from '@/ui/Button'
import { Skeleton } from '@/ui/Feedback'

export function SectionTitle({ title, ja, subtitle, children }: { title: string; ja?: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-3.5 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="flex items-baseline gap-2.5 text-lg font-semibold tracking-tight">
          {title}
          {ja && <Ja>{ja}</Ja>}
        </h2>
        {subtitle && <p className="mt-0.5 truncate text-[0.8125rem] text-faint">{subtitle}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-1">{children}</div>}
    </div>
  )
}

interface RowProps {
  title: string
  ja?: string
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
}

/** A shelf that scrolls sideways, with buttons that only appear when there is somewhere to go. */
export function Row({ title, ja, subtitle, actions, children }: RowProps) {
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const touch = isTouch()

  const measure = useCallback(() => {
    const element = track.current
    if (!element) return
    const left = element.scrollLeft > 4
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 4
    setEdges((before) => (before.left === left && before.right === right ? before : { left, right }))
  }, [])

  useEffect(() => {
    const element = track.current
    if (!element) return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  }, [measure, children])

  const turn = (direction: 1 | -1) => {
    const element = track.current
    element?.scrollBy({ left: direction * element.clientWidth * 0.82, behavior: 'smooth' })
  }

  return (
    <section>
      <SectionTitle title={title} ja={ja} subtitle={subtitle}>
        {actions}
        {/* A finger moves the shelf itself. */}
        {!touch && (edges.left || edges.right) && (
          <>
            <IconButton icon={ChevronLeft} label="Scroll left" size="sm" disabled={!edges.left} onClick={() => turn(-1)} />
            <IconButton icon={ChevronRight} label="Scroll right" size="sm" disabled={!edges.right} onClick={() => turn(1)} />
          </>
        )}
      </SectionTitle>
      <div
        ref={track}
        onScroll={measure}
        className="-mx-(--k-gutter) flex scroll-px-gutter gap-4.5 overflow-x-auto px-gutter pt-1.5 pb-2 no-scrollbar *:w-(--k-shelf) *:shrink-0 max-sm:gap-3"
      >
        {children}
      </div>
    </section>
  )
}

export const CardSkeleton = ({ className }: { className?: string }) => (
  <div className={cn('min-w-0', className)}>
    <Skeleton className="aspect-2/3 w-full rounded-card" />
    <Skeleton className="mt-3 h-3.5 w-4/5 rounded" />
    <Skeleton className="mt-2 h-3 w-1/2 rounded" />
  </div>
)

export const RowSkeleton = ({ title, ja }: { title: string; ja?: string }) => (
  <Row title={title} ja={ja}>
    {Array.from({ length: 10 }, (_, index) => (
      <CardSkeleton key={index} />
    ))}
  </Row>
)
