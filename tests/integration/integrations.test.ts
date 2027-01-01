/** AniList, MyAnimeList and Discord against stand-ins that behave like the real services. */

import { createServer as createPipe, type Server, type Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import type { MangaDetails } from '@shared/types'
import { buildActivity, encodeFrame } from '@main/integrations/discord'
import { planChange } from '@main/integrations/sync'
import { onCleanup } from '../helpers'
import { startKernel, until, type TestKernel } from '../mock/kernel'
import { mockChapter, mockManga, startMangaDex, uuid, type MockManga } from '../mock/mangadex'
import { startServer } from '../mock/server'

const PORT = 43_900 + Math.floor(Math.random() * 900)

interface ListEntry {
  status: string
  progress: number
  score: number
}

async function startAniList(list: Map<number, ListEntry & { idMal: number; title: string; adult?: boolean }>) {
  const sent: Record<string, unknown>[] = []
  const server = await startServer(({ body, headers }) => {
    const { query, variables } = JSON.parse(body) as { query: string; variables: Record<string, unknown> }
    if (query.includes('Page(')) return { body: { data: { Page: { media: [] } } } }
    if (headers.authorization !== 'Bearer anilist-token') return { status: 401, body: { errors: [{ message: 'Invalid token', status: 401 }] } }
    if (query.includes('Viewer')) return { body: { data: { Viewer: { id: 7, name: 'mika', avatar: { medium: null } } } } }
    if (query.includes('MediaListCollection')) {
      const entries = [...list].map(([mediaId, entry]) => ({
        mediaId,
        status: entry.status,
        progress: entry.progress,
        score: entry.score,
        media: { idMal: entry.idMal, isAdult: entry.adult ?? false, title: { romaji: entry.title, english: null, native: null }, synonyms: [] }
      }))
      return { body: { data: { MediaListCollection: { lists: [{ isCustomList: false, entries }] } } } }
    }
    if (query.includes('SaveMediaListEntry')) {
      sent.push(variables)
      const id = variables.mediaId as number
      const before = list.get(id) ?? { status: 'CURRENT', progress: 0, score: 0, idMal: 0, title: '' }
      list.set(id, { ...before, status: (variables.status as string) ?? before.status, progress: (variables.progress as number) ?? before.progress })
      return { body: { data: { SaveMediaListEntry: { id: 1 } } } }
    }
    const entry = list.get(variables.mediaId as number)
    return entry
      ? { body: { data: { MediaList: { status: entry.status, progress: entry.progress, score: entry.score } } } }
      : { status: 404, body: { errors: [{ message: 'Not Found.', status: 404 }], data: { MediaList: null } } }
  })
  return { server, sent }
}

/** Does what a browser would do after the person presses "Authorize" on AniList. */
const approveAniList = (port: number) => async (address: string) => {
  const state = new URL(address).searchParams.get('state')!
  setTimeout(async () => {
    const landing = await fetch(`http://127.0.0.1:${port}/anilist`)
    expect(await landing.text()).toContain('location.hash')
    await fetch(`http://127.0.0.1:${port}/anilist/token`, {
      method: 'POST',
      body: new URLSearchParams({ access_token: 'anilist-token', token_type: 'Bearer', expires_in: '31536000', state })
    })
  }, 20)
}

const imported = async (kernel: TestKernel, name: string) => {
  await kernel.importing.resolve(`https://mangadex.org/title/${uuid(name)}`)
  const [outcome] = await kernel.importing.commit([
    { id: `mangadex:${uuid(name)}`, status: 'reading', collectionIds: [], favourite: false, languages: ['en'], currentChapter: null, edits: null }
  ])
  return outcome!
}

describe('AniList', () => {
  const connect = async (library: MockManga[], list: Parameters<typeof startAniList>[0], port = PORT) => {
    const mangadex = await startMangaDex(library)
    const { server, sent } = await startAniList(list)
    const kernel = await startKernel(mangadex, {
      openBrowser: approveAniList(port),
      endpoints: { anilist: { api: server.url, authorize: 'https://anilist.test/authorize', port } }
    })
    await kernel.settings.update({ integrations: { anilist: { ...kernel.settings.current.integrations.anilist, clientId: '12345' } } })
    return { kernel, sent, server, mangadex }
  }

  it('signs in through the browser and stores the token encrypted', async () => {
    const { kernel } = await connect([], new Map())
    await kernel.trackers.connect('anilist', null)
    const [anilist] = await kernel.trackers.status()
    expect(anilist).toMatchObject({ connected: true, username: 'mika', configured: true })
    const stored = Buffer.from(kernel.raw.system.credential('tracker:anilist')!)
    expect(stored.includes('anilist-token')).toBe(false)
    await kernel.trackers.disconnect('anilist')
    expect((await kernel.trackers.status())[0]!.connected).toBe(false)
  })

  it('will not accept a reply it did not ask for', async () => {
    const port = PORT + 1
    const mangadex = await startMangaDex([])
    let replied = 0
    const kernel = await startKernel(mangadex, {
      openBrowser: async () => {
        const reply = await fetch(`http://127.0.0.1:${port}/anilist/token`, {
          method: 'POST',
          body: new URLSearchParams({ access_token: 'planted', state: 'guess' })
        })
        replied = reply.status
        const foreign = await fetch(`http://127.0.0.1:${port}/anilist/token`, {
          method: 'POST',
          headers: { Origin: 'https://evil.test' },
          body: new URLSearchParams({ access_token: 'planted' })
        })
        expect(foreign.status).toBe(403)
      },
      endpoints: { anilist: { api: 'http://127.0.0.1:9', port } }
    })
    await expect(kernel.trackers.connect('anilist', null)).rejects.toMatchObject({ message: expect.stringContaining('client ID') })
    await kernel.settings.update({ integrations: { anilist: { ...kernel.settings.current.integrations.anilist, clientId: '1' } } })
    const attempt = kernel.trackers.connect('anilist', null)
    setTimeout(() => kernel.trackers.cancelConnect(), 400)
    await expect(attempt).rejects.toMatchObject({ code: 'cancelled' })
    expect(replied).toBe(400)
  })

  it('imports a list with statuses, ratings and progress', async () => {
    const port = PORT + 2
    const { kernel } = await connect(
      [mockManga('Listed', { links: { al: '501' } }), mockManga('By Name', { links: {} })],
      new Map([
        [501, { status: 'PAUSED', progress: 3, score: 7.5, idMal: 9, title: 'Listed' }],
        [502, { status: 'COMPLETED', progress: 4, score: 0, idMal: 10, title: 'By Name' }],
        [503, { status: 'CURRENT', progress: 1, score: 0, idMal: 11, title: 'Nowhere To Be Found' }],
        [504, { status: 'CURRENT', progress: 1, score: 0, idMal: 12, title: 'Listed', adult: true }]
      ]),
      port
    )
    await kernel.trackers.connect('anilist', null)
    const report = await kernel.trackers.importList('anilist')
    expect(report).toEqual({ total: 4, imported: 2, updated: 0, unmatched: ['Nowhere To Be Found', 'Listed'], failed: [] })
    const library = await kernel.db.manga.library()
    expect(library.find((item) => item.title === 'Listed')).toMatchObject({ libraryStatus: 'on_hold', personalRating: 7.5, readCount: 3, continueLabel: 'Ch. 3.5' })
    expect(library.find((item) => item.title === 'By Name')).toMatchObject({ libraryStatus: 'completed', readCount: 5 })
    expect((await kernel.trackers.importList('anilist')).updated).toBe(2)
  })

  it('sends progress forward, and never backwards', async () => {
    const port = PORT + 3
    const list = new Map([[601, { status: 'CURRENT', progress: 2, score: 0, idMal: 1, title: 'Synced' }]])
    const { kernel, sent } = await connect([mockManga('Synced', { links: { al: '601' } })], list, port)
    await kernel.trackers.connect('anilist', null)
    const { chapterId, mangaId } = await imported(kernel, 'Synced')
    await kernel.reader.progress({ chapterId: chapterId!, page: 3, offset: 0, pageCount: 4, finished: true })
    // One chapter read here, two there: nothing to say.
    expect(await kernel.trackers.syncAll('anilist')).toEqual({ synced: 0, failed: 0 })
    await kernel.db.chapters.setReadUpTo(mangaId!, `mangadex:${mockChapter('Synced', '3.5').id}`, false)
    await kernel.db.manga.setRating(mangaId!, 9)
    await kernel.settings.update({ privacy: { privateMode: true } })
    await expect(kernel.trackers.syncAll('anilist')).rejects.toMatchObject({ code: 'blocked' })
    expect(sent).toEqual([])
    await kernel.settings.update({ privacy: { privateMode: false } })
    expect(await kernel.trackers.syncAll('anilist')).toEqual({ synced: 1, failed: 0 })
    expect(sent).toEqual([{ mediaId: 601, progress: 3, scoreRaw: 90 }])
    expect(await kernel.trackers.syncAll('anilist')).toEqual({ synced: 0, failed: 0 })
  })

  it('decides carefully what to send', () => {
    const on = { syncProgress: true, syncRatings: true, syncStatus: true }
    const local = (status: MangaDetails['libraryStatus'], rating: number | null) => ({ libraryStatus: status, personalRating: rating })
    expect(planChange(local('reading', null), 5, { progress: 5, status: 'reading', score: null }, on)).toBeNull()
    expect(planChange(local('reading', null), 3, { progress: 5, status: 'reading', score: 8 }, on)).toBeNull()
    expect(planChange(local('completed', 9), 10, { progress: 5, status: 'reading', score: null }, on)).toEqual({ progress: 10, status: 'completed', score: 9 })
    expect(planChange(local(null, null), 2, { progress: 0, status: null, score: null }, on)).toEqual({ progress: 2, status: 'reading' })
    expect(planChange(local('dropped', 2), 9, { progress: 1, status: 'reading', score: null }, { syncProgress: false, syncRatings: false, syncStatus: false })).toBeNull()
  })
})

describe('MyAnimeList', () => {
  it('signs in, renews its token, and updates the list', async () => {
    const port = PORT + 4
    const mangadex = await startMangaDex([mockManga('On Mal', { links: { mal: '77' } })])
    const patches: string[] = []
    let verifier = ''
    let renewals = 0
    const mal = await startServer(({ path, method, body, headers }) => {
      if (path === '/token') {
        const form = new URLSearchParams(body)
        if (form.get('grant_type') === 'refresh_token') {
          renewals += 1
          return form.get('refresh_token') === 'refresh-1'
            ? { body: { access_token: 'second', refresh_token: 'refresh-2', expires_in: 3600 } }
            : { status: 401 }
        }
        // MyAnimeList compares the verifier with the challenge it was given.
        return form.get('code') === 'the-code' && form.get('code_verifier') === verifier
          ? { body: { access_token: 'first', refresh_token: 'refresh-1', expires_in: 30 } }
          : { status: 400 }
      }
      if (!/^Bearer (?:first|second)$/.test(headers.authorization ?? '')) return { status: 401 }
      if (path === '/users/@me') return { body: { name: 'mika_mal' } }
      if (path === '/users/@me/mangalist') {
        return { body: { data: [{ node: { id: 77, title: 'On Mal' }, list_status: { status: 'plan_to_read', score: 0, num_chapters_read: 0 } }], paging: { next: 'https://elsewhere.test/steal' } } }
      }
      if (path === '/manga/77/my_list_status' && method === 'PATCH') {
        patches.push(body)
        return { body: {} }
      }
      if (path === '/manga/77') return { body: { id: 77, my_list_status: { status: 'reading', score: 0, num_chapters_read: 0 } } }
      return null
    })
    const kernel = await startKernel(mangadex, {
      openBrowser: async (address) => {
        const { searchParams } = new URL(address)
        verifier = searchParams.get('code_challenge')!
        expect(searchParams.get('code_challenge_method')).toBe('plain')
        const reply = new URLSearchParams({ code: 'the-code', state: searchParams.get('state')! })
        setTimeout(() => void fetch(`http://127.0.0.1:${port}/myanimelist?${reply}`), 20)
      },
      endpoints: { myanimelist: { api: mal.url, auth: mal.url, port } }
    })
    await kernel.settings.update({ integrations: { myanimelist: { ...kernel.settings.current.integrations.myanimelist, clientId: 'abc123' } } })
    await kernel.trackers.connect('myanimelist', null)
    expect((await kernel.trackers.status())[1]).toMatchObject({ connected: true, username: 'mika_mal' })

    // The first token was already about to expire, so using the API renews it once.
    expect(await kernel.trackers.importList('myanimelist')).toMatchObject({ total: 1, imported: 1 })
    expect(renewals).toBe(1)
    const [item] = await kernel.db.manga.library()
    expect(item!.libraryStatus).toBe('plan_to_read')
    await kernel.reader.progress({ chapterId: item!.continueChapterId!, page: 3, offset: 0, pageCount: 4, finished: true })
    await kernel.trackers.syncAll('myanimelist')
    expect(patches.map((body) => Object.fromEntries(new URLSearchParams(body)))).toEqual([{ status: 'reading', num_chapters_read: '1' }])
  })
})

describe('Discord', () => {
  it('says what is being read, and nothing in private mode', () => {
    const reading = { title: 'Haimiya Is Scary Cute', chapter: 'Chapter 36', startedAt: 1000 }
    const all = { showTitle: true, showChapter: true, showElapsed: true }
    expect(buildActivity(reading, all, false)).toEqual({
      details: 'Reading Haimiya Is Scary Cute',
      state: 'Chapter 36',
      timestamps: { start: 1000 },
      assets: { large_image: 'kuro', large_text: 'Using Kuro' },
      instance: false
    })
    expect(buildActivity(reading, { showTitle: false, showChapter: false, showElapsed: false }, false)).toEqual({
      details: 'Reading manga',
      assets: { large_image: 'kuro', large_text: 'Using Kuro' },
      instance: false
    })
    expect(buildActivity(reading, all, true)).toBeNull()
    expect(buildActivity(null, all, false)).toBeNull()
  })

  it('talks to the Discord app over its local pipe', async () => {
    const pipe = `\\\\?\\pipe\\kuro-test-${process.pid}-${Date.now()}-`
    const received: { op: number; data: Record<string, any> }[] = []
    let socket: Socket | null = null
    const server: Server = createPipe((connection) => {
      socket = connection
      let buffered = Buffer.alloc(0)
      connection.on('data', (chunk) => {
        buffered = Buffer.concat([buffered, chunk as Buffer])
        while (buffered.length >= 8 && buffered.length >= 8 + buffered.readInt32LE(4)) {
          const length = buffered.readInt32LE(4)
          const frame = { op: buffered.readInt32LE(0), data: JSON.parse(buffered.subarray(8, 8 + length).toString()) as Record<string, any> }
          buffered = buffered.subarray(8 + length)
          received.push(frame)
          if (frame.op === 0) {
            const ready = encodeFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: { user: { username: 'mika', global_name: 'Mika' } } })
            // Split on purpose: pipes deliver whatever they like.
            connection.write(ready.subarray(0, 11))
            setTimeout(() => connection.write(ready.subarray(11)), 10)
          }
        }
      })
      connection.on('error', () => undefined)
    })
    // Slot 0 is taken by something else, as happens with several Discord versions installed.
    await new Promise<void>((resolve) => server.listen(`${pipe}1`, resolve))
    onCleanup(() => {
      socket?.destroy()
      server.close()
    })

    const mangadex = await startMangaDex([mockManga('Shown')])
    const kernel = await startKernel(mangadex, { endpoints: { discordPipe: pipe } })
    const { chapterId } = await imported(kernel, 'Shown')
    await kernel.reader.open(chapterId!)
    expect(received).toHaveLength(0) // Off until it is switched on.
    kernel.reader.close(chapterId)

    const { discord } = kernel.settings.current.integrations
    await kernel.settings.update({ integrations: { discord: { ...discord, enabled: true, clientId: '1234567890' } } })
    await until(() => kernel.discord.status().connected, 'Discord')
    expect(kernel.discord.status().user).toBe('Mika')
    expect(received[0]).toEqual({ op: 0, data: { v: 1, client_id: '1234567890' } })

    await kernel.reader.open(chapterId!)
    await until(() => Boolean(received.at(-1)!.data.args?.activity), 'the activity')
    expect(received.at(-1)!.data).toMatchObject({ cmd: 'SET_ACTIVITY', args: { activity: { details: 'Reading Shown', state: 'Chapter 1' } } })

    await kernel.settings.update({ privacy: { privateMode: true } })
    await until(() => received.at(-1)!.data.args.activity === null, 'the activity to clear')
  })

  it('explains itself when Discord is not running', async () => {
    const kernel = await startKernel(null)
    expect(await kernel.discord.test()).toMatchObject({ ok: false, message: expect.stringContaining('application ID') })
    const { discord } = kernel.settings.current.integrations
    await kernel.settings.update({ integrations: { discord: { ...discord, enabled: true, clientId: '123' } } })
    expect(await kernel.discord.test()).toEqual({ ok: false, message: 'Discord isn’t running on this computer.' })
  })
})
