/** Turns screens into addresses and back, so that every one of them can be bookmarked, shared and opened in a new tab. */

import { KURO_SOURCE, makeId } from '@shared/ids'
import { PUBLISHERS, type PublisherId } from '@shared/publishers'
import type { PagePath } from '@shared/web-pages'
import type { Route } from '@/lib/navigation'

const OWN = `${KURO_SOURCE}:`

/** Titles and chapters of the shared catalogue go by their own names. Anything else keeps the name of its source. */
const nameOf = (id: string): string => (id.startsWith(OWN) ? id.slice(OWN.length).split('/').map(encodeURIComponent).join('/') : encodeURIComponent(id))

function idFrom(parts: readonly string[]): string | null {
  const name = parts.map(decode).join('/')
  if (!name) return null
  return name.includes(':') ? name : makeId(KURO_SOURCE, name)
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

const withQuery = (path: string, query: Record<string, string | undefined>): string => {
  const known = Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]))
  return known.length ? `${path}?${new URLSearchParams(known)}` : path
}

export function pathOf(route: Route): string {
  switch (route.page) {
    case 'home':
      return '/'
    case 'discover':
      return withQuery('/discover', { tag: route.tag, from: route.publisher })
    case 'search':
      return withQuery('/search', { q: route.text })
    case 'library':
      return withQuery('/library', { tag: route.tag })
    case 'collection':
      return `/collections/${route.id}`
    case 'settings':
      return route.section === 'general' ? '/settings' : `/settings/${encodeURIComponent(route.section)}`
    case 'admin':
      return route.section === 'sources' ? '/admin' : `/admin/${encodeURIComponent(route.section)}`
    case 'manga':
      return `/manga/${nameOf(route.id)}`
    // The place in a chapter is kept with the library, where it can't go out of date.
    case 'reader':
      return `/read/${nameOf(route.chapterId)}`
    case 'favourites':
    case 'history':
    case 'statistics':
    case 'sources':
    case 'collections':
    case 'profile':
    case 'setup':
      return `/${route.page}`
    // These are about somebody's own computer, so nothing leads to them here.
    case 'downloads':
    case 'opds':
    case 'source':
    case 'site':
    case 'missing':
      return '/'
  }
}

const isPublisher = (id: string | null): id is PublisherId => PUBLISHERS.some((publisher) => publisher.id === id)

/** What an address leads to, or null if there is nothing there. */
export function routeAt({ pathname, searchParams }: Pick<URL, 'pathname' | 'searchParams'>): Route | null {
  const [start = '', ...rest] = pathname.split('/').slice(1).filter((part, index) => part || index === 0)
  const alone = (route: Route) => (rest.length === 0 ? route : null)
  switch (start as PagePath | '') {
    case '':
      return alone({ page: 'home' })
    case 'discover': {
      const [tag, publisher] = [searchParams.get('tag'), searchParams.get('from')]
      return alone({ page: 'discover', ...(tag ? { tag } : {}), ...(isPublisher(publisher) ? { publisher } : {}) })
    }
    case 'search':
      return alone({ page: 'search', text: searchParams.get('q') ?? '' })
    case 'library': {
      const tag = searchParams.get('tag')
      return alone({ page: 'library', ...(tag ? { tag } : {}) })
    }
    case 'favourites':
    case 'history':
    case 'statistics':
    case 'sources':
    case 'profile':
    case 'setup':
      return alone({ page: start as 'favourites' | 'history' | 'statistics' | 'sources' | 'profile' | 'setup' })
    case 'collections':
      if (rest.length === 0) return { page: 'collections' }
      return rest.length === 1 && /^\d{1,9}$/.test(rest[0]!) ? { page: 'collection', id: Number(rest[0]) } : null
    case 'settings':
      return rest.length < 2 ? { page: 'settings', section: decode(rest[0] ?? 'general') } : null
    case 'admin':
      return rest.length < 2 ? { page: 'admin', section: decode(rest[0] ?? 'sources') } : null
    case 'sign-in':
      return alone({ page: 'settings', section: 'account' })
    // Whoever has followed an invitation is in by now.
    case 'join':
      return { page: 'home' }
    case 'manga': {
      const id = idFrom(rest)
      return id ? { page: 'manga', id } : null
    }
    case 'read': {
      const chapterId = idFrom(rest)
      const page = Number(searchParams.get('page'))
      return chapterId ? { page: 'reader', chapterId, ...(Number.isInteger(page) && page > 0 ? { at: page - 1 } : {}) } : null
    }
    default:
      return null
  }
}

/** The invitation in an address, if it holds one. */
export const invitationIn = (pathname: string): string | null => /^\/join\/([^/]+)\/?$/.exec(pathname)?.[1]?.slice(0, 80) ?? null
