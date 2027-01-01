/**
 * Opt-in Windows release checks. Run on a test desktop after installation, with no
 * other Kuro windows open. The installed smoke tests use the real MangaDex API, xkcd.com and the
 * websites of MANGA Plus and MANGA MILLION.
 */
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { afterEach, expect, test } from 'vitest'
import { button, leave, makeProfile, nav, onPages, readChapter, section, stats } from '../e2e/desktop.mjs'
import { WEBSITES } from '../../src/shared/websites'
import { invoke, ready, remove, root, tempFolder } from '../e2e/support.mjs'
import { pagesNamed, writePdf, writeRar, writeZip } from '../mock/files'
import { startComicSite } from '../mock/websites'

const Database = createRequire(import.meta.url)('better-sqlite3')
const address = 'https://mangadex.org/title/c4ca02fb-8378-433b-8049-fbbea5d25cba'
const port = 49248
const endpoint = `http://127.0.0.1:${port}`
const args = [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1']
/** The main process of the copy under test. The portable version names its program Kuro-App.exe. */
const running = `@(Get-CimInstance Win32_Process -Filter "Name='Kuro.exe' or Name='Kuro-App.exe'" |
  Where-Object { $_.CommandLine -like '*--remote-debugging-port=${port}*' -and $_.CommandLine -notlike '*--type=*' })`
let page, browser, directory, profile, launcher, newcomer
const problems = []

function setup(portable) {
  directory = tempFolder('kuro-release-')
  profile = join(directory, portable ? 'Kuro Data' : 'test-profile')
  mkdirSync(profile)
  problems.length = 0
  newcomer = true
}

async function connect() {
  await expect.poll(async () => {
    const list = await fetch(`${endpoint}/json/list`).then(r => r.json(), () => [])
    return list.some(entry => entry.url.startsWith('kuro-app:'))
  }, { timeout: 45_000, interval: 220 }).toBe(true)
  browser = await chromium.connectOverCDP(endpoint)
  page = browser.contexts()[0].pages().find(p => p.url().startsWith('kuro-app:'))
  page.on('pageerror', error => problems.push(error.message))
  page.setDefaultTimeout(30_000)
  await ready(page)
  await page.bringToFront()
  await page.waitForFunction(() => document.hasFocus())
  expect(existsSync(join(profile, 'kuro.db'))).toBe(true)
  const boot = await invoke(page, 'app.bootstrap')
  expect(boot.isDevelopment).toBe(false)
  expect(boot.version).toBe('1.0.0')
  // A new library belongs to nobody yet. From then on it knows its reader, also after a restore.
  expect(boot.profile.username).toBe(newcomer ? '' : 'Mika')
  if (newcomer) await makeProfile(page, 'Mika')
  newcomer = false
  return boot
}

function powershell(command, env = process.env) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { env, encoding: 'utf8', timeout: 20_000 }).trim()
}

/**
 * Compares the screen with the page. Windows can still recolour a finished window, which no picture
 * taken inside the app shows: Auto HDR takes any Kuro.exe for a game and turned its dark pages grey.
 * Kuro is lifted above other windows for the picture, without taking the focus, and put back after it.
 */
async function expectTrueColours() {
  const color = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const share = Number(powershell(`Add-Type -AssemblyName System.Drawing
    Add-Type 'using System; using System.Runtime.InteropServices;
      public struct Edges { public int Left, Top, Right, Bottom; }
      public static class Desktop {
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Edges edges);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        public static void Stack(IntPtr window, IntPtr after) { SetWindowPos(window, after, 0, 0, 0, 0, 0x13); }
      }'
    [void][Desktop]::SetProcessDPIAware()
    $window = (Get-Process -Id ${running}[0].ProcessId).MainWindowHandle
    $front = [Desktop]::GetForegroundWindow()
    $edges = New-Object Edges
    [void][Desktop]::GetWindowRect($window, [ref]$edges)
    $picture = New-Object System.Drawing.Bitmap ($edges.Right - $edges.Left), ($edges.Bottom - $edges.Top)
    [Desktop]::Stack($window, [IntPtr](-1))
    Start-Sleep -Milliseconds 400
    [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($edges.Left, $edges.Top, 0, 0, $picture.Size)
    [Desktop]::Stack($window, [IntPtr](-2))
    if ($front -ne $window) { [Desktop]::Stack($window, $front) }
    $wanted = [System.Drawing.Color]::FromArgb(${color.match(/\d+/g).join(', ')}).ToArgb()
    $all = 0; $same = 0
    for ($x = 4; $x -lt $picture.Width; $x += 8) { for ($y = 4; $y -lt $picture.Height; $y += 8) {
      $all++; if ($picture.GetPixel($x, $y).ToArgb() -eq $wanted) { $same++ }
    } }
    [int](100 * $same / $all)`))
  console.log(`On the screen, ${share}% of the window is exactly ${color}.`)
  expect(share).toBeGreaterThan(10)
}

/** Starts the copy of the portable version in the test folder, which keeps its data beside itself. */
function startPortable(args) {
  const env = { ...process.env }
  delete env.KURO_DATA_DIR
  const exe = join(directory, 'Kuro-Portable.exe')
  if (!existsSync(exe)) copyFileSync(join(root, 'release', 'Kuro-Portable.exe'), exe)
  return spawn(exe, args, { env, stdio: 'ignore' })
}

async function launch(portable = false) {
  expect(await fetch(`${endpoint}/json/list`).then(() => true, () => false)).toBe(false)
  if (portable) launcher = startPortable(args)
  else {
    const env = { ...process.env, KURO_DATA_DIR: profile }
    const cmd = `$p=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Kuro.lnk'
      $s=(New-Object -ComObject WScript.Shell).CreateShortcut($p)
      if (!(Test-Path $p) -or !(Test-Path $s.TargetPath) -or [IO.Path]::GetFileName($s.TargetPath) -ne 'Kuro.exe') { throw 'No desktop installation' }
      Write-Output $s.TargetPath
      Start-Process -FilePath $p -ArgumentList '${args.join(' ')}'`
    console.log('Shortcut target:', powershell(cmd, env))
  }
  const boot = await connect()
  expect(boot.isPortable).toBe(portable)
  return boot
}

async function close() {
  if (page && !page.isClosed()) {
    const closed = page.waitForEvent('close', { timeout: 15_000 })
    // Send WM_CLOSE to the test instance, just like clicking the title-bar X.
    // JS window.close() can unload Chromium before Electron's final save request.
    powershell(`$apps = ${running}
      if ($apps.Count -ne 1) { throw 'Could not identify one test window' }
      $app = Get-Process -Id $apps[0].ProcessId
      if (!$app.CloseMainWindow()) { throw 'Could not send WM_CLOSE' }`)
    await closed
  }
  await browser?.close().catch(() => {})
  if (launcher) await expect.poll(() => launcher.exitCode, { timeout: 20_000 }).toBe(0)
  launcher = null
  await delay(900)
}

/** Drops files on the window like Explorer does, and accepts what Kuro proposes. */
async function drop(paths, accept) {
  const drag = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await drag.send('Input.dispatchDragEvent', { type, x: 480, y: 270, data: { items: [], files: paths, dragOperationsMask: 1 } })
  }
  await drag.detach()
  await button(page.getByRole('dialog'), accept).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}

/** Opens a series from the library and waits until its first page has really been drawn. */
async function startReading(book) {
  await nav(page, 'My Library')
  await button(page.locator(`[data-manga="${book.id}"]`).first(), book.title).click()
  await button(page, 'Start reading').click()
  await onPages(page, 0)
  expect(await page.locator('[data-page="0"] img').evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
}

/** Reads the profile's own database, without going through the app. */
function library(read) {
  const db = new Database(join(profile, 'kuro.db'), { readonly: true })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') {
    if (page && !page.isClosed()) console.log((await page.locator('body').innerText().catch(() => '')).slice(0, 1800))
    const log = join(profile, 'logs', 'kuro.log')
    if (existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-1800))
  }
  await close()
  if (directory) remove(directory)
  expect(problems).toEqual([])
})

test('portable launcher persists beside the executable on a second launch', async () => {
  setup(true)
  await launch(true)
  await invoke(page, 'settings.update', { appearance: { theme: 'sakura' } })
  await close()
  expect((await launch(true)).settings.appearance.theme).toBe('sakura')
  await nav(page, 'Sources')
  for (const { name } of WEBSITES) await page.getByRole('heading', { name, exact: true }).waitFor()
})

test('opening the portable version twice keeps the first window whole', async () => {
  setup(true)
  await launch(true)
  await expectTrueColours()
  const program = dirname(powershell(`${running}[0].ExecutablePath`))
  const files = () => readdirSync(program, { recursive: true }).toSorted()
  const before = files()
  expect(before).toContain('Kuro-App.exe')
  const second = startPortable([])
  await expect.poll(() => second.exitCode, { timeout: 90_000, interval: 250 }).toBe(0)
  expect(files()).toEqual(before)
  // The PDF engine stays on disk until a PDF is opened, so this is where a missing file would show.
  await drop([writePdf(join(directory, 'Hillside.pdf'), 3, 'Hillside')], 'Add to library')
  const [book] = await invoke(page, 'library.list')
  await startReading(book)
  await leave(page)
  console.log('Second launch closed by itself;', before.length, 'program files intact; a PDF still opens.')
})

test('the installed app reads websites someone adds, also after a restart', async () => {
  setup(false)
  const site = await startComicSite()
  await launch()
  // Kuro knows xkcd as a comic for teens and older.
  await invoke(page, 'settings.update', { sources: { contentFilter: 'teen' } })
  const dialog = page.getByRole('dialog')
  const width = (index) => page.locator(`[data-page="${index}"] img`).evaluate(el => el.naturalWidth)
  const add = async (address) => {
    await nav(page, 'Sources')
    await button(page, 'Add a source').first().click()
    await dialog.getByLabel('Address').fill(address)
    await button(dialog, 'Continue').click()
    await button(dialog, 'Add source').waitFor()
    console.log(address, (await dialog.getByRole('list', { name: 'What Kuro tried' }).innerText()).replace(/\s+/g, ' '))
    await button(dialog, 'Add source').click()
    await dialog.waitFor({ state: 'hidden' })
  }
  // Randall Munroe shares xkcd under CC BY-NC 2.5. It is one of the comics that only take a click.
  await nav(page, 'Sources')
  await button(page, 'Add xkcd').click()
  await page.getByText('xkcd added to your sources').waitFor({ timeout: 60_000 })
  await button(page, 'Open it').click()
  await page.getByRole('heading', { level: 1, name: 'xkcd', exact: true }).waitFor()
  await button(page, 'Start reading').click()
  await onPages(page, 0)
  expect(await width(0)).toBeGreaterThan(100)
  await page.keyboard.press('ArrowRight')
  await onPages(page, 1)
  expect(await width(1)).toBeGreaterThan(100)
  await leave(page)
  await add(site.addressOf('Harbour Lights'))
  await page.getByRole('heading', { level: 1, name: 'Harbour Lights', exact: true }).waitFor()
  await close()

  await launch()
  const card = (name) => page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await nav(page, 'Sources')
  await button(card('xkcd'), 'Open comic').waitFor()
  await button(card('Lantern Comics'), 'Browse').click()
  await button(page, 'Paper Lanterns').first().click()
  await readChapter(page, 1)
  await onPages(page, 0)
  expect(await width(0)).toBeGreaterThan(0)
  await leave(page)
  console.log('Both websites were still there after a restart.')
})

test('the installed app shows free chapters of a famous series on the websites of its publisher', async () => {
  setup(false)
  await launch()
  const id = 'mangadex:a1c7c817-4e59-43b7-9365-09675a149a6f'
  // The website is a window of its own to the debugger, although it lies inside Kuro's. The scripts
  // that it keeps in the background are listed as well.
  const shown = async (host) => {
    const windows = await fetch(`${endpoint}/json/list`).then((reply) => reply.json())
    return windows.find(({ type, url }) => type === 'page' && url.startsWith(`https://${host}.shueisha.co.jp/`))?.title
  }
  const expectShown = (host, title) => expect.poll(() => shown(host), { timeout: 45_000, interval: 300 }).toBe(title)
  await nav(page, 'Search')
  await page.getByLabel('Search for manga').fill('onepiece')
  await button(page, 'Show Teen titles').click()
  await button(page, 'One Piece').first().click()
  await page.getByRole('heading', { level: 1, name: 'One Piece', exact: true }).waitFor()
  await button(page, 'Start reading').click()
  await expectShown('mangamillion', '#001 of One Piece | MANGA MILLION')
  await page.getByText('on MANGA MILLION').waitFor()
  const chapters = () => invoke(page, 'manga.chapters', { id })
  await expect.poll(async () => (await chapters()).some(({ number, offset }) => number === '1' && offset > 0)).toBe(true)
  await button(page, 'Leave the reader').click()
  await expect.poll(() => shown('mangamillion')).toBeUndefined()

  const list = await chapters()
  const count = (access) => list.filter((chapter) => chapter.access === access).length
  console.log('One Piece:', count('site'), 'chapters open on the publisher’s websites,', count('closed'), 'listed but closed')
  expect(count('site')).toBeGreaterThan(20)
  const newest = list.filter(({ access, externalUrl, number }) => access === 'site' && externalUrl.includes('mangaplus') && /^\d+$/.test(number)).at(-1).number
  await page.getByLabel('Find a chapter').fill(newest)
  await button(page, `Read Chapter ${newest}`).first().click()
  await expectShown('mangaplus', `[#${newest}] One Piece | MANGA Plus`)
  await page.getByText('on MANGA Plus').waitFor()
  await expect.poll(async () => (await chapters()).find(({ number }) => number === newest).offset).toBeGreaterThan(0)
  await close()
  await launch()
  await expectShown('mangaplus', `[#${newest}] One Piece | MANGA Plus`)
  console.log('Chapter', newest, 'on MANGA Plus came back after a restart.')
})

test('installed desktop shortcut, live import, reading, resume, offline books, statistics and restore', async () => {
  setup(false)
  await launch()
  expect(await invoke(page, 'library.list')).toEqual([])
  await expectTrueColours()
  console.log('2. Desktop shortcut opened the packaged reader.')
  await button(page.getByRole('banner'), 'Import manga').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(address)
  await button(dialog, 'Find manga').click()
  await button(dialog, 'Add to library').waitFor()
  const preview = await dialog.innerText()
  console.log('3–4.', preview.slice(0, 170))
  expect(preview).toMatch(/Haimiya Is Scary Cute/i)
  expect(preview).toMatch(/Kamiyama Sumu/i)
  expect(preview).toContain('2025')
  await button(dialog, 'Add to library').click()
  await dialog.waitFor({ state: 'hidden' })
  const [item] = await invoke(page, 'library.list')
  expect(item.id).toBe(`mangadex:${address.split('/').at(-1)}`)
  const chapters = await invoke(page, 'manga.chapters', { id: item.id })
  console.log('5. Added', item.title, chapters.length, 'chapter entries')
  await readChapter(page, 2)
  await onPages(page, 0)
  expect(await page.locator('[data-page="0"] img').evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
  await page.waitForTimeout(850)
  await page.keyboard.press('ArrowLeft')
  await onPages(page, 1)
  await page.waitForTimeout(850)
  console.log('6–7. Chapter 2 decoded; turned to page 2.')
  const current = () => page.locator('header').innerText()
  const previous = await current()
  await page.keyboard.press('n')
  await expect.poll(current, { timeout: 30_000 }).not.toBe(previous)
  await onPages(page, 0)
  await page.waitForTimeout(850)
  await page.keyboard.press('ArrowLeft')
  await onPages(page, 1)
  await page.waitForTimeout(950)
  const label = (await current()).match(/Chapter [\d.]+/)?.[0]
  expect(label).toBeTruthy()
  expect(label).not.toBe('Chapter 2')
  console.log('8. Next chapter:', label, 'page 2')
  await close()
  // Look at the disk before reopening: a new window soon stores a session of its own.
  const saved = library((db) => ({
    route: JSON.parse(db.prepare("SELECT value FROM key_values WHERE name = 'session'").get().value).route,
    pages: db.prepare('SELECT sum(pages) AS pages FROM reading_sessions').get().pages
  }))
  console.log('9. Written on closing:', saved)
  expect(saved.route).toMatchObject({ page: 'reader', at: 1 })
  expect(saved.pages).toBe(4)
  await launch()
  await onPages(page, 1)
  expect(await current()).toContain(label)
  console.log('10–11. Reopened at', label, 'page 2')
  await leave(page)
  const initial = await stats(page)
  expect(initial.pagesRead).toBeGreaterThanOrEqual(4)
  expect(initial.readingMs).toBeGreaterThan(2200)
  await invoke(page, 'settings.update', { backup: { automatic: false }, updates: { automatic: false } })
  for (const id of ['mangadex', 'peppercarrot', 'gaia', 'ndl']) await invoke(page, 'sources.update', { id, enabled: false })
  await page.context().setOffline(true)
  const files = await pagesNamed(['001.jpg', '002.jpg', '003.jpg'])
  await drop([
    await writeZip(join(directory, 'Winter Sky.cbz'), files),
    writePdf(join(directory, 'Hillside.pdf'), 3, 'Hillside'),
    writeRar(join(directory, 'Late Train.cbr'), files)
  ], 'Add 3 series')
  const local = (await invoke(page, 'library.list')).filter(book => book.sourceId === 'local')
  expect(local).toHaveLength(3)
  for (const book of local) {
    await startReading(book)
    await page.waitForTimeout(850)
    await page.keyboard.press('End')
    await onPages(page, 2)
    await page.waitForTimeout(950)
    expect(await page.locator('[data-page="2"] img').evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
    await leave(page)
    console.log('12–13. Local pages 1 and 3 decoded:', book.title)
  }
  await page.context().setOffline(false)
  await nav(page, 'Settings')
  await section(page, 'Appearance')
  await button(page, /^Snow/).click()
  await expect.poll(() => page.locator('html').getAttribute('data-scheme')).toBe('light')
  const totals = await stats(page)
  console.log('14–15. Snow theme. Before and after local reading:', initial, totals)
  expect(totals.pagesRead - initial.pagesRead).toBe(6)
  expect(totals.chaptersRead - initial.chaptersRead).toBe(3)
  expect(library((db) => db.prepare('SELECT sum(active_ms) AS ms FROM reading_sessions').get().ms)).toBe(totals.readingMs)
  await section(page, 'Backup and Restore')
  await button(page, 'Back up now').click()
  await button(page, 'Restore').first().waitFor()
  await invoke(page, 'settings.update', { appearance: { theme: 'kuro' } })
  await invoke(page, 'library.remove', { ids: [item.id], deleteDownloads: false })
  expect(await invoke(page, 'library.list')).toHaveLength(3)
  await button(page, 'Restore').first().click()
  const closed = page.waitForEvent('close')
  await button(page.getByRole('dialog'), 'Restore').click()
  await closed
  await browser.close().catch(() => {})
  const restored = await connect()
  expect(restored.settings.appearance.theme).toBe('snow')
  expect(await invoke(page, 'library.list')).toHaveLength(4)
  expect(await stats(page)).toEqual(totals)
  expect(await invoke(page, 'backup.list')).toHaveLength(2)
  console.log('16. Automatic relaunch restored theme, manga, reading totals and retained the safety backup.')
})
