import { Dices, Plug, SearchX, ShieldCheck, SlidersHorizontal, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { PUBLICATION_LABELS } from '@shared/library-query'
import { publisher as publisherById, PUBLISHERS, type PublisherId } from '@shared/publishers'
import type { ShelfId, Tag, TagGroup } from '@shared/types'
import { FreeComics } from '@/components/FreeComics'
import { HiddenNote } from '@/components/HiddenNote'
import { GridSkeleton, MangaGrid } from '@/components/MangaGrid'
import { OnlineShelf } from '@/components/OnlineShelf'
import { OwnSourceLinks } from '@/components/OwnSources'
import { Page } from '@/components/Page'
import { call } from '@/lib/api'
import { DEMOGRAPHIC_LABELS } from '@/lib/labels'
import { navigation, usePageState } from '@/lib/navigation'
import { isTouch, isWeb } from '@/lib/platform'
import { uniqueById, useDiscover, useHidden, useLiveCards, useMore, useShelf, useSources, useTags } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Chip, Segmented, Select, Switch } from '@/ui/Controls'
import { EmptyState, ErrorState, RestMissing, Skeleton } from '@/ui/Feedback'
import { Popover } from '@/ui/Popover'
import { Tooltip } from '@/ui/Tooltip'
import { cycleTag, DEMOGRAPHICS, EMPTY_QUERY, excludeTag, isFiltered, ORIGINS, quickGenres, SORTS, STATUSES, tagLabel, toggled, type Query } from './discover/filters'

const SHELVES: { id: ShelfId; all?: Partial<Query> }[] = [
  { id: 'official', all: { publisher: 'mangamillion' } },
  { id: 'trending' },
  { id: 'popularWeek', all: { sort: 'popular' } },
  { id: 'recommended' },
  { id: 'latest', all: { sort: 'latest' } },
  { id: 'newReleases', all: { sort: 'newest' } },
  { id: 'completed', all: { status: ['completed'], sort: 'rating' } }
]

export default function Discover({ tag, publisher }: { tag?: string; publisher?: PublisherId }) {
  const [query, setQuery] = usePageState<Query>('query', { ...EMPTY_QUERY, ...(tag ? { includedTags: [tag] } : {}), ...(publisher ? { publisher } : {}) })
  /** "Show all" on a row leads to results even when its order is the usual one. */
  const [listing, setListing] = usePageState('listing', tag !== undefined)
  const { data: sources = [] } = useSources()
  const tags = useTags(null)
  const online = sources.some((source) => source.enabled && source.capabilities.includes('popular'))
  const showing = listing || isFiltered(query)

  const change = (next: Query) => {
    setQuery(next)
    if (!isFiltered(next)) setListing(false)
  }

  return (
    <Page title="Discover" ja="発見" description={<SourceLine />} actions={online && <SurpriseMe />}>
      {!__WEB__ && <OwnSourceLinks />}
      {!online ? (
        <>
          <EmptyState
            icon={Plug}
            title="No online source is switched on"
            actions={
              <Button variant="primary" onClick={() => navigation.go({ page: 'sources' })}>
                Open Sources
              </Button>
            }
          >
            Turn on MangaDex, or another source that can be browsed, to find new manga here.
          </EmptyState>
          <FreeComics />
        </>
      ) : (
        <>
          <Filters query={query} tags={tags.data} onChange={change} showing={showing} />
          {showing ? (
            <Results
              query={query}
              onClear={() => {
                setQuery(EMPTY_QUERY)
                setListing(false)
              }}
            />
          ) : (
            <Shelves
              onShowAll={(all) => {
                setQuery({ ...EMPTY_QUERY, ...all })
                setListing(true)
              }}
            />
          )}
        </>
      )}
    </Page>
  )
}

/** Says where all of this comes from, and which filter is protecting it. */
function SourceLine() {
  const { data: shelf } = useShelf('trending')
  const { contentFilter } = useSection('sources')
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {shelf && !isWeb ? `Most of this comes from ${shelf.sourceName}.` : 'Find something new to read.'}
      <button type="button" onClick={() => navigation.go({ page: 'settings', section: 'sources' })} className="inline-flex items-center gap-1.5 text-faint transition-colors hover:text-ink">
        <ShieldCheck size={14} /> {contentFilter === 'safe' ? 'All-ages titles only' : 'All-ages and teen titles'}
      </button>
    </span>
  )
}

function SurpriseMe() {
  const [busy, setBusy] = useState(false)
  const roll = async () => {
    setBusy(true)
    const manga = await attempt(call('discover.random'))
    setBusy(false)
    if (manga) navigation.openManga(manga.id)
  }
  return (
    <Tooltip label="Opens a random title you can read">
      <Button icon={Dices} busy={busy} onClick={() => void roll()}>
        Surprise me
      </Button>
    </Tooltip>
  )
}

function Shelves({ onShowAll }: { onShowAll: (query: Partial<Query>) => void }) {
  const trending = useShelf('trending')
  const popular = useShelf('popularWeek')
  if (trending.isError && popular.isError) {
    return (
      <ErrorState
        error={trending.error}
        onRetry={() => {
          void trending.refetch()
          void popular.refetch()
        }}
      />
    )
  }
  return (
    <div className="flex flex-col gap-11">
      {SHELVES.map(({ id, all }) => (
        <OnlineShelf
          key={id}
          id={id}
          actions={
            all && (
              <Button variant="ghost" size="sm" onClick={() => onShowAll(all)}>
                Show all
              </Button>
            )
          }
        />
      ))}
      {!__WEB__ && <FreeComics />}
    </div>
  )
}

// ─── Filters ────────────────────────────────────────────────────────────────

interface FiltersProps {
  query: Query
  tags: Tag[] | undefined
  onChange: (query: Query) => void
  showing: boolean
}

function Filters({ query, tags, onChange, showing }: FiltersProps) {
  const quick = useMemo(() => quickGenres(tags ?? []), [tags])
  const quickIds = new Set(quick.map((tag) => tag.id))
  // Anything picked in the panel joins the row, so what is being filtered on is always in sight.
  const others = (tags ?? []).filter((tag) => !quickIds.has(tag.id) && (query.includedTags.includes(tag.id) || query.excludedTags.includes(tag.id)))
  const chip = (tag: Tag) => (
    <Chip
      key={tag.id}
      selected={query.includedTags.includes(tag.id)}
      excluded={query.excludedTags.includes(tag.id)}
      title={isTouch() ? undefined : 'Click to include, click again or right-click to exclude'}
      onClick={() => onChange(cycleTag(query, tag.id))}
      onContextMenu={() => onChange(excludeTag(query, tag.id))}
    >
      {tagLabel(tag)}
    </Chip>
  )
  return (
    <div className="mb-9 max-sm:mb-6">
      <div className="flex flex-wrap items-center gap-1.5 max-sm:-mx-(--k-gutter) max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-gutter max-sm:no-scrollbar max-sm:*:shrink-0">
        {tags ? quick.map(chip) : Array.from({ length: 15 }, (_, index) => <Skeleton key={index} className="h-7.5 w-22" />)}
        {others.map(chip)}
        <AllFilters query={query} tags={tags ?? []} onChange={onChange} />
      </div>
      {showing && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Select label="Sort by" value={query.sort} options={SORTS} onChange={(sort) => onChange({ ...query, sort })} className="w-44" />
          {query.includedTags.length > 1 && (
            <Segmented
              label="Match"
              value={query.tagMode}
              onChange={(tagMode) => onChange({ ...query, tagMode })}
              options={[
                { value: 'AND', label: 'All of these' },
                { value: 'OR', label: 'Any of these' }
              ]}
            />
          )}
          {query.demographics.map((entry) => (
            <Chip key={entry} selected title="Remove this filter" onClick={() => onChange({ ...query, demographics: toggled(query.demographics, entry) })}>
              {DEMOGRAPHIC_LABELS[entry]} <X size={13} />
            </Chip>
          ))}
          {query.status.map((entry) => (
            <Chip key={entry} selected title="Remove this filter" onClick={() => onChange({ ...query, status: toggled(query.status, entry) })}>
              {PUBLICATION_LABELS[entry]} <X size={13} />
            </Chip>
          ))}
          {query.publisher && (
            <Chip selected title="Remove this filter" onClick={() => onChange({ ...query, publisher: null })}>
              Free on {publisherById(query.publisher).name} <X size={13} />
            </Chip>
          )}
          {query.year !== null && (
            <Chip selected title="Remove this filter" onClick={() => onChange({ ...query, year: null })}>
              {query.year} <X size={13} />
            </Chip>
          )}
          {query.originalLanguages.map((entry) => (
            <Chip key={entry} selected title="Remove this filter" onClick={() => onChange({ ...query, originalLanguages: toggled(query.originalLanguages, entry) })}>
              From {ORIGINS.find((origin) => origin.value === entry)?.label ?? entry} <X size={13} />
            </Chip>
          ))}
        </div>
      )}
    </div>
  )
}

const GROUPS: { id: TagGroup; label: string }[] = [
  { id: 'genre', label: 'Genres' },
  { id: 'theme', label: 'Themes' },
  { id: 'format', label: 'Format' },
  { id: 'content', label: 'Content' }
]

const THIS_YEAR = new Date().getFullYear()
const YEARS = [{ value: 'any', label: 'Any year' }, ...Array.from({ length: THIS_YEAR - 1969 }, (_, index) => String(THIS_YEAR - index)).map((value) => ({ value, label: value }))]

/** The publishers whose free chapters the source of this page knows. */
function usePublishers() {
  const { data: sources = [] } = useSources()
  const { preferredLanguages } = useSection('general')
  const [source] = sources
    .filter((entry) => entry.enabled && entry.capabilities.includes('popular'))
    .toSorted((a, b) => Number(b.preferred) - Number(a.preferred) || a.position - b.position)
  if (!source?.capabilities.includes('official')) return []
  const languages = source.languages.length ? source.languages : preferredLanguages
  return PUBLISHERS.filter(({ id }) => id !== 'mangamillion' || languages.includes('en'))
}

function AllFilters({ query, tags, onChange }: { query: Query; tags: Tag[]; onChange: (query: Query) => void }) {
  const publishers = usePublishers()
  return (
    <Popover
      title="All filters"
      align="end"
      className="w-140 max-w-[calc(100vw-2rem)]"
      trigger={
        <Button variant="ghost" size="sm" icon={SlidersHorizontal}>
          All filters
        </Button>
      }
    >
      <div className="flex max-h-[66vh] min-h-0 flex-col gap-5 overflow-y-auto p-5 max-sm:max-h-none max-sm:pt-2">
        <div className="grid grid-cols-2 gap-5 max-sm:grid-cols-1">
          <Group title="Made for">
            {DEMOGRAPHICS.map((entry) => (
              <Chip key={entry} selected={query.demographics.includes(entry)} onClick={() => onChange({ ...query, demographics: toggled(query.demographics, entry) })}>
                {DEMOGRAPHIC_LABELS[entry]}
              </Chip>
            ))}
          </Group>
          <Group title="Publication">
            {STATUSES.map((entry) => (
              <Chip key={entry} selected={query.status.includes(entry)} onClick={() => onChange({ ...query, status: toggled(query.status, entry) })}>
                {PUBLICATION_LABELS[entry]}
              </Chip>
            ))}
          </Group>
          <Group title="Comes from">
            {ORIGINS.map((origin) => (
              <Chip key={origin.value} selected={query.originalLanguages.includes(origin.value)} onClick={() => onChange({ ...query, originalLanguages: toggled(query.originalLanguages, origin.value) })}>
                {origin.label}
              </Chip>
            ))}
          </Group>
          {publishers.length > 0 && (
            <Group title="Free from the publisher">
              {publishers.map(({ id, name }) => (
                <Chip key={id} selected={query.publisher === id} onClick={() => onChange({ ...query, publisher: query.publisher === id ? null : id })}>
                  {name}
                </Chip>
              ))}
            </Group>
          )}
          <Group title="First published">
            <Select label="First published" value={query.year === null ? 'any' : String(query.year)} options={YEARS} onChange={(value) => onChange({ ...query, year: value === 'any' ? null : Number(value) })} />
          </Group>
        </div>
        <label className="flex items-center justify-between gap-6 text-sm">
          <span>
            Only titles I can read
            <span className="block text-xs text-faint">With chapters in the languages you chose</span>
          </span>
          <Switch label="Only titles I can read" checked={query.onlyReadable} onChange={(onlyReadable) => onChange({ ...query, onlyReadable })} />
        </label>
        {GROUPS.map(({ id, label }) => {
          const group = tags.filter((tag) => tag.group === id)
          return (
            group.length > 0 && (
              <Group key={id} title={label}>
                {group.map((tag) => (
                  <Chip
                    key={tag.id}
                    selected={query.includedTags.includes(tag.id)}
                    excluded={query.excludedTags.includes(tag.id)}
                    onClick={() => onChange(cycleTag(query, tag.id))}
                    onContextMenu={() => onChange(excludeTag(query, tag.id))}
                  >
                    {tagLabel(tag)}
                  </Chip>
                ))}
              </Group>
            )
          )
        })}
      </div>
    </Popover>
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-2 text-[0.8125rem] font-medium text-muted">{title}</h3>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </section>
)

// ─── Results ────────────────────────────────────────────────────────────────

function Results({ query, onClear }: { query: Query; onClear: () => void }) {
  const list = useDiscover(query)
  const { data, error, isPending, isFetchingNextPage, isRefetching, refetch, isPlaceholderData } = list
  const { onEnd, retry } = useMore(list)
  const items = useLiveCards(useMemo(() => uniqueById(data?.pages.flatMap((page) => page.items) ?? []), [data]))
  const total = data?.pages[0]?.total ?? 0
  // A publisher's list is where someone would miss a famous title.
  const { data: hidden } = useHidden(query, !!query.publisher && data !== undefined && !isPlaceholderData)
  const note = query.publisher ? <HiddenNote hidden={hidden} className="mb-5" /> : null

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (isPending) return <GridSkeleton />
  if (items.length === 0) {
    return (
      <>
        {note}
        <EmptyState icon={SearchX} title="Nothing fits all of that" ja="見つかりません" actions={<Button onClick={onClear}>Clear filters</Button>}>
          Drop a filter or two, or match any of the genres instead of all of them.
        </EmptyState>
      </>
    )
  }
  return (
    <div className={isRefetching ? 'opacity-55 transition-opacity' : 'transition-opacity'}>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[0.8125rem] text-muted tabular-nums">{total.toLocaleString('en')} titles</p>
        <Button variant="ghost" size="sm" icon={X} onClick={onClear}>
          Back to Discover
        </Button>
      </div>
      {note}
      <MangaGrid items={items} onEnd={onEnd} loadingMore={isFetchingNextPage} />
      <RestMissing onRetry={retry} />
    </div>
  )
}
