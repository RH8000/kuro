/**
 * Handmade stand-ins for the websites of the publishers. They name, close and change chapters the way
 * the real ones were seen to, and try a few things that a website inside Kuro has to be kept from.
 */

import { millionChapters } from '@main/sources/mangamillion'
import type { MockReply } from './server'

export const MANGA_PLUS = 'https://mangaplus.shueisha.co.jp'
export const MANGA_MILLION = 'https://mangamillion.shueisha.co.jp'

/** Where MANGA Plus has a chapter. Only here can the number be told from the address. */
export const plusAddress = (number: string): string => `${MANGA_PLUS}/viewer/${1_000_000 + Number(number)}`

export interface PublisherSites {
  /** Answers for the addresses that Kuro sends here instead of to the internet. */
  answer(path: string): MockReply | null
  /** Milliseconds until a page on MANGA Plus says what it is called. */
  delay: number
}

interface SiteOptions {
  series: string
  /** The series as MangaDex knows it, whose chapters MANGA MILLION has. */
  id: string
  /** The chapters MANGA Plus has. All others show an advert for its app. */
  open: string[]
}

const STYLE = `
  * { box-sizing: border-box; margin: 0 }
  body { min-height: 100vh; font: 15px/1.5 system-ui, sans-serif; background: var(--back); color: var(--ink); display: flex; flex-direction: column }
  header { display: flex; align-items: center; gap: 18px; padding: 14px 22px; border-bottom: 1px solid #8884 }
  header strong { font-size: 19px; color: var(--mark); margin-right: auto }
  header a { color: inherit }
  input { width: 190px; padding: 6px 10px }
  main { flex: 1; display: grid; place-content: center; justify-items: center; gap: 14px }
  #sheet { width: 300px; height: 430px; display: grid; place-items: center; background: #fff; color: #333; border: 3px solid #222; font-size: 22px }
  footer { padding: 10px 22px; border-top: 1px solid #8884; display: flex; gap: 12px; align-items: center }
`

interface PageOptions {
  title: string
  colors: string
  heading: string
  body: string
  script?: string
}

const page = (name: string, { title, colors, heading, body, script = '' }: PageOptions): MockReply => ({
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>:root { ${colors} } ${STYLE}</style></head><body>
    <header><strong>${name}</strong><input type="search" aria-label="Search titles"><a href="https://social.example.test/${heading.length}">Follow us</a>
      <a href="/en/about" target="_blank">About</a><a href="/leaflet.zip">Leaflet</a></header>
    <main><h1>${heading}</h1>${body}</main>
    <footer><span id="cookies">This website uses cookies.</span><button id="agree">Agree</button><button id="full">Fill the screen</button></footer>
    <script>
      window.pressed = []
      let at = 1
      const sheet = document.querySelector('#sheet')
      const turn = (step) => { at = Math.max(1, at + step); if (sheet) sheet.textContent = 'Page ' + at }
      addEventListener('keydown', (event) => {
        pressed.push(event.key)
        if (event.target.matches('input')) return
        if (event.key === 'ArrowLeft') turn(1)
        if (event.key === 'ArrowRight') turn(-1)
      })
      sheet?.addEventListener('click', () => turn(1))
      const cookies = () => { document.querySelector('#cookies').textContent = localStorage.agreed ? 'Thank you.' : 'This website uses cookies.' }
      document.querySelector('#agree').onclick = () => { localStorage.agreed = 'yes'; cookies() }
      document.querySelector('#full').onclick = () => document.documentElement.requestFullscreen()
      cookies()
      ${script}
    </script></body></html>`
})

/** Both websites, with the free chapters of one series. */
export function publisherSites({ series, id, open }: SiteOptions): PublisherSites {
  const byPath = new Map(millionChapters(id).map((chapter) => [new URL(chapter.externalUrl!).pathname, chapter.number]))
  const paths = [...byPath.keys()]

  const plus = (path: string): MockReply => {
    const colors = '--back: #fff; --ink: #222; --mark: #e60012'
    // One web page for everything. What it is about, its script finds out afterwards.
    return page('MANGA Plus', {
      title: 'MANGA Plus by SHUEISHA',
      colors,
      heading: path.startsWith('/viewer/') ? '…' : 'Latest updates',
      body: '<div id="sheet">Page 1</div><a id="next" href="/">Next chapter</a><a href="/titles/100020">All chapters</a>',
      script: `
        const open = ${JSON.stringify(open)}
        const heading = document.querySelector('h1')
        const next = document.querySelector('#next')
        const arrive = () => {
          const number = /^\\/viewer\\/(\\d+)/.exec(location.pathname)?.[1] - 1000000
          const free = open.includes(String(number))
          setTimeout(() => {
            if (!number) return
            document.title = free ? '[#' + number + '] ${series} | MANGA Plus' : 'MANGA Plus by SHUEISHA'
            heading.textContent = free ? '${series} #' + number : 'Read this chapter in our app'
            sheet.hidden = !free
            at = 1
            turn(0)
            next.href = '/viewer/' + (1000001 + number)
          }, ${sites.delay})
        }
        next.onclick = (event) => { event.preventDefault(); history.pushState(null, '', next.href); arrive() }
        addEventListener('popstate', arrive)
        arrive()`
    })
  }

  const million = (path: string): MockReply => {
    const colors = '--back: #14161c; --ink: #f2f2f4; --mark: #ffd400'
    const number = byPath.get(path)
    const following = paths[paths.indexOf(path) + 1]
    return page('MANGA MILLION', {
      title: number ? `#${number.padStart(3, '0')} of ${series} | MANGA MILLION` : `${path.includes('/title/') ? series : 'Home'} | MANGA MILLION`,
      colors,
      heading: number ? `${series} #${number}` : 'Read the beginning for free',
      body: `<div id="sheet">Page 1</div>${number && following ? `<a id="next" href="${following}">Next chapter</a>` : ''}`
    })
  }

  const sites: PublisherSites = {
    delay: 120,
    answer: (path) => {
      const [, host, rest] = /^\/websites\/([^/]+)(\/.*)$/.exec(path) ?? []
      if (!rest) return null
      if (rest === '/leaflet.zip') return { body: 'PK', headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="leaflet.zip"' } }
      if (rest === '/favicon.ico') return { status: 404, body: '' }
      return host === new URL(MANGA_PLUS).host ? plus(rest) : host === new URL(MANGA_MILLION).host ? million(rest) : null
    }
  }
  return sites
}
