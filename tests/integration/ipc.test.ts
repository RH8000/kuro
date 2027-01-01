/** The doorway between the interface and the services: who may use it, what it accepts, what it says. */

import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { assetUrl } from '@shared/ids'
import { IPC_CHANNELS } from '@shared/ipc'
import type { DiscoverQuery } from '@shared/types'
import { isTrusted } from '@main/ipc/router'
import { schemas } from '@main/ipc/schemas'
import { recoverFromBackup, setDatabaseAside } from '@main/services/backups'
import { sourceChapter, sourceManga, tempDir } from '../helpers'
import { connect, fakeShell, ORIGIN, page } from '../mock/doorway'
import { startKernel } from '../mock/kernel'
import { mockChapter, mockManga, mockPage, startMangaDex, uuid } from '../mock/mangadex'

describe('the doorway', () => {
  it('only serves the app’s own top-level page', () => {
    const from = (url: string, parent: unknown = null) => ({ senderFrame: { url, parent } }) as never
    expect(isTrusted(from(`${ORIGIN}/`), [ORIGIN])).toBe(true)
    expect(isTrusted(from(`${ORIGIN}/`, {}), [ORIGIN])).toBe(false)
    expect(isTrusted(from('https://kuro/'), [ORIGIN])).toBe(false)
    expect(isTrusted(from('kuro-app://kuro.evil.test/'), [ORIGIN])).toBe(false)
    expect(isTrusted({ senderFrame: null } as never, [ORIGIN])).toBe(false)
  })

  it('has a rule for every request, and refuses the rest', async () => {
    expect(Object.keys(schemas).sort()).toEqual([...IPC_CHANNELS].sort())
    const { route } = connect(await startKernel(null))
    for (const channel of ['nope', 'constructor', '__proto__', 5, null]) {
      expect(await route(page, channel, undefined)).toMatchObject({ ok: false })
    }
    expect(await route({ senderFrame: null } as never, 'library.list', undefined)).toMatchObject({ ok: false })
  })

  it('checks what it is given before acting on it', async () => {
    const { route } = connect(await startKernel(null))
    const bad: [string, unknown][] = [
      ['library.setStatus', { ids: ['mangadex:a'], status: 'burned' }],
      ['manga.setRating', { id: 'mangadex:a', rating: 11 }],
      ['discover.search', { text: 'x' }],
      ['reader.progress', { chapterId: 'a', page: -1, offset: 0, pageCount: 1, finished: false }],
      ['collections.create', { name: '', description: '', color: '#000000' }],
      ['window.setTitleBar', { color: 'red', symbolColor: '#fff' }],
      ['site.place', { insets: { top: -40, right: 0, bottom: 0, left: 0 } }],
      ['site.keyboard', { to: 'everyone' }],
      ['discover.hidden', { text: 'x', publisher: 'viz' }],
      ['library.list', 'surprise']
    ]
    for (const [channel, input] of bad) {
      expect(await route(page, channel, input), channel).toEqual({
        ok: false,
        error: { code: 'invalid', message: 'Some of that information is not valid.' }
      })
    }
  })

  it('passes on the reason something failed', async () => {
    const mangadex = await startMangaDex([])
    const { call } = connect(await startKernel(mangadex))
    expect(await call('manga.get', { id: `mangadex:${uuid('Missing')}` })).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })

  it('opens web pages only', async () => {
    const { value, shell } = connect(await startKernel(null))
    for (const url of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:', 'nonsense']) {
      expect(await value('app.openExternal', { url })).toMatchObject({ ok: false })
    }
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(await value('app.openExternal', { url: 'https://mangadex.org/title/x' })).toEqual({ ok: true, message: null })
    expect(shell.openExternal).toHaveBeenCalledWith('https://mangadex.org/title/x')
  })
})

describe('the websites of publishers', () => {
  it('get the keys that belong to Kuro, and nothing else', async () => {
    const kernel = await startKernel(null)
    const { value, shell } = connect(kernel)
    await value('settings.update', { shortcuts: { nextChapter: ['Ctrl+Alt+N'] } })
    await value('site.open', { url: 'https://mangaplus.shueisha.co.jp/viewer/1000486' })
    const [address, keys] = vi.mocked(shell.site.open).mock.calls[0]!
    expect(address).toBe('https://mangaplus.shueisha.co.jp/viewer/1000486')
    expect(keys).toEqual(expect.arrayContaining(['Ctrl+Alt+N', ...kernel.settings.current.shortcuts.exit]))
    await value('site.place', { insets: { top: 56, right: 0, bottom: 0, left: 0 } })
    await value('site.place', { insets: null })
    expect(vi.mocked(shell.site.place).mock.calls).toEqual([[{ top: 56, right: 0, bottom: 0, left: 0 }], [null]])
    await value('site.clear', undefined)
    expect(shell.site.clear).toHaveBeenCalledOnce()
  })

  it('are only counted where a source can tell what is hidden', async () => {
    const mangadex = await startMangaDex([mockManga('Mild'), mockManga('Bold', { rating: 'suggestive' })])
    const { value } = connect(await startKernel(mangadex))
    const query: DiscoverQuery = {
      text: 'bold', includedTags: [], excludedTags: [], tagMode: 'AND', status: [], demographics: [], year: null, originalLanguages: [], onlyReadable: false, sort: 'relevance', offset: 0, limit: 20
    }
    expect(await value('discover.hidden', query)).toEqual({ count: 1, titles: ['Bold'] })
    expect(await value('discover.hidden', { ...query, sourceId: 'gaia' })).toBeNull()
  })
})

describe('everyday requests', () => {
  it('starts with everything the interface needs', async () => {
    const { value, shell } = connect(await startKernel(null))
    await value('app.saveSession', { route: { page: 'library' } })
    expect(shell.sessionSaved).not.toHaveBeenCalled()
    await value('app.saveSession', { route: { page: 'library' }, closing: true })
    expect(shell.sessionSaved).toHaveBeenCalledOnce()
    const start = await value('app.bootstrap', undefined)
    expect(start).toMatchObject({ version: '1.0.0', session: { route: { page: 'library' } }, profile: { username: '' }, unreadNotifications: 0 })
    expect(start.themes).toHaveLength(7)
    expect(start.sources.map((source) => source.id)).toEqual(['mangadex', 'peppercarrot', 'gaia', 'ndl', 'local'])
  })

  it('has nobody’s name in it until a profile is made, and remembers that one', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    const { call, value } = connect(kernel)
    for (const username of ['', '   ', 'x'.repeat(41)]) {
      expect(await call('profile.update', { username })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
    expect(kernel.settings.profile.username).toBe('')
    const opened = Date.now()
    const made = await value('profile.update', { username: '  Mika ', favouriteGenres: ['Fantasy'] })
    expect(made).toMatchObject({ username: 'Mika', favouriteGenres: ['Fantasy'] })
    expect(made.createdAt).toBeGreaterThanOrEqual(opened)
    expect(await value('profile.update', { bio: 'Reads at night.' })).toEqual({ ...made, bio: 'Reads at night.' })
    await kernel.stop()
    const again = await startKernel(null, { folder })
    expect(again.settings.profile).toEqual({ ...made, bio: 'Reads at night.' })
  })

  it('keeps the picture that was chosen in the end, and none that were only tried on', async () => {
    const kernel = await startKernel(null)
    const { value } = connect(kernel)
    const image = { bytes: new Uint8Array(await mockPage(0)), contentType: 'image/jpeg' as const }
    const [banner, first, second, third] = [
      await kernel.images.saveAsset('banner', image),
      await kernel.images.saveAsset('avatar', image),
      await kernel.images.saveAsset('avatar', image),
      await kernel.images.saveAsset('avatar', image)
    ]
    const stored = () => readdirSync(kernel.paths.assets).toSorted()
    await value('profile.update', { username: 'Mika', banner: assetUrl(banner!), avatar: assetUrl(second!) })
    expect(stored()).toEqual([banner, second].toSorted())
    expect([first, third].some((name) => stored().includes(name!))).toBe(false)
    await value('profile.update', { avatar: null })
    expect(stored()).toEqual([banner])
  })

  it('adds a series found in search without visiting it first', async () => {
    const mangadex = await startMangaDex([mockManga('Straight In')])
    const kernel = await startKernel(mangadex)
    const { value } = connect(kernel)
    const id = `mangadex:${uuid('Straight In')}`
    const collection = await value('collections.create', { name: 'New', description: '', color: '#8B5CF6' })
    await value('library.setFavourite', { ids: [id], favourite: true })
    await value('collections.setMembers', { id: collection.id, add: [id], remove: [] })
    await value('library.setTags', { ids: [id], add: ['cosy', 'cosy'], remove: [] })
    expect((await value('library.list', undefined))[0]).toMatchObject({
      id,
      favourite: true,
      customTags: ['cosy'],
      collectionIds: [collection.id]
    })
    expect(await value('manga.setCurrentChapter', { id, number: '3' })).toBe(2)
    expect((await value('manga.get', { id })).continueLabel).toBe('Ch. 3')
    expect(await value('chapters.setReadUpTo', { mangaId: id, chapterId: `mangadex:${mockChapter('Straight In', '3.5').id}` })).toBe(2)
    await value('library.remove', { ids: [id], deleteDownloads: true })
    expect(await value('library.list', undefined)).toEqual([])
  })

  it('changes series details and puts them back', async () => {
    const kernel = await startKernel(null)
    const { value } = connect(kernel)
    const id = await kernel.db.manga.upsert(sourceManga(), ['en'])
    await kernel.db.chapters.sync(id, 'mangadex', ['en'], ['1', '2'].map((number) => sourceChapter(number)))
    await kernel.db.manga.add(id, 'reading')
    const original = (await kernel.db.manga.details(id))!.title
    await value('manga.edit', { id, edit: { title: 'My name for it', tags: ['Quiet'] } })
    expect(await kernel.db.manga.details(id)).toMatchObject({ title: 'My name for it', tags: ['Quiet'], hasMetadataEdits: true })
    await value('manga.edit', { id, edit: null })
    expect(await kernel.db.manga.details(id)).toMatchObject({ title: original, hasMetadataEdits: false })
    expect(await value('bookmarks.toggle', { chapterId: 'mangadex:ch-1', page: 3 })).toEqual([3])
    const [bookmark] = await value('bookmarks.list', { mangaId: null })
    await value('bookmarks.setNote', { id: bookmark!.id, note: 'That panel!' })
    expect((await value('bookmarks.list', { mangaId: id }))[0]).toMatchObject({ page: 3, note: 'That panel!' })
  })

  it('exports to a chosen file and treats closing the dialog as nothing happening', async () => {
    const kernel = await startKernel(null)
    const file = join(kernel.folder, 'settings.json')
    let chosen: string | null = null
    const { value } = connect(kernel, fakeShell({ saveFile: async () => chosen, pickFiles: async () => (chosen ? [chosen] : []) }))
    expect(await value('settings.export', undefined)).toEqual({ ok: true, message: null })
    chosen = file
    await value('settings.update', { appearance: { theme: 'crimson' } })
    expect(await value('settings.export', undefined)).toEqual({ ok: true, message: 'Settings exported.' })
    expect(await value('settings.reset', { section: null })).toMatchObject({ appearance: { theme: 'kuro' } })
    expect(await value('settings.import', undefined)).toMatchObject({ ok: true })
    expect(kernel.settings.current.appearance.theme).toBe('crimson')
    expect(await value('import.library', undefined)).toMatchObject({ ok: false, message: expect.stringContaining('not a Kuro library') })
  })

  it('restarts after a backup has been checked', async () => {
    const kernel = await startKernel(null)
    const { value, shell } = connect(kernel)
    expect(await value('backup.create', { chooseLocation: false })).toEqual({ ok: true, message: 'Backup created.' })
    const [backup] = await value('backup.list', undefined)
    expect(await value('backup.restore', { file: backup!.file })).toMatchObject({ ok: true })
    await expect.poll(() => shell.relaunch, { timeout: 3000 }).toHaveBeenCalledOnce()
  })
})

describe('a damaged library', () => {
  it('goes back to the newest intact backup and keeps the damaged file', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    const id = await kernel.db.manga.upsert(sourceManga(), ['en'])
    await kernel.db.manga.add(id, 'reading')
    await kernel.backups.create()
    const { paths } = kernel
    await kernel.stop()
    writeFileSync(join(paths.backups, 'kuro-20990101-000000.kurobackup'), 'also damaged')
    writeFileSync(paths.database, 'garbage'.repeat(4000))

    await setDatabaseAside(paths)
    expect(existsSync(paths.database)).toBe(false)
    expect(await recoverFromBackup(paths)).toBe(true)
    expect(readdirSync(paths.data).some((name) => name.startsWith('kuro-damaged-'))).toBe(true)
    const again = await startKernel(null, { folder })
    expect(await again.db.manga.library()).toMatchObject([{ id }])
  })

  it('says so when there is nothing to go back to', async () => {
    const kernel = await startKernel(null)
    expect(await recoverFromBackup(kernel.paths)).toBe(false)
  })
})
