/** Visits the built website in a real browser, the way people do: on a computer, a tablet or a phone. */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { afterAll, expect } from 'vitest'
import type { ApiChannel, ApiInput, ApiOutput, ApiResult } from '@shared/web-api'
import { onCleanup } from '../helpers'
import { uuid, type MangaDexMock } from '../mock/mangadex'
import { startWebsite, type TestWebsite } from '../mock/website'

export const SCREENS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  small: { viewport: { width: 1000, height: 700 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  landscape: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }
} as const

export type Screen = keyof typeof SCREENS

const built = resolve('dist/web')

/** The website as it is published, with everything outside of it replaced. */
export function openWebsite(mock: MangaDexMock | null, options: Parameters<typeof startWebsite>[1] = {}): Promise<TestWebsite> {
  if (!existsSync(join(built, 'index.html'))) throw new Error('The website has to be built first: npm run build:web')
  return startWebsite(mock, { ...options, config: { ...options.config, webDirectory: built } })
}

let running: Promise<Browser> | null = null
afterAll(async () => {
  await (await running)?.close()
  running = null
})

export interface Visitor {
  context: BrowserContext
  page: Page
  screen: Screen
  isTouch: boolean
  /** Opens an address of the website, and waits until there is something to see. */
  go: (path: string) => Promise<void>
  /** Asks the server for something, as this visitor. */
  call: <C extends ApiChannel>(channel: C, input: ApiInput<C>) => Promise<ApiOutput<C>>
  /** Clicks or taps a place in the window, given as shares of its width and height. */
  press: (x: number, y: number) => Promise<void>
  /** Another window of the same browser. */
  again: () => Promise<Visitor>
}

/** Comes to the website with a browser of its own, which never gets any further than that. Anything it complains about fails the test. */
export async function visit(site: TestWebsite, screen: Screen = 'desktop'): Promise<Visitor> {
  running ??= chromium.launch({ channel: 'msedge', headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] })
  const context = await (await running).newContext({ ...SCREENS[screen], baseURL: site.url })
  const problems: string[] = []
  onCleanup(async () => {
    await context.close()
    expect(problems.join('\n')).toBe('')
  })
  const open = async (): Promise<Visitor> => {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (error) => problems.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text())
    })
    const isTouch = 'hasTouch' in SCREENS[screen]
    return {
      context,
      page,
      screen,
      isTouch,
      go: async (path) => {
        await page.goto(path)
        await page.waitForFunction(() => !document.getElementById('splash')).catch(async (error: Error) => {
          throw new Error(`${path} never opened: ${await page.evaluate(() => document.body.innerText.slice(0, 300))}\n${error.message}`)
        })
      },
      call: async (channel, input) => {
        const result = (await page.evaluate(
          async ([name, value]) =>
            (await fetch(`/api/call/${name as string}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: value }) })).json() as Promise<unknown>,
          [channel, input] as const
        )) as ApiResult<never>
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      },
      press: async (x, y) => {
        const { width, height } = page.viewportSize()!
        if (isTouch) await page.touchscreen.tap(width * x, height * y)
        else await page.mouse.click(width * x, height * y)
      },
      again: open
    }
  }
  return open()
}

/** The address of a chapter that the mock MangaDex has. */
export async function chapterPath({ call }: Visitor, title: string, number: string): Promise<string> {
  const id = `kuro:mangadex.${uuid(title)}`
  await call('manga.get', { id })
  const chapter = (await call('manga.chapters', { id })).find((entry) => entry.number === number)
  if (!chapter) throw new Error(`${title} has no chapter ${number}.`)
  return `/read/${chapter.id.slice('kuro:'.length)}`
}

export const pagesReady = (page: Page, ...indexes: number[]): Promise<unknown> =>
  page.waitForFunction((wanted) => {
    const shown = [...document.querySelectorAll<HTMLElement>('[data-page]')]
    return shown.length === wanted.length && shown.every((element) => element.dataset.status === 'ready' && wanted.includes(Number(element.dataset.page)))
  }, indexes)

export interface Look {
  /** Parts of the reader that lay on a page, in any of the pictures the browser has drawn. */
  onPages: string[]
  /** What could be seen of the reader at the end, besides the pages. */
  around: string[]
  /** Where the pages are at the end, as far as they can be seen. */
  pages: { index: number; x: number; y: number; width: number; height: number }[]
  /** How many pictures were looked at. */
  frames: number
}

/** Watches the reader for a while, and looks at every picture the browser draws in that time. */
export const watch = (page: Page, ms = 700): Promise<Look> =>
  page.evaluate(
    (duration) =>
      new Promise<Look>((resolve) => {
        interface Box {
          left: number
          top: number
          right: number
          bottom: number
        }
        const both = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) })
        /** What is left of an element once everything around it has cut off its part. */
        const shown = (element: Element): Box | null => {
          let box: Box = both(element.getBoundingClientRect(), { left: 0, top: 0, right: innerWidth, bottom: innerHeight })
          for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
            const style = getComputedStyle(node)
            if (Number(style.opacity) < 0.04 || style.visibility === 'hidden') return null
            if (node !== element && style.overflow !== 'visible') box = both(box, node.getBoundingClientRect())
          }
          return box.right - box.left > 0.7 && box.bottom - box.top > 0.7 ? box : null
        }
        const nameOf = (element: Element) => `${element.tagName.toLowerCase()} ${(element.getAttribute('aria-label') ?? element.textContent).slice(0, 30)}`.trim()
        const onPages = new Set<string>()
        const began = performance.now()
        let frames = 0
        const look = () => {
          frames += 1
          const pages = [...document.querySelectorAll<HTMLElement>('[data-page]')].flatMap((element) => {
            const box = shown(element)
            return box ? [{ index: Number(element.dataset.page), box }] : []
          })
          const around = [...document.querySelectorAll('[data-hud]')].flatMap((element) => {
            // Something without a surface of its own is only as large as what is in it.
            const parts = element.matches('div[aria-hidden]') ? [...element.children] : [element]
            return parts.flatMap((part) => {
              const box = shown(part)
              return box ? [{ name: nameOf(part), box }] : []
            })
          })
          for (const { name, box } of around) {
            for (const { index, box: sheet } of pages) {
              const { left, top, right, bottom } = both(box, sheet)
              if (right - left > 1 && bottom - top > 1) onPages.add(`${name} on page ${index + 1}`)
            }
          }
          if (performance.now() - began < duration) requestAnimationFrame(look)
          else {
            resolve({
              onPages: [...onPages],
              around: around.map(({ name }) => name),
              pages: pages.map(({ index, box }) => ({ index, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top })),
              frames
            })
          }
        }
        requestAnimationFrame(look)
      }),
    ms
  )
