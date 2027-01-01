import {
  BookOpen,
  CheckCheck,
  Copy,
  ExternalLink,
  FolderPlus,
  Heart,
  HeartOff,
  Info,
  LibraryBig,
  Plus,
  RefreshCw,
  SquareCheck,
  Tag,
  Trash2
} from 'lucide-react'
import { hasStarted, STATUS_LABELS } from '@shared/library-query'
import { LOCAL_SOURCE } from '@shared/ids'
import type { Collection, LibraryItem, LibraryStatus, MangaCard } from '@shared/types'
import { addToLibrary, checkForUpdates, copyText, openWebsite, removeFromLibrary, setStatus, startReading, toggleFavourite } from '@/lib/actions'
import { call } from '@/lib/api'
import { openDialog } from '@/lib/dialogs'
import { STATUS_ICONS } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { queryClient } from '@/lib/query'
import { attempt } from '@/lib/toast'
import type { MenuItem } from '@/ui/Menu'

const STATUSES = Object.keys(STATUS_LABELS) as LibraryStatus[]

export const statusItems = (current: LibraryStatus | null | undefined, choose: (status: LibraryStatus | null) => void): MenuItem[] => [
  ...STATUSES.map((status) => ({
    label: STATUS_LABELS[status],
    icon: STATUS_ICONS[status],
    checked: current === status,
    onSelect: () => choose(status)
  })),
  { type: 'separator' },
  { label: 'No category', checked: current === null, onSelect: () => choose(null) }
]

/** Membership toggles for every collection, plus a way to make a new one. */
export function collectionItems(ids: string[], member: (collection: Collection) => boolean): MenuItem[] {
  const collections = queryClient.getQueryData<Collection[]>(['collections']) ?? []
  return [
    ...collections.map((collection) => {
      const checked = member(collection)
      return {
        label: collection.name,
        checked,
        onSelect: () =>
          void attempt(call('collections.setMembers', { id: collection.id, add: checked ? [] : ids, remove: checked ? ids : [] }))
      }
    }),
    ...(collections.length ? [{ type: 'separator' } as const] : []),
    { label: 'New collection…', icon: Plus, onSelect: () => openDialog({ kind: 'collection', collection: null, addIds: ids }) }
  ]
}

interface MenuOptions {
  /** Offers to start a selection, on screens that support one. */
  onStartSelection?: () => void
  /** Leaves out "Details" where they are already on screen. */
  onDetailsPage?: boolean
}

export function mangaMenu(manga: MangaCard, { onStartSelection, onDetailsPage }: MenuOptions = {}): MenuItem[] {
  const library = queryClient.getQueryData<LibraryItem[]>(['library']) ?? []
  const item = library.find((candidate) => candidate.id === manga.id)
  const card = item ?? { ...manga, inLibrary: false, favourite: false }
  const isLocal = card.sourceId === LOCAL_SOURCE

  const items: MenuItem[] = [
    {
      label: card.continueLabel && hasStarted(card) ? `Continue ${card.continueLabel}` : 'Start reading',
      icon: BookOpen,
      onSelect: () => void startReading(card)
    }
  ]
  if (!onDetailsPage) items.push({ label: 'Details', icon: Info, onSelect: () => navigation.openManga(card.id) })
  items.push({ type: 'separator' })
  if (card.inLibrary) {
    items.push({
      type: 'submenu',
      label: 'Category',
      icon: LibraryBig,
      items: statusItems(card.libraryStatus, (status) => void setStatus([card.id], status))
    })
  } else {
    items.push({ type: 'submenu', label: 'Add to library', icon: Plus, items: statusItems(undefined, (status) => void addToLibrary(card, status)) })
  }
  items.push(
    {
      label: card.favourite ? 'Remove favourite' : 'Add to favourites',
      icon: card.favourite ? HeartOff : Heart,
      onSelect: () => void toggleFavourite(card)
    },
    {
      type: 'submenu',
      label: 'Collections',
      icon: FolderPlus,
      items: collectionItems([card.id], (collection) => item?.collectionIds.includes(collection.id) ?? false)
    }
  )
  if (item) {
    items.push({ label: 'Tags…', icon: Tag, onSelect: () => openDialog({ kind: 'tags', ids: [card.id] }) })
    items.push({ label: 'Set current chapter…', icon: CheckCheck, onSelect: () => openDialog({ kind: 'currentChapter', mangaId: card.id }) })
    if (!isLocal) items.push({ label: 'Check for new chapters', icon: RefreshCw, onSelect: () => void checkForUpdates([card.id]) })
  }
  if (card.url) {
    items.push(
      { type: 'separator' },
      { label: 'Open original page', icon: ExternalLink, onSelect: () => void openWebsite(card.url) },
      { label: 'Copy link', icon: Copy, onSelect: () => void copyText(card.url!) }
    )
  }
  if (onStartSelection || item) items.push({ type: 'separator' })
  if (onStartSelection) items.push({ label: 'Select', icon: SquareCheck, onSelect: onStartSelection })
  if (item) {
    items.push({
      label: 'Remove from library…',
      icon: Trash2,
      danger: true,
      onSelect: () => void removeFromLibrary([card])
    })
  }
  return items
}
