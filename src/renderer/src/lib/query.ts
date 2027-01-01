/**
 * Everything the interface reads goes through here. Data stays fresh because the main process
 * announces what changed, so nothing is polled and nothing is fetched twice.
 */

import { keepPreviousData, QueryClient, useInfiniteQuery, useQuery, type UseInfiniteQueryResult } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import type { DataTopic } from '@shared/ipc'
import type {
  Chapter,
  DiscoverQuery,
  DownloadOverview,
  DownloadProgress,
  LibraryItem,
  MangaCard,
  ShelfId,
  SourceInfo
} from '@shared/types'
import type { TitleOffers } from '@shared/web-api'
import { call, listen } from './api'
import { isWeb } from './platform'

const MINUTE = 60_000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 10 * MINUTE,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // The library works offline, and the main process knows better than the page what is reachable.
      networkMode: 'always'
    },
    mutations: { networkMode: 'always' }
  }
})

/** Which queries depend on each topic. Keys marked `perManga` are only refreshed for the series named. */
const TOPICS: Record<DataTopic, { key: string; perManga?: boolean }[]> = {
  library: [{ key: 'library' }, { key: 'home' }, { key: 'stats' }],
  manga: [{ key: 'manga', perManga: true }, { key: 'home' }],
  chapters: [{ key: 'chapters', perManga: true }, { key: 'offers', perManga: true }, { key: 'home' }],
  history: [{ key: 'history' }, { key: 'home' }, { key: 'stats' }],
  downloads: [{ key: 'downloads' }, { key: 'chapters', perManga: true }, { key: 'storage' }],
  collections: [{ key: 'collections' }],
  bookmarks: [{ key: 'bookmarks' }],
  notifications: [{ key: 'notifications' }],
  sources: [{ key: 'sources' }, { key: 'tags' }, { key: 'shelf' }, { key: 'featured' }, { key: 'discover' }, { key: 'related' }, { key: 'comics' }],
  stats: [{ key: 'stats' }],
  integrations: [{ key: 'integrations' }],
  folders: [{ key: 'folders' }],
  profile: [{ key: 'stats' }]
}

listen('data:changed', ({ topics, mangaIds }) => {
  const done = new Set<string>()
  for (const topic of topics) {
    for (const { key, perManga } of TOPICS[topic]) {
      const ids = perManga && mangaIds ? mangaIds : [null]
      for (const id of ids) {
        const queryKey = id === null ? [key] : [key, id]
        const name = queryKey.join('\n')
        if (done.has(name)) continue
        done.add(name)
        // What is still on its way was asked for before the change, so that starts again as well.
        void queryClient.cancelQueries({ queryKey })
        void queryClient.invalidateQueries({ queryKey })
      }
    }
  }
})

// Progress arrives several times a second, so it is written into the list instead of reloading it.
listen('downloads:progress', (updates) => {
  queryClient.setQueryData<DownloadOverview>(['downloads'], (overview) => {
    if (!overview) return overview
    const byId = new Map(updates.map((update) => [update.chapterId, update]))
    return {
      ...overview,
      items: overview.items.map((item) => {
        const update = byId.get(item.chapterId)
        return update
          ? { ...item, status: update.status, pagesDone: update.pagesDone, pagesTotal: update.pagesTotal, bytes: update.bytes, error: update.error }
          : item
      })
    }
  })
  queryClient.setQueryData<Record<string, DownloadProgress>>(['download-speeds'], (speeds) => ({
    ...speeds,
    ...Object.fromEntries(updates.map((update) => [update.chapterId, update]))
  }))
})

// ─── Library ────────────────────────────────────────────────────────────────

export const useLibrary = () => useQuery({ queryKey: ['library'], queryFn: () => call('library.list') })

const byId = (items: LibraryItem[]) => new Map(items.map((item) => [item.id, item]))

export function useLibraryMap(): Map<string, LibraryItem> {
  const { data } = useLibrary()
  return useMemo(() => byId(data ?? []), [data])
}

/**
 * Cards from a source were fetched at some point in the past. This brings the parts that belong to
 * the reader (favourite, unread count, progress) up to date from the library.
 */
export function useLiveCards(cards: MangaCard[]): MangaCard[] {
  const library = useLibraryMap()
  return useMemo(() => cards.map((card) => liveCard(card, library)), [cards, library])
}

export function liveCard(card: MangaCard, library: Map<string, LibraryItem>): MangaCard {
  const item = library.get(card.id)
  if (item) return item
  return card.inLibrary || card.favourite ? { ...card, inLibrary: false, favourite: false, libraryStatus: null } : card
}

export const useCollections = () => useQuery({ queryKey: ['collections'], queryFn: () => call('collections.list') })

// ─── One series ─────────────────────────────────────────────────────────────

export const useManga = (id: string) => useQuery({ queryKey: ['manga', id], queryFn: () => call('manga.get', { id }) })

export const useChapters = (id: string, enabled = true) =>
  useQuery({ queryKey: ['chapters', id], queryFn: () => call('manga.chapters', { id }), enabled })

/**
 * Which source has which chapter. That is only a question on the website, where a title can come from several.
 * Its server has a look at the chapters first when somebody opens a title, so this has to wait for them.
 */
export const useOffers = (id: string, hasChapters: boolean) =>
  useQuery<TitleOffers | null>({
    queryKey: ['offers', id],
    queryFn: async () => (__WEB__ ? (await import('@web/requests')).ask('catalogue.offers', { id }) : null),
    enabled: __WEB__ && hasChapters
  })

export const useRelated = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['related', id], queryFn: () => call('manga.related', { id }), enabled, staleTime: 60 * MINUTE })

/** Applies a change to cached chapters straight away; the real answer follows by event. */
export function patchChapters(mangaId: string, ids: ReadonlySet<string>, patch: Partial<Chapter>): void {
  queryClient.setQueryData<Chapter[]>(['chapters', mangaId], (chapters) =>
    chapters?.map((chapter) => (ids.has(chapter.id) ? { ...chapter, ...patch } : chapter))
  )
}

// ─── Home and Discover ──────────────────────────────────────────────────────

export const useHomeLibrary = () => useQuery({ queryKey: ['home'], queryFn: () => call('home.library') })

export const useFeatured = (enabled: boolean) =>
  useQuery({
    queryKey: ['featured'],
    queryFn: () => call('home.featured', { refresh: false }),
    staleTime: 30 * MINUTE,
    enabled
  })

export const useShelf = (id: ShelfId, enabled = true) =>
  useQuery({
    queryKey: ['shelf', id],
    queryFn: () => call('shelf.get', { id, refresh: false }),
    staleTime: 20 * MINUTE,
    enabled
  })

/**
 * The end of a list that arrives in parts. `onEnd` loads the next one, for when the end comes into view.
 * It is missing while anything is on its way, because asking then would call off a refresh and leave the
 * old list, and after a failure, when `retry` waits for someone to ask again.
 */
export function useMore(list: Pick<UseInfiniteQueryResult, 'hasNextPage' | 'isFetching' | 'isFetchNextPageError' | 'fetchNextPage'>) {
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = list
  const load = useCallback(() => void fetchNextPage(), [fetchNextPage])
  const idle = hasNextPage && !isFetching
  return { onEnd: idle && !isFetchNextPageError ? load : undefined, retry: idle && isFetchNextPageError ? load : undefined }
}

/** Lists shift while they are being paged through, so a title can turn up twice. */
export function uniqueById<T extends { id: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

export const useTags = (sourceId: string | null) =>
  useQuery({
    queryKey: ['tags', sourceId],
    queryFn: () => call('discover.tags', { sourceId }),
    staleTime: 24 * 60 * MINUTE
  })

export function useDiscover(query: Omit<DiscoverQuery, 'offset' | 'limit'>, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['discover', query],
    queryFn: ({ pageParam }) => call('discover.search', { ...query, offset: pageParam, limit: 30 }),
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.offset + last.limit
      return next < Math.min(last.total, 9900) && last.items.length > 0 ? next : undefined
    },
    placeholderData: keepPreviousData,
    staleTime: 10 * MINUTE,
    enabled
  })
}

/** What the content filter keeps out of the same list. */
export const useHidden = (query: Omit<DiscoverQuery, 'offset' | 'limit'>, enabled = true) =>
  useQuery({
    queryKey: ['discover', 'hidden', query],
    queryFn: () => call('discover.hidden', { ...query, offset: 0, limit: 1 }),
    placeholderData: keepPreviousData,
    staleTime: 10 * MINUTE,
    enabled
  })

// ─── The rest ───────────────────────────────────────────────────────────────

export const useSources = () => useQuery({ queryKey: ['sources'], queryFn: () => call('sources.list') })

export function useSourceNames(): (id: string) => string {
  const { data } = useSources()
  return useMemo(() => {
    const names = new Map((data ?? []).map((source: SourceInfo) => [source.id, source.name]))
    return (id: string) => names.get(id) ?? id
  }, [data])
}

/** Only the app keeps chapters. On the website there is never anything here. */
export const useDownloads = () => useQuery({ queryKey: ['downloads'], queryFn: () => call('downloads.overview'), enabled: !isWeb })

export const useDownloadSpeeds = () =>
  useQuery<Record<string, DownloadProgress>>({ queryKey: ['download-speeds'], queryFn: () => ({}), staleTime: Infinity })

export const useNotifications = () => useQuery({ queryKey: ['notifications'], queryFn: () => call('notifications.list') })

export const useStats = (year: number | null) =>
  useQuery({ queryKey: ['stats', year], queryFn: () => call('stats.report', { year }), placeholderData: keepPreviousData })

export const useIntegrations = () => useQuery({ queryKey: ['integrations'], queryFn: () => call('integrations.status') })

export const useFolders = () => useQuery({ queryKey: ['folders'], queryFn: () => call('local.folders') })

export const useWebmarks = () => useQuery({ queryKey: ['webmarks'], queryFn: () => call('webmarks.list'), enabled: !isWeb })

export const useBookmarks = (mangaId: string | null) =>
  useQuery({ queryKey: ['bookmarks', mangaId], queryFn: () => call('bookmarks.list', { mangaId }) })

export const useStorage = () =>
  useQuery({ queryKey: ['storage'], queryFn: () => call('storage.report'), staleTime: MINUTE })

export const useBackups = () => useQuery({ queryKey: ['backups'], queryFn: () => call('backup.list'), staleTime: 0 })

/** Whether a newer Kuro is available, being fetched or ready to install. */
export const useAppUpdate = () => useQuery({ queryKey: ['app-update'], queryFn: () => call('updates.state') })
listen('updates:state', (state) => queryClient.setQueryData(['app-update'], state))
