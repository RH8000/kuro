import type { ReactNode } from 'react'
import { formatRelative } from '@shared/format'
import type { ShelfId } from '@shared/types'
import { useLiveCards, useShelf } from '@/lib/query'
import { HiddenNote } from './HiddenNote'
import { MangaCard } from './MangaCard'
import { Row, RowSkeleton } from './Row'

const SHELVES: Record<ShelfId, { label: string; ja: string }> = {
  official: { label: 'Official And Free', ja: '公式・無料' },
  trending: { label: 'Trending Manga', ja: '話題' },
  popularWeek: { label: 'Popular This Week', ja: '今週の人気' },
  latest: { label: 'Recently Updated', ja: '最近の更新' },
  newReleases: { label: 'New Releases', ja: '新着' },
  completed: { label: 'Completed Series', ja: '完結' },
  recommended: { label: 'Recommended For You', ja: 'おすすめ' },
  becauseYouRead: { label: 'Because You Read', ja: '似た作品' }
}

/** A row filled by an online source. It names that source, and stays away when there is nothing to show. */
export function OnlineShelf({ id, actions }: { id: ShelfId; actions?: ReactNode }) {
  const { data: shelf, isPending } = useShelf(id)
  const items = useLiveCards(shelf?.items ?? [])
  const { label, ja } = SHELVES[id]
  if (isPending) return <RowSkeleton title={label} ja={ja} />
  if (!shelf || items.length === 0) return null
  return (
    <div>
      <Row
        title={shelf.anchor ? `Because you read ${shelf.anchor.title}` : label}
        ja={ja}
        subtitle={`${shelf.subtitle}${shelf.stale ? ` · saved ${formatRelative(shelf.fetchedAt)}` : ''}`}
        actions={actions}
      >
        {items.map((manga) => (
          <MangaCard key={manga.id} manga={manga} />
        ))}
      </Row>
      <HiddenNote hidden={shelf.hidden} className="mt-2" />
    </div>
  )
}
