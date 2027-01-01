import { expect, test } from 'vitest'
import { SUGGESTIONS } from '../../src/shared/suggestions'
import { mockChapter, mockManga } from '../mock/mangadex'
import { MANGA_MILLION, MANGA_PLUS, plusAddress, publisherSites } from '../mock/publishers'
import { startStripSite } from '../mock/websites'
import { button, desktop, nav, openChapter, press, section, watchBrowser, website, websitePlace } from './desktop.mjs'
import { invoke } from './support.mjs'

/** Its real id, because Kuro knows by that which chapters MANGA MILLION has. */
const KEY = 'a1c7c817-4e59-43b7-9365-09675a149a6f'
const ID = `mangadex:${KEY}`

const title = (page, name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const bar = (page) => page.locator('header').first().innerText()
const sheet = (site) => site.locator('#sheet').innerText()
/** The same chapter may be on both websites. The first one is where Kuro opens it. */
const chapter = async (page, number) => (await invoke(page, 'manga.chapters', { id: ID })).find((row) => row.number === String(number))

/** One Piece the way MangaDex lists it: every chapter of MANGA Plus, although most of them are closed. */
async function onePiece({ open = ['1', '2', '3', '1200', '1201', '1202'], rating = 'safe' } = {}) {
  const desk = await desktop()
  const chapters = ['1', '2', '3', '4', '150', '1200', '1201', '1202'].map((number) => mockChapter('One Piece', number, { group: 'MANGA Plus', externalUrl: plusAddress(number) }))
  desk.server.library.push(mockManga('One Piece', { id: KEY, title: { en: 'One Piece' }, altTitles: [], rating, chapters }))
  const sites = publisherSites({ series: 'One Piece', id: KEY, open })
  desk.server.intercept = (path) => sites.answer(path)
  const launched = await desk.open()
  const show = async (page = launched.page) => {
    await nav(page, 'Search')
    await page.getByLabel('Search for manga').fill('onepiece')
    await button(page, 'One Piece').first().click()
    await title(page, 'One Piece')
  }
  return { ...desk, ...launched, show }
}

test('a famous series is found by its nickname, read on its publisher’s website inside Kuro and picked up again after a restart', async () => {
  const { app, page, restart } = await onePiece({ rating: 'suggestive' })
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('onepiece')
  const hidden = page.getByRole('note').filter({ hasText: 'One Piece is rated Teen' })
  await button(hidden, 'Show Teen titles').click()
  await button(page, 'One Piece').first().click()
  await title(page, 'One Piece')
  await page.getByText('1 more chapter isn’t free at the moment.').waitFor()

  const site = await openChapter({ app, page }, 1, 'mangamillion')
  const [first, second] = [6736, 6737].map((number) => `${MANGA_MILLION}/en/title/1/chapter/${number}`)
  expect(site.url()).toBe(first)
  // It has the whole window below Kuro's own bar, which says what is open.
  await expect.poll(() => websitePlace(app)).toEqual({ x: 0, y: 56, width: 1280, height: 744 })
  for (const text of ['One Piece', 'on MANGA MILLION', 'Chapter 1']) expect(await bar(page)).toContain(text)

  // Its keys are its own, even the ones that change chapters in Kuro's reader.
  await press(app, 'Left')
  await press(app, 'n')
  await expect.poll(() => sheet(site)).toBe('Page 2')
  await expect.poll(() => site.evaluate(() => window.pressed)).toEqual(['ArrowLeft', 'n'])
  // Together with Ctrl, they are Kuro's.
  await press(app, 'N', 'control')
  await expect.poll(() => site.url()).not.toBe(first)
  const next = site.url()
  await expect.poll(() => bar(page)).toContain('Chapter 2')
  // Whoever passes through a chapter within a moment hasn't read it.
  expect(await chapter(page, 1)).toMatchObject({ read: false, page: 0, pageCount: null })
  await press(app, 'P', 'control')
  await expect.poll(() => site.url()).toBe(first)
  await expect.poll(() => bar(page)).toContain('Chapter 1')
  // Going on from one that had been started before means having read it.
  await button(page, 'On to Chapter 2').click()
  await expect.poll(async () => (await chapter(page, 1)).read).toBe(true)
  await expect.poll(() => site.url()).toBe(next)
  await expect.poll(async () => (await chapter(page, 2)).offset).toBeGreaterThan(0)
  expect(second).not.toBe(first)

  const { app: later, page: again } = await restart()
  const back = await website(later, 'mangamillion')
  expect(back.url()).toBe(next)
  await expect.poll(() => bar(again)).toContain('Chapter 2')
  await press(later, 'Escape')
  // It isn't in the library, and still the first thing on Home.
  await again.getByRole('heading', { name: 'Continue Reading' }).waitFor()
  expect(await again.getByText('Your shelf is empty').count()).toBe(0)
  await expect.poll(() => websitePlace(later)).toBeNull()
  await button(again, 'Continue One Piece').click()
  expect((await website(later, 'mangamillion')).url()).toBe(next)
  expect((await invoke(again, 'history.list', { offset: 0, limit: 50, text: '' })).items.map(({ chapterLabel, finished }) => [chapterLabel, finished])).toEqual([['Ch. 2', false], ['Ch. 1', true]])
})

test('Kuro follows the links of a website, and says when that skips part of the story or a chapter is closed', async () => {
  // The website has closed the latest one early, which nobody can know before looking.
  const { app, page, show } = await onePiece({ open: ['1', '2', '3', '1200', '1201'] })
  await show()
  await openChapter({ app, page }, 108, 'mangamillion')
  await expect.poll(async () => (await chapter(page, 108)).offset).toBeGreaterThan(0)
  await button(page, 'Leave the reader').click()
  await button(page, 'Continue Ch. 108').click()
  await website(app, 'mangamillion')
  const question = 'The 1,091 chapters in between aren’t free to read here, so this skips part of the story.'
  await button(page, 'On to Chapter 1200').click()
  await page.getByRole('status').filter({ hasText: question }).waitFor()
  // Whoever asks for the next one is done with this one, whether or not they go on.
  await expect.poll(async () => (await chapter(page, 108)).read).toBe(true)
  await button(page, 'Leave the reader').click()
  await button(page, 'Continue Ch. 1200').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(question).waitFor()
  await button(dialog, 'Cancel').click()
  await dialog.waitFor({ state: 'hidden' })
  expect(await websitePlace(app)).toBeNull()
  await openChapter({ app, page }, 108, 'mangamillion')
  await button(page, 'On to Chapter 1200').click()
  await button(page.getByRole('status').filter({ hasText: question }), 'Go to Chapter 1200').click()

  // The same window goes on with the other website, and moves along when someone uses its own links.
  const site = await website(app, 'mangaplus')
  await expect.poll(() => site.title()).toBe('[#1200] One Piece | MANGA Plus')
  await expect.poll(async () => (await chapter(page, 1200)).offset).toBeGreaterThan(0)
  await site.getByRole('link', { name: 'Next chapter' }).click()
  await expect.poll(() => bar(page)).toContain('Chapter 1201')
  await expect.poll(async () => (await chapter(page, 1201)).offset).toBeGreaterThan(0)
  await site.getByRole('link', { name: 'All chapters' }).click()
  await page.getByText('This is another page of MANGA Plus.').waitFor()
  expect(await bar(page)).toContain('Chapter 1201')
  await button(page, 'Back to Chapter 1201').click()
  await expect.poll(() => site.url()).toBe(plusAddress('1201'))
  await page.getByText('This is another page of MANGA Plus.').waitFor({ state: 'detached' })

  // Nothing counts as opened while the website only shows an advert for its app.
  await expect.poll(() => site.title()).toBe('[#1201] One Piece | MANGA Plus')
  await button(page, 'On to Chapter 1202').click()
  const closed = page.getByRole('status').filter({ hasText: 'If no pages appear, Chapter 1202 isn’t free on MANGA Plus at the moment.' })
  await closed.waitFor({ timeout: 15_000 })
  expect(await chapter(page, 1202)).toMatchObject({ read: false, offset: 0 })
  await button(closed, 'See the chapters').click()
  // The list takes its room from the website instead of lying under it.
  await expect.poll(async () => (await websitePlace(app)).x).toBe(368)
  const list = page.getByRole('complementary', { name: 'Chapters' })
  await list.getByText('111 readable').waitFor()
  await list.getByLabel('Find a chapter').fill('2')
  await list.getByRole('button', { name: /^Chapter 2(?!\d)/ }).first().click()
  // It is on both websites, and someone who is reading on this one stays there.
  await expect.poll(() => site.title()).toBe('[#2] One Piece | MANGA Plus')
  await expect.poll(async () => (await websitePlace(app)).x).toBe(0)

  // One that is known to be closed can still be looked at, for what the website has to say about it.
  await button(page, 'Leave the reader').click()
  await title(page, 'One Piece')
  await page.getByLabel('Find a chapter').fill('')
  await button(page, 'Show it').click()
  await page.getByLabel('Find a chapter').fill('150')
  await button(page, 'Chapter 150, not free at the moment').click()
  await website(app, 'mangaplus')
  await page.getByText('Chapter 150 isn’t free on MANGA Plus at the moment.').waitFor()
  expect(await chapter(page, 150)).toMatchObject({ access: 'closed', read: false, offset: 0 })
})

test('a website stays in its place: no way into Kuro, no downloads, no permissions, and other websites only after a click', async () => {
  const { app, page } = await onePiece()
  const visited = await watchBrowser(app)
  await nav(page, 'Sources')
  await button(page.getByRole('article').filter({ hasText: 'MANGA MILLION' }), 'Open website').click()
  const site = await website(app, 'mangamillion')
  await app.evaluate(({ session }) => {
    globalThis.downloads = []
    // Kuro's own listener was there first, and has made up its mind by now.
    session.fromPartition('persist:publishers').on('will-download', (event) => globalThis.downloads.push(event.defaultPrevented))
  })
  await expect.poll(() => bar(page)).toContain('Home | MANGA MILLION')

  expect(await site.evaluate(() => [typeof window.kuro, typeof window.require, typeof window.process, window.opener, window.top === window])).toEqual(['undefined', 'undefined', 'undefined', null, true])
  expect(await site.evaluate(() => Notification.requestPermission())).toBe('denied')
  expect(await site.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'granted', (error) => error.name))).toBe('NotAllowedError')
  // Another page of its own that wants a new window gets this one.
  await site.getByRole('link', { name: 'About' }).click()
  await expect.poll(() => site.url()).toBe(`${MANGA_MILLION}/en/about`)
  await site.getByRole('link', { name: 'Leaflet' }).click()
  await expect.poll(() => app.evaluate(() => globalThis.downloads)).toEqual([true])
  expect(app.windows()).toHaveLength(2)

  // Kuro's windows come before it, and the keyboard goes back to it afterwards.
  await press(app, 'I', 'control')
  await page.getByRole('dialog').waitFor()
  await expect.poll(() => websitePlace(app)).toBeNull()
  await press(app, 'Escape')
  await expect.poll(() => websitePlace(app)).not.toBeNull()
  await expect.poll(() => site.evaluate(() => document.hasFocus())).toBe(true)
  // It may fill the whole screen, and Escape only ends that.
  const fullscreen = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())
  const fill = async () => {
    await button(site, 'Fill the screen').click()
    await expect.poll(async () => (await websitePlace(app)).y).toBe(0)
    await expect.poll(() => site.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    await expect.poll(fullscreen).toBe(true)
    await press(app, 'Escape')
    await expect.poll(async () => (await websitePlace(app))?.y).toBe(56)
  }
  await fill()
  await expect.poll(fullscreen).toBe(false)
  // A window that was in fullscreen already stays there.
  await press(app, 'F11')
  await expect.poll(fullscreen).toBe(true)
  await fill()
  expect(await fullscreen()).toBe(true)
  await press(app, 'F11')
  await expect.poll(fullscreen).toBe(false)
  await expect.poll(async () => (await websitePlace(app))?.y).toBe(56)

  // One click opens one other website in the browser. What a script tries by itself goes nowhere.
  const link = await site.getByRole('link', { name: 'Follow us' }).boundingBox()
  await site.mouse.click(link.x + link.width / 2, link.y + link.height / 2)
  await expect.poll(visited).toEqual([expect.stringContaining('https://social.example.test/')])
  await app.evaluate(({ webContents }) => {
    const contents = webContents.getFocusedWebContents()
    return contents.executeJavaScript("window.open('https://pop-up.example.test/'); location.href = 'https://elsewhere.example.test/'; 1")
  })
  await page.waitForTimeout(400)
  expect(await visited()).toHaveLength(1)
  expect(site.url()).toBe(`${MANGA_MILLION}/en/about`)
  await press(app, 'Escape')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  await expect.poll(() => app.windows().length).toBe(1)
  // The keyboard is Kuro's again, without a click.
  await press(app, 'L', 'control')
  await title(page, 'My Library')
})

test('a website that can’t be reached says so, and opens on the next try', async () => {
  const { app, page } = await onePiece()
  const connect = (on) => app.evaluate(({ session }, working) => {
    session.fromPartition('stand-in').webRequest.onBeforeRequest({ urls: ['http://*/*'] }, (_request, done) => done({ cancel: !working }))
  }, on)
  await nav(page, 'Sources')
  await connect(false)
  await button(page.getByRole('article').filter({ hasText: 'MANGA MILLION' }), 'Open website').click()
  const failed = page.getByRole('heading', { name: 'MANGA MILLION didn’t open' })
  await failed.waitFor()
  expect(await websitePlace(app)).toBeNull()
  await connect(true)
  await button(page, 'Try again').click()
  expect((await website(app, 'mangamillion')).url()).toBe(`${MANGA_MILLION}/en`)
  await failed.waitFor({ state: 'detached' })
  // Losing the connection later on doesn't leave anyone without a keyboard.
  await connect(false)
  await button(page, 'Load this page again').click()
  await failed.waitFor()
  await press(app, 'Escape')
  await title(page, 'Sources')
})

test('what a website stores is kept for next time, except in private, and can be erased', async () => {
  const { app, page, restart } = await onePiece()
  const answer = async ({ app, page }, agree) => {
    await nav(page, 'Sources')
    await button(page.getByRole('article').filter({ hasText: 'MANGA Plus' }), 'Open website').click()
    const site = await website(app, 'mangaplus')
    expect(site.url()).toBe(`${MANGA_PLUS}/updates`)
    if (agree) await button(site, 'Agree').click()
    const text = await site.locator('#cookies').innerText()
    await button(page, 'Back to Kuro').click()
    await expect.poll(() => websitePlace(app)).toBeNull()
    return text
  }
  expect(await answer({ app, page }, false)).toBe('This website uses cookies.')
  expect(await answer({ app, page }, true)).toBe('Thank you.')
  // Chromium writes it down a moment later.
  await page.waitForTimeout(1200)
  const later = await restart()
  const { page: again } = later
  expect(await answer(later, false)).toBe('Thank you.')

  await invoke(again, 'settings.update', { privacy: { privateMode: true } })
  expect(await answer(later, true)).toBe('Thank you.')
  await again.waitForTimeout(600)
  expect(await answer(later, false)).toBe('This website uses cookies.')
  await invoke(again, 'settings.update', { privacy: { privateMode: false } })
  expect(await answer(later, false)).toBe('Thank you.')

  await nav(again, 'Settings')
  await section(again, 'Privacy')
  await button(again, 'Clear website data').click()
  await button(again.getByRole('dialog'), 'Forget them').click()
  await again.getByText('Website data erased').waitFor()
  expect(await answer(later, false)).toBe('This website uses cookies.')
})

test('a comic from “Ready to add” becomes a source with one click', async () => {
  const strips = await startStripSite(30)
  const [{ name, address }] = SUGGESTIONS
  const desk = await desktop()
  const prefix = `/websites/${new URL(address).host}`
  // Only this comic is where it is on the internet.
  desk.server.intercept = async (path) => {
    if (!path.startsWith(prefix)) return null
    const reply = await fetch(strips.url + path.slice(prefix.length), { redirect: 'manual' })
    const { status, headers } = reply
    const sent = Object.fromEntries(['Content-Type', 'Location'].flatMap((header) => (headers.has(header) ? [[header, headers.get(header)]] : [])))
    return { status, headers: sent, body: new Uint8Array(await reply.arrayBuffer()) }
  }
  const { page } = await desk.open()
  await nav(page, 'Sources')
  const ready = button(page, `Add ${name}`)
  await ready.waitFor()
  // Most of the others are for teens and older, which the content filter keeps out.
  expect(await page.getByRole('button', { name: /^Add (?!a )/ }).count()).toBe(SUGGESTIONS.filter(({ rating }) => rating === 'everyone').length)
  await page.getByRole('note').filter({ hasText: 'are rated Teen' }).waitFor()
  await ready.click()
  // It asks the website for no more than a few pages a second.
  await page.getByText(`${name} added to your sources`).waitFor({ timeout: 45_000 })
  await ready.waitFor({ state: 'detached' })
  await button(page, 'Open it').click()
  await title(page, name)
  await page.getByLabel('Find a chapter').fill('2')
  await button(page, /^Read /).first().click()
  await page.locator('[data-page="0"][data-status="ready"]').waitFor()
  expect((await invoke(page, 'sources.list')).filter(({ type }) => type === 'web')).toMatchObject([{ name, homepage: address }])
})
