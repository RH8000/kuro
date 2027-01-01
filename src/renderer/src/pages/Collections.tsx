import { ArrowLeft, ArrowRight, FileDown, Layers, PencilLine, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { plural } from '@shared/format'
import type { Collection } from '@shared/types'
import { Cover } from '@/components/Cover'
import { Page } from '@/components/Page'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm, openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isTouch } from '@/lib/platform'
import { queryClient, useCollections } from '@/lib/query'
import { attempt, report } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { EmptyState, ErrorState, Skeleton } from '@/ui/Feedback'
import { openMenu, type MenuItem } from '@/ui/Menu'

export default function Collections() {
  const { data: collections, error, refetch } = useCollections()
  const [dragged, setDragged] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  const move = (id: number, target: number) => {
    if (!collections || id === target) return
    const ids = collections.map((collection) => collection.id)
    const [from, to] = [ids.indexOf(id), ids.indexOf(target)]
    ids.splice(to, 0, ...ids.splice(from, 1))
    const order = new Map(ids.map((entry, index) => [entry, index]))
    queryClient.setQueryData<Collection[]>(['collections'], (list) => list?.toSorted((a, b) => order.get(a.id)! - order.get(b.id)!))
    void attempt(call('collections.reorder', { ids }))
  }

  return (
    <Page
      title="Collections"
      ja="コレクション"
      description="Your own shelves. A series can be in as many as you like."
      actions={
        !!collections?.length && (
          <>
            <Button icon={FileDown} onClick={() => void report(call('export.collections', { id: null }))}>
              Export all
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'collection', collection: null })}>
              New collection
            </Button>
          </>
        )
      }
    >
      {error && !collections ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !collections ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-5">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-56 rounded-card" />
          ))}
        </div>
      ) : collections.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Make your first collection"
          ja="自分だけの棚"
          actions={
            <Button variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'collection', collection: null })}>
              New collection
            </Button>
          }
        >
          Group series by mood, by who recommended them, or by what to read on a rainy Sunday.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-5 max-sm:gap-4">
          {collections.map((collection, index) => (
            <li
              key={collection.id}
              draggable={!isTouch()}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                setDragged(collection.id)
              }}
              onDragEnd={() => {
                setDragged(null)
                setOver(null)
              }}
              onDragOver={(event) => {
                if (dragged === null) return
                event.preventDefault()
                setOver(collection.id)
              }}
              onDrop={(event) => {
                if (dragged === null) return
                event.preventDefault()
                move(dragged, collection.id)
              }}
              className={cn('rounded-card transition-[opacity,box-shadow]', dragged === collection.id && 'opacity-40', over === collection.id && dragged !== collection.id && 'ring-2 ring-accent')}
            >
              <CollectionCard
                collection={collection}
                onMove={{
                  earlier: index > 0 ? () => move(collection.id, collections[index - 1]!.id) : undefined,
                  later: index < collections.length - 1 ? () => move(collection.id, collections[index + 1]!.id) : undefined
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}

export function collectionMenu(collection: Collection, move?: { earlier?: () => void; later?: () => void }): MenuItem[] {
  return [
    { label: 'Edit…', icon: PencilLine, onSelect: () => openDialog({ kind: 'collection', collection }) },
    { label: 'Export…', icon: FileDown, onSelect: () => void report(call('export.collections', { id: collection.id })) },
    ...(move
      ? [
          { label: 'Move earlier', icon: ArrowLeft, disabled: !move.earlier, onSelect: () => move.earlier?.() },
          { label: 'Move later', icon: ArrowRight, disabled: !move.later, onSelect: () => move.later?.() }
        ]
      : []),
    { type: 'separator' },
    { label: 'Delete…', icon: Trash2, danger: true, onSelect: () => void deleteCollection(collection) }
  ]
}

export async function deleteCollection(collection: Collection): Promise<void> {
  const answer = await confirm({
    title: `Delete “${collection.name}”?`,
    body: 'Only the collection goes. The series in it stay in your library.',
    confirmLabel: 'Delete',
    danger: true
  })
  if (!answer) return
  const done = await attempt(call('collections.delete', { id: collection.id }).then(() => true))
  if (done) navigation.leave('collection')
}

function CollectionCard({ collection, onMove }: { collection: Collection; onMove: { earlier?: () => void; later?: () => void } }) {
  const { name, description, color, count, covers } = collection
  return (
    <button
      type="button"
      onClick={() => navigation.go({ page: 'collection', id: collection.id })}
      onContextMenu={(event) => openMenu(event, () => collectionMenu(collection, onMove), name)}
      className="group flex w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-left transition-colors hover:border-line-strong hover:bg-card"
    >
      {/* Books leaning on a shelf in the collection's colour. */}
      <span className="relative flex h-38 w-full items-end justify-center overflow-hidden" style={{ background: `color-mix(in srgb, ${color} 13%, var(--k-card))` }}>
        <span className="flex h-full translate-y-4 items-end -space-x-5 transition-transform duration-300 ease-swift group-hover:translate-y-2">
          {covers.length ? (
            covers.slice(0, 4).map((cover, index) => (
              <span key={cover} className="block origin-bottom -skew-x-6 overflow-hidden rounded-t-lg shadow-cover ring-1 ring-black/30" style={{ zIndex: 4 - index }}>
                <Cover src={cover} title="" size="small" className={index === 0 ? 'h-34 w-23' : 'h-30 w-20'} />
              </span>
            ))
          ) : (
            <Layers size={34} strokeWidth={1.4} className="mb-18" style={{ color }} />
          )}
        </span>
        <span className="absolute inset-x-0 bottom-0 z-10 h-1" style={{ background: color }} />
      </span>
      <span className="block w-full px-4 py-3.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate font-medium">{name}</span>
          <span className="shrink-0 text-xs text-faint tabular-nums">{plural(count, 'series', 'series')}</span>
        </span>
        <span className="mt-0.5 block h-5 truncate text-[0.8125rem] text-muted">{description}</span>
      </span>
    </button>
  )
}
