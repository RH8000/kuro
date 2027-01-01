/** Shared arrangements for the real Electron end-to-end tests. */
import { join } from 'node:path'
import { expect } from 'vitest'
import { onCleanup } from '../helpers'
import { mockManga, startMangaDex } from '../mock/mangadex'
import { invoke, launch, ready, remove, tempFolder } from './support.mjs'

export const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
export const nav = (page, name) => button(page.getByRole('navigation', { name: 'Main' }), name).click()
export const section = (page, name) => button(page.getByRole('navigation', { name: 'Settings sections' }), name).click()
export const loaded = (page, index) => page.locator(`[data-page="${index}"][data-status="ready"]`).first().waitFor()
export const stats = async (page) => (await invoke(page, 'stats.report', { year: null })).totals

/** Fills in the first screen of a new library with nothing but a name. */
export async function makeProfile(page, name = 'Mika') {
  await page.getByLabel('Your name').fill(name)
  await button(page, 'Start reading').click()
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
}

/**
 * Each test has its own MangaDex fixture, on-disk SQLite library and browser data. It begins on Home
 * with a profile, unless `newcomer` leaves the first screen to the test.
 */
export async function desktop({ newcomer = false, ...options } = {}) {
  const root = tempFolder()
  onCleanup(() => remove(root))
  const series = mockManga('Night Train')
  const server = await startMangaDex([series, mockManga('Afternoon Rain')])
  const address = `https://mangadex.org/title/${series.id}`
  const id = `mangadex:${series.id}`
  const data = join(root, 'profile')
  const problems = []
  const windows = []
  const open = async () => {
    const window = await launch({ data, standIn: server.url, size: [1280, 800], ...options })
    windows.push({ ...window, child: window.app.process() })
    const { page } = window
    page.setDefaultTimeout(10_000)
    await ready(page)
    await page.bringToFront()
    await page.waitForFunction(() => document.hasFocus())
    if (!newcomer && !(await invoke(page, 'app.bootstrap')).profile.username) await makeProfile(page)
    return window
  }
  const close = async () => {
    const window = windows.pop()
    if (!window) return
    if (!window.page.isClosed()) await window.app.close()
    // Closing the last window precedes SQLite, media worker and Chromium shutdown.
    // Let Windows release the profile before another launch or cleanup.
    const { child } = window
    if (child.exitCode === null && !child.signalCode) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Kuro did not exit after its window closed')), 12_000)
        child.once('exit', () => {
          clearTimeout(timeout)
          resolve()
        })
      })
    }
    problems.push(...window.problems)
  }
  onCleanup(async () => {
    while (windows.length) await close()
    expect(problems.filter((line) => !line.includes('Failed to load resource'))).toEqual([])
    // Kuro never pretends to be a browser or another program. The websites it shows are told what shows them, too.
    const agents = (shown) => [...new Set(server.requests.filter(({ path }) => path.startsWith('/websites/') === shown).map(({ headers }) => headers['user-agent']))]
    expect(agents(false).filter((name) => name !== 'Kuro/1.0.0')).toEqual([])
    expect(agents(true).filter((name) => !/ Kuro\/1\.0\.0( |$)|^Kuro\/1\.0\.0$/.test(name))).toEqual([])
  })
  const restart = async () => {
    await close()
    return open()
  }
  const preview = async (page) => {
    await button(page.getByRole('banner'), 'Import manga').click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('textarea').fill(address)
    await button(dialog, 'Find manga').click()
    await button(dialog, 'Add to library').waitFor()
    return dialog
  }
  const add = async (page) => {
    const dialog = await preview(page)
    await button(dialog, 'Add to library').click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { level: 1, name: 'Night Train', exact: true }).waitFor()
  }
  const chapters = (page) => invoke(page, 'manga.chapters', { id })
  const chapter = async (page, number) => (await chapters(page)).find((row) => row.number === String(number))
  return { root, data, server, series, address, id, open, close, restart, add, preview, chapter }
}

export async function readChapter(page, number) {
  await page.getByLabel('Find a chapter').fill(String(number))
  await button(page, `Read Chapter ${number}`).first().click()
  await page.locator('[data-page]').first().waitFor()
}

/** Opens a chapter that is on the website of its publisher, and hands back the page of that website. */
export async function openChapter({ app, page }, number, host) {
  await page.getByLabel('Find a chapter').fill(String(number))
  await button(page, `Read Chapter ${number}`).first().click()
  return website(app, host)
}

/** The website that lies over Kuro's own page, once it can be seen. */
export async function website(app, host) {
  const find = () => app.windows().find((window) => !window.isClosed() && window.url().startsWith(`https://${host}.`))
  await expect.poll(async () => Boolean(find()) && (await websitePlace(app)) !== null, { timeout: 10_000 }).toBe(true)
  const site = find()
  site.setDefaultTimeout(10_000)
  return site
}

/** Where that website is in the window. Null while it is hidden or there is none. */
export const websitePlace = (app) =>
  app.evaluate(({ BrowserWindow }) => {
    const [view] = BrowserWindow.getAllWindows()[0].contentView.children
    return view?.getVisible() ? view.getBounds() : null
  })

/** Presses a key as a person does, so that it goes wherever the keyboard is, and Kuro hears of it before a website. */
export const press = (app, keyCode, ...modifiers) =>
  app.evaluate(({ webContents }, [key, held]) => {
    const contents = webContents.getFocusedWebContents()
    contents.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: held })
    if (key.length === 1 && !held.length) contents.sendInputEvent({ type: 'char', keyCode: key })
    contents.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: held })
  }, [keyCode, modifiers])

/** Keeps addresses from opening in the real browser, and remembers them. */
export async function watchBrowser(app) {
  await app.evaluate(({ shell }) => {
    globalThis.destinations = []
    shell.openExternal = async (url) => { globalThis.destinations.push(url) }
  })
  return () => app.evaluate(() => globalThis.destinations)
}

export async function showControls(page) {
  // Coming from somewhere else, so that it counts as a movement.
  await page.mouse.move(60, 300)
  await page.mouse.move(20, 320, { steps: 3 })
  await button(page, 'Reader settings').waitFor()
}

export async function mode(page, name) {
  await showControls(page)
  await button(page, /^Reading direction:/).click()
  await page.getByRole('menuitem').filter({ hasText: name }).click()
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  await page.locator(`[data-hud] button[aria-label="Reading direction: ${name}"]`).waitFor()
}

export async function readerSetting(page, label) {
  await showControls(page)
  await button(page, 'Reader settings').click()
  const item = page.getByRole('dialog').getByRole('radio', { name: label, exact: true })
  await item.click()
  await expect.poll(() => item.getAttribute('aria-checked')).toBe('true')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}

export async function leave(page) {
  await page.keyboard.press('Escape')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
}

/** One settled paged view, after the outgoing page has faded out. */
export const onPages = (page, ...indexes) => page.waitForFunction(
  (wanted) => {
    const visible = [...document.querySelectorAll('[data-page]')]
    return visible.length === wanted.length &&
      visible.every((el) => el.dataset.status === 'ready' && wanted.includes(Number(el.dataset.page)))
  },
  indexes
)

export const offline = (app) =>
  app.evaluate(({ session }) => {
    const network = session.fromPartition('kuro-net')
    network.enableNetworkEmulation({ offline: true })
    // Chromium's offline emulation can exempt loopback; block every provider request as well.
    network.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, done) => done({ cancel: true }))
  })

/** Answers the next dialog of Windows in place of a person. `kind` is showOpenDialog or showSaveDialog. */
export const answerNext = (app, kind, answer) =>
  app.evaluate(({ dialog }, [name, value]) => {
    const original = dialog[name]
    dialog[name] = async () => {
      dialog[name] = original
      return { canceled: false, ...value }
    }
  }, [kind, answer])

/** Drags a file or folder over the window and lets go of it, as from the Explorer. */
export async function drop(page, path) {
  const drag = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await drag.send('Input.dispatchDragEvent', { type, x: 480, y: 270, data: { items: [], files: [path], dragOperationsMask: 1 } })
  }
  await drag.detach()
}

export async function chooseFiles(app, page, files) {
  await answerNext(app, 'showOpenDialog', { filePaths: files })
  await button(page.getByRole('banner'), 'Import manga').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: 'From your files' }).click()
  await button(dialog, 'Choose files').click()
  await button(dialog, /^Add (?:to library|\d+ series)$/).click()
  await dialog.waitFor({ state: 'hidden' })
}
