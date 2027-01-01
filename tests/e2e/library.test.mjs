import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { pagesNamed, writeFolder, writePdf, writeRar, writeZip } from '../mock/files'
import { mockPage } from '../mock/mangadex'
import { startServer } from '../mock/server'
import { button, chooseFiles, desktop, drop, leave, nav, offline, onPages, readChapter, section, showControls, stats } from './desktop.mjs'
import { invoke } from './support.mjs'

test('CBZ, CBR, PDF and image folders open offline, including a file dropped on the window', async () => {
  const desk = await desktop()
  const { app, page } = await desk.open()
  const files = await pagesNamed(['10.jpg', '2.jpg', '1.jpg'])
  const cbz = await writeZip(join(desk.root, 'Winter Sky.cbz'), files)
  const cbr = writeRar(join(desk.root, 'Late Train.cbr'), files)
  const pdf = writePdf(join(desk.root, 'Hillside.pdf'), 3, 'Hillside')
  const directory = writeFolder(join(desk.root, 'Windmills'), files)
  await offline(app)
  await chooseFiles(app, page, [cbz, cbr, pdf])
  const library = () => invoke(page, 'library.list')
  await expect.poll(async () => (await library()).length).toBe(3)
  await drop(page, directory)
  await button(page.getByRole('dialog'), 'Add to library').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const items = await library()
  expect(items).toHaveLength(4)
  for (const item of items) {
    expect((await invoke(page, 'manga.get', { id: item.id })).isLocal).toBe(true)
    await nav(page, 'My Library')
    await page.locator(`[data-manga="${item.id}"]`).first().getByRole('button', { name: item.title, exact: true }).click()
    await button(page, 'Start reading').click()
    await onPages(page, 0)
    await page.keyboard.press('ArrowLeft')
    await onPages(page, 1)
    await page.keyboard.press('End')
    await onPages(page, 2)
    expect(await page.locator('[data-page="2"] img').evaluate((el) => el.naturalWidth)).toBeGreaterThan(0)
    await leave(page)
  }
  expect((await invoke(page, 'history.list', { offset: 0, limit: 50, text: '' })).total).toBe(4)
})

test('queue, pause, resume, read a downloaded chapter offline and delete it', async () => {
  const desk = await desktop()
  const { app, page } = await desk.open()
  await desk.add(page)
  await invoke(page, 'downloads.pause', { chapterIds: null })
  await button(page, 'Read Chapter 1').locator('..').getByRole('button', { name: 'Download', exact: true }).click()
  await nav(page, 'Downloads')
  await button(page, 'Resume all').click()
  await expect.poll(async () => (await desk.chapter(page, 1)).download, { timeout: 15_000 }).toBe('completed')
  const overview = await invoke(page, 'downloads.overview')
  expect(overview.items).toHaveLength(1)
  const requested = desk.server.to('/node/').length
  expect(requested).toBeGreaterThanOrEqual(4)
  await offline(app)
  await button(page, 'Chapters of Night Train').click()
  await button(page, `Read ${overview.items[0].chapterLabel}`).click()
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 3)
  await leave(page)
  expect(desk.server.to('/node/')).toHaveLength(requested)
  await button(page, 'Delete downloads').click()
  await button(page.getByRole('dialog'), /^Delete/).click()
  await page.getByText('Nothing saved yet').waitFor()
  expect((await invoke(page, 'downloads.overview')).items).toHaveLength(0)
})

test('authenticated OPDS navigation, streaming and authorised file reading', async () => {
  const desk = await desktop()
  const jpeg = await mockPage(0)
  const archive = readFileSync(await writeZip(join(desk.root, 'Dawn.cbz'), await pagesNamed(['a.jpg', 'b.jpg'])))
  const auth = `Basic ${Buffer.from('guest:example').toString('base64')}`
  const feed = (title, entries) => ({
    headers: { 'Content-Type': 'application/atom+xml' },
    body: `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns">
      <id>feed</id><title>${title}</title>${entries}</feed>`
  })
  const opds = await startServer(({ path, headers }) => {
    if (headers.authorization !== auth) return { status: 401 }
    if (path === '/opds') return feed('Shelves', `<entry><id>s1</id><title>Dawn</title>
      <link type="application/atom+xml;profile=opds-catalog;kind=acquisition" href="/books"/></entry>`)
    if (path === '/books') return feed('Dawn', `<entry><id>b1</id><title>Dawn c01</title>
      <link rel="http://vaemendis.net/opds-pse/stream" type="image/jpeg" pse:count="3" href="/image/{pageNumber}"/></entry>
      <entry><id>b2</id><title>Dawn c02</title><link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/dawn.cbz"/></entry>`)
    if (path.startsWith('/image/')) return { body: jpeg, headers: { 'Content-Type': 'image/jpeg' } }
    if (path === '/dawn.cbz') return { body: archive }
    return null
  })
  const { page } = await desk.open()
  await nav(page, 'Sources')
  await button(page, 'Add a catalogue').click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Address', { exact: true }).fill(`${opds.url}/opds`)
  await form.getByLabel('Name', { exact: true }).fill('My bookshelf')
  await form.getByLabel('Username', { exact: true }).fill('guest')
  await form.getByLabel('Password', { exact: true }).fill('example')
  await button(form, 'Connect').click()
  await button(page, 'Browse').click()
  await button(page, /Dawn/).first().click()
  await button(page, 'Open as one series').click()
  await readChapter(page, 1)
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 2)
  expect(opds.to('/image/').length).toBeGreaterThan(0)
  await page.keyboard.press('n')
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 1)
  expect(opds.to('/dawn.cbz').length).toBeGreaterThan(0)
  // Each connection opens by asking whether the password has to be shown at all; this server says yes.
  const [question, ...others] = opds.requests.map((request) => request.headers.authorization)
  expect(question).toBeUndefined()
  expect(others.every((sent) => sent === auth)).toBe(true)
  expect(JSON.stringify(await invoke(page, 'sources.list'))).not.toContain('example')
})

test('a home server is found by its bare address and never sees the password', async () => {
  const desk = await desktop()
  const jpeg = await mockPage(0)
  const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex')
  const calibre = await startServer(({ method, target, path, headers }) => {
    const sent = Object.fromEntries([...(headers.authorization ?? '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)].map(([, name, quoted, plain]) => [name, quoted ?? plain]))
    const proof = md5(`${md5('guest:calibre:example')}:abc123:${sent.nc}:${sent.cnonce}:auth:${md5(`${method}:${target}`)}`)
    if (sent.response !== proof) return { status: 401, headers: { 'WWW-Authenticate': 'Digest realm="calibre", nonce="abc123", algorithm="MD5", qop="auth"' } }
    if (path === '/opds') return {
      headers: { 'Content-Type': 'application/atom+xml' },
      body: `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns"><id>f</id><title>calibre Library</title>
        <entry><id>b1</id><title>Dawn c01</title><link rel="http://vaemendis.net/opds-pse/stream" type="image/jpeg" pse:count="2" href="/page/{pageNumber}?size=large"/></entry></feed>`
    }
    return path.startsWith('/page/') ? { body: jpeg, headers: { 'Content-Type': 'image/jpeg' } } : null
  })
  const { page } = await desk.open()
  await nav(page, 'Sources')
  await button(page, 'Add a catalogue').click()
  const form = page.getByRole('dialog')
  await button(form, 'calibre').click()
  await form.getByLabel('Address', { exact: true }).fill(calibre.url.replace('http://', ''))
  await form.getByText(`Kuro will open ${calibre.url}/opds`).waitFor()
  await form.getByLabel('Username', { exact: true }).fill('guest')
  await form.getByLabel('Password', { exact: true }).fill('example')
  await button(form, 'Connect').click()
  await page.getByText('Connected to calibre').waitFor()
  await button(page, 'Browse').click()
  await button(page, /Dawn c01/).click()
  await readChapter(page, 1)
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 1)
  const [question, ...answers] = calibre.requests.map((request) => request.headers.authorization)
  expect(question).toBeUndefined()
  expect(answers.length).toBeGreaterThan(2)
  expect(answers.every((sent) => sent.startsWith('Digest username="guest"') && !sent.includes('example'))).toBe(true)
})

test('a free comic turns up in Search and is read from left to right', async () => {
  const desk = await desktop()
  const jpeg = await mockPage(3)
  desk.server.intercept = (path) => {
    if (!path.startsWith('/peppercarrot/miniFantasyTheater/')) return null
    if (!path.endsWith('/')) return { body: jpeg, headers: { 'Content-Type': 'image/jpeg' } }
    return { body: Array.from({ length: 13 }, (_, index) => `<a href="en_${String(index + 1).padStart(3, '0')}_miniFantasyTheater.jpg">`).join('') }
  }
  const { page } = await desk.open()
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('fantasy theater')
  await page.getByRole('heading', { name: /Free comics/ }).waitFor()
  await button(page, 'MiniFantasyTheater').first().click()
  await page.getByRole('heading', { level: 1, name: 'MiniFantasyTheater', exact: true }).waitFor()
  await readChapter(page, 2)
  await onPages(page, 0)
  // This comic was drawn for reading the other way round than manga, so the right arrow moves on.
  await page.keyboard.press('ArrowRight')
  await onPages(page, 1)
  await showControls(page)
  await button(page, 'Reading direction: Left to right').waitFor()
  expect(desk.server.to('/hi-res/').map((request) => request.path.split('/').at(-1))).toEqual(expect.arrayContaining(['en_011_miniFantasyTheater.jpg', 'en_012_miniFantasyTheater.jpg']))
})

test('reading privately leaves no history, statistics, position or reader session on disk', async () => {
  const desk = await desktop()
  const { page } = await desk.open()
  await desk.add(page)
  await invoke(page, 'settings.update', { privacy: { privateMode: true } })
  await readChapter(page, 1)
  await onPages(page, 0)
  await page.keyboard.press('End')
  await onPages(page, 3)
  await page.waitForTimeout(950)
  const { page: again } = await desk.restart()
  await again.getByRole('navigation', { name: 'Main' }).waitFor()
  expect((await invoke(again, 'app.bootstrap')).session?.route?.page).not.toBe('reader')
  expect(await desk.chapter(again, 1)).toMatchObject({ read: false, page: 0 })
  expect(await stats(again)).toMatchObject({ readingMs: 0, pagesRead: 0, chaptersRead: 0 })
  expect((await invoke(again, 'history.list', { offset: 0, limit: 50, text: '' })).total).toBe(0)
})

test('change theme, create a backup, remove a title, then restore the original state and theme', async () => {
  const desk = await desktop()
  const { app, page } = await desk.open()
  await desk.add(page)
  await invoke(page, 'settings.update', { backup: { automatic: false } })
  await readChapter(page, 1)
  await onPages(page, 0)
  await page.keyboard.press('Space')
  await onPages(page, 1)
  await page.waitForTimeout(700)
  await leave(page)
  await nav(page, 'Settings')
  await section(page, 'Appearance')
  await button(page, /^Snow/).click()
  await expect.poll(() => page.locator('html').getAttribute('data-scheme')).toBe('light')
  const before = await stats(page)
  expect(before.readingMs).toBeGreaterThan(600)
  expect(before.pagesRead).toBeGreaterThanOrEqual(1)
  await section(page, 'Backup and Restore')
  await button(page, 'Back up now').click()
  await button(page, 'Restore').first().waitFor()
  await invoke(page, 'settings.update', { appearance: { theme: 'midnight' } })
  await invoke(page, 'library.remove', { ids: [desk.id], deleteDownloads: false })
  expect(await invoke(page, 'library.list')).toHaveLength(0)
  // Keep the test runner in control of launching the replacement process.
  await app.evaluate(({ app }) => { app.relaunch = () => {} })
  await button(page, 'Restore').first().click()
  const closed = page.waitForEvent('close')
  await button(page.getByRole('dialog'), 'Restore').click()
  await closed
  const { page: again } = await desk.restart()
  expect(await invoke(again, 'library.list')).toMatchObject([{ id: desk.id }])
  expect(await desk.chapter(again, 1)).toMatchObject({ page: 1 })
  expect((await invoke(again, 'app.bootstrap')).settings.appearance.theme).toBe('snow')
  expect(await stats(again)).toEqual(before)
  expect((await invoke(again, 'backup.list')).length).toBeGreaterThanOrEqual(2)
})
