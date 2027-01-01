import { expect, test } from 'vitest'
import { EVENT_CHANNEL } from '../../src/shared/ipc'
import { publisherOf } from '../../src/shared/publishers'
import { WEBSITES } from '../../src/shared/websites'
import { button, desktop, leave, nav, onPages, readChapter, watchBrowser } from './desktop.mjs'
import { invoke } from './support.mjs'

/** All but the publishers' own, which Kuro shows itself. */
const IN_BROWSER = WEBSITES.filter(({ url }) => publisherOf(url) === null)

test('browser sources, title search and saving a chapter note across restarts', async () => {
  const desk = await desktop()
  const { app, page } = await desk.open()
  const visited = await watchBrowser(app)
  await nav(page, 'Sources')
  for (const { name } of IN_BROWSER) {
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
    await button(card, /^Open/).click()
  }
  await nav(page, 'Search')
  await page.getByLabel('Search for manga', { exact: true }).fill('Night Train')
  // Toonkotsu has no search to link to, so it keeps opening its front page.
  await button(page, 'Open Toonkotsu').waitFor()
  for (const { name, search } of IN_BROWSER) if (search) await button(page, `Search ${name}`).click()
  await expect.poll(visited).toEqual([
    'https://toonkotsu.com/', 'https://weebcentral.com/', 'https://atsu.moe/',
    'https://comickz.co.uk/home', 'https://mangafire.to/', 'https://www.anime-planet.com/', 'https://mangakatana.com/', 'https://comix.li/',
    'https://weebcentral.com/search?adult=False&text=Night+Train',
    'https://atsu.moe/explore?search=Night+Train', 'https://comickz.co.uk/search?q=Night+Train',
    'https://mangafire.to/browse?sort=relevance%3Adesc&keyword=Night+Train', 'https://www.anime-planet.com/manga/all?name=Night+Train',
    'https://mangakatana.com/?search_by=m_name&search=Night+Train', 'https://comix.li/browse?sort=relevance%3Adesc&q=Night+Train'
  ])
  // A series page keeps the same websites behind one button.
  await desk.add(page)
  await button(page, 'Find on another site').click()
  await page.getByRole('menuitem', { name: 'Search MangaKatana', exact: true }).click()
  await expect.poll(async () => (await visited()).at(-1)).toBe('https://mangakatana.com/?search_by=m_name&search=Night+Train')
  // Switching one off in Sources takes it out everywhere else.
  await nav(page, 'Sources')
  await page.getByRole('switch', { name: 'Show Comix links', exact: true }).click()
  await nav(page, 'Search')
  await button(page, 'Open MangaKatana').waitFor()
  await expect.poll(() => button(page, 'Open Comix').count()).toBe(0)
  await button(page.getByRole('banner'), 'Import manga').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill('https://mangaplus.shueisha.co.jp/titles/100020')
  await button(dialog, 'Find manga').click()
  await dialog.getByLabel('Bookmark title').fill('One Piece')
  await dialog.getByLabel('Reading note').fill('Chapter 3')
  await button(dialog, 'Save as bookmark').click()
  await button(dialog, 'Saved in Sources').waitFor()
  const { page: again } = await desk.restart()
  await nav(again, 'Sources')
  await button(again, 'Edit One Piece').click()
  await again.getByLabel('Reading note').fill('Chapter 4')
  await button(again, 'Save').click()
  await again.getByText('Chapter 4', { exact: true }).waitFor()
  expect(await invoke(again, 'webmarks.list')).toMatchObject([{ title: 'One Piece', note: 'Chapter 4' }])
})

test('the tray goes on reading, even if the library changes at that moment', async () => {
  const desk = await desktop()
  const { page } = await desk.open()
  await desk.add(page)
  await readChapter(page, 2)
  await page.keyboard.press('ArrowLeft')
  await onPages(page, 1)
  await leave(page)
  await nav(page, 'Settings')
  // Back in Settings after a restart, nothing has asked yet for what was being read.
  const { app, page: again } = await desk.restart()
  await again.getByRole('navigation', { name: 'Settings sections' }).waitFor()
  await app.evaluate(({ Tray }) => {
    const original = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) {
      globalThis.menu = menu
      return original.call(this, menu)
    }
  })
  await invoke(again, 'settings.update', { general: { minimizeToTray: true } })
  await app.evaluate(({ BrowserWindow }, channel) => {
    globalThis.menu.items.find(({ label }) => label === 'Continue reading').click()
    BrowserWindow.getAllWindows()[0].webContents.send(channel, 'data:changed', { topics: ['library'] })
  }, EVENT_CHANNEL)
  await onPages(again, 1)
  expect(await again.locator('header').innerText()).toContain('Chapter 2')
})

test('native window state, tray hide, restore, close and quit', async () => {
  const desk = await desktop()
  const { app, page } = await desk.open()
  const state = () => app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows()
    return { visible: win.isVisible(), maximized: win.isMaximized(), minimized: win.isMinimized() }
  })
  await app.evaluate(({ BrowserWindow, Tray }) => {
    const [win] = BrowserWindow.getAllWindows()
    win.maximize()
    const original = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) {
      globalThis.tray = this
      globalThis.menu = menu
      return original.call(this, menu)
    }
  })
  await expect.poll(state).toMatchObject({ maximized: true })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
  await expect.poll(state).toMatchObject({ maximized: false })
  await invoke(page, 'settings.update', { general: { minimizeToTray: true, closeToTray: true } })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  await expect.poll(state).toMatchObject({ visible: false })
  await app.evaluate(() => globalThis.tray.emit('click'))
  await expect.poll(state).toMatchObject({ visible: true, minimized: false })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await expect.poll(state).toMatchObject({ visible: false })
  await app.evaluate(() => globalThis.menu.items[0].click())
  await expect.poll(state).toMatchObject({ visible: true })
  const closed = page.waitForEvent('close')
  await app.evaluate(() => globalThis.menu.items.at(-1).click())
  await closed
})
