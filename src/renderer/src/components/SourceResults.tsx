import { SearchX } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import type { SortOrder } from '@shared/types'
import { uniqueById, useDiscover, useHidden, useLiveCards, useMore } from '@/lib/query'
import { EMPTY_QUERY } from '@/pages/discover/filters'
import { EmptyState, ErrorState, RestMissing } from '@/ui/Feedback'
import { HiddenNote } from './HiddenNote'
import { GridSkeleton, MangaGrid } from './MangaGrid'

interface SourceResultsProps {
  sourceId: string
  /** What to search for. Empty lists everything the source has. */
  text: string
  sort: SortOrder
  /** What to say when there is nothing. */
  empty: ReactNode
}

/** What one source has, loading more as the end comes into view. */
export function SourceResults({ sourceId, text, sort, empty }: SourceResultsProps) {
  // Someone looking for a certain title wants to find it even when it can't be read yet.
  const query = { ...EMPTY_QUERY, sourceId, text, sort, onlyReadable: false }
  const list = useDiscover(query)
  const { data, error, isPending, isFetchingNextPage, isRefetching, refetch, isPlaceholderData } = list
  const { onEnd, retry } = useMore(list)
  // Asked for afterwards, so that the results don't have to wait for it.
  const { data: hidden } = useHidden(query, text !== '' && data !== undefined && !isPlaceholderData)
  const items = useLiveCards(useMemo(() => uniqueById(data?.pages.flatMap((page) => page.items) ?? []), [data]))

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} className="py-14" />
  if (isPending) return <GridSkeleton count={12} />
  if (items.length === 0) {
    return (
      <>
        <HiddenNote hidden={hidden} />
        <EmptyState icon={SearchX} title={text ? `No results for “${text}”` : 'Nothing here'} ja="見つかりません" className="py-14">
          {empty}
        </EmptyState>
      </>
    )
  }
  return (
    <div className={isRefetching ? 'opacity-55 transition-opacity' : 'transition-opacity'}>
      {text !== '' && <HiddenNote hidden={hidden} className="mb-5" />}
      <MangaGrid items={items} onEnd={onEnd} loadingMore={isFetchingNextPage} />
      <RestMissing onRetry={retry} />
    </div>
  )
}
