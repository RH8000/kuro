import { ListFilter, X } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { languageName } from '@shared/format'
import { EMPTY_FILTERS, PUBLICATION_LABELS, type LibraryFilters } from '@shared/library-query'
import type { LibraryItem, MangaStatus } from '@shared/types'
import { useCollections, useSourceNames } from '@/lib/query'
import { Button } from '@/ui/Button'
import { Chip, Switch } from '@/ui/Controls'
import { Popover } from '@/ui/Popover'

type Change = (filters: LibraryFilters) => void

const toggled = <T,>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value])

/** How many things are being filtered on, leaving out the search text and the open tab. */
export const countFilters = (filters: LibraryFilters): number =>
  filters.includeTags.length +
  filters.excludeTags.length +
  filters.customTags.length +
  filters.statuses.length +
  filters.sources.length +
  filters.languages.length +
  Number(filters.unreadOnly) +
  Number(filters.collectionId !== null)

export const clearFilters = (filters: LibraryFilters): LibraryFilters => ({ ...EMPTY_FILTERS, category: filters.category, text: filters.text })

/** The values that occur in the library, most common first, so no filter leads nowhere. */
function useFacets(items: LibraryItem[]) {
  return useMemo(() => {
    const count = (pick: (item: LibraryItem) => string[]) => {
      const totals = new Map<string, number>()
      for (const item of items) for (const value of pick(item)) totals.set(value, (totals.get(value) ?? 0) + 1)
      return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => value)
    }
    return {
      tags: count((item) => item.tags),
      customTags: count((item) => item.customTags),
      statuses: count((item) => [item.status]) as MangaStatus[],
      sources: count((item) => [item.sourceId]),
      languages: count((item) => item.languages)
    }
  }, [items])
}

interface FilterPanelProps {
  items: LibraryItem[]
  filters: LibraryFilters
  onChange: Change
  /** Hidden where a collection is already open. */
  showCollections: boolean
}

export function FilterButton({ items, filters, onChange, showCollections }: FilterPanelProps) {
  const active = countFilters(filters)
  const facets = useFacets(items)
  const nameOf = useSourceNames()
  const { data: collections = [] } = useCollections()

  /** Left click asks for a genre, a second click leaves it out, a third forgets it. */
  const cycleTag = (tag: string) => {
    const { includeTags, excludeTags } = filters
    if (includeTags.includes(tag)) onChange({ ...filters, includeTags: toggled(includeTags, tag), excludeTags: [...excludeTags, tag] })
    else if (excludeTags.includes(tag)) onChange({ ...filters, excludeTags: toggled(excludeTags, tag) })
    else onChange({ ...filters, includeTags: [...includeTags, tag] })
  }

  return (
    <Popover
      title="Filter"
      className="w-104"
      trigger={
        <Button icon={ListFilter}>
          Filter
          {active > 0 && <span className="-mr-1 rounded-md bg-accent px-1.5 text-xs leading-5 text-on-accent tabular-nums">{active}</span>}
        </Button>
      }
    >
      <div className="flex max-h-[70vh] min-h-0 flex-col gap-5 overflow-y-auto p-5 max-sm:max-h-none max-sm:pt-2">
        <label className="flex items-center justify-between text-sm">
          Only with unread chapters
          <Switch label="Only with unread chapters" checked={filters.unreadOnly} onChange={(unreadOnly) => onChange({ ...filters, unreadOnly })} />
        </label>
        {facets.tags.length > 0 && (
          <Group title="Genres and themes" hint="Once to include, twice to exclude">
            {facets.tags.map((tag) => (
              <Chip key={tag} selected={filters.includeTags.includes(tag)} excluded={filters.excludeTags.includes(tag)} onClick={() => cycleTag(tag)}>
                {tag}
              </Chip>
            ))}
          </Group>
        )}
        {facets.customTags.length > 0 && (
          <Group title="Your tags">
            {facets.customTags.map((tag) => (
              <Chip key={tag} selected={filters.customTags.includes(tag)} onClick={() => onChange({ ...filters, customTags: toggled(filters.customTags, tag) })}>
                {tag}
              </Chip>
            ))}
          </Group>
        )}
        {showCollections && collections.length > 0 && (
          <Group title="Collection">
            {collections.map((collection) => (
              <Chip
                key={collection.id}
                selected={filters.collectionId === collection.id}
                onClick={() => onChange({ ...filters, collectionId: filters.collectionId === collection.id ? null : collection.id })}
              >
                <span className="size-2 rounded-full" style={{ background: collection.color }} />
                {collection.name}
              </Chip>
            ))}
          </Group>
        )}
        {facets.statuses.length > 1 && (
          <Group title="Publication">
            {facets.statuses.map((status) => (
              <Chip key={status} selected={filters.statuses.includes(status)} onClick={() => onChange({ ...filters, statuses: toggled(filters.statuses, status) })}>
                {PUBLICATION_LABELS[status]}
              </Chip>
            ))}
          </Group>
        )}
        {facets.sources.length > 1 && (
          <Group title="Source">
            {facets.sources.map((source) => (
              <Chip key={source} selected={filters.sources.includes(source)} onClick={() => onChange({ ...filters, sources: toggled(filters.sources, source) })}>
                {nameOf(source)}
              </Chip>
            ))}
          </Group>
        )}
        {facets.languages.length > 1 && (
          <Group title="Language">
            {facets.languages.map((language) => (
              <Chip key={language} selected={filters.languages.includes(language)} onClick={() => onChange({ ...filters, languages: toggled(filters.languages, language) })}>
                {languageName(language)}
              </Chip>
            ))}
          </Group>
        )}
      </div>
      {active > 0 && (
        <div className="shrink-0 border-t border-line p-2">
          <Button variant="ghost" className="w-full" onClick={() => onChange(clearFilters(filters))}>
            Clear filters
          </Button>
        </div>
      )}
    </Popover>
  )
}

const Group = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-2 flex items-baseline justify-between text-[0.8125rem] font-medium text-muted">
      {title}
      {hint && <span className="text-xs font-normal text-faint">{hint}</span>}
    </h3>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </section>
)

/** What is being filtered on, each with a way to drop it. */
export function ActiveFilters({ filters, onChange }: { filters: LibraryFilters; onChange: Change }) {
  const nameOf = useSourceNames()
  const { data: collections = [] } = useCollections()
  const collection = collections.find((entry) => entry.id === filters.collectionId)
  const chips: { key: string; label: string; excluded?: boolean; next: LibraryFilters }[] = [
    ...(filters.unreadOnly ? [{ key: 'unread', label: 'Unread', next: { ...filters, unreadOnly: false } }] : []),
    ...filters.includeTags.map((tag) => ({ key: `+${tag}`, label: tag, next: { ...filters, includeTags: toggled(filters.includeTags, tag) } })),
    ...filters.excludeTags.map((tag) => ({ key: `-${tag}`, label: tag, excluded: true, next: { ...filters, excludeTags: toggled(filters.excludeTags, tag) } })),
    ...filters.customTags.map((tag) => ({ key: `#${tag}`, label: tag, next: { ...filters, customTags: toggled(filters.customTags, tag) } })),
    ...(collection ? [{ key: 'collection', label: collection.name, next: { ...filters, collectionId: null } }] : []),
    ...filters.statuses.map((status) => ({ key: status, label: PUBLICATION_LABELS[status], next: { ...filters, statuses: toggled(filters.statuses, status) } })),
    ...filters.sources.map((source) => ({ key: source, label: nameOf(source), next: { ...filters, sources: toggled(filters.sources, source) } })),
    ...filters.languages.map((language) => ({ key: language, label: languageName(language), next: { ...filters, languages: toggled(filters.languages, language) } }))
  ]
  if (chips.length === 0) return null
  return (
    <div className="mb-5 flex flex-wrap items-center gap-1.5">
      {chips.map(({ key, label, excluded, next }) => (
        <Chip key={key} selected={!excluded} excluded={excluded} title="Remove this filter" onClick={() => onChange(next)}>
          {label}
          <X size={13} />
        </Chip>
      ))}
      <Button variant="ghost" size="sm" onClick={() => onChange(clearFilters(filters))}>
        Clear all
      </Button>
    </div>
  )
}
