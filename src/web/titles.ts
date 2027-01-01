/** Names the tab after what is on screen. Bookmarks and the history of the browser take their names from there. */

import { APP_NAME, APP_TAGLINE } from '@shared/app-info'
import { chapterName } from '@shared/chapters'
import type { Collection, MangaDetails, ReaderPayload } from '@shared/types'
import { useNavigation, type PageName, type Route } from '@/lib/navigation'
import { queryClient } from '@/lib/query'
import { whenOpened } from './bridge'

const NAMES: Partial<Record<PageName, string>> = {
  discover: 'Discover',
  library: 'My Library',
  favourites: 'Favourites',
  history: 'History',
  statistics: 'Statistics',
  sources: 'Sources',
  collections: 'Collections',
  settings: 'Settings',
  profile: 'Your profile',
  admin: 'Administration',
  setup: 'Set up this website',
  missing: 'Nothing here'
}

/** The chapter in the reader. It isn't kept with everything else that has been looked up. */
let opened: Pick<ReaderPayload, 'manga' | 'chapter'> | null = null

function nameOf(route: Route): string | undefined {
  switch (route.page) {
    case 'search':
      return route.text ? `“${route.text}”` : 'Search'
    case 'manga':
      return queryClient.getQueryData<MangaDetails>(['manga', route.id])?.title
    case 'collection':
      return queryClient.getQueryData<Collection[]>(['collections'])?.find(({ id }) => id === route.id)?.name
    case 'reader':
      return opened?.chapter.id === route.chapterId ? `${chapterName(opened.chapter)} · ${opened.manga.title}` : undefined
    default:
      return NAMES[route.page]
  }
}

function update(): void {
  const { entries, index } = useNavigation.getState()
  const { route } = entries[index]!
  const name = nameOf(route)
  const title = name ? `${name} · ${APP_NAME}` : route.page === 'home' ? `${APP_NAME} · ${APP_TAGLINE}` : APP_NAME
  if (document.title !== title) document.title = title
}

export function startTitles(): void {
  update()
  useNavigation.subscribe(update)
  queryClient.getQueryCache().subscribe(({ type, query }) => {
    if (type === 'updated' && (query.queryKey[0] === 'manga' || query.queryKey[0] === 'collections')) update()
  })
  whenOpened((payload) => {
    opened = payload
    update()
  })
}
