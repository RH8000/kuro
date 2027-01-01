/** Handmade websites in the usual shapes, for trying out the sources people add themselves. */

import sharp from 'sharp'
import type { ListPlaces, SourceFile } from '@main/web/format'
import { mockPage } from './mangadex'
import { startServer, type MockReply, type MockServer } from './server'

export interface SiteComic {
  title: string
  slug: string
  author: string
  genres: string[]
  status: string
  year: number
  about: string
  /** The oldest first. */
  chapters: { number: string; title: string; date: string }[]
}

const TITLES = [
  'Paper Lanterns', 'The Clockmaker’s Cat', 'Harbour Lights', 'Moth Season', 'Rain on Platform Nine', 'Second Moon',
  'Tin Astronaut', 'The Quiet Orchard', 'Salt & Thunder', 'Kite Weather', 'Lanternfish', 'A Map of Small Gods',
  'Winter Garden Club', 'Nine Tails Bakery', 'Glass River', 'Last Bus to Aomori', 'Copper Sky', 'The Borrowed Summer',
  'Owl Post Office', 'Starling Street', 'Below the Snowline', 'Ink and Ivory', 'The Lighthouse Twins', 'Velvet Antlers',
  'Midnight Ferry', 'Plum Rain', 'The Paper Knight', 'Echo Valley', 'Seven Quiet Bells', 'Tomorrow’s Tea House'
]
const CHAPTER_TITLES = ['The Long Way Home', 'Low Tide', 'A Letter Without a Name', 'What the Fog Kept', 'Sparks', 'The Third Knock', 'Borrowed Light']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const slugOf = (title: string): string => title.toLowerCase().replace(/&/g, 'and').replace(/’/g, '').replace(/[^a-z0-9]+/g, '-')
const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** Enough comics to fill several pages of a list, all of them made up. */
export const siteComics = (count = TITLES.length): SiteComic[] =>
  TITLES.slice(0, count).map((title, index) => ({
    title,
    slug: slugOf(title),
    author: ['Mina Okabe', 'Jonas Reuter', 'Ada Lindqvist'][index % 3]!,
    genres: [['Fantasy', 'Adventure'], ['Mystery', 'Slice of Life'], ['Romance', 'Drama']][index % 3]!,
    status: index % 4 === 3 ? 'Completed' : 'Ongoing',
    year: 2016 + (index % 9),
    about: `${title} follows a small town through one long year of storms, strangers and unfinished letters, and the people who stay to answer them.`,
    chapters: ['1', '2', '3', '4', '5', '5.5', '6', '7'].slice(0, 4 + (index % 5)).map((number, at) => ({
      number,
      title: CHAPTER_TITLES[(index + at) % CHAPTER_TITLES.length]!,
      date: `${MONTHS[at + 1]} ${5 + at}, 2026`
    }))
  }))

export interface ComicSite extends MockServer {
  comics: SiteComic[]
  /** The other server, which only shows pictures to those who say which page they are on. */
  pictures: MockServer
  /** Lets a test replace the reply to any request; return null to continue as normal. */
  intercept: ((path: string, query: URLSearchParams) => MockReply | null | Promise<MockReply | null>) | null
  addressOf(title: string, chapter?: string): string
}

const picture = (body: Uint8Array): MockReply => ({ body, headers: { 'Content-Type': 'image/jpeg' } })

/** A drawing that can be told apart from others, for looking at the screens. */
async function drawing(title: string, seed: number, page: number | null): Promise<Buffer> {
  const hue = (seed * 47) % 360
  const words = title.split(' ')
  const lines = words.reduce<string[]>((all, word) => (all.length && `${all.at(-1)} ${word}`.length < 13 ? [...all.slice(0, -1), `${all.at(-1)} ${word}`] : [...all, word]), [])
  const hills = [0, 1, 2].map((layer) => `<path d="M0 ${620 + layer * 90} Q ${150 + seed * 9} ${520 + layer * 90}, 320 ${620 + layer * 90} T 640 ${600 + layer * 90} V 960 H 0 Z" fill="hsl(${hue + layer * 14} 45% ${30 - layer * 8}%)"/>`).join('')
  const panels = `<rect width="640" height="960" fill="#f6f4ef"/>${[[30, 30, 580, 270], [30, 320, 280, 300], [330, 320, 280, 300], [30, 640, 580, 290]]
    .map(([x, y, w, h], index) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="hsl(${hue + index * 20 + page! * 9} 18% ${78 - index * 9}%)" stroke="#111" stroke-width="5"/><circle cx="${x! + w! * (0.3 + 0.1 * index)}" cy="${y! + h! * 0.55}" r="${h! / 5}" fill="hsl(${hue} 20% ${30 + index * 8}%)"/>`)
    .join('')}`
  const cover = `<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl(${hue} 60% 62%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 55% 30%)"/></linearGradient></defs>
    <rect width="640" height="960" fill="url(#g)"/><circle cx="${430 - (seed % 5) * 60}" cy="300" r="95" fill="hsl(${hue + 40} 90% 88%)" opacity=".9"/>${hills}
    ${lines.map((line, index) => `<text x="44" y="${110 + index * 78}" font-family="Georgia" font-size="68" font-weight="700" fill="#fff">${escape(line)}</text>`).join('')}`
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="960">${page === null ? cover : panels}</svg>`)).jpeg({ quality: 82 }).toBuffer()
}

interface SiteOptions {
  comics?: SiteComic[]
  /** Draws covers and pages instead of filling them with a colour. */
  drawn?: boolean
  /** How large its pages are. */
  shape?: [width: number, height: number]
  robots?: string
  name?: string
}

/** A website with many series: a front page, a list in several parts, a search, and chapters on one web page each. */
export async function startComicSite({ comics = siteComics(), drawn = false, shape, robots = 'User-agent: *\nDisallow: /account/\n', name = 'Lantern Comics' }: SiteOptions = {}): Promise<ComicSite> {
  const art = (title: string, seed: number, page: number | null) => (drawn ? drawing(title, seed, page) : shape && page !== null ? mockPage(page, ...shape) : mockPage(page ?? 12))
  const pictures = await startServer(async ({ path, headers }) => {
    if (!headers.referer?.startsWith(site.url)) return { status: 403, body: 'Not from here', headers: { 'Content-Type': 'text/plain' } }
    const [, kind, slug, , page] = path.split('/')
    // Pictures often move to another folder or server without the pages being told.
    if (kind === 'pages' && page === '02.jpg') return { status: 302, body: '', headers: { Location: path.replace('/pages/', '/stored/') } }
    const at = comics.findIndex((comic) => comic.slug === slug?.replace('.jpg', ''))
    if (at < 0) return null
    return picture(await art(comics[at]!.title, at, kind === 'covers' ? null : Number.parseInt(page!, 10) - 1))
  })

  const page = (title: string, body: string, { head = '', type = 'home' } = {}): MockReply => ({
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
    body: `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><title>${escape(title)}</title>
      <meta property="og:site_name" content="${name}">${head}<link rel="alternate" type="application/rss+xml" href="/feed"></head>
      <body class="${type}"><header class="site-header"><a href="/" class="logo"><img src="/static/logo.png" alt="${name}"></a>
      <nav class="main-menu"><a href="/">Home</a><a href="/comics">Comics</a><a href="/latest">Latest</a><a href="/about">About</a><a href="/account/login">Log in</a></nav>
      <form action="/search" method="get" role="search"><input type="text" name="q" placeholder="Search…"><button>Go</button></form></header>
      <main>${body}</main>
      <aside class="sidebar"><h3>Popular</h3><ul>${comics.slice(0, 5).map((comic) => `<li><a href="/comic/${comic.slug}"><img src="${pictures.url}/covers/${comic.slug}.jpg" width="60" alt="">${escape(comic.title)}</a></li>`).join('')}</ul></aside>
      <footer><a href="/about">About</a> <a href="/terms">Terms</a> <a href="https://social.example.test/lantern">Follow us</a></footer>
      <script>window.analytics = []</script></body></html>`
  })
  const cards = (list: SiteComic[]) =>
    `<div class="grid">${list.map((comic) => `<div class="card"><a href="/comic/${comic.slug}"><img class="thumb" data-src="${pictures.url}/covers/${comic.slug}.jpg" src="/static/loading.gif" alt="${escape(comic.title)}"></a>
      <h3 class="title"><a href="/comic/${comic.slug}">${escape(comic.title)}</a></h3><span class="latest"><a href="/comic/${comic.slug}/chapter-${comic.chapters.at(-1)!.number}">Chapter ${comic.chapters.at(-1)!.number}</a></span></div>`).join('')}</div>`
  const PER_PAGE = 12

  const site: ComicSite = Object.assign(
    await startServer(async ({ path, query }) => {
      const replaced = await site.intercept?.(path, query)
      if (replaced) return replaced
      if (path === '/robots.txt') return { body: robots, headers: { 'Content-Type': 'text/plain' } }
      if (path === '/static/logo.png') return picture(await mockPage(1, 200, 60))
      if (path === '/') {
        return page(`${name} – Read comics by small studios`, `<section><h2>New chapters</h2><ul class="updates">${comics.slice(0, 8).map((comic) => {
          const newest = comic.chapters.at(-1)!
          return `<li><a href="/comic/${comic.slug}">${escape(comic.title)}</a> <a href="/comic/${comic.slug}/chapter-${newest.number}">Chapter ${newest.number}</a></li>`
        }).join('')}</ul></section><section><h2>Just added</h2>${cards(comics.slice(-6))}</section>`)
      }
      if (path === '/comics') {
        const at = Number(query.get('page') ?? 1)
        const pages = Math.ceil(comics.length / PER_PAGE)
        const list = comics.slice((at - 1) * PER_PAGE, at * PER_PAGE)
        if (at > 1 && list.length === 0) return { ...page('Nothing here', '<p>There is no such page.</p>'), status: 404 }
        const links = Array.from({ length: pages }, (_, index) => (index + 1 === at ? `<span>${at}</span>` : `<a href="/comics?page=${index + 1}">${index + 1}</a>`)).join('')
        return page(`All comics – ${name}`, `<h1>All comics</h1>${cards(list)}<div class="pagination">${links}${at < pages ? `<a rel="next" href="/comics?page=${at + 1}">Next ›</a>` : ''}</div>`)
      }
      if (path === '/search') {
        const text = (query.get('q') ?? '').toLowerCase()
        const found = comics.filter((comic) => comic.title.toLowerCase().includes(text))
        return page(`Search – ${name}`, `<h1>Results for “${escape(text)}”</h1>${found.length ? cards(found) : '<p>Nothing found.</p>'}`)
      }
      const [, kind, slug, chapterPart] = path.split('/')
      const comic = kind === 'comic' ? comics.find((entry) => entry.slug === slug) : undefined
      if (!comic) return { ...page('Not found', '<p>That page does not exist.</p>'), status: 404 }
      if (!chapterPart) {
        const head = `<meta property="og:title" content="${escape(comic.title)} – ${name}"><meta property="og:image" content="${pictures.url}/covers/${comic.slug}.jpg"><meta name="description" content="Read ${escape(comic.title)} on ${name}.">`
        return page(`${comic.title} – ${name}`, `<div class="comic-head"><img class="cover" src="${pictures.url}/covers/${comic.slug}.jpg" alt="${escape(comic.title)}"><h1>${escape(comic.title)}</h1>
          <dl><dt>Author</dt><dd><a href="/author/x">${comic.author}</a></dd><dt>Genres</dt><dd>${comic.genres.map((genre) => `<a href="/genre/${genre.toLowerCase()}">${genre}</a>`).join(', ')}</dd>
          <dt>Status</dt><dd>${comic.status}</dd><dt>Released</dt><dd>${comic.year}</dd></dl></div><div class="description"><p>${escape(comic.about)}</p></div>
          <h2>Chapters</h2><ul class="chapter-list">${comic.chapters.toReversed().map((chapter) => `<li><a href="/comic/${comic.slug}/chapter-${chapter.number}"><span>Chapter ${chapter.number}: ${chapter.title}</span></a> <time>${chapter.date}</time></li>`).join('')}</ul>`, { head, type: 'single' })
      }
      const at = comic.chapters.findIndex((chapter) => `chapter-${chapter.number}` === chapterPart)
      if (at < 0) return { ...page('Not found', '<p>That page does not exist.</p>'), status: 404 }
      const chapter = comic.chapters[at]!
      const link = (index: number, text: string) => (comic.chapters[index] ? `<a class="btn" href="/comic/${comic.slug}/chapter-${comic.chapters[index].number}">${text}</a>` : '')
      return page(`${comic.title} Chapter ${chapter.number} – ${name}`, `<div class="breadcrumb"><a href="/">Home</a> › <a href="/comic/${comic.slug}">${escape(comic.title)}</a> › Chapter ${chapter.number}</div>
        <h1>${escape(comic.title)} Chapter ${chapter.number}</h1><select onchange="location.href=this.value">${comic.chapters.map((entry) => `<option value="/comic/${comic.slug}/chapter-${entry.number}">Chapter ${entry.number}</option>`).join('')}</select>
        <div class="reading-content">${Array.from({ length: 3 + (at % 3) }, (_, index) => `<img class="page" src="/static/loading.gif" data-src="${pictures.url}/pages/${comic.slug}/${chapter.number}/${String(index + 1).padStart(2, '0')}.jpg" alt="Page ${index + 1}">`).join('\n')}</div>
        <div class="nav-links">${link(at - 1, '‹ Previous')} ${link(at + 1, 'Next ›')}</div>`, { type: 'reader' })
    }),
    {
      comics,
      pictures,
      intercept: null,
      addressOf: (title: string, chapter?: string) => `${site.url}/comic/${slugOf(title)}${chapter ? `/chapter-${chapter}` : ''}`
    }
  )
  return site
}

/** A website whose pages only hold data, and the source file someone wrote for it. */
export async function startDataSite(): Promise<MockServer & { file: SourceFile }> {
  const series = ['paper-boats', 'night-ferry', 'low-tide']
  const nameOf = (slug: string) => slug.split('-').map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ')
  const server = await startServer(async ({ path, query }) => {
    const [, api, kind, id, rest] = path.split('/')
    if (path.endsWith('.jpg')) return picture(await mockPage(Number(/\d+/.exec(path)?.[0] ?? 0)))
    if (api !== 'api') return null
    if (kind === 'series' && !id) {
      const found = series.filter((slug) => nameOf(slug).toLowerCase().includes((query.get('name') ?? '').toLowerCase()))
      const page = Number(query.get('page') ?? 1)
      return { body: { series: found.slice((page - 1) * 2, page * 2).map((slug) => ({ slug, name: nameOf(slug), art: `/art/${slug}-1.jpg` })) } }
    }
    if (kind === 'series' && series.includes(id!)) {
      if (rest === 'chapters') return { body: { chapters: [3, 2, 1].map((number) => ({ id: `${id}.${number}`, number, name: `Part ${number}`, published: `2026-0${number}-10T08:00:00Z` })) } }
      return { body: { data: { name: nameOf(id!), about: `All about ${nameOf(id!)}.`, writer: 'Ines Falk', state: 'finished', art: `/art/${id}-1.jpg` } } }
    }
    if (kind === 'chapters') return { body: { pages: [1, 2, 3].map((number) => ({ file: `/scans/${id}/${number}.jpg` })) } }
    return null
  })
  const list: ListPlaces = { url: '/api/series?page={page}', items: 'series.*', link: { from: 'slug', make: '/api/series/$0' }, title: 'name', cover: 'art' }
  return Object.assign(server, {
    file: {
      kind: 'kuro-source',
      version: 1,
      id: 'paper-boat',
      name: 'Paper Boat',
      site: `${server.url}/`,
      language: 'en',
      credit: 'Shared by Paper Boat Studio.',
      madeBy: 'Mika',
      requestsPerSecond: 5,
      browse: list,
      search: { ...list, url: '/api/series?name={query}' },
      series: { address: '/api/series/*', title: 'data.name', description: 'data.about', authors: 'data.writer', status: 'data.state', cover: 'data.art' },
      chapters: { url: '{series}/chapters', address: '/api/chapters/*', items: 'chapters.*', link: { from: 'id', make: '/api/chapters/$0' }, number: 'number', name: 'name', date: 'published' },
      pages: { items: 'pages.*.file' }
    } satisfies SourceFile
  })
}

export interface StorySite extends MockServer {
  /** How many days there has been a new page. */
  days: number
  /** Milliseconds every web page takes. */
  delay: number
}

/** A website about a single comic with a new page every day, which only lists where its chapters begin. */
export async function startStorySite(days = 18): Promise<StorySite> {
  const beginnings = { Snow: 1, Fog: 8, Thaw: 15 }
  const dateOf = (day: number) => String(20260100 + day)
  const menu = `<form method="get" action="/comic.php"><select name="date" onchange="this.form.submit()"><option value="">Go to</option>${Object.entries(beginnings).map(([name, start]) => `<option value="${dateOf(start)}">${name}</option>`).join('')}</select></form>`
  const words = 'Two lighthouse keepers write to each other across a bay that is never quite calm, and neither of them mentions the ship. '.repeat(4)
  const site: StorySite = Object.assign(
    await startServer(async ({ path, query }) => {
      if (path.endsWith('.jpg')) return picture(await mockPage(Number(/\d+/.exec(path)?.[0] ?? 0) % 16, 700, 400))
      const day = path !== '/comic.php' ? 0 : query.has('date') ? Number(query.get('date')) - 20260100 : site.days
      if (!(day >= 1 && day <= site.days)) return null
      if (site.delay) await new Promise((resolve) => setTimeout(resolve, site.delay))
      // Every chapter opens with a large strip in three pieces.
      const pieces = Array.from({ length: day % 7 === 1 ? 3 : 1 }, (_, index) => `<img src="/strips/${day}-${index + 1}.jpg" alt="Comic">`).join('')
      const next = day < site.days ? `<a href="/comic.php?date=${dateOf(day + 1)}"><img src="/buttons/on.gif" alt="The Next Comic"></a>` : ''
      return { body: `<html lang="en"><head><title>Lantern Keepers</title></head><body><p>${words}</p>${menu}<div>${pieces}</div>${next}</body></html>`, headers: { 'Content-Type': 'text/html' } }
    }),
    { days, delay: 0 }
  )
  return site
}

export interface StripSite extends MockServer {
  /** How many strips have come out so far. */
  strips: number
}

/** A website about a single comic, with one strip to a web page. */
export async function startStripSite(strips = 60, drawn = false): Promise<StripSite> {
  const art = (index: number) => (drawn ? drawing('Teapot & Fox', 3, index % 12) : mockPage(index % 16, 900, 400))
  const page = (title: string, body: string): MockReply => ({
    headers: { 'Content-Type': 'text/html' },
    body: `<html lang="en"><head><title>${title}</title><meta name="description" content="A comic strip about a very small fox and an even smaller teapot, by Ines Falk Berger."></head>
      <body><div id="top"><a href="/"><h2>Teapot &amp; Fox</h2></a><ul id="menu"><li><a href="/archive">Archive</a></li><li><a href="/about">About</a></li><li><a href="/shop">Shop</a></li></ul></div>${body}</body></html>`
  })
  const site: StripSite = Object.assign(
    await startServer(async ({ path }) => {
      const count = site.strips
      if (path === '/archive') {
        return page('Teapot & Fox – Archive', `<div id="archive"><h1>Archive</h1>${Array.from({ length: count }, (_, index) => `<a href="/strip/${count - index}">Strip number ${count - index}</a><br>`).join('')}</div>`)
      }
      const file = /^\/strips\/(\d+)\.jpg$/.exec(path)
      if (file) return picture(await art(Number(file[1])))
      if (path === '/latest') return { status: 302, body: '', headers: { Location: `/strip/${count}` } }
      const number = path === '/' ? count : Number(/^\/strip\/(\d+)$/.exec(path)?.[1])
      if (!number || number > count) return { ...page('Not found', '<p>Nothing here.</p>'), status: 404 }
      // These only lead somewhere from the address the page really has.
      const to = (other: number) => (path === '/' ? `strip/${other}` : `${other}`)
      return page(number === count ? 'Teapot & Fox' : `Teapot & Fox – ${number}`, `<div id="comic"><img src="/strips/${number}.jpg" alt="Strip number ${number}" width="900" height="400"></div>
        <div class="buttons"><a href="${to(1)}">First</a> ${number > 1 ? `<a rel="prev" href="${to(number - 1)}">Back</a>` : ''} ${number < count ? `<a rel="next" href="${to(number + 1)}">Next</a>` : ''}</div>`)
    }),
    { strips }
  )
  return site
}
