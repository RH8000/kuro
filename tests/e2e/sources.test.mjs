import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { mockManga } from '../mock/mangadex'
import { startServer } from '../mock/server'
import { startComicSite, startDataSite, startStorySite, startStripSite } from '../mock/websites'
import { answerNext, button, desktop, drop, leave, nav, onPages, readChapter } from './desktop.mjs'
import { invoke } from './support.mjs'

const title = (page, name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const agents = (...servers) => [...new Set(servers.flatMap(({ requests }) => requests.map(({ headers }) => headers['user-agent'])))]
const cardOf = (page, name) => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })

async function lookAt(page, address) {
  await nav(page, 'Sources')
  await button(page, 'Add a source').first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Address').fill(address)
  await button(dialog, 'Continue').click()
  return dialog
}

test('a website becomes a source from the address of a series, and is there to browse, search and read after a restart', async () => {
  const site = await startComicSite()
  const desk = await desktop()
  const { page } = await desk.open()
  const dialog = await lookAt(page, site.addressOf('Harbour Lights'))
  await button(dialog, 'Add source').waitFor()
  for (const found of ['12 series on the first page', '6 chapters', '3 pages in Chapter 4']) await dialog.getByText(found, { exact: true }).waitFor()
  const seen = () => dialog.locator('img[src*="//preview/"]').evaluateAll((pages) => pages.map(({ naturalWidth }) => naturalWidth > 100))
  await expect.poll(seen).toEqual([true, true, true])

  // Links that hold nothing to read change nothing, not even the name someone has given it.
  await dialog.getByLabel('Name').fill('My lanterns')
  await button(dialog, 'These are the wrong chapters or pages').click()
  await dialog.getByRole('radio', { name: /Ada Lindqvist/ }).click()
  await dialog.getByRole('alert').filter({ hasText: 'nothing has changed' }).waitFor()
  await dialog.getByRole('radio', { name: /The Long Way Home/, checked: true }).waitFor()
  await expect.poll(seen).toEqual([true, true, true])
  expect(await dialog.getByLabel('Name').inputValue()).toBe('My lanterns')

  await button(dialog, 'Add source').click()
  await title(page, 'Harbour Lights')
  await readChapter(page, 2)
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 3)
  await leave(page)

  const { page: again } = await desk.restart()
  await nav(again, 'Sources')
  await button(cardOf(again, 'My lanterns'), 'Browse').click()
  await title(again, 'My lanterns')
  await button(again, 'Paper Lanterns').first().waitFor()
  // Whoever scrolls down gets the rest of its list, too.
  await again.mouse.move(640, 500)
  await expect.poll(async () => {
    await again.mouse.wheel(0, 4000)
    return button(again, 'Tomorrow’s Tea House').count()
  }, { timeout: 15_000 }).toBeGreaterThan(0)
  await again.getByLabel('Search My lanterns').fill('paper knight')
  await expect.poll(() => again.locator('main [data-manga]').count()).toBe(1)
  await button(again, 'The Paper Knight').first().click()
  await title(again, 'The Paper Knight')

  await nav(again, 'Search')
  await again.getByLabel('Search for manga').fill('moth')
  await again.getByRole('heading', { name: 'On My lanterns' }).waitFor()
  await button(again, 'Moth Season').first().click()
  await title(again, 'Moth Season')
  await readChapter(again, 1)
  await onPages(again, 0)
  expect(agents(site, site.pictures)).toEqual(['Kuro/1.0.0'])
  expect(site.to('/account')).toHaveLength(0)
})

test('a source file is dropped on the window, saved, removed and brought back without losing a page', async () => {
  const site = await startDataSite()
  const desk = await desktop()
  const { app, page } = await desk.open()
  const file = join(desk.root, 'paper-boat.json')
  writeFileSync(file, JSON.stringify(site.file))
  await drop(page, file)
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/File by Mika/).waitFor()
  await button(dialog, 'Add source').click()
  await title(page, 'Paper Boat')
  await button(page, 'Night Ferry').first().click()
  await title(page, 'Night Ferry')
  await button(page, 'Add to library').first().click()
  await readChapter(page, 2)
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 2)
  await expect.poll(async () => (await invoke(page, 'library.list'))[0].readCount).toBe(1)
  await leave(page)
  const [series] = await invoke(page, 'library.list')

  const saved = join(desk.root, 'saved.json')
  await nav(page, 'Sources')
  await answerNext(app, 'showSaveDialog', { filePath: saved })
  await button(cardOf(page, 'Paper Boat'), 'More options').click()
  await page.getByRole('menuitem', { name: 'Save as a file…' }).click()
  await page.getByText('Source exported.').waitFor()
  expect(JSON.parse(readFileSync(saved, 'utf8'))).toEqual(site.file)

  await button(cardOf(page, 'Paper Boat'), 'More options').click()
  await page.getByRole('menuitem', { name: 'Remove…' }).click()
  await button(dialog, 'Remove').click()
  await page.getByText(/Missing a comic you like/).waitFor()
  expect(await invoke(page, 'library.list')).toMatchObject([{ id: series.id, readCount: 1 }])

  await answerNext(app, 'showOpenDialog', { filePaths: [saved] })
  await button(page, 'Add a source').first().click()
  await button(dialog, /^A source file/).click()
  await button(dialog, 'Add source').click()
  await title(page, 'Paper Boat')
  await nav(page, 'My Library')
  await button(page, 'Night Ferry').first().click()
  await button(page, /^Continue/).click()
  await onPages(page, 0)
  expect(await invoke(page, 'library.list')).toMatchObject([{ id: series.id, readCount: 1 }])
  expect(agents(site)).toEqual(['Kuro/1.0.0'])
})

test('a chapter whose pages have to be found one by one says how far that is, and opens at once from then on', async () => {
  const site = await startStorySite()
  const desk = await desktop()
  const { page } = await desk.open()
  const dialog = await lookAt(page, `${site.url}/comic.php`)
  await button(dialog, 'Add source').click()
  await title(page, 'Lantern Keepers')
  site.delay = 400
  await button(page, /^Read Snow/).first().click()
  await page.getByText(/^[3-7] pages found so far/).waitFor()
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 6)
  await leave(page)

  const { page: again } = await desk.restart()
  const seen = site.requests.length
  await nav(again, 'Sources')
  await button(cardOf(again, 'Lantern Keepers'), 'Open comic').click()
  await button(again, /^Read Snow/).first().click()
  await onPages(again, 6)
  // Its pages have been read before, so nothing but the list had to be asked for again.
  expect(site.requests.slice(seen).filter(({ path, query }) => path === '/comic.php' && query.has('date'))).toHaveLength(0)
})

test('an unknown link offers to add its website, and websites that are closed to apps are left to the browser', async () => {
  const strips = await startStripSite(30)
  const closed = await startServer(() => ({ status: 403, body: 'Browsers only' }))
  const desk = await desktop()
  const { page } = await desk.open()
  await button(page.getByRole('banner'), 'Import manga').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(`${strips.url}/strip/12`)
  await button(dialog, 'Find manga').click()
  await button(dialog, 'Add as a source').click()
  await dialog.getByText(/One comic/).waitFor()
  await button(dialog, 'Add source').click()
  await title(page, 'Teapot & Fox')
  // Its strips are read 25 at a time, from left to right like any comic made for the web.
  await readChapter(page, 2)
  await onPages(page, 0)
  await page.keyboard.press('ArrowRight')
  await onPages(page, 1)
  await page.keyboard.press('End')
  await onPages(page, 4)
  await leave(page)

  await lookAt(page, closed.url)
  await dialog.getByRole('alert').filter({ hasText: 'only lets web browsers in' }).waitFor()
  await button(dialog, 'Open in your browser').waitFor()
  await dialog.getByLabel('Address').fill('weebcentral.com')
  await button(dialog, 'Continue').click()
  await dialog.getByRole('alert').filter({ hasText: 'stays in your browser' }).waitFor()
  await button(dialog, 'Save the link').click()
  await button(dialog, 'Saved in Sources').waitFor()
  await button(dialog, 'Cancel').click()
  expect(await invoke(page, 'webmarks.list')).toMatchObject([{ url: 'https://weebcentral.com' }])
  expect((await invoke(page, 'sources.list')).filter(({ type }) => type === 'web')).toHaveLength(1)
  expect(agents(strips, closed)).toEqual(['Kuro/1.0.0'])
})

/** More titles than MangaDex sends at once, so that the rest of the list is asked for separately. */
const lighthouses = () => Array.from({ length: 40 }, (_, index) => mockManga(`Lighthouse ${index + 1}`))
const isRest = (path, query) => path === '/manga' && query.get('title') === 'Lighthouse' && query.get('offset') === '30'
const firstTitle = (page) => page.locator('[data-manga] button').first().getAttribute('aria-label')
const toTheEnd = async (page) => {
  await page.mouse.move(700, 500)
  await page.mouse.wheel(0, 20_000)
}

test('the content filter renews a long list, even while the rest of it is still loading', async () => {
  const desk = await desktop()
  // Like the real one, it puts the title that fits exactly first.
  desk.server.library.push(mockManga('Lighthouse', { rating: 'suggestive' }), ...lighthouses())
  const rest = Promise.withResolvers()
  let asked = 0
  desk.server.intercept = async (path, query) => {
    if (isRest(path, query)) {
      asked += 1
      await rest.promise
    }
    return null
  }
  const { page } = await desk.open()
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('Lighthouse')
  await expect.poll(() => asked).toBe(1)
  expect(await firstTitle(page)).toBe('Lighthouse 1')
  await button(page, 'Show Teen titles').click()
  setTimeout(rest.resolve, 500)
  await expect.poll(() => firstTitle(page)).toBe('Lighthouse')
  // The rest of the new list follows.
  await toTheEnd(page)
  await button(page, 'Lighthouse 40').waitFor()
})

test('a list that is still loading follows a new content filter, too', async () => {
  const desk = await desktop()
  desk.server.library.push(mockManga('Lighthouse', { rating: 'suggestive' }), mockManga('Lighthouse 1'))
  const first = Promise.withResolvers()
  let asked = 0
  desk.server.intercept = async (path, query) => {
    if (path === '/manga' && query.get('title') === 'Lighthouse') {
      asked += 1
      // One is for the results, and the other for the series that most people follow.
      if (asked <= 2) await first.promise
    }
    return null
  }
  const { page } = await desk.open()
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('Lighthouse')
  await expect.poll(() => asked).toBe(2)
  await invoke(page, 'settings.update', { sources: { contentFilter: 'teen' } })
  setTimeout(first.resolve, 500)
  await button(page, 'Lighthouse 1').waitFor()
  await expect.poll(() => firstTitle(page)).toBe('Lighthouse')
})

test('when the rest of a list doesn’t load, Kuro asks again only when someone wants it to', async () => {
  const desk = await desktop()
  desk.server.library.push(...lighthouses())
  let asked = 0
  let broken = true
  desk.server.intercept = (path, query) => {
    if (!isRest(path, query)) return null
    asked += 1
    return broken ? { status: 400, body: { result: 'error', errors: [{ status: 400, title: 'Bad request', detail: 'Not now.' }] } } : null
  }
  const { page } = await desk.open()
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('Lighthouse')
  await expect.poll(() => asked).toBe(1)
  await page.waitForTimeout(1500)
  expect(asked).toBe(1)
  broken = false
  const again = page.getByRole('alert').filter({ hasText: 'The rest of the list didn’t load.' })
  await button(again, 'Try again').click()
  await again.waitFor({ state: 'detached' })
  await toTheEnd(page)
  await button(page, 'Lighthouse 40').waitFor()
  expect(asked).toBe(2)
})
