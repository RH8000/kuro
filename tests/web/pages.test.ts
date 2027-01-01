/** Every page fits every screen: nothing sticks out at the side, and no text lies on other text. */

import { expect, it } from 'vitest'
import { mockManga, startMangaDex, uuid } from '../mock/mangadex'
import { openWebsite, visit } from './visit'

const GARDEN = `mangadex.${uuid('Quiet Garden')}`
const PAGES = ['/', '/discover', '/search?q=garden', `/manga/${GARDEN}`, '/library', '/favourites', '/history', '/statistics', '/collections', '/profile', '/sources', '/setup', '/nowhere',
  ...['account', 'general', 'appearance', 'reader', 'library', 'sources', 'notifications', 'privacy', 'files', 'advanced', 'about'].map((section) => `/settings/${section}`)]

it.each(['desktop', 'small', 'tablet', 'landscape', 'phone'] as const)('fit a %s screen', async (screen) => {
  const long = 'The Extraordinarily Long and Winding Chronicle of a Lighthouse Keeper Who Collects Unfinished Letters'
  const site = await openWebsite(await startMangaDex([mockManga('Quiet Garden'), mockManga(long, { title: { en: long }, links: {} })]))
  const visitor = await visit(site, screen)
  const { page, go, call } = visitor
  await go('/')
  for (const name of ['Quiet Garden', long]) await call('library.add', { id: `kuro:mangadex.${uuid(name)}`, status: 'reading' })
  const all: string[] = []
  for (const path of PAGES) {
    await go(path)
    await page.locator('h1, h2').first().waitFor()
    await page.waitForTimeout(250)
    const problems = await page.evaluate(() => {
      const width = document.documentElement.clientWidth
      const isCut = (element: Element) => {
        for (let parent = element.parentElement; parent; parent = parent.parentElement) if (getComputedStyle(parent).overflowX !== 'visible') return true
        return false
      }
      const nameOf = (element: Element) => `${element.tagName.toLowerCase()} “${element.textContent.trim().slice(0, 40)}”`
      const wide = [...document.querySelectorAll('#root *')].filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && (box.right > width + 1 || box.left < -1) && !isCut(element)
      })
      // Where the words themselves are, which says more than the boxes around them.
      const words = [...document.querySelectorAll('main h1, main h2, main h3, main p, main label, main button')].flatMap((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const own = range.getBoundingClientRect()
        const box = { left: own.left, top: own.top, right: own.right, bottom: own.bottom }
        // Long texts are cut off, and lists scroll inside their own frame.
        for (let node: Element | null = element; node; node = node.parentElement) {
          if (getComputedStyle(node).overflow === 'visible') continue
          const frame = node.getBoundingClientRect()
          box.left = Math.max(box.left, frame.left)
          box.top = Math.max(box.top, frame.top)
          box.right = Math.min(box.right, frame.right)
          box.bottom = Math.min(box.bottom, frame.bottom)
        }
        return element.textContent.trim() && box.right - box.left > 1 && box.bottom - box.top > 1 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? [{ element, box }] : []
      })
      const onTop = words.flatMap((one, index) =>
        words.slice(index + 1).flatMap((other) => {
          if (one.element.contains(other.element) || other.element.contains(one.element)) return []
          const across = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left)
          const down = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top)
          return across > 3 && down > 5 ? [`${nameOf(one.element)} and ${nameOf(other.element)}`] : []
        })
      )
      return [...wide.slice(0, 5).map((element) => `sticks out: ${nameOf(element)}`), ...onTop.slice(0, 5)]
    })
    all.push(...problems.map((problem) => `${path}: ${problem}`))
  }
  expect(all.join('\n')).toBe('')
})