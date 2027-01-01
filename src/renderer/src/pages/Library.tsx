import { BookOpen, Compass, Heart, Plus, RefreshCw } from 'lucide-react'
import { useMemo } from 'react'
import { plural } from '@shared/format'
import { Page } from '@/components/Page'
import { checkForUpdates } from '@/lib/actions'
import { openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isTouch, isWeb, useCompact } from '@/lib/platform'
import { useLibrary } from '@/lib/query'
import { useWindow } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { EmptyState, ErrorState } from '@/ui/Feedback'
import { LibraryView } from './library/LibraryView'

export default function Library({ favourites = false, tag }: { favourites?: boolean; tag?: string }) {
  const { data, error, refetch } = useLibrary()
  const checking = useWindow((state) => state.tasks.updates !== undefined)
  const compact = useCompact()
  const items = useMemo(() => (favourites ? data?.filter((item) => item.favourite) : data), [data, favourites])
  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} className="pt-48" />

  return (
    <Page
      title={favourites ? 'Favourites' : 'My Library'}
      ja={favourites ? 'お気に入り' : '本棚'}
      description={items?.length ? plural(items.length, 'series', 'series') : undefined}
      actions={
        !favourites &&
        !!data?.length &&
        (compact ? (
          <IconButton variant="secondary" icon={RefreshCw} label="Check for new chapters" disabled={checking} iconClassName={checking ? 'animate-spin' : undefined} onClick={() => void checkForUpdates(null)} />
        ) : (
          <Button icon={RefreshCw} busy={checking} onClick={() => void checkForUpdates(null)}>
            Check for new chapters
          </Button>
        ))
      }
    >
      <LibraryView items={items} tabs={!favourites} initialTag={tag} empty={favourites ? <NoFavourites /> : <EmptyLibrary />} />
    </Page>
  )
}

const EmptyLibrary = () => (
  <EmptyState
    icon={BookOpen}
    title="Your shelf is empty"
    ja="本棚はまだ空です"
    actions={
      <>
        <Button variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'import', tab: 'url' })}>
          Import manga
        </Button>
        <Button icon={Compass} onClick={() => navigation.go({ page: 'discover' })}>
          Browse Discover
        </Button>
      </>
    }
  >
    {isWeb ? 'Add something from Discover, or paste the link of a series you know.' : 'Paste a MangaDex link, drop in comics you own, or add something from Discover.'}
  </EmptyState>
)

const NoFavourites = () => (
  <EmptyState
    icon={Heart}
    title="No favourites yet"
    ja="お気に入りはまだありません"
    actions={
      <Button icon={BookOpen} onClick={() => navigation.go({ page: 'library' })}>
        Open your library
      </Button>
    }
  >
    {isTouch() ? 'Press the heart on the page of a title, or hold its cover, to keep it here.' : 'Press the heart on any cover to keep it here.'}
  </EmptyState>
)
