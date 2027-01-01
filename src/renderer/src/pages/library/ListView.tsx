import { useVirtualizer } from '@tanstack/react-virtual'
import { Ellipsis, Heart, Play, Star } from 'lucide-react'
import { useRef, type MouseEvent } from 'react'
import { formatRelative } from '@shared/format'
import { PUBLICATION_LABELS, STATUS_LABELS } from '@shared/library-query'
import type { LibraryItem } from '@shared/types'
import { Cover } from '@/components/Cover'
import type { Selection } from '@/components/MangaGrid'
import { mangaMenu } from '@/components/mangaMenu'
import { startReading } from '@/lib/actions'
import { cn } from '@/lib/cn'
import { navigation } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { useSourceNames } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { useListBox, useScroller } from '@/shell/scroller'
import { IconButton } from '@/ui/Button'
import { Checkbox } from '@/ui/Controls'
import { ProgressBar } from '@/ui/Feedback'
import { openMenu } from '@/ui/Menu'

const ROW = 82
/** Columns give way one by one as the window gets narrower. */
const COLUMNS =
  'grid items-center gap-x-5 max-sm:gap-x-3 grid-cols-[minmax(0,1fr)_2.25rem] @md:grid-cols-[minmax(0,1fr)_9rem_5rem] @3xl:grid-cols-[minmax(0,1fr)_7rem_11rem_5rem] @5xl:grid-cols-[minmax(0,1fr)_7.5rem_12rem_4.5rem_7.5rem_5rem]'

interface ListViewProps {
  items: LibraryItem[]
  selection: Selection | null
  onStartSelection: (id: string) => void
}

export function ListView({ items, selection, onStartSelection }: ListViewProps) {
  const scroller = useScroller()
  const list = useRef<HTMLDivElement>(null)
  const { margin } = useListBox(list)
  const showSource = useSection('library').showSource && !isWeb
  const nameOf = useSourceNames()
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller,
    estimateSize: () => ROW,
    getItemKey: (index) => items[index]!.id,
    overscan: 6,
    scrollMargin: margin
  })

  return (
    <div className="@container -mx-3">
      <div className={cn(COLUMNS, 'border-b border-line px-3 pb-2 text-xs font-medium text-faint')}>
        <span>Title</span>
        <span className="hidden @3xl:block">Category</span>
        <span className="hidden @md:block">Progress</span>
        <span className="hidden @5xl:block">Rating</span>
        <span className="hidden @5xl:block">Last read</span>
      </div>
      <div ref={list} role="list" className="relative mt-1" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((row) => {
          const manga = items[row.index]!
          return (
            <div key={row.key} role="listitem" className="absolute inset-x-0 top-0" style={{ height: row.size, transform: `translateY(${row.start - margin}px)` }}>
              <Entry
                manga={manga}
                source={showSource ? nameOf(manga.sourceId) : null}
                selected={selection ? selection.ids.has(manga.id) : null}
                onToggle={(event) => selection?.toggle(manga.id, event)}
                onStartSelection={() => onStartSelection(manga.id)}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface EntryProps {
  manga: LibraryItem
  source: string | null
  selected: boolean | null
  onToggle: (event: MouseEvent) => void
  onStartSelection: () => void
}

function Entry({ manga, source, selected, onToggle, onStartSelection }: EntryProps) {
  const selecting = selected !== null
  const open = (event: MouseEvent) => {
    if (selecting) onToggle(event)
    else if (event.ctrlKey) onStartSelection()
    else navigation.openManga(manga.id)
  }
  return (
    <div
      data-manga={manga.id}
      onContextMenu={(event) => openMenu(event, () => mangaMenu(manga, { onStartSelection }), manga.title)}
      className={cn('group relative h-full rounded-xl px-3 transition-colors hover:bg-ink/5', COLUMNS, selected && 'bg-accent/12 hover:bg-accent/16')}
    >
      <button type="button" aria-label={manga.title} onClick={open} className="absolute inset-0 rounded-xl -outline-offset-2" />
      <div className="pointer-events-none relative flex min-w-0 items-center gap-4">
        {selecting && <Checkbox checked={selected} onChange={() => undefined} label={`Select ${manga.title}`} />}
        <Cover src={manga.cover} title="" size="small" className="h-16 w-11 shrink-0 rounded-md" />
        <div className="min-w-0">
          <p className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{manga.title}</span>
            {manga.favourite && <Heart size={13} className="shrink-0 fill-accent-soft text-accent-soft" />}
          </p>
          <p className="mt-0.5 truncate text-xs text-faint">
            {[manga.authors[0], manga.status !== 'unknown' && PUBLICATION_LABELS[manga.status], source, manga.downloadedCount > 0 && `${manga.downloadedCount} saved`].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted tabular-nums @md:hidden">
            {manga.readCount} of {manga.totalCount} read
            {manga.unreadCount > 0 && <span className="font-medium text-accent-text"> · {manga.unreadCount} unread</span>}
          </p>
        </div>
      </div>
      <span className="pointer-events-none relative hidden truncate text-[0.8125rem] text-muted @3xl:block">
        {manga.libraryStatus ? STATUS_LABELS[manga.libraryStatus] : 'None'}
      </span>
      <div className="pointer-events-none relative hidden @md:block">
        <p className="mb-1.5 flex justify-between text-xs text-muted tabular-nums">
          <span>
            {manga.readCount} of {manga.totalCount}
          </span>
          {manga.unreadCount > 0 && <span className="font-medium text-accent-text">{manga.unreadCount} unread</span>}
        </p>
        <ProgressBar
          value={manga.totalCount ? (manga.readCount + manga.continueProgress) / manga.totalCount : 0}
          label="Chapters read"
          tone={manga.totalCount > 0 && manga.unreadCount === 0 ? 'success' : 'accent'}
        />
      </div>
      <span className="pointer-events-none relative hidden items-center gap-1.5 text-[0.8125rem] text-muted tabular-nums @5xl:flex">
        {manga.personalRating !== null && (
          <>
            <Star size={13} className="fill-accent-soft text-accent-soft" /> {manga.personalRating}
          </>
        )}
      </span>
      <span className="pointer-events-none relative hidden truncate text-[0.8125rem] text-faint @5xl:block">{manga.lastReadAt ? formatRelative(manga.lastReadAt) : 'Not yet'}</span>
      <div className="relative flex justify-end gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100">
        {!selecting && (
          <>
            <IconButton icon={Play} label={manga.continueLabel ? `Read ${manga.continueLabel}` : 'Read'} size="sm" iconClassName="fill-current" className="@max-md:hidden" onClick={() => void startReading(manga)} />
            <IconButton icon={Ellipsis} label="More options" size="sm" onClick={(event) => openMenu(event, () => mangaMenu(manga, { onStartSelection }), manga.title)} />
          </>
        )}
      </div>
    </div>
  )
}
