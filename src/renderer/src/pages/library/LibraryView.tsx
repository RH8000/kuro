import {
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  FolderPlus,
  Heart,
  LayoutGrid,
  LibraryBig,
  ListChecks,
  RefreshCw,
  Rows3,
  SearchX,
  Shuffle,
  SlidersHorizontal,
  Tag,
  Trash2
} from 'lucide-react'
import { useDeferredValue, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  CATEGORIES,
  defaultDescending,
  EMPTY_FILTERS,
  filterLibrary,
  inCategory,
  SORT_LABELS,
  sortLibrary,
  type LibraryCategory,
  type LibraryFilters
} from '@shared/library-query'
import type { LibrarySort } from '@shared/settings'
import type { LibraryItem } from '@shared/types'
import { GridSkeleton, MangaGrid, type Selection } from '@/components/MangaGrid'
import { collectionItems, statusItems } from '@/components/mangaMenu'
import { SelectionBar } from '@/components/SelectionBar'
import { checkForUpdates, removeFromLibrary, setStatus } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { openDialog } from '@/lib/dialogs'
import { usePageState } from '@/lib/navigation'
import { isTouch, isWeb } from '@/lib/platform'
import { useSourceNames } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Segmented, Select, Slider, Switch } from '@/ui/Controls'
import { EmptyState } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'
import { openMenu } from '@/ui/Menu'
import { Popover } from '@/ui/Popover'
import { ActiveFilters, clearFilters, countFilters, FilterButton } from './FilterPanel'
import { ListView } from './ListView'

const SORTS = (Object.keys(SORT_LABELS) as LibrarySort[]).map((value) => ({ value, label: SORT_LABELS[value] }))

interface LibraryViewProps {
  /** Undefined while the library is still being read. */
  items: LibraryItem[] | undefined
  /** Shows a tab for every category. */
  tabs?: boolean
  /** A genre to start with. */
  initialTag?: string
  /** What to say when there is nothing at all, before any filter. */
  empty: ReactNode
  /** Extra actions for the selection, such as taking things out of a collection. */
  selectionActions?: (ids: string[], done: () => void) => ReactNode
  hideCollections?: boolean
}

/** The library with its tabs, search, filters, sorting and bulk editing. Also used for a single collection. */
export function LibraryView({ items, tabs, initialTag, empty, selectionActions, hideCollections }: LibraryViewProps) {
  const { view, sort, descending, showSource } = useSection('library')
  const [filters, setFilters] = usePageState<LibraryFilters>('filters', initialTag ? { ...EMPTY_FILTERS, includeTags: [initialTag] } : EMPTY_FILTERS)
  const [seed, setSeed] = usePageState('seed', 1)
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  const anchor = useRef<string | null>(null)
  const nameOf = useSourceNames()
  // Typing stays smooth in a very large library: the list may arrive a moment after the letters.
  const applied = useDeferredValue(filters)
  const shown = useMemo(
    () => sortLibrary(filterLibrary(items ?? [], applied), sort, descending, seed),
    [items, applied, sort, descending, seed]
  )

  const start = (id: string) => {
    anchor.current = id
    setSelected(new Set([id]))
  }
  const toggle = (id: string, event: MouseEvent) => {
    setSelected((current) => {
      const next = new Set(current ?? [])
      const from = event.shiftKey && anchor.current ? shown.findIndex((item) => item.id === anchor.current) : -1
      if (from >= 0) {
        const to = shown.findIndex((item) => item.id === id)
        for (const item of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(item.id)
      } else if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    anchor.current = id
  }
  const selection: Selection | null = selected && { ids: selected, toggle }

  if (items?.length === 0) return empty

  return (
    <>
      {tabs && <Tabs items={items ?? []} value={filters.category} onChange={(category) => setFilters({ ...filters, category })} />}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <SearchInput
          value={filters.text}
          onChange={(text) => setFilters({ ...filters, text })}
          placeholder="Title, author or tag"
          aria-label="Search your library"
          className="mr-auto w-72 max-sm:w-full"
        />
        <FilterButton items={items ?? []} filters={filters} onChange={setFilters} showCollections={!hideCollections} />
        <Select
          label="Sort by"
          value={sort}
          options={SORTS}
          onChange={(next) => {
            if (next === 'random') setSeed(seed + 1)
            void updateSettings({ library: { sort: next, descending: defaultDescending(next) } })
          }}
          className="w-44"
        />
        {sort === 'random' ? (
          <IconButton icon={Shuffle} label="Shuffle again" onClick={() => setSeed(seed + 1)} />
        ) : (
          <IconButton
            icon={descending ? ArrowDownWideNarrow : ArrowDownNarrowWide}
            label={descending ? 'Descending' : 'Ascending'}
            onClick={() => void updateSettings({ library: { descending: !descending } })}
          />
        )}
        <Segmented
          label="Layout"
          iconsOnly
          value={view}
          onChange={(next) => void updateSettings({ library: { view: next } })}
          options={[
            { value: 'grid', label: 'Covers', icon: LayoutGrid },
            { value: 'list', label: 'List', icon: Rows3 }
          ]}
        />
        <DisplayOptions />
        <IconButton icon={ListChecks} label="Select several" active={selected !== null} onClick={() => setSelected(selected ? null : new Set())} />
      </div>
      <ActiveFilters filters={filters} onChange={setFilters} />

      {!items ? (
        <GridSkeleton />
      ) : shown.length === 0 ? (
        <NothingFound filters={filters} onClear={() => setFilters({ ...clearFilters(filters), text: '' })} />
      ) : view === 'grid' ? (
        <MangaGrid items={shown} selection={selection} onStartSelection={start} note={showSource && !isWeb ? (manga) => nameOf(manga.sourceId) : undefined} />
      ) : (
        <ListView items={shown} selection={selection} onStartSelection={start} />
      )}

      {selected && (
        <Actions
          items={(items ?? []).filter((item) => selected.has(item.id))}
          onSelectAll={() => setSelected(new Set(shown.map((item) => item.id)))}
          onClose={() => setSelected(null)}
        >
          {selectionActions?.([...selected], () => setSelected(null))}
        </Actions>
      )}
    </>
  )
}

function Tabs({ items, value, onChange }: { items: LibraryItem[]; value: LibraryCategory; onChange: (category: LibraryCategory) => void }) {
  const counts = useMemo(() => new Map(CATEGORIES.map(({ id }) => [id, items.filter((item) => inCategory(item, id)).length])), [items])
  return (
    <div role="tablist" aria-label="Categories" className="-mx-3 mb-6 max-sm:mb-4 flex gap-0.5 overflow-x-auto border-b border-line no-scrollbar">
      {CATEGORIES.map(({ id, label }) => {
        const count = counts.get(id) ?? 0
        const active = value === id
        // An empty "Uncategorised" is only noise.
        if (id === 'uncategorised' && count === 0 && !active) return null
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={cn(
              'relative flex h-10 shrink-0 items-center gap-2 px-3 text-sm transition-colors',
              active ? 'font-medium text-ink' : 'text-muted hover:text-ink'
            )}
          >
            {label}
            <span className={cn('text-xs tabular-nums', active ? 'text-accent-text' : 'text-faint')}>{count}</span>
            {active && <span className="absolute inset-x-3 bottom-0 h-0.75 -skew-x-24 rounded-full bg-accent" />}
          </button>
        )
      })}
    </div>
  )
}

function DisplayOptions() {
  const { coverSize } = useSection('appearance')
  const { showUnread, showProgress, showSource, view } = useSection('library')
  const options = [
    { label: 'Unread count', value: showUnread, set: (next: boolean) => updateSettings({ library: { showUnread: next } }) },
    { label: 'Progress line', value: showProgress, set: (next: boolean) => updateSettings({ library: { showProgress: next } }) },
    // All of them come from the one catalogue there is on the website.
    ...(isWeb ? [] : [{ label: 'Source', value: showSource, set: (next: boolean) => updateSettings({ library: { showSource: next } }) }])
  ]
  return (
    <Popover title="Display options" className="w-72 p-4 max-sm:px-5 max-sm:pt-2 max-sm:pb-6" trigger={<button type="button" aria-label="Display options" title="Display options" className="grid size-9 place-items-center rounded-[10px] text-muted transition-colors hover:bg-ink/6 hover:text-ink"><SlidersHorizontal size={18} /></button>}>
      <div className="flex flex-col gap-4">
        {view === 'grid' && (
          <div>
            <p className="mb-1.5 text-[0.8125rem] font-medium text-muted">Cover size</p>
            <Slider label="Cover size" min={120} max={280} step={4} value={coverSize} onChange={(next) => void updateSettings({ appearance: { coverSize: next } })} format={(value) => `${value}px`} />
          </div>
        )}
        {options.map((option) => (
          <label key={option.label} className="flex items-center justify-between text-sm">
            {option.label}
            <Switch label={option.label} checked={option.value} onChange={(next) => void option.set(next)} />
          </label>
        ))}
      </div>
    </Popover>
  )
}

function NothingFound({ filters, onClear }: { filters: LibraryFilters; onClear: () => void }) {
  const filtered = countFilters(filters) > 0 || filters.text.trim() !== ''
  const category = CATEGORIES.find((entry) => entry.id === filters.category)
  if (!filtered) {
    return (
      <EmptyState icon={LibraryBig} title={`Nothing in ${category?.label ?? 'this list'}`} ja="まだ何もありません">
        {isTouch() ? 'Press and hold' : 'Right-click'} a cover anywhere in Kuro and choose Category to sort it in here.
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={SearchX} title="Nothing matches" ja="見つかりません" actions={<Button onClick={onClear}>Clear filters</Button>}>
      Try fewer filters or a different spelling. Alternative and Japanese titles work too.
    </EmptyState>
  )
}

interface ActionsProps {
  items: LibraryItem[]
  onSelectAll: () => void
  onClose: () => void
  children?: ReactNode
}

/** What can be done to everything that is selected. */
function Actions({ items, onSelectAll, onClose, children }: ActionsProps) {
  const ids = items.map((item) => item.id)
  const none = ids.length === 0
  const allFavourite = !none && items.every((item) => item.favourite)
  return (
    <SelectionBar count={ids.length} onSelectAll={onSelectAll} onClose={onClose}>
      <Button
        variant="ghost"
        size="sm"
        icon={LibraryBig}
        disabled={none}
        onClick={(event) => {
          const shared = items.every((item) => item.libraryStatus === items[0]!.libraryStatus) ? items[0]!.libraryStatus : undefined
          openMenu(event, () => statusItems(shared, (status) => void setStatus(ids, status).then(onClose)))
        }}
      >
        Category
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon={FolderPlus}
        disabled={none}
        onClick={(event) => openMenu(event, () => collectionItems(ids, (collection) => items.every((item) => item.collectionIds.includes(collection.id))))}
      >
        Collections
      </Button>
      <Button variant="ghost" size="sm" icon={Tag} disabled={none} onClick={() => openDialog({ kind: 'tags', ids })}>
        Tags
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon={Heart}
        disabled={none}
        onClick={() => void attempt(call('library.setFavourite', { ids, favourite: !allFavourite })).then(onClose)}
      >
        {allFavourite ? 'Unfavourite' : 'Favourite'}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon={RefreshCw}
        disabled={none}
        onClick={() => {
          void checkForUpdates(ids)
          onClose()
        }}
      >
        Update
      </Button>
      {children}
      <Button variant="danger" size="sm" icon={Trash2} disabled={none} onClick={() => void removeFromLibrary(items).then((removed) => removed && onClose())}>
        Remove
      </Button>
    </SelectionBar>
  )
}
