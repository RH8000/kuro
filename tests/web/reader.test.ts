/** Reading on the website: the controls stay off the pages, Immersion Mode shows nothing else, and nobody loses their place. */

import { describe, expect, it } from 'vitest'
import type { PageLayout, ReaderMode, Settings } from '@shared/settings'
import { mockChapter, mockManga, startMangaDex } from '../mock/mangadex'
import { chapterPath, openWebsite, pagesReady, visit, watch, type Screen, type Visitor } from './visit'

const night = () => startMangaDex([mockManga('Night Train', { chapters: ['1', '2', '3'].map((number) => mockChapter('Night Train', number, { pages: 5 })) })])

async function reading(screen: Screen, settings: Partial<Settings['reader']> = {}, number = '1') {
  const site = await openWebsite(await night())
  const visitor = await visit(site, screen)
  await visitor.go('/')
  // The short wait keeps the tests short as well.
  await visitor.call('settings.update', { reader: { autoHideDelay: 900, ...settings } })
  const path = await chapterPath(visitor, 'Night Train', number)
  return { site, visitor, path, page: visitor.page }
}

const controls = ({ page }: Visitor) => page.getByRole('button', { name: 'Reader settings' })
const control = ({ page }: Visitor, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const use = async (visitor: Visitor, name: string | RegExp) => (visitor.isTouch ? control(visitor, name).tap() : control(visitor, name).click())

describe('the controls', () => {
  const ways: [ReaderMode, PageLayout, number][] = [['rtl', 'single', 1], ['ltr', 'double', 1], ['vertical', 'single', 1.5], ['continuous', 'single', 1], ['webtoon', 'single', 1]]

  it.each(['desktop', 'small', 'tablet', 'phone', 'landscape'] as const)('never lie on a page on a %s screen', async (screen) => {
    const { visitor, page, path } = await reading(screen)
    for (const [mode, layout, zoom] of ways) {
      const way = `${mode} ${layout} ${zoom}`
      await visitor.call('settings.update', { reader: { mode, layout, zoom } })
      await visitor.go(`${path}?page=2`)
      await page.locator('[data-page][data-status="ready"]').first().waitFor()
      // They introduce the chapter, and leave by themselves.
      const opening = await watch(page, 1700)
      expect(opening.onPages, `${way}, opening`).toEqual([])
      expect(opening.around.filter((name) => !name.startsWith('span')), `${way}, reading`).toEqual([])
      const before = opening.pages
      const coming = watch(page, 600)
      await visitor.press(0.5, 0.5)
      const shown = await coming
      expect(shown.onPages, `${way}, controls`).toEqual([])
      expect(shown.around.length, `${way}, controls`).toBeGreaterThan(1)
      expect(shown.frames).toBeGreaterThan(5)
      const going = watch(page, 600)
      await visitor.press(0.5, 0.5)
      const gone = await going
      expect(gone.onPages, `${way}, controls leaving`).toEqual([])
      // And everything is where it was.
      expect(gone.pages.map(({ x, y, width }) => [x, y, width].map(Math.round)), way).toEqual(before.map(({ x, y, width }) => [x, y, width].map(Math.round)))
    }
  })

  it('leave the largest page that fits untouched, in its own shape', async () => {
    for (const screen of ['desktop', 'phone'] as const) {
      const { visitor, page, path } = await reading(screen)
      await visitor.go(path)
      await pagesReady(page, 0)
      await page.mouse.move(5, 300)
      await controls(visitor).waitFor()
      const { pages, around } = await watch(page, 300)
      const { width, height } = page.viewportSize()!
      expect(around.length).toBeGreaterThan(1)
      expect(pages[0]!.width / pages[0]!.height).toBeCloseTo(600 / 900, 2)
      expect(Math.max(pages[0]!.width / width, pages[0]!.height / height)).toBeCloseTo(1, 2)
    }
  })

  it('get a place of their own when they never hide', async () => {
    const { visitor, page, path } = await reading('tablet', { autoHide: false })
    for (const mode of ['rtl', 'webtoon'] as const) {
      await visitor.call('settings.update', { reader: { mode } })
      await visitor.go(path)
      await page.locator('[data-page="0"][data-status="ready"]').waitFor()
      const { onPages, around } = await watch(page, 1500)
      expect(onPages, mode).toEqual([])
      expect(around.length, mode).toBeGreaterThan(1)
    }
  })

  it('move the page aside for the settings', async () => {
    const { visitor, page, path } = await reading('desktop')
    await visitor.go(path)
    await pagesReady(page, 0)
    await use(visitor, 'Reader settings')
    const panel = page.getByRole('dialog')
    await panel.waitFor()
    const { pages } = await watch(page, 500)
    const box = (await panel.boundingBox())!
    expect(pages[0]!.x).toBeGreaterThanOrEqual(box.x + box.width)
    expect(pages[0]!.height).toBeCloseTo(900, 0)
  })
})

describe('Immersion Mode', () => {
  it.each(['desktop', 'tablet', 'phone', 'landscape'] as const)('shows nothing but the page on a %s screen', async (screen) => {
    const { visitor, page, path } = await reading(screen)
    await visitor.go(path)
    await pagesReady(page, 0)
    await use(visitor, 'Immersion Mode')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    // It says once how to get the controls back, and not on the page either.
    expect((await watch(page, 600)).onPages).toEqual([])
    await expect.poll(async () => (await watch(page, 50)).around).toEqual([])
    const colors = () => page.evaluate(() => getComputedStyle(document.querySelector('[data-immersion]')!).backgroundColor)
    expect(await colors()).toBe('rgb(0, 0, 0)')
    const { pages } = await watch(page, 50)
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    expect(Math.max(pages[0]!.width / width, pages[0]!.height / height)).toBeCloseTo(1, 2)
    expect(Math.abs(pages[0]!.x + pages[0]!.width / 2 - width / 2)).toBeLessThan(1)
    expect(Math.abs(pages[0]!.y + pages[0]!.height / 2 - height / 2)).toBeLessThan(1)

    // Turning pages doesn't bring anything back.
    await visitor.press(0.08, 0.5)
    await pagesReady(page, 1)
    expect((await watch(page, 400)).around).toEqual([])

    // Asking does, for a moment.
    if (visitor.isTouch) await visitor.press(0.5, 0.5)
    else {
      await page.mouse.move(600, 400)
      await page.mouse.move(8, 420, { steps: 4 })
    }
    await controls(visitor).waitFor()
    expect((await watch(page, 400)).onPages).toEqual([])
    if (!visitor.isTouch) await page.mouse.move(700, 400)
    await expect.poll(async () => (await watch(page, 50)).around).toEqual([])
    await page.keyboard.press('h')
    await controls(visitor).waitFor()
    await page.keyboard.press('h')
    await expect.poll(async () => (await watch(page, 50)).around).toEqual([])
  })

  it('goes from chapter to chapter without a screen in between, and stays on', async () => {
    const { visitor, page, path } = await reading('desktop', { immersion: true })
    await visitor.go(`${path}?page=4`)
    await pagesReady(page, 3)
    await page.keyboard.press('ArrowLeft')
    await pagesReady(page, 4)
    await page.waitForTimeout(600)
    const seen = watch(page, 900)
    await page.keyboard.press('ArrowLeft')
    await page.waitForURL(/en-2-/)
    await pagesReady(page, 0)
    expect((await seen).around).toEqual([])
    const chapters = await visitor.call('manga.chapters', { id: (await visitor.call('library.list', undefined)).at(0)?.id ?? `kuro:${decodeURIComponent(path.slice('/read/'.length)).split('/')[0]}` })
    expect(chapters.find(({ number }) => number === '1')).toMatchObject({ read: true })
    await page.reload()
    await pagesReady(page, 0)
    expect(await page.locator('[data-immersion]').count()).toBe(1)

    // At the end of everything there is something to say again.
    await page.keyboard.press('n')
    await expect.poll(() => page.locator('header').textContent()).toContain('Chapter 3')
    await pagesReady(page, 0)
    await page.keyboard.press('End')
    await pagesReady(page, 4)
    await page.keyboard.press('ArrowLeft')
    await page.getByText('You’re up to date').waitFor()
  })

  it('runs scrolled chapters into each other', async () => {
    const { visitor, page, path } = await reading('phone', { immersion: true, mode: 'webtoon' })
    await visitor.go(`${path}?page=5`)
    await page.locator('[data-page="4"][data-status="ready"]').waitFor()
    await page.keyboard.press('Space')
    await page.keyboard.press('Space')
    await page.keyboard.press('Space')
    await page.waitForURL(/en-2-/)
    await page.locator('[data-page="0"][data-status="ready"]').waitFor()
  })

  it('ends with Escape, one step at a time, and remembers how it looks', async () => {
    const { visitor, page, path } = await reading('desktop', { immersionBackground: '#1C1C23' })
    await visitor.go(path)
    await pagesReady(page, 0)
    await page.keyboard.press('i')
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('[data-immersion]')!).backgroundColor)).toBe('rgb(28, 28, 35)')
    // Browsers take the key for themselves and only say that fullscreen is over.
    await page.evaluate(() => document.exitFullscreen())
    await expect.poll(() => page.locator('[data-immersion]').count()).toBe(0)
    await pagesReady(page, 0)
    await page.keyboard.press('Escape')
    await page.waitForURL((url) => !url.pathname.startsWith('/read/'))
    expect((await visitor.call('app.bootstrap', undefined)).settings.reader).toMatchObject({ immersion: false, immersionBackground: '#1C1C23' })
  })
})

describe('turning pages', () => {
  it('brings a page closer with two fingers, until the next one', async () => {
    const { visitor, page, path } = await reading('phone')
    await visitor.go(path)
    await pagesReady(page, 0)
    await expect.poll(async () => (await watch(page, 50)).around.filter((name) => !name.startsWith('span'))).toEqual([])
    const width = () => page.evaluate(() => Math.round(document.querySelector('[data-page]')!.getBoundingClientRect().width))
    expect(await width()).toBe(390)
    const touch = await visitor.context.newCDPSession(page)
    const fingers = (gap: number) => [{ x: 195 - gap, y: 420, id: 0 }, { x: 195 + gap, y: 420, id: 1 }]
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) })
    for (const gap of [50, 60, 70, 80]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(gap) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(width).toBe(780)
    // No page was turned, and the website itself has not become larger.
    expect(await page.evaluate(() => [document.querySelector<HTMLElement>('[data-page]')!.dataset.page, visualViewport!.scale])).toEqual(['0', 1])
    await page.keyboard.press('ArrowLeft')
    await pagesReady(page, 1)
    expect(await width()).toBe(390)
  })

  it('can do without any animation', async () => {
    const { visitor, page, path } = await reading('desktop', { turnAnimation: 'none' })
    await visitor.go(path)
    await pagesReady(page, 0)
    await page.keyboard.press('ArrowLeft')
    await pagesReady(page, 1)
    await page.keyboard.press('ArrowRight')
    await pagesReady(page, 0)
  })

  it('opens the next chapter without waiting for the server', async () => {
    const { visitor, page, path } = await reading('desktop')
    const early = page.waitForResponse((response) => response.url().includes('/img/page/') && response.url().includes('en-2-'))
    await visitor.go(`${path}?page=4`)
    await pagesReady(page, 3)
    await early
    await page.route('**/api/call/reader.open', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000))
      await route.continue()
    })
    const began = Date.now()
    await page.keyboard.press('n')
    await pagesReady(page, 0)
    await page.waitForURL(/en-2-/)
    expect(Date.now() - began).toBeLessThan(1500)
  })

  it('keeps the place through a reload, a new window and another device', async () => {
    const { site, visitor, page, path } = await reading('phone')
    await visitor.go(path)
    await pagesReady(page, 0)
    await visitor.press(0.08, 0.5)
    await pagesReady(page, 1)
    await visitor.press(0.08, 0.5)
    await pagesReady(page, 2)
    await page.reload()
    await pagesReady(page, 2)
    const second = await visitor.again()
    await second.go(path)
    await pagesReady(second.page, 2)

    await visitor.call('account.claim', { name: 'mika', password: 'violet lantern 42' })
    const computer = await visit(site, 'desktop')
    await computer.go('/')
    await computer.call('account.signIn', { name: 'mika', password: 'violet lantern 42', bring: false })
    await computer.go(path)
    await pagesReady(computer.page, 2)
  })
})
