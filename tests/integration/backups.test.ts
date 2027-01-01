/** Backups, restoring them, and the readable exports. */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { SCHEMA_VERSION } from '@main/db/migrations'
import { applyPendingRestore, recoverFromBackup, setDatabaseAside, toCsv } from '@main/services/backups'
import { sourceChapter, sourceManga, tempDir } from '../helpers'
import { pagesNamed, writeZip } from '../mock/files'
import { startKernel, type TestKernel } from '../mock/kernel'

async function fill(kernel: TestKernel): Promise<string> {
  const id = await kernel.db.manga.upsert(sourceManga(), ['en'])
  await kernel.db.chapters.sync(id, 'mangadex', ['en'], ['1', '2', '3'].map((number) => sourceChapter(number)))
  await kernel.db.manga.add(id, 'reading')
  await kernel.db.manga.setRating(id, 8.5)
  await kernel.db.manga.setNotes(id, 'Lovely art.')
  await kernel.db.manga.updateCustomTags([id], ['comfort'], [])
  await kernel.db.manga.setReader(id, { mode: 'webtoon' })
  const collection = await kernel.db.collections.create('Best', 'The best ones', '#8B5CF6')
  await kernel.db.collections.setMembers(collection.id, [id], [])
  await kernel.reader.progress({ chapterId: 'mangadex:ch-1', page: 19, offset: 0, pageCount: 20, finished: true })
  await kernel.reader.progress({ chapterId: 'mangadex:ch-2', page: 6, offset: 0.25, pageCount: 20, finished: false })
  await kernel.db.activity.toggleBookmark('mangadex:ch-2', 4)
  return id
}

describe('backups', () => {
  it('preserves a catalogue password or key only on the same origin and account', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    const source = { name: 'Books', type: 'opds' as const, position: 5, enabled: true, preferred: false, languages: [] }
    const config = { url: 'https://one.test/books', username: 'reader' }
    for (const id of ['same', 'moved', 'renamed']) {
      await kernel.db.system.saveSource({ ...source, id, config })
      await kernel.credentials.set(`source:${id}`, 'local password')
      await kernel.credentials.set(`source-key:${id}`, 'local key')
    }
    const file = await kernel.backups.create()
    await kernel.db.system.saveSource({ ...source, id: 'moved', config: { ...config, url: 'https://two.test/books' } })
    await kernel.db.system.saveSource({ ...source, id: 'renamed', config: { ...config, username: 'other' } })
    await kernel.backups.stageRestore(file)
    await kernel.stop()
    await applyPendingRestore(kernel.paths)
    const restored = await startKernel(null, { folder })
    expect((await restored.db.system.credentialNames()).sort()).toEqual(['source-key:same', 'source:same'])
    expect(await restored.credentials.get('source-key:same')).toBe('local key')
  })

  it('skips a damaged database in a valid ZIP during recovery', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    const id = await fill(kernel)
    await kernel.backups.create()
    await kernel.stop()
    await setDatabaseAside(kernel.paths)
    await writeZip(join(kernel.paths.backups, 'kuro-20990101-120000.kurobackup'), {
      'manifest.json': JSON.stringify({ kind: 'kuro-backup', version: 1, schema: SCHEMA_VERSION, createdAt: 1 }),
      'kuro.db': 'invalid database'
    })
    expect(await recoverFromBackup(kernel.paths)).toBe(true)
    const restored = await startKernel(null, { folder })
    expect(await restored.db.manga.library()).toMatchObject([{ id }])
  })

  it('brings back everything, including pictures, and keeps the current sign-ins', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    const id = await fill(kernel)
    const picture = join(folder, 'me.png')
    await sharp({ create: { width: 64, height: 64, channels: 3, background: 'plum' } }).png().toFile(picture)
    const avatar = await kernel.images.importAsset(picture, 'avatar')
    await kernel.settings.update({ appearance: { theme: 'sakura' } })
    await kernel.db.system.write('session', { route: { page: 'reader', chapterId: 'mangadex:ch-2' } })
    await kernel.credentials.set('tracker:anilist', 'super-secret-token')
    const file = await kernel.backups.create()
    expect(await kernel.backups.list()).toMatchObject([{ file, automatic: false }])
    // A backup may be passed around, so it must not contain a sign-in, encrypted or not.
    const encrypted = Buffer.from(Buffer.from('super-secret-token').map((byte) => byte ^ 0x5a))
    expect(kernel.raw.system.credential('tracker:anilist')).not.toBeNull()

    await kernel.db.manga.remove([id])
    await kernel.db.activity.clearHistory()
    await kernel.settings.update({ appearance: { theme: 'oled' } })
    await kernel.images.deleteAsset(avatar)
    await kernel.credentials.set('tracker:anilist', 'newer-token')

    await kernel.backups.stageRestore(file)
    const staged = join(kernel.paths.data, 'restore-pending', 'kuro.db')
    expect(readFileSync(staged).includes(encrypted)).toBe(false)
    // Nothing has changed yet; a copy of the present state was set aside first.
    expect((await kernel.db.manga.library()).length).toBe(0)
    expect((await kernel.backups.list()).some((backup) => backup.name.startsWith('kuro-before-restore-'))).toBe(true)
    await kernel.stop()

    expect(await applyPendingRestore(kernel.paths)).toBe(true)
    expect(await applyPendingRestore(kernel.paths)).toBe(false)
    const restored = await startKernel(null, { folder })
    const [item] = await restored.db.manga.library()
    expect(item).toMatchObject({ id, readCount: 1, personalRating: 8.5, customTags: ['comfort'], continueLabel: 'Ch. 2' })
    expect((await restored.db.activity.history(0, 10, '')).total).toBe(2)
    expect(restored.settings.current.appearance.theme).toBe('sakura')
    expect(await restored.db.system.read('session')).toBeNull()
    expect((await restored.images.asset(avatar)).contentType).toBe('image/webp')
    expect(await restored.credentials.get('tracker:anilist')).toBe('newer-token')
  })

  it('leaves sign-ins out of the backup file', async () => {
    const kernel = await startKernel(null)
    await fill(kernel)
    await kernel.credentials.set('source:opds-1', 'hunter2')
    const copy = join(kernel.folder, 'copy.db')
    await kernel.db.maintenance.backup(copy)
    const { default: Database } = await import('better-sqlite3')
    const other = new Database(copy, { readonly: true })
    expect(other.prepare('SELECT COUNT(*) AS n FROM credentials').get()).toEqual({ n: 0 })
    expect(other.prepare('SELECT COUNT(*) AS n FROM manga').get()).toEqual({ n: 1 })
    other.close()
  })

  it('refuses anything that is not an intact backup and changes nothing', async () => {
    const kernel = await startKernel(null)
    await fill(kernel)
    const manifest = (schema: number) => JSON.stringify({ kind: 'kuro-backup', version: 1, schema, createdAt: 1 })
    const write = (name: string, files: Record<string, string | Uint8Array>) => writeZip(join(kernel.folder, name), files)
    const comic = await write('comic.kurobackup', await pagesNamed(['1.jpg']))
    const broken = await write('broken.kurobackup', { 'manifest.json': manifest(SCHEMA_VERSION), 'kuro.db': 'not a database' })
    const newer = await write('newer.kurobackup', { 'manifest.json': manifest(SCHEMA_VERSION + 5), 'kuro.db': 'x' })
    const text = join(kernel.folder, 'text.kurobackup')
    writeFileSync(text, 'hello')

    await expect(kernel.backups.stageRestore(comic)).rejects.toMatchObject({ message: 'That file is not a Kuro backup.' })
    await expect(kernel.backups.stageRestore(broken)).rejects.toMatchObject({ message: expect.stringContaining('damaged') })
    await expect(kernel.backups.stageRestore(newer)).rejects.toMatchObject({ message: expect.stringContaining('newer version') })
    await expect(kernel.backups.stageRestore(text)).rejects.toMatchObject({ code: 'invalid' })
    expect(existsSync(join(kernel.paths.data, 'restore-pending'))).toBe(false)
    expect(await applyPendingRestore(kernel.paths)).toBe(false)
    expect(await kernel.db.manga.library()).toHaveLength(1)
  })

  it('only deletes files that are backups', async () => {
    const kernel = await startKernel(null)
    await fill(kernel)
    const file = await kernel.backups.create()
    await kernel.backups.delete(kernel.paths.database)
    expect(existsSync(kernel.paths.database)).toBe(true)
    expect(await kernel.backups.delete(file)).toEqual([])
    expect(existsSync(file)).toBe(false)
  })
})

describe('exports', () => {
  it('moves a library to another computer and merges without losing progress', async () => {
    const first = await startKernel(null)
    const id = await fill(first)
    const file = join(first.folder, 'library.json')
    expect(await first.backups.exportLibrary(file)).toBe('1 series exported.')

    const second = await startKernel(null)
    expect(await second.backups.importLibrary(file)).toBe('1 series and 3 chapters merged into your library.')
    const details = (await second.db.manga.details(id))!
    expect(details).toMatchObject({
      personalRating: 8.5,
      notes: 'Lovely art.',
      readCount: 1,
      continueLabel: 'Ch. 2',
      readerSettings: { mode: 'webtoon' }
    })
    expect(await second.db.collections.list()).toMatchObject([{ name: 'Best', count: 1 }])
    expect(await second.db.activity.pageBookmarks('mangadex:ch-2')).toEqual([4])

    // Further progress here survives importing the older file again.
    await second.reader.progress({ chapterId: 'mangadex:ch-3', page: 19, offset: 0, pageCount: 20, finished: true })
    await second.backups.importLibrary(file)
    expect((await second.db.manga.details(id))!.readCount).toBe(2)
  })

  it('refuses files that only look like a library', async () => {
    const kernel = await startKernel(null)
    const file = join(kernel.folder, 'odd.json')
    for (const content of ['[]', '{"kind":"kuro-library","version":1}', 'not json', '{"kind":"kuro-library","version":1,"exportedAt":1,"manga":[{"id":5}],"collections":[]}']) {
      writeFileSync(file, content)
      await expect(kernel.backups.importLibrary(file)).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('writes history as a spreadsheet that cannot run anything', async () => {
    const kernel = await startKernel(null)
    await fill(kernel)
    const file = join(kernel.folder, 'history.csv')
    expect(await kernel.backups.exportHistory(file)).toBe('2 entries exported.')
    const lines = readFileSync(file, 'utf8').split('\r\n')
    expect(lines[0]).toBe('\uFEFF"manga","chapter","readAt","finished","page","url"')
    expect(lines).toHaveLength(4)
    expect(toCsv([{ title: '=HYPERLINK("http://x")', note: 'plain "quoted"' }])).toContain(`"'=HYPERLINK(""http://x"")","plain ""quoted"""`)
  })
})

describe('settings', () => {
  it('repairs damaged settings one value at a time', async () => {
    const folder = tempDir()
    const kernel = await startKernel(null, { folder })
    await kernel.db.system.write('settings', {
      appearance: { theme: 'midnight', fontSize: 900, accent: 'red' },
      reader: { mode: 'sideways', brightness: 80 },
      home: { sections: [{ id: 'statistics', visible: false }] },
      surprise: true
    })
    await kernel.stop()
    const { settings } = await startKernel(null, { folder })
    expect(settings.current.appearance).toMatchObject({ theme: 'midnight', fontSize: DEFAULT_SETTINGS.appearance.fontSize, accent: null })
    expect(settings.current.reader).toMatchObject({ mode: 'rtl', brightness: 80 })
    expect(settings.current.home.sections).toContainEqual({ id: 'statistics', visible: false })
    expect(settings.current.home.sections).toHaveLength(DEFAULT_SETTINGS.home.sections.length)
  })

  it('shares themes as files and protects the built-in ones', async () => {
    const { settings } = await startKernel(null)
    const { SettingsService } = await import('@main/services/settings')
    const mine = { ...settings.themes[0]!, id: 'custom-1', name: 'Mine' }
    await settings.saveTheme(mine)
    const imported = await settings.importTheme(SettingsService.themeFile(mine))
    expect(imported).toMatchObject({ name: 'Mine', builtIn: false })
    expect(settings.themes.filter((theme) => theme.name === 'Mine')).toHaveLength(2)
    await settings.update({ appearance: { theme: imported.id } })
    await settings.deleteTheme(imported.id)
    expect(settings.current.appearance.theme).toBe('kuro')
    await expect(settings.saveTheme({ ...mine, id: 'kuro' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(settings.importTheme('{"kind":"other"}')).rejects.toMatchObject({ code: 'invalid' })
  })
})
