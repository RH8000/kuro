/**
 * Where the app is, and where it has been. Each visited screen remembers its scroll position and
 * its own small state (filters, search text, open tab), so going back really goes back.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { publisherOf, type PublisherId } from '@shared/publishers'
import type { StartPage } from '@shared/settings'
import { call } from './api'
import { currentSettings } from './settings'

export type Route =
  | { page: 'home' }
  /** What to start with: a genre, by the source's own id, or what a publisher gives away. */
  | { page: 'discover'; tag?: string; publisher?: PublisherId }
  | { page: 'search'; text: string }
  | { page: 'library'; tag?: string }
  | { page: 'favourites' }
  | { page: 'history' }
  | { page: 'downloads' }
  | { page: 'statistics' }
  | { page: 'sources' }
  | { page: 'opds'; sourceId: string; url: string | null; search: string | null }
  /** Everything on a website someone has added. */
  | { page: 'source'; sourceId: string; text: string }
  | { page: 'collections' }
  | { page: 'collection'; id: number }
  | { page: 'settings'; section: string }
  | { page: 'profile' }
  | { page: 'manga'; id: string }
  /** Opens where reading stopped, unless a page is named. Negative numbers count from the end. */
  | { page: 'reader'; chapterId: string; at?: number }
  /** A publisher's website, inside Kuro. */
  | { page: 'site'; url: string }
  /** The rest is only on the website: running it, and addresses that lead nowhere. */
  | { page: 'admin'; section: string }
  | { page: 'setup' }
  | { page: 'missing' }

export type PageName = Route['page']

export interface Entry {
  key: number
  route: Route
  scroll: number
  state: Record<string, unknown>
}

interface Navigation {
  entries: Entry[]
  index: number
  go: (route: Route) => void
  replace: (route: Route) => void
  back: () => void
  forward: () => void
}

const MAX_ENTRIES = 60

/** Begins with the time, so that entries from before the page was loaded again can stay next to new ones. */
let nextKey = Date.now()
export const entry = (route: Route): Entry => ({ key: nextKey++, route, scroll: 0, state: {} })
const same = (a: Route, b: Route) => JSON.stringify(a) === JSON.stringify(b)

export const useNavigation = create<Navigation>()((set, get) => ({
  entries: [entry({ page: 'home' })],
  index: 0,
  go: (route) => {
    const { entries, index } = get()
    const current = entries[index]!.route
    if (same(current, route)) return
    // "Continue reading" while that very chapter is open.
    if (current.page === 'reader' && route.page === 'reader' && current.chapterId === route.chapterId && route.at === undefined) return
    const kept = [...entries.slice(0, index + 1), entry(route)].slice(-MAX_ENTRIES)
    set({ entries: kept, index: kept.length - 1 })
  },
  replace: (route) => {
    const { entries, index } = get()
    const current = entries[index]!
    // Same screen, so its scroll position and state still apply.
    const next = current.route.page === route.page ? { ...current, route } : entry(route)
    set({ entries: entries.with(index, next) })
  },
  back: () => set(({ index }) => ({ index: Math.max(0, index - 1) })),
  forward: () => set(({ index, entries }) => ({ index: Math.min(entries.length - 1, index + 1) }))
}))

export const navigation = {
  go: (route: Route) => useNavigation.getState().go(route),
  replace: (route: Route) => useNavigation.getState().replace(route),
  back: () => useNavigation.getState().back(),
  forward: () => useNavigation.getState().forward(),
  openManga: (id: string) => useNavigation.getState().go({ page: 'manga', id }),
  read: (chapterId: string) => useNavigation.getState().go({ page: 'reader', chapterId }),
  current: (): Entry => {
    const { entries, index } = useNavigation.getState()
    return entries[index]!
  },
  canGoBack: (): boolean => useNavigation.getState().index > 0,
  /** Goes to a screen in place of this one, or back to it if that is where the person came from. */
  exchange: (route: Route) => {
    const { entries, index, back, replace } = useNavigation.getState()
    const before = entries[index - 1]?.route
    if (before && same(before, route)) back()
    else replace(route)
  },
  /** Leaves a screen that no longer makes sense, such as a series that was just deleted. */
  leave: (page: PageName) => {
    const { entries, index, back, replace } = useNavigation.getState()
    if (entries[index]!.route.page !== page) return
    if (index > 0) back()
    else replace({ page: 'home' })
  }
}

export const useRoute = (): Route => useNavigation((state) => state.entries[state.index]!.route)
export const useEntryKey = (): number => useNavigation((state) => state.entries[state.index]!.key)

/** Like `useState`, but the value belongs to this entry in the history and survives going back to it. */
export function usePageState<T>(name: string, initial: T): [T, (next: T | ((current: T) => T)) => void] {
  const key = useEntryKey()
  const value = useNavigation((state) => {
    const { state: stored } = state.entries.find((candidate) => candidate.key === key) ?? { state: {} as Record<string, unknown> }
    return name in stored ? (stored[name] as T) : initial
  })
  const update = useCallback(
    (next: T | ((current: T) => T)) => {
      useNavigation.setState(({ entries }) => ({
        entries: entries.map((candidate) => {
          if (candidate.key !== key) return candidate
          const current = name in candidate.state ? (candidate.state[name] as T) : initial
          const resolved = typeof next === 'function' ? (next as (current: T) => T)(current) : next
          return { ...candidate, state: { ...candidate.state, [name]: resolved } }
        })
      }))
    },
    // The initial value only matters before anything has been stored.
    // eslint-disable-next-line react/exhaustive-deps
    [key, name]
  )
  return [value, update]
}

/** A search field for screens with a text in their route. The route follows once the typing stops, but never the other way round. */
export function useRouteText(text: string): [string, (text: string) => void] {
  const [draft, setDraft] = useState(text)
  const sent = useRef(text)
  useEffect(() => {
    if (text === sent.current) return
    sent.current = text
    setDraft(text)
  }, [text])
  useEffect(() => {
    const next = draft.trim()
    if (next === sent.current) return
    const timer = setTimeout(() => {
      const { route } = navigation.current()
      if (!('text' in route)) return
      sent.current = next
      navigation.replace({ ...route, text: next })
    }, 380)
    return () => clearTimeout(timer)
  }, [draft])
  return [draft, setDraft]
}

/** Remembered without causing a render, because it changes on every scroll event. */
export function rememberScroll(key: number, scroll: number): void {
  const found = useNavigation.getState().entries.find((candidate) => candidate.key === key)
  if (found) found.scroll = scroll
}

/** Keeps the reader's entry pointed at the page on screen, so that coming back to it opens the same place. */
export function rememberPage(chapterId: string, at: number): void {
  const current = navigation.current()
  if (current.route.page === 'reader' && current.route.chapterId === chapterId) current.route = { ...current.route, at }
}

/** The same for a publisher's website, which people walk around in. */
export function rememberSite(url: string): void {
  const current = navigation.current()
  if (current.route.page === 'site') current.route = { page: 'site', url }
}

export function scrollOf(key: number): number {
  return useNavigation.getState().entries.find((candidate) => candidate.key === key)?.scroll ?? 0
}

// ─── Remembering the session ────────────────────────────────────────────────

const PAGES: Record<PageName, (route: Record<string, unknown>) => Route | null> = {
  home: () => ({ page: 'home' }),
  discover: () => ({ page: 'discover' }),
  search: ({ text }) => (typeof text === 'string' ? { page: 'search', text } : null),
  library: () => ({ page: 'library' }),
  favourites: () => ({ page: 'favourites' }),
  history: () => ({ page: 'history' }),
  downloads: () => ({ page: 'downloads' }),
  statistics: () => ({ page: 'statistics' }),
  sources: () => ({ page: 'sources' }),
  opds: () => ({ page: 'sources' }),
  source: ({ sourceId, text }) => (typeof sourceId === 'string' ? { page: 'source', sourceId, text: typeof text === 'string' ? text : '' } : null),
  collections: () => ({ page: 'collections' }),
  collection: ({ id }) => (typeof id === 'number' ? { page: 'collection', id } : null),
  settings: ({ section }) => ({ page: 'settings', section: typeof section === 'string' ? section : 'general' }),
  profile: () => ({ page: 'profile' }),
  manga: ({ id }) => (typeof id === 'string' ? { page: 'manga', id } : null),
  reader: ({ chapterId, at }) =>
    typeof chapterId === 'string' ? { page: 'reader', chapterId, ...(Number.isInteger(at) ? { at: at as number } : {}) } : null,
  site: ({ url }) => (typeof url === 'string' && publisherOf(url) ? { page: 'site', url } : null),
  admin: () => null,
  setup: () => null,
  missing: () => null
}

/** Turns whatever was stored last time into a screen, or null if it no longer makes sense. */
export function parseRoute(stored: unknown): Route | null {
  if (typeof stored !== 'object' || stored === null) return null
  const route = stored as Record<string, unknown>
  const page = route.page as PageName
  return Object.hasOwn(PAGES, page) ? PAGES[page](route) : null
}

/** The first screen: where the person left off, or the start page they chose. */
export function startAt(startPage: StartPage, restored: Route | null): void {
  const first = entry({ page: startPage })
  // The start page sits underneath, so "back" leads somewhere sensible after a restart.
  const entries = restored && !same(restored, first.route) ? [first, entry(restored)] : [first]
  useNavigation.setState({ entries, index: entries.length - 1 })
}

/** `closing` means nothing will change any more, so the page in the reader is the one to come back to. */
export function saveSession(closing = false): Promise<void> {
  if (closing) clearTimeout(timer)
  let route: Route | null = navigation.current().route
  if (route.page === 'reader' || route.page === 'site') {
    // What is read in private is not written down anywhere, and that includes this.
    if (currentSettings().privacy.privateMode) route = null
    // Until then, the place saved with the chapter is the more recent one.
    else if (!closing && route.page === 'reader') route = { page: 'reader', chapterId: route.chapterId }
  }
  return call('app.saveSession', { route, closing })
}

let timer: ReturnType<typeof setTimeout> | undefined
useNavigation.subscribe((state, previous) => {
  if (state.entries[state.index]?.route === previous.entries[previous.index]?.route) return
  clearTimeout(timer)
  timer = setTimeout(() => void saveSession().catch(() => undefined), 800)
})
