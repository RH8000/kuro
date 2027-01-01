/** The server of the website, asked over HTTP by browsers that belong to different people. */

import { createHmac } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { request as rawRequest } from 'node:http'
import { connect, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http2'
import { request as secureRequest } from 'node:https'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { DiscoverQuery } from '@shared/types'
import { onCleanup, tempDir } from '../helpers'
import { makeCertificate } from '../mock/certificate'
import { until } from '../mock/kernel'
import { mockManga, startMangaDex, uuid } from '../mock/mangadex'
import { startServer } from '../mock/server'
import { siteComics, startComicSite } from '../mock/websites'
import { PAGE, startWebsite, type Browser } from '../mock/website'

const query = (text: string): DiscoverQuery => ({
  text,
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: false,
  sort: 'relevance',
  offset: 0,
  limit: 30
})

const GARDEN = `kuro:mangadex.${uuid('Quiet Garden')}`
const PASSWORD = 'violet lantern 42'

const garden = () => startMangaDex([mockManga('Quiet Garden'), mockManga('Night Market', { links: {} })])

/** Opens a title and reads some of its first chapter. */
async function readSome(browser: Browser, id = GARDEN) {
  await browser.call('manga.get', { id })
  const [chapter] = await browser.call('manga.chapters', { id })
  const payload = await browser.call('reader.open', { chapterId: chapter!.id })
  await browser.call('reader.progress', { chapterId: chapter!.id, page: 3, offset: 0, pageCount: 4, finished: true })
  return { chapter: chapter!, payload }
}

const picture = async (color: string) => new Uint8Array(await sharp({ create: { width: 600, height: 900, channels: 3, background: color } }).png().toBuffer())
const middleOf = async (bytes: ArrayBuffer) => [...(await sharp(bytes).resize(1, 1).removeAlpha().raw().toBuffer())]

describe('coming in', () => {
  it('opens a library for whoever comes, without asking who they are', async () => {
    const site = await startWebsite(await garden())
    const browser = site.browser()
    expect(await browser.call('web.hello', undefined)).toMatchObject({ account: null, access: 'open', needsAdmin: true })
    expect(await browser.result('library.list', undefined)).toMatchObject({ status: 401, ok: false, error: { code: 'unauthorised' } })
    expect(browser.cookie).toBeNull()

    const { account } = await browser.call('account.start', { invite: null })
    expect(account).toMatchObject({ name: null, role: 'reader' })
    expect(browser.lastCookie).toMatch(/^kuro=[\w-]{43}; Path=\/; Max-Age=15552000; HttpOnly; SameSite=Strict$/)
    // Coming in a second time doesn't make a second library.
    expect((await browser.call('account.start', { invite: null })).account!.id).toBe(account!.id)
    const { settings, sources } = await browser.call('app.bootstrap', undefined)
    expect(sources.map(({ id }) => id)).toEqual(['kuro'])
    expect(settings.backup.automatic).toBe(false)
  })

  it('takes somebody from a search to the pages of a chapter', async () => {
    const site = await startWebsite(await garden())
    const browser = await site.guest()
    const { items } = await browser.call('discover.search', query('quiet garden'))
    expect(items).toMatchObject([{ id: GARDEN, title: 'Quiet Garden', availability: 'available' }])
    expect(items[0]!.cover).toMatch(/^\/img\/remote\/kuro\?u=cover/)
    const cover = await browser.ask(`${items[0]!.cover}&s=small`)
    expect(cover.headers.get('content-type')).toBe('image/jpeg')
    expect(cover.headers.get('cache-control')).toContain('immutable')

    const { chapter, payload } = await readSome(browser)
    expect(payload).toMatchObject({ origin: 'online', credit: 'Translated by Moonlight Scans · Read on MangaDex', pages: { length: 4 } })
    expect(payload.manga.canDownload).toBe(false)
    const page = await browser.ask(payload.pages[2]!.url)
    expect([page.status, page.headers.get('content-type')]).toEqual([200, 'image/jpeg'])
    expect((await sharp(await page.arrayBuffer()).metadata()).width).toBe(600)
    expect(await browser.call('manga.chapters', { id: GARDEN })).toMatchObject([{ id: chapter.id, read: true }, {}, {}, {}, {}])
    const missing = await browser.ask(payload.pages[2]!.url.replace('/2?', '/99?'))
    expect([missing.status, await missing.text()]).toEqual([404, 'That page does not exist.'])
  })

  it('opens a chapter for somebody who was only sent its address', async () => {
    const site = await startWebsite(await garden())
    const { chapter } = await readSome(await site.guest())
    const friend = await site.guest()
    expect(await friend.call('reader.open', { chapterId: chapter.id })).toMatchObject({ chapter: { id: chapter.id, read: false }, manga: { title: 'Quiet Garden', inLibrary: false }, pages: { length: 4 } })
    expect(await friend.call('library.list', undefined)).toEqual([])
    // Whoever reads in another language still gets to see what they were sent.
    const abroad = await site.guest()
    await abroad.call('settings.update', { general: { preferredLanguages: ['fr'] } })
    expect((await abroad.call('reader.open', { chapterId: chapter.id })).pages).toHaveLength(4)
    for (const chapterId of [`${GARDEN}/en-99-0`, 'kuro:mangadex.nothing/en-1-0', 'kuro:nothing']) {
      expect(await friend.result('reader.open', { chapterId }), chapterId).toMatchObject({ ok: false, error: { code: 'not-found' } })
    }
  })

  it('looks at the next chapter without opening it', async () => {
    const site = await startWebsite(await garden())
    const browser = await site.guest()
    await browser.call('settings.update', { library: { addOnRead: true } })
    await browser.call('manga.get', { id: GARDEN })
    const [first] = await browser.call('manga.chapters', { id: GARDEN })
    const ahead = await browser.call('reader.open', { chapterId: first!.id, ahead: true })
    expect(ahead.pages).toHaveLength(4)
    expect(await browser.call('library.list', undefined)).toEqual([])
    const opened = await browser.call('reader.open', { chapterId: first!.id })
    // The pictures that were fetched in the meantime are the ones that are shown.
    expect(opened.pages).toEqual(ahead.pages)
    expect(await browser.call('library.list', undefined)).toMatchObject([{ id: GARDEN }])
  })

  it('keeps people apart', async () => {
    const site = await startWebsite(await garden())
    const [one, two] = [await site.guest(), await site.guest()]
    const { payload } = await readSome(one)
    await one.call('library.add', { id: GARDEN, status: 'reading' })
    await one.call('manga.setNotes', { id: GARDEN, notes: 'The pond is a mirror.' })
    await one.call('collections.create', { name: 'Mine', description: '', color: '#8B5CF6' })
    await one.call('profile.update', { username: 'One' })

    expect(await two.call('library.list', undefined)).toEqual([])
    expect(await two.call('collections.list', undefined)).toEqual([])
    expect((await two.call('app.bootstrap', undefined)).profile.username).toBe('')
    expect(await two.call('manga.get', { id: GARDEN })).toMatchObject({ notes: '', inLibrary: false, readCount: 0 })
    expect((await two.call('history.list', { offset: 0, limit: 20, text: '' })).total).toBe(0)
    // Nobody gets to see anything without having come in.
    expect((await site.browser().ask(payload.pages[0]!.url)).status).toBe(401)
    // There is one folder for each of them, and nothing else in there.
    expect(readdirSync(join(site.folder, 'data', 'people'))).toHaveLength(2)
  })

  it('shows everyone the cover they have chosen themselves', async () => {
    const site = await startWebsite(await garden())
    const [one, two] = [await site.guest(), await site.guest()]
    const covers: string[] = []
    for (const [browser, color] of [[one, '#ff0000'], [two, '#0000ff']] as const) {
      await browser.call('library.add', { id: GARDEN, status: null })
      const token = await browser.send(await picture(color), 'image/png')
      expect(await browser.call('manga.pickCover', { id: GARDEN }, [token])).toBe(true)
      covers.push((await browser.call('library.list', undefined))[0]!.cover!)
    }
    // Both of them have the very same address, and still see their own.
    expect(covers[0]).toBe(covers[1])
    for (const size of ['small', 'full']) {
      const seen = await Promise.all([one, two].map(async (browser) => browser.ask(`${covers[0]}&s=${size}`)))
      expect(seen.map(({ headers }) => headers.get('vary'))).toEqual(['Cookie', 'Cookie'])
      const [[red], [, , blue]] = (await Promise.all(seen.map(async (answer) => middleOf(await answer.arrayBuffer())))) as [number[], number[]]
      expect(red).toBeGreaterThan(240)
      expect(blue).toBeGreaterThan(240)
    }
    // A file only counts for whoever has sent it, and only once.
    const token = await one.send(await picture('#00ff00'), 'image/png')
    expect(await two.result('manga.pickCover', { id: GARDEN }, [token])).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await one.call('app.pickImage', { purpose: 'avatar' }, [token])).toMatch(/^\/img\/asset\/avatar-/)
    expect(await one.result('app.pickImage', { purpose: 'avatar' }, [token])).toMatchObject({ ok: false })
  })
})

describe('an account', () => {
  it('opens the library of a guest everywhere, once it has a name', async () => {
    const site = await startWebsite(await garden())
    const desk = await site.guest()
    await desk.call('library.add', { id: GARDEN, status: 'reading' })
    await expect(desk.call('account.claim', { name: 'Mika', password: '12345678' })).rejects.toThrow('first ones people try')
    await expect(desk.call('account.claim', { name: 'Mika', password: 'short' })).rejects.toThrow('at least 8')
    const { account, recovery } = await desk.call('account.claim', { name: 'Mika', password: PASSWORD })
    expect(account.name).toBe('Mika')
    expect(recovery).toMatch(/^(?:[2-9A-Z]{4}-){4}[2-9A-Z]{4}$/)
    await expect((await site.guest()).call('account.claim', { name: 'mika', password: PASSWORD })).rejects.toThrow('already')

    const phone = site.browser('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1')
    await expect(phone.call('account.signIn', { name: 'Mika', password: 'violet lantern 43', bring: false })).rejects.toMatchObject({ code: 'unauthorised', message: 'That name and password don’t belong together.' })
    await expect(phone.call('account.signIn', { name: 'Nobody', password: PASSWORD, bring: false })).rejects.toMatchObject({ message: 'That name and password don’t belong together.' })
    await phone.call('account.signIn', { name: ' MIKA ', password: PASSWORD, bring: false })
    expect(await phone.call('library.list', undefined)).toMatchObject([{ id: GARDEN, libraryStatus: 'reading' }])
    expect((await desk.call('account.devices', undefined)).map(({ device, isCurrent }) => [device, isCurrent]).toSorted()).toEqual([['Edge on Windows', true], ['Safari on iPhone', false]])

    // A new password signs everybody else out.
    await desk.call('account.changePassword', { password: PASSWORD, next: 'amber lantern 43' })
    expect((await phone.result('library.list', undefined)).status).toBe(401)
    expect((await phone.call('web.hello', undefined)).account).toBeNull()
    await phone.call('account.signIn', { name: 'Mika', password: 'amber lantern 43', bring: false })

    // The recovery code does the same as the password, and is then used up.
    const other = site.browser()
    const { recovery: next } = await other.call('account.recover', { name: 'Mika', recovery: recovery.toLowerCase().replaceAll('-', ' '), password: 'grey lantern 44' })
    expect(next).not.toBe(recovery)
    expect((await desk.result('library.list', undefined)).status).toBe(401)
    await expect(desk.call('account.recover', { name: 'Mika', recovery, password: PASSWORD })).rejects.toThrow('recovery code')

    await expect(other.call('account.delete', { password: 'wrong' })).rejects.toThrow('isn’t your password')
    await other.call('account.delete', { password: 'grey lantern 44' })
    expect(other.cookie).toBeNull()
    await expect(other.call('account.signIn', { name: 'Mika', password: 'grey lantern 44', bring: false })).rejects.toThrow()
    expect(readdirSync(join(site.folder, 'data', 'people'))).not.toContain(account.id)
  })

  it('takes along what somebody has read as a guest', async () => {
    const site = await startWebsite(await garden())
    const desk = await site.guest()
    await desk.call('library.add', { id: GARDEN, status: 'reading' })
    await desk.call('account.claim', { name: 'Mika', password: PASSWORD })

    const phone = await site.guest()
    const market = `kuro:mangadex.${uuid('Night Market')}`
    await readSome(phone, market)
    await phone.call('library.add', { id: market, status: 'reading' })
    const guest = (await phone.call('web.hello', undefined)).account!
    const { message } = await phone.call('account.signIn', { name: 'Mika', password: PASSWORD, bring: true })
    expect(message).toBe('One series from this browser is now in your library.')
    expect((await desk.call('library.list', undefined)).map(({ title, readCount }) => [title, readCount]).toSorted()).toEqual([['Night Market', 1], ['Quiet Garden', 0]])
    // What is left behind would only lie around.
    expect(site.accounts.knows(guest.id)).toBe(false)
    expect(existsSync(join(site.folder, 'data', 'people', guest.id))).toBe(false)
  })

  it('is hard to guess', async () => {
    const site = await startWebsite(await garden())
    await (await site.guest()).call('account.claim', { name: 'Mika', password: PASSWORD })
    const stranger = site.browser()
    for (let attempt = 0; attempt < 20; attempt++) await expect(stranger.call('account.signIn', { name: 'Mika', password: `guess number ${attempt}`, bring: false })).rejects.toMatchObject({ code: 'unauthorised' })
    await expect(stranger.call('account.signIn', { name: 'Mika', password: PASSWORD, bring: false })).rejects.toMatchObject({ code: 'rate-limited' })
    // Nothing in the files of the server lets anyone in.
    const { sql } = site.accounts as unknown as { sql: { all: (query: string) => Record<string, unknown>[] } }
    const stored = JSON.stringify([sql.all('SELECT * FROM users'), sql.all('SELECT * FROM sessions')])
    expect(stored).not.toContain(PASSWORD)
    expect(stored).toContain('scrypt$')
  })

  it('survives a restart together with everything in it', async () => {
    const mangadex = await garden()
    const first = await startWebsite(mangadex)
    const browser = await first.guest()
    await readSome(browser)
    await browser.call('library.add', { id: GARDEN, status: 'reading' })
    await first.stop()
    const second = await startWebsite(mangadex, { folder: first.folder })
    const again = second.browser()
    again.cookie = browser.cookie
    expect(await again.call('library.list', undefined)).toMatchObject([{ id: GARDEN, readCount: 1 }])
  })
})

describe('files', () => {
  it('leave and arrive by way of the browser', async () => {
    const site = await startWebsite(await garden())
    const [one, two] = [await site.guest(), await site.guest()]
    await readSome(one)
    await one.call('library.add', { id: GARDEN, status: 'completed' })
    const result = await one.result('export.library', undefined)
    expect(result).toMatchObject({ ok: true, value: { ok: true, message: '1 series exported.' }, download: { name: expect.stringMatching(/^kuro-library-.*\.json$/) } })
    const { token, name } = (result as { download: { token: string; name: string } }).download
    expect((await two.ask(`/api/files/${token}`)).status).toBe(404)
    const file = await one.ask(`/api/files/${token}`)
    expect(file.headers.get('content-disposition')).toContain(`filename="${name}"`)
    const content = await file.text()
    expect(JSON.parse(content)).toMatchObject({ kind: 'kuro-library', manga: [{ id: GARDEN }] })

    const arrived = await two.send(content)
    expect(await two.call('import.library', undefined, [arrived])).toMatchObject({ ok: true, message: '1 series brought over.' })
    expect(await two.call('library.list', undefined)).toMatchObject([{ id: GARDEN, libraryStatus: 'completed', readCount: 1 }])
    expect(await two.call('import.library', undefined, [await two.send('{"kind":"something else"}')])).toEqual({ ok: false, message: 'That file is not a Kuro library export.' })
    // A spreadsheet stays a spreadsheet, whatever its file is called on the server.
    const history = (await one.result('export.history', undefined)) as unknown as { download: { token: string } }
    expect(await (await one.ask(`/api/files/${history.download.token}`)).text()).toContain('"Quiet Garden"')
    // Nobody waits for anything that has been used.
    await until(() => readdirSync(join(site.folder, 'data', 'uploads')).length === 2, 'the files to be thrown away')
  })

  it('bring a library over from the app, where everything has another name', async () => {
    const shown = mockManga('Bold Garden', { rating: 'suggestive', links: {} })
    const mangadex = await startMangaDex([mockManga('Quiet Garden'), mockManga('Night Market', { links: {} }), shown])
    const site = await startWebsite(mangadex)
    const browser = await site.guest()
    const manga = {
      title: 'Quiet Garden', altTitles: [], originalTitle: null, description: '', authors: [], artists: [], year: null, status: 'ongoing', demographic: null, contentRating: 'safe', originalLanguage: 'ja',
      availableLanguages: ['en'], tags: [], coverUrl: null, url: null, externalIds: {}, rating: null, follows: null, latestKey: null, volumeOrder: false, longStrip: false
    }
    const library = { status: 'on_hold', favourite: true, rating: 9, notes: 'Lent to Mika', customTags: ['cosy'], languages: ['en'], addedAt: 1000, lastReadAt: 2000, completedAt: null, edits: null, readerSettings: { mode: 'webtoon' }, localPath: null }
    const chapter = (number: string, more: Record<string, unknown> = {}) => ({
      id: `mangadex:${number}-in-the-app`, number, volume: null, title: null, language: 'en', groups: ['Moonlight Scans'], pageCount: 4, externalUrl: null, uploadedAt: null, read: false, readAt: null, page: 0, bookmarked: false, bookmarkedPages: [], file: null, ...more
    })
    const series = (name: string, chapters: unknown[], id = `mangadex:${uuid(name)}`) => ({ id, manga: { ...manga, title: name }, library, chapters })
    const data = {
      kind: 'kuro-library', version: 1, exportedAt: 1,
      manga: [
        series('Quiet Garden', [chapter('1', { read: true, readAt: 5 }), chapter('2', { page: 2, bookmarkedPages: [1] }), chapter('3', { groups: ['Somebody else'], pageCount: 30, page: 17 }), chapter('77', { read: true })]),
        series('Bold Garden', []),
        series('Never Heard Of', []),
        series('My Scans', [], 'local:my-scans')
      ],
      collections: [{ name: 'Gardens', description: '', color: '#9a7bff', manga: [{ id: `mangadex:${uuid('Quiet Garden')}`, title: 'Quiet Garden', url: null }, { id: 'local:my-scans', title: 'My Scans', url: null }] }]
    }
    const answer = await browser.call('import.library', undefined, [await browser.send(JSON.stringify(data))])
    expect(answer).toEqual({
      ok: true,
      message: '1 series brought over. Not in the catalogue here: Never Heard Of. Left out by your content filter: Bold Garden. 1 series from files of your own can’t come along. 1 chapter you have read isn’t listed here.'
    })
    expect(await browser.call('library.list', undefined)).toMatchObject([{ id: GARDEN, libraryStatus: 'on_hold', favourite: true, personalRating: 9, readCount: 1, totalCount: 5 }])
    expect(await browser.call('manga.get', { id: GARDEN })).toMatchObject({ notes: 'Lent to Mika', customTags: ['cosy'], readerSettings: { mode: 'webtoon' } })
    const chapters = await browser.call('manga.chapters', { id: GARDEN })
    const placeOf = (number: string) => chapters.find((entry) => entry.number === number)!
    expect(placeOf('1').read).toBe(true)
    expect(placeOf('2')).toMatchObject({ read: false, page: 2, pageBookmarks: 1 })
    // Page 17 of another translation says nothing about this one.
    expect(placeOf('3')).toMatchObject({ read: false, page: 0 })
    expect(await browser.call('collections.list', undefined)).toMatchObject([{ name: 'Gardens', count: 1 }])
    // Once more changes nothing, and never takes anything back.
    await browser.call('chapters.setRead', { ids: [placeOf('3').id], read: true })
    await browser.call('import.library', undefined, [await browser.send(JSON.stringify(data))])
    expect(await browser.call('library.list', undefined)).toMatchObject([{ readCount: 2 }])
  })

  it('can’t be larger than they may be', async () => {
    const site = await startWebsite(await garden())
    const browser = await site.guest()
    const answer = await browser.ask('/api/files', { method: 'POST', body: new Uint8Array(51 * 1024 * 1024), headers: { 'Content-Type': 'application/json' } }).catch((error: unknown) => error)
    if (answer instanceof Response) expect([answer.status, await answer.json()]).toMatchObject([413, { ok: false, error: { message: 'That file is larger than 50 MB.' } }])
    const call = await browser.ask('/api/call/web.hello', { method: 'POST', body: 'x'.repeat(5 * 1024 * 1024), headers: { 'Content-Type': 'application/json' } }).catch((error: unknown) => error)
    if (call instanceof Response) expect(call.status).toBe(413)
    expect(await browser.call('library.list', undefined)).toEqual([])
  })
})

describe('news', () => {
  it('reaches every page somebody has open, and nobody else', async () => {
    const site = await startWebsite(await garden())
    const [one, two] = [await site.guest(), await site.guest()]
    const [mine, theirs] = [await one.listen(), await two.listen()]
    await until(() => mine.heard.length > 0 && theirs.heard.length > 0, 'both to be connected')
    expect(mine.heard[0]).toEqual({ event: 'server', payload: { build: expect.any(String) } })
    await one.call('library.add', { id: GARDEN, status: 'reading' })
    await one.call('settings.update', { appearance: { coverSize: 200 } })
    await until(() => mine.heard.some(({ event }) => event === 'settings:changed'), 'the news')
    expect(mine.heard).toContainEqual({ event: 'data:changed', payload: { topics: ['library', 'manga'], mangaIds: [GARDEN] } })
    expect(theirs.heard.filter(({ event }) => event !== 'server')).toEqual([])
    // Once the library is gone, there is nothing left to hear.
    await one.call('account.delete', { password: null })
    await mine.ended
  })
})

describe('the door', () => {
  const ask = (url: string, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const request = rawRequest(url, { method: options.method ?? 'GET', path: options.path ?? '/', headers: options.headers }, (response) => {
        let body = ''
        response.setEncoding('utf8').on('data', (chunk: string) => (body += chunk)).on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }))
      })
      request.on('error', reject)
      request.end(options.body)
    })

  it('doesn’t let other websites do anything', async () => {
    const site = await startWebsite(await garden())
    const browser = await site.guest()
    const json = { 'Content-Type': 'application/json' }
    const post = (headers: Record<string, string>, body = '{"input":null}') => browser.ask('/api/call/library.list', { method: 'POST', headers: { ...json, ...headers }, body })
    expect((await post({})).status).toBe(200)
    expect((await post({ Origin: 'https://evil.example' })).status).toBe(403)
    expect((await post({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
    expect((await post({ 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await post({}, 'not json')).status).toBe(400)
    expect((await browser.ask('/api/events', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403)
    expect((await browser.ask('/api/call/library.list')).status).toBe(405)
    // Requests that are about a computer, or about nothing at all.
    for (const channel of ['app.openFolder', 'local.addFolder', 'backup.restore', 'sources.look', 'integrations.connect', 'toString', '__proto__']) {
      expect((await browser.ask(`/api/call/${channel}`, { method: 'POST', headers: json, body: '{}' })).status).toBe(404)
    }
    expect(await browser.result('library.setStatus', { ids: 'all' as never, status: null })).toMatchObject({ status: 400, error: { message: 'Some of that information is not valid.' } })
    // A name somebody else has given this server.
    const { host } = new URL(site.url)
    expect((await ask(site.url, { headers: { Host: 'evil.example' } })).status).toBe(421)
    expect((await ask(site.url, { headers: { Host: host.replace('127.0.0.1', 'localhost') } })).status).toBe(200)
    expect(JSON.parse((await ask(site.url, { path: '/healthz', headers: { Host: 'somewhere' } })).body)).toEqual({ ok: true })
  })

  it('hands out the website, and nothing around it', async () => {
    const site = await startWebsite(await garden())
    const browser = site.browser()
    const page = await browser.ask('/')
    expect(await page.text()).toBe(PAGE)
    const policy = page.headers.get('content-security-policy')!
    expect(policy).toMatch(/script-src 'self' 'sha256-[\w+/=]+'; /)
    expect(policy).toContain("frame-ancestors 'none'")
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
    expect(page.headers.get('cache-control')).toBe('no-cache')
    expect((await browser.ask('/', { headers: { 'If-None-Match': page.headers.get('etag')! } })).status).toBe(304)
    // Every address of the website is the same page.
    for (const path of ['/library', '/manga/mangadex.c52b2ce3-7f95', '/read/mangadex.x/en-3.5-0']) {
      const answer = await browser.ask(path)
      expect([answer.status, await answer.text()]).toEqual([200, PAGE])
    }
    const unknown = await browser.ask('/libary')
    expect([unknown.status, await unknown.text()]).toEqual([404, PAGE])
    // Browsers only ask for this packing over an encrypted connection, and so does Node.
    const script = await browser.ask('/assets/index-abc.js', { headers: { 'Accept-Encoding': 'gzip, br' } })
    expect([script.status, script.headers.get('cache-control'), script.headers.get('content-encoding')]).toEqual([200, 'public, max-age=31536000, immutable', 'br'])
    expect(await script.text()).toContain('Kuro Kuro')
    expect((await browser.ask('/assets/gone.js')).status).toBe(404)
    for (const path of ['/../data/accounts.db', '/..%2f..%2fdata%2faccounts.db', '/assets/..%5c..%5cdata%5caccounts.db', '/%00.js']) {
      expect((await ask(site.url, { path, headers: { Host: new URL(site.url).host } })).status).toBe(404)
    }
    expect((await ask(site.url, { path: '/%zz', headers: { Host: new URL(site.url).host } })).status).toBe(400)
    expect((await browser.ask('/library', { method: 'DELETE' })).status).toBe(405)
  })

  it('speaks HTTPS and HTTP/2 by itself, with a certificate of its own', async () => {
    const folder = tempDir()
    const { cert, key } = makeCertificate()
    writeFileSync(join(folder, 'cert.pem'), cert)
    writeFileSync(join(folder, 'key.pem'), key)
    const site = await startWebsite(await garden(), { environment: { KURO_TLS_CERT: join(folder, 'cert.pem'), KURO_TLS_KEY: join(folder, 'key.pem') } })
    expect(site.url).toMatch(/^https:\/\/127\.0\.0\.1:[1-9]/)
    const session = connect(site.url, { ca: cert })
    onCleanup(() => session.destroy())
    /** `until` ends an answer that would go on for ever. */
    const say = (headers: OutgoingHttpHeaders, body?: string, isEnough: (text: string) => boolean = () => false) =>
      new Promise<{ headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
        const stream = session.request({ 'sec-fetch-site': 'same-origin', ...headers })
        let given: IncomingHttpHeaders = {}
        let text = ''
        stream.on('response', (received) => (given = received)).on('error', reject).on('end', () => resolve({ headers: given, text }))
        stream.setEncoding('utf8').on('data', (chunk: string) => {
          text += chunk
          if (!isEnough(text)) return
          resolve({ headers: given, text })
          stream.close()
        })
        stream.end(body)
      })
    const page = await say({ ':path': '/' })
    expect([page.headers[':status'], page.text]).toEqual([200, PAGE])
    expect(page.headers['strict-transport-security']).toBe('max-age=31536000')
    expect(page.headers['content-security-policy']).toContain('upgrade-insecure-requests')

    const post = (channel: string, input: unknown, headers: OutgoingHttpHeaders = {}) =>
      say({ ':method': 'POST', ':path': `/api/call/${channel}`, 'content-type': 'application/json', origin: site.url, ...headers }, JSON.stringify({ input }))
    const [line = ''] = (await post('account.start', { invite: null })).headers['set-cookie'] ?? []
    expect(line).toMatch(/^__Host-kuro=[\w-]{43}; Path=\/; .*HttpOnly; SameSite=Strict; Secure$/)
    const [cookie = ''] = line.split(';')
    expect(JSON.parse((await post('library.list', undefined, { cookie })).text)).toEqual({ ok: true, value: [] })
    expect((await post('library.list', undefined, { cookie, origin: site.url.replace('https', 'http') })).headers[':status']).toBe(403)
    const news = await say({ ':path': '/api/events', cookie }, undefined, (text) => text.includes('"event":"server"'))
    expect(news.headers['content-type']).toContain('text/event-stream')
    // Somebody else's name for this server, and a browser that only knows the older way.
    expect((await say({ ':path': '/', ':authority': 'evil.example' })).headers[':status']).toBe(421)
    const older = await new Promise<number | undefined>((resolve, reject) => {
      secureRequest(`${site.url}/library`, { ca: cert }, (response) => {
        response.resume()
        resolve(response.statusCode)
      }).on('error', reject).end()
    })
    expect(older).toBe(200)
  })

  it('stays open for others when somebody asks for too much', async () => {
    const site = await startWebsite(await garden())
    const [one, two] = [await site.guest(), await site.guest()]
    const many = await Promise.all(Array.from({ length: 60 }, () => one.result('import.resolve', { text: 'https://mangadex.org/title/x' })))
    expect(many.some(({ status }) => status === 429)).toBe(true)
    expect((await two.result('library.list', undefined)).status).toBe(200)
  })

  it('has room for more people than can be there at once', async () => {
    const site = await startWebsite(await garden(), { config: { openLibraries: 1 } })
    const [one, two] = [await site.guest(), await site.guest()]
    for (const status of ['reading', 'completed', 'dropped'] as const) {
      for (const browser of [one, two]) await browser.call('library.add', { id: GARDEN, status })
      expect(site.libraries.openCount).toBe(1)
    }
    expect(await one.call('library.list', undefined)).toMatchObject([{ libraryStatus: 'dropped' }])
    expect(await two.call('library.list', undefined)).toMatchObject([{ libraryStatus: 'dropped' }])
  })

  it('only opens for people with an invitation, if that is how it should be', async () => {
    const site = await startWebsite(await garden(), { environment: { KURO_ACCESS: 'invite', KURO_OPERATOR: 'Noa’s reading room' } })
    const stranger = site.browser()
    expect(await stranger.call('web.hello', undefined)).toMatchObject({ access: 'invite', operator: 'Noa’s reading room' })
    await expect(stranger.call('account.start', { invite: null })).rejects.toMatchObject({ code: 'unauthorised' })
    await expect(stranger.call('account.start', { invite: 'AAAA-BBBB-CCCC' })).rejects.toThrow('isn’t valid')
    // Whoever sets it up has the code from the server itself.
    const admin = site.browser()
    await admin.call('account.start', { invite: site.adminCode })
    await admin.call('account.claim', { name: 'Noa', password: PASSWORD })
    expect(await admin.call('account.becomeAdmin', { code: site.adminCode! })).toMatchObject({ role: 'admin' })
    const [invite] = await admin.call('admin.invite', { note: 'For Mika', days: 7 })
    expect((await stranger.call('account.start', { invite: invite!.code })).account).toMatchObject({ name: null })
    await expect(site.browser().call('account.start', { invite: invite!.code })).rejects.toThrow('used it already')
    await expect(site.browser().call('account.start', { invite: site.adminCode })).rejects.toThrow()
    expect(await admin.call('admin.invites', undefined)).toMatchObject([{ note: 'For Mika', usedBy: 'A guest' }])
  })
})

describe('running it', () => {
  const asAdmin = async (site: Awaited<ReturnType<typeof startWebsite>>) => {
    const admin = await site.guest()
    await admin.call('account.claim', { name: 'Noa', password: PASSWORD })
    await admin.call('account.becomeAdmin', { code: site.adminCode! })
    return admin
  }

  it('shows how the sources are doing, but only to whoever runs the website', async () => {
    const site = await startWebsite(await garden(), { sources: ['https://mangadex.org', 'http://127.0.0.1:9/comics'], waits: false })
    await until(() => site.engine.store.source('mangadex')?.crawl.doneAt != null && site.engine.store.sources().every(({ examinedAt, adapter }) => adapter !== null || examinedAt !== null), 'the sources to be looked at')
    const visitor = await site.guest()
    expect(await visitor.result('admin.overview', undefined)).toMatchObject({ status: 403 })
    await visitor.call('account.claim', { name: 'Mika', password: PASSWORD })
    await expect(visitor.call('account.becomeAdmin', { code: 'AAAA-BBBB-CCCC' })).rejects.toThrow('isn’t valid')
    const admin = await asAdmin(site)
    await until(async () => (await admin.call('admin.overview', undefined)).titles.checked === 2, 'the titles to be looked at')
    const overview = await admin.call('admin.overview', undefined)
    expect(overview.sources).toMatchObject([
      { id: 'mangadex', name: 'MangaDex', adapter: 'built-in', state: 'active', isOut: false, titles: { known: 2, checked: 2 }, chapters: { listed: 10 }, problems: [] },
      { state: 'pending', adapter: null, url: 'http://127.0.0.1:9/comics', reason: expect.any(String) }
    ])
    expect(overview.sources[0]!.traffic.requests).toBeGreaterThan(2)
    expect(overview.sources[0]!.traffic.averageMs).not.toBeNull()
    expect(overview.sources[0]!.succeededAt).not.toBeNull()
    expect(overview.sources[1]!.problems.length).toBeGreaterThan(0)
    expect(overview.registry).toMatchObject({ hasWebhook: false, problems: [] })
    expect(overview.people).toMatchObject({ accounts: 2, guests: 0 })
    // Everyone may know where the titles come from, and whether that works.
    const { sources, titles } = await visitor.call('catalogue.overview', undefined)
    expect(titles).toBe(2)
    expect(sources.map(({ name, state }) => [name, state])).toEqual([['MangaDex', 'ready'], [expect.any(String), 'waiting']])
    // Titles are counted here, and there are more chapters than that.
    expect(sources[0]).toMatchObject({ titles: 2, readable: 2 })

    const people = await admin.call('admin.people', { text: 'mik', offset: 0 })
    expect(people).toMatchObject({ total: 1, items: [{ name: 'Mika', role: 'reader' }] })
    const me = (await admin.call('web.hello', undefined)).account!
    await expect(admin.call('admin.setRole', { id: me.id, role: 'reader' })).rejects.toThrow('Somebody has to')
    await admin.call('admin.deletePerson', { id: people.items[0]!.id })
    expect((await visitor.result('library.list', undefined)).status).toBe(401)
  })

  it('takes a title out when somebody asks for that, and can bring it back', async () => {
    const site = await startWebsite(await garden())
    const admin = await asAdmin(site)
    await admin.call('library.add', { id: GARDEN, status: 'reading' })
    const hidden = await admin.call('admin.hide', { id: GARDEN, reason: 'Asked for by its publisher' })
    expect(hidden).toMatchObject([{ sourceId: 'mangadex', key: uuid('Quiet Garden'), title: 'Quiet Garden', reason: 'Asked for by its publisher' }])
    expect((await admin.call('discover.search', query('quiet garden'))).total).toBe(0)
    await expect((await site.guest()).call('manga.get', { id: GARDEN })).rejects.toThrow('isn’t in the catalogue')
    expect(await admin.call('admin.show', { sourceId: 'mangadex', key: uuid('Quiet Garden') })).toEqual([])
  })

  it('says who has a title, and who has which chapter', async () => {
    const comics = await startComicSite({ comics: siteComics(8) })
    const harbour = mockManga('Harbour Lights', { author: 'Ada Lindqvist', artist: 'Ada Lindqvist', year: 2018, links: {} })
    const mangadex = await startMangaDex([harbour])
    const site = await startWebsite(mangadex, { sources: ['https://mangadex.org', `${comics.url}/comics`] })
    const browser = await site.guest()
    const id = `kuro:mangadex.${harbour.id}`
    await browser.call('manga.get', { id })
    const chapters = await browser.call('manga.chapters', { id })
    const offers = await browser.call('catalogue.offers', { id })
    expect(offers.sources.map(({ name, isOut }) => [name, isOut])).toEqual([['MangaDex', false], ['Lantern Comics', false]])
    const from = (number: string) => chapters.filter((chapter) => chapter.number === number).flatMap((chapter) => offers.chapters[chapter.id]!.map((place) => offers.sources[place]!.name))
    expect(from('3.5')).toEqual(['MangaDex'])
    expect(from('5.5')).toEqual(['Lantern Comics'])
    expect(from('2').toSorted()).toEqual(['Lantern Comics', 'MangaDex'])

    // While MangaDex is out, the card says so, and only for what nobody else has.
    for (let count = 0; count < 5; count++) site.engine.health.note('mangadex', false)
    site.engine.health.note('web-nothing', false)
    expect((await browser.call('catalogue.offers', { id })).sources.map(({ isOut }) => isOut)).toEqual([true, false])
    await browser.call('library.add', { id, status: 'reading' })
    expect(await browser.call('library.list', undefined)).toMatchObject([{ availability: expect.stringMatching(/available|partial/) }])
  })

  it('tells libraries when nobody can show a title at the moment', async () => {
    const site = await startWebsite(await garden())
    const browser = await site.guest()
    await browser.call('library.add', { id: GARDEN, status: 'reading' })
    expect(await browser.call('library.list', undefined)).toMatchObject([{ availability: 'available' }])
    for (let count = 0; count < 5; count++) site.engine.health.note('mangadex', false)
    expect(await browser.call('library.list', undefined)).toMatchObject([{ availability: 'down' }])
    expect((await browser.call('home.library', undefined)).recentlyAdded).toMatchObject([{ availability: 'down' }])
    expect(await browser.call('manga.get', { id: GARDEN })).toMatchObject({ availability: 'down' })
    expect((await browser.call('catalogue.overview', undefined)).sources).toMatchObject([{ state: 'down' }])
    site.engine.health.note('mangadex', true)
    expect(await browser.call('library.list', undefined)).toMatchObject([{ availability: 'available' }])
  })

  it('follows a change on GitHub the moment GitHub says so', async () => {
    const comics = await startComicSite({ comics: siteComics(6) })
    const mangadex = await garden()
    const [before, after] = ['a'.repeat(40), 'b'.repeat(40)]
    const lists: Record<string, unknown[]> = { main: ['https://mangadex.org'], [after]: ['https://mangadex.org', `${comics.url}/comics`] }
    const github = await startServer(({ path }) => {
      const [, , , branch] = path.split('/')
      return lists[branch!] ? { body: JSON.stringify({ version: 1, sources: lists[branch!] }), headers: { 'Content-Type': 'text/plain' } } : null
    })
    const site = await startWebsite(mangadex, { github: github.url, environment: { KURO_WEBHOOK_SECRET: 'a shared secret' } })
    expect(site.engine.store.sources()).toHaveLength(1)
    const say = (body: unknown, { secret = 'a shared secret', event = 'push' } = {}) => {
      const text = JSON.stringify(body)
      return fetch(`${site.url}/api/hooks/github`, { method: 'POST', body: text, headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(text).digest('hex')}` } })
    }
    const push = { ref: 'refs/heads/main', before, after, repository: { full_name: 'RH8000/kuro' } }
    expect((await say(push, { secret: 'a guess' })).status).toBe(401)
    expect((await say({ zen: 'Keep it logically awesome.' }, { event: 'ping' })).status).toBe(200)
    expect((await say({ ...push, ref: 'refs/heads/drafts' })).status).toBe(200)
    expect((await say({ ...push, repository: { full_name: 'somebody/else' } })).status).toBe(200)
    expect(site.engine.store.sources()).toHaveLength(1)
    expect((await say(push)).status).toBe(202)
    await until(() => site.engine.store.sources().length === 2, 'the list to be read')
    await site.settled()
    // What was only an address on GitHub a moment ago can be read now.
    const browser = await site.guest()
    const { items } = await browser.call('discover.search', query('Harbour Lights'))
    expect(items).toMatchObject([{ title: 'Harbour Lights', availability: 'available' }])
    const { payload } = await readSome(browser, items[0]!.id)
    expect((await browser.ask(payload.pages[0]!.url)).status).toBe(200)
  })
})
