/** Websites to look for a title on. No remote code, page harvesting or implicit network requests. */

import { PUBLISHERS } from './publishers'

export interface Website {
  id: string
  name: string
  url: string
  /** The site's own title search: where it is, and the field that takes the title. Null when there is none to link to. */
  search: { path: string; field: string } | null
  /** Finds the readable part of a series address. */
  slug?: RegExp
  description: string
}

export const WEBSITES: readonly Website[] = [
  // These open inside Kuro, and all the others in the browser.
  ...PUBLISHERS.map(({ id, name, home, search, offer }) => ({ id, name, url: home, search, description: offer })),
  {
    id: 'toonkotsu',
    name: 'Toonkotsu',
    url: 'https://toonkotsu.com/',
    search: null,
    description: 'Open the front page. The site may ask you to verify your browser.'
  },
  {
    id: 'weebcentral',
    name: 'Weeb Central',
    url: 'https://weebcentral.com/',
    search: { path: '/search?adult=False', field: 'text' },
    slug: /^\/series\/[^/]+\/([^/]+)/,
    description: 'Browse the website or send a title to its series search.'
  },
  {
    id: 'atsumaru',
    name: 'Atsumaru',
    url: 'https://atsu.moe/',
    search: { path: '/explore', field: 'search' },
    description: 'Browse atsu.moe or look up a series in Explore.'
  },
  {
    id: 'comickz',
    name: 'ComicK',
    url: 'https://comickz.co.uk/home',
    search: { path: '/search', field: 'q' },
    slug: /^\/comic\/([^/]+)/,
    description: 'Browse comickz.co.uk or search its manga and manhwa by title.'
  },
  {
    id: 'mangafire',
    name: 'MangaFire',
    url: 'https://mangafire.to/',
    search: { path: '/browse?sort=relevance:desc', field: 'keyword' },
    slug: /^\/(?:title|read)\/[a-z0-9]+-([^/]+)/i,
    description: 'Open MangaFire or search for a title in Browse, sorted by relevance.'
  },
  {
    id: 'animeplanet',
    name: 'Anime-Planet',
    url: 'https://www.anime-planet.com/',
    search: { path: '/manga/all', field: 'name' },
    slug: /^\/manga\/(?!(?:all|tags|recommendations)(?:\/|$))([^/]+)/,
    description: 'Look up manga, reviews and recommendations. The site may ask you to verify your browser.'
  },
  {
    id: 'mangakatana',
    name: 'MangaKatana',
    url: 'https://mangakatana.com/',
    search: { path: '/?search_by=m_name', field: 'search' },
    // Series addresses end in a number, as in /manga/some-title.1205/c12.
    slug: /^\/manga\/([^/]+?)(?:\.\d+)?(?:\/|$)/,
    description: 'Browse mangakatana.com or search its directory by manga name.'
  },
  {
    id: 'comix',
    name: 'Comix',
    url: 'https://comix.li/',
    search: { path: '/browse?sort=relevance:desc', field: 'q' },
    slug: /^\/title\/[a-z0-9]+-([^/]+)/i,
    description: 'Browse comix.li or search its titles. The site says its address can change.'
  }
]

const hostOf = (url: URL): string => url.hostname.replace(/^www\./, '')

export function websiteFor(address: string): Website | undefined {
  const url = URL.parse(address)
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return
  return WEBSITES.find((site) => hostOf(new URL(site.url)) === hostOf(url))
}

export function websiteDestination(site: Website, text: string): string {
  if (!site.search || !text.trim()) return site.url
  const target = new URL(site.search.path, site.url)
  target.searchParams.set(site.search.field, text.trim().slice(0, 300))
  return target.href
}

/** Suggest a label using only the address the reader supplied. */
export function bookmarkTitle(address: string): string {
  const site = websiteFor(address)
  const url = URL.parse(address)
  if (!url || !site) return url?.hostname ?? ''
  const slug = site.slug?.exec(url.pathname)?.[1]
  const title = slug ? slug.replaceAll('-', ' ') : site.search && url.searchParams.get(site.search.field)
  const page = url.pathname.match(/\/(title|manga|series|chapters?|read)\/([^/]+)/)
  const detail = title || (page ? `${page[1]} ${page[2]}` : '')
  return detail ? `${site.name} · ${detail}`.slice(0, 300) : site.name
}
