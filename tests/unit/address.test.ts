import { describe, expect, it } from 'vitest'
import { PAGE_PATHS } from '@shared/web-pages'
import { invitationIn, pathOf, routeAt } from '@web/address'
import type { Route } from '@/lib/navigation'

const at = (path: string) => routeAt(new URL(path, 'https://kuro.example'))

const ROUTES: Route[] = [
  { page: 'home' },
  { page: 'discover' },
  { page: 'discover', tag: 'mangadex/abc', publisher: 'mangamillion' },
  { page: 'search', text: '' },
  { page: 'search', text: 'ワンピース & friends?' },
  { page: 'library' },
  { page: 'library', tag: '100% mine' },
  { page: 'favourites' },
  { page: 'history' },
  { page: 'statistics' },
  { page: 'sources' },
  { page: 'collections' },
  { page: 'collection', id: 12 },
  { page: 'settings', section: 'general' },
  { page: 'settings', section: 'account' },
  { page: 'profile' },
  { page: 'setup' },
  { page: 'admin', section: 'sources' },
  { page: 'admin', section: 'people' },
  { page: 'manga', id: 'kuro:mangadex.c52b2ce3-7f95-469c-96b0-479524fb7a1a' },
  { page: 'manga', id: 'kuro:web-comics.example.a title/with 100%?#' },
  { page: 'manga', id: 'mangadex:c52b2ce3-7f95-469c-96b0-479524fb7a1a' },
  { page: 'reader', chapterId: 'kuro:mangadex.c52b2ce3/en-12.5-9f8e7d' },
  { page: 'reader', chapterId: 'kuro:gaia.gaia/pt-br-Épilogue-123abc' }
]

describe('addresses of the website', () => {
  it.each(ROUTES.map((route) => [pathOf(route), route] as const))('%s leads back to where it came from', (path, route) => {
    expect(at(path)).toEqual(route)
    // The server answers with the website only for names it knows.
    const [, start = ''] = new URL(path, 'https://kuro.example').pathname.split('/')
    expect(['', ...PAGE_PATHS]).toContain(start)
  })

  it('keeps titles and chapters readable', () => {
    expect(pathOf({ page: 'manga', id: 'kuro:mangadex.c52b2ce3' })).toBe('/manga/mangadex.c52b2ce3')
    expect(pathOf({ page: 'reader', chapterId: 'kuro:mangadex.c52b2ce3/en-12-9f8e7d', at: 7 })).toBe('/read/mangadex.c52b2ce3/en-12-9f8e7d')
  })

  it('opens a chapter at a page somebody has sent', () => {
    expect(at('/read/mangadex.c52b2ce3/en-12-9f8e7d?page=8')).toEqual({ page: 'reader', chapterId: 'kuro:mangadex.c52b2ce3/en-12-9f8e7d', at: 7 })
    for (const nonsense of ['0', '-3', 'x', '1.5']) expect(at(`/read/mangadex.c52b2ce3/en-12-9f8e7d?page=${nonsense}`)).not.toHaveProperty('at')
  })

  it('doesn’t make anything out of addresses that lead nowhere', () => {
    for (const path of ['/nothing', '/manga', '/manga/', '/read', '/library/extra', '/collections/abc', '/collections/1/2', '/settings/a/b', '/discover/x']) expect(at(path), path).toBeNull()
    expect(at('/discover?from=nobody')).toEqual({ page: 'discover' })
    expect(at('/manga/%E0%A4%A')).toEqual({ page: 'manga', id: 'kuro:%E0%A4%A' })
  })

  it('has a use for the addresses that are only for coming in', () => {
    expect(at('/sign-in')).toEqual({ page: 'settings', section: 'account' })
    expect(at('/join/K7QM-2XNP-9RTB')).toEqual({ page: 'home' })
    expect(invitationIn('/join/K7QM-2XNP-9RTB')).toBe('K7QM-2XNP-9RTB')
    expect(invitationIn('/join/K7QM-2XNP-9RTB/')).toBe('K7QM-2XNP-9RTB')
    expect(invitationIn('/join')).toBeNull()
    expect(invitationIn('/library')).toBeNull()
  })

  it('leads home from what is only in the app', () => {
    for (const route of [{ page: 'downloads' }, { page: 'site', url: 'https://example.com' }, { page: 'missing' }] satisfies Route[]) expect(pathOf(route)).toBe('/')
  })
})
