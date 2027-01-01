import { Ellipsis, FolderMinus, Layers, LibraryBig, PencilLine } from 'lucide-react'
import { useMemo } from 'react'
import { plural } from '@shared/format'
import { Page } from '@/components/Page'
import { call } from '@/lib/api'
import { openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isTouch } from '@/lib/platform'
import { useCollections, useLibrary } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { EmptyState } from '@/ui/Feedback'
import { openMenu } from '@/ui/Menu'
import { collectionMenu } from './Collections'
import { LibraryView } from './library/LibraryView'

export default function CollectionPage({ id }: { id: number }) {
  const { data: collections } = useCollections()
  const { data: library } = useLibrary()
  const items = useMemo(() => library?.filter((item) => item.collectionIds.includes(id)), [library, id])
  const collection = collections?.find((entry) => entry.id === id)

  if (!collections) return <Loading className="pt-60" />
  if (!collection) {
    return (
      <EmptyState
        icon={Layers}
        title="This collection is gone"
        className="pt-48"
        actions={<Button onClick={() => navigation.replace({ page: 'collections' })}>All collections</Button>}
      />
    )
  }

  return (
    <Page
      title={collection.name}
      description={
        <span className="flex items-center gap-2.5">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: collection.color }} />
          {[plural(collection.count, 'series', 'series'), collection.description].filter(Boolean).join(' · ')}
        </span>
      }
      actions={
        <>
          <Button icon={PencilLine} onClick={() => openDialog({ kind: 'collection', collection })}>
            Edit
          </Button>
          <IconButton icon={Ellipsis} label="More options" variant="secondary" onClick={(event) => openMenu(event, () => collectionMenu(collection))} />
        </>
      }
    >
      <LibraryView
        items={items}
        hideCollections
        selectionActions={(ids, done) => (
          <Button
            variant="ghost"
            size="sm"
            icon={FolderMinus}
            disabled={ids.length === 0}
            onClick={() => void attempt(call('collections.setMembers', { id, add: [], remove: ids })).then(done)}
          >
            Take out
          </Button>
        )}
        empty={
          <EmptyState
            icon={Layers}
            title="Nothing in here yet"
            ja="まだ何もありません"
            actions={
              <Button icon={LibraryBig} onClick={() => navigation.go({ page: 'library' })}>
                Open your library
              </Button>
            }
          >
            {isTouch() ? 'Press and hold' : 'Right-click'} any cover and choose Collections, or select several in your library at once.
          </EmptyState>
        }
      />
    </Page>
  )
}
