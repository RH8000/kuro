import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef, type MouseEvent } from 'react'
import type { MangaCard as Card } from '@shared/types'
import { useCompact } from '@/lib/platform'
import { useSection } from '@/lib/settings'
import { useListBox, useScroller } from '@/shell/scroller'
import { MangaCard } from './MangaCard'
import { CardSkeleton } from './Row'

/** Between covers. Phones have less room to give away. */
const gapOf = (compact: boolean): number => (compact ? 12 : 18)
/** How much smaller covers are on phones, so that about three of them fit next to each other. */
const COMPACT = 0.62

export interface Selection {
  ids: ReadonlySet<string>
  toggle: (id: string, event: MouseEvent) => void
}

interface MangaGridProps {
  items: Card[]
  /** Set while things are being picked. */
  selection?: Selection | null
  onStartSelection?: (id: string) => void
  /** Replaces the line under a title. */
  note?: (manga: Card) => string | undefined
  /** Called when the end comes into view, for lists that arrive in pages. */
  onEnd?: () => void
  loadingMore?: boolean
}

/** Covers in as many columns as fit. Only the rows on screen exist, whatever the size of the library. */
export function MangaGrid({ items, selection, onStartSelection, note, onEnd, loadingMore }: MangaGridProps) {
  const { coverSize } = useSection('appearance')
  const scroller = useScroller()
  const list = useRef<HTMLDivElement>(null)
  const { margin, width } = useListBox(list)
  const compact = useCompact()
  const gap = gapOf(compact)
  const columns = Math.max(2, compact ? Math.round((width + gap) / (coverSize * COMPACT + gap)) : Math.floor((width + gap) / (coverSize + gap)))
  const coverWidth = (width - gap * (columns - 1)) / columns
  const shown = items.length + (loadingMore ? columns * 2 - (items.length % columns) : 0)
  const rows = Math.ceil(shown / columns)

  const virtual = useVirtualizer({
    count: width ? rows : 0,
    getScrollElement: () => scroller,
    estimateSize: () => coverWidth * 1.5 + 66 + gap,
    overscan: 2,
    scrollMargin: margin
  })
  const visible = virtual.getVirtualItems()

  // Rows are measured, so a different cover size makes every known height wrong.
  useEffect(() => virtual.measure(), [virtual, coverWidth])

  const lastVisible = visible.at(-1)?.index ?? -1
  useEffect(() => {
    if (onEnd && !loadingMore && rows > 0 && lastVisible >= rows - 3) onEnd()
  }, [onEnd, loadingMore, lastVisible, rows])

  return (
    <div ref={list} className="relative" style={{ height: virtual.getTotalSize() }}>
      {visible.map((row) => (
        <div
          key={row.key}
          ref={virtual.measureElement}
          data-index={row.index}
          className="absolute inset-x-0 top-0 grid"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            columnGap: gap,
            paddingBottom: gap + 4,
            transform: `translateY(${row.start - margin}px)`
          }}
        >
          {Array.from({ length: columns }, (_, column) => {
            const index = row.index * columns + column
            const manga = items[index]
            if (!manga) return index < shown && <CardSkeleton key={`empty-${column}`} />
            return (
              <MangaCard
                key={manga.id}
                manga={manga}
                note={note?.(manga)}
                selection={
                  selection ? { active: true, selected: selection.ids.has(manga.id), toggle: (event) => selection.toggle(manga.id, event) } : undefined
                }
                onStartSelection={onStartSelection && (() => onStartSelection(manga.id))}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

export const GridSkeleton = ({ count = 18 }: { count?: number }) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(var(--k-cover),1fr))] gap-x-4.5 gap-y-6 max-sm:grid-cols-3 max-sm:gap-x-3">
    {Array.from({ length: count }, (_, index) => (
      <CardSkeleton key={index} />
    ))}
  </div>
)
