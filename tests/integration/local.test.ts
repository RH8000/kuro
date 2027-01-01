/** Comics on this computer: recognising them, importing them, and keeping up with folders. */

import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LocalImportRequest } from '@shared/types'
import { exploreFolder } from '@main/services/local-scan'
import { tempDir } from '../helpers'
import { COMIC_INFO, pagesNamed, writeFolder, writePdf, writeRar, writeZip } from '../mock/files'
import { startKernel, until, type TestKernel } from '../mock/kernel'
import { mockPage } from '../mock/mangadex'

const pages = () => pagesNamed(['1.jpg', '2.jpg', '3.jpg'])
/** Different page counts, so no two files look like copies of each other. */
const book = async (path: string, count = 2) => writeZip(path, await pagesNamed(Array.from({ length: count }, (_, i) => `${i + 1}.jpg`)))

const request = (token: string, title: string, overrides: Partial<LocalImportRequest> = {}): LocalImportRequest => ({
  token,
  title,
  status: 'reading',
  collectionIds: [],
  mergeInto: null,
  copyFiles: false,
  ...overrides
})

const importAll = async (kernel: TestKernel, paths: string[], overrides: Partial<LocalImportRequest> = {}) => {
  const candidates = await kernel.local.scan(paths)
  return kernel.local.commit(candidates.map((candidate) => request(candidate.token, candidate.title, overrides)))
}

describe('recognising series', () => {
  it('groups files by the series in their names', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'comics')
    await book(join(folder, 'Blue Door v01 (2020) (Digital).cbz'), 2)
    await book(join(folder, 'Blue Door v02.cbz'), 3)
    await book(join(folder, 'Red Window - Chapter 12.5 - The Key.cbz'), 4)
    const [blue, red] = await kernel.local.scan([folder])
    expect(blue).toMatchObject({ title: 'Blue Door', warnings: [] })
    expect(blue!.chapters.map((chapter) => [chapter.volume, chapter.number, chapter.pageCount])).toEqual([
      ['1', null, 2],
      ['2', null, 3]
    ])
    expect(red!.chapters[0]).toMatchObject({ number: '12.5', title: 'The Key' })
  })

  it('understands the usual ways of arranging folders', async () => {
    const folder = tempDir()
    const image = (await pagesNamed(['x']))['x']!
    writeFolder(join(folder, 'Library'), {
      'Paper Moon/Chapter 1/01.jpg': image,
      'Paper Moon/Chapter 2/01.jpg': image,
      'Lone Volume/01.jpg': image,
      'Lone Volume/02.jpg': image,
      'Series Here/Chapter 10/a.jpg': image,
      'Deep/Shelf/Hidden Gem/Vol. 3/1.jpg': image,
      'Deep/Shelf/Hidden Gem/Vol. 4/1.jpg': image,
      'empty/readme.txt': 'nothing'
    })
    const groups = await exploreFolder(join(folder, 'Library'))
    expect(Object.fromEntries(groups.map((group) => [group.title, group.items.map((item) => item.name)]))).toEqual({
      'Paper Moon': ['Chapter 1', 'Chapter 2'],
      'Lone Volume': ['Lone Volume'],
      'Series Here': ['Chapter 10'],
      'Hidden Gem': ['Vol. 3', 'Vol. 4']
    })
  })

  it('splits an archive holding several chapters', async () => {
    const kernel = await startKernel(null)
    const path = await writeZip(
      join(kernel.folder, 'Winter Garden v03.cbz'),
      await pagesNamed(['c021/1.jpg', 'c021/2.jpg', 'c022/1.jpg', 'Omake/1.jpg'])
    )
    const [candidate] = await kernel.local.scan([path])
    expect(candidate!.chapters.map((chapter) => [chapter.volume, chapter.number, chapter.title, chapter.pageCount])).toEqual([
      ['3', '21', null, 2],
      ['3', '22', null, 1],
      ['3', null, 'Omake', 1]
    ])
  })

  it('trusts ComicInfo over file names', async () => {
    const kernel = await startKernel(null)
    const path = await writeZip(join(kernel.folder, 'scan_0007.cbz'), { ...(await pages()), 'ComicInfo.xml': COMIC_INFO })
    const [candidate] = await kernel.local.scan([path])
    expect(candidate).toMatchObject({
      title: 'Winter Letters',
      authors: ['Mori Kana', 'Ito Jun'],
      year: 2022,
      direction: 'rtl',
      language: 'en',
      chapters: [{ number: '7', volume: '2', title: 'First Snow' }]
    })
  })

  it('carries on past files it cannot open', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'comics')
    await book(join(folder, 'Story 01.cbz'))
    writeFileSync(join(folder, 'Story 02.cbz'), 'not an archive at all')
    const [story] = await kernel.local.scan([folder])
    expect(story!.chapters).toHaveLength(1)
    expect(story!.warnings[0]).toContain('Story 02.cbz')
    await expect(kernel.local.scan([join(kernel.folder, 'nowhere')])).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('importing and reading offline', () => {
  it('reads every kind of file with no network at all', async () => {
    const kernel = await startKernel(null)
    kernel.network.online = false
    const folder = kernel.folder
    const paths = [
      await writeZip(join(folder, 'in', 'Zip Tale 1.cbz'), await pages()),
      writeRar(join(folder, 'in', 'Rar Tale 1.cbr'), await pagesNamed(['1.jpg', '2.jpg'])),
      writePdf(join(folder, 'in', 'Pdf Tale 1.pdf'), 2),
      writeFolder(join(folder, 'in', 'Folder Tale'), await pages())
    ]
    const outcomes = await importAll(kernel, paths)
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true)
    expect(outcomes.map((outcome) => outcome.title).sort()).toEqual(['Folder Tale', 'Pdf Tale', 'Rar Tale', 'Zip Tale'])
    for (const outcome of outcomes) {
      const opened = await kernel.reader.open(outcome.chapterId!)
      expect(opened).toMatchObject({ origin: 'local', credit: null })
      for (const page of opened.pages) {
        expect((await kernel.reader.page(outcome.chapterId!, page.index)).contentType).toBe('image/jpeg')
      }
      const cover = await kernel.images.cover(outcome.mangaId!, 'medium')
      expect(cover.contentType).toBe('image/webp')
    }
    const mangaId = outcomes[0]!.mangaId!
    const chapterId = outcomes[0]!.chapterId!
    await kernel.reader.progress({ chapterId, page: 1, offset: 0, pageCount: 3, finished: false })
    expect((await kernel.db.manga.details(mangaId))!.continueChapterId).toBe(chapterId)
    // Pages drawn from a PDF are remembered; others are read straight from the file.
    expect(readdirSync(kernel.paths.cache).length).toBeGreaterThan(0)
  })

  it('notices what is drawn as one long strip, and keeps to what someone chose for it', async () => {
    const kernel = await startKernel(null)
    const slices = Object.fromEntries(await Promise.all([1100, 6400, 7200, 800].map(async (height, at) => [`${at + 1}.jpg`, await mockPage(at, 800, height)] as const)))
    const [strip, printed] = await importAll(kernel, [await writeZip(join(kernel.folder, 'in', 'Long Stairs 1.cbz'), slices), await writeZip(join(kernel.folder, 'in', 'Zip Tale 1.cbz'), await pages())])
    const isStrip = async (chapterId: string) => (await kernel.reader.open(chapterId)).manga.longStrip
    expect(await isStrip(strip!.chapterId!)).toBe(true)
    expect(await isStrip(printed!.chapterId!)).toBe(false)
    // That is still known the next time, even when its files are looked through again or it turned out to have short pages, too.
    await kernel.db.chapters.setPageSizes(strip!.chapterId!, [1, 2].map((index) => [index, 800, 1100]))
    await importAll(kernel, [await writeZip(join(kernel.folder, 'in', 'Long Stairs 2.cbz'), await pages())], { mergeInto: strip!.mangaId! })
    await kernel.db.manga.setReader(strip!.mangaId!, { mode: 'ltr' })
    expect((await kernel.reader.open(strip!.chapterId!)).manga).toMatchObject({ longStrip: true, readerSettings: { mode: 'ltr' } })
  })

  it('previews before anything is added', async () => {
    const kernel = await startKernel(null)
    const path = await writeZip(join(kernel.folder, 'Preview Me 1.cbz'), await pages())
    const [candidate] = await kernel.local.scan([path])
    expect(candidate!.cover).toContain(candidate!.token)
    expect((await kernel.local.preview(candidate!.token)).contentType).toBe('image/webp')
    expect(await kernel.db.manga.library()).toHaveLength(0)
    await expect(kernel.local.preview('made-up')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('skips what is already there and can add to an existing series', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'comics')
    await book(join(folder, 'Tale 01.cbz'), 2)
    const [first] = await importAll(kernel, [folder])
    await book(join(folder, 'Tale 02.cbz'), 3)
    const [candidate] = await kernel.local.scan([folder])
    expect(candidate!.duplicates).toMatchObject([{ id: first!.mangaId, kind: 'similar' }])
    expect(candidate!.warnings[0]).toContain('1 chapter already in your library')
    const [merged] = await kernel.local.commit([request(candidate!.token, 'Tale', { mergeInto: first!.mangaId, status: null })])
    expect(merged).toMatchObject({ ok: true, mangaId: first!.mangaId, message: '1 chapter added.' })
    expect((await kernel.db.manga.library())[0]).toMatchObject({ totalCount: 2, libraryStatus: 'reading' })
    const [repeat] = await importAll(kernel, [folder])
    expect(repeat).toMatchObject({ ok: false, message: expect.stringContaining('already in your library') })
  })

  it('copies files into its own folder when asked, and deletes only those copies', async () => {
    const kernel = await startKernel(null)
    const original = await book(join(kernel.folder, 'comics', 'Copied Tale 01.cbz'))
    const [outcome] = await importAll(kernel, [original], { copyFiles: true })
    const copy = join(kernel.paths.library, 'Copied Tale', 'Copied Tale 01.cbz')
    expect(existsSync(copy)).toBe(true)
    await kernel.reader.open(outcome!.chapterId!)
    await kernel.reader.page(outcome!.chapterId!, 0)
    await kernel.local.forget([outcome!.mangaId!], true)
    expect(existsSync(copy)).toBe(false)
    expect(existsSync(original)).toBe(true)

    const [linked] = await importAll(kernel, [original])
    await kernel.local.forget([linked!.mangaId!], true)
    expect(existsSync(original)).toBe(true)
  })

  it('preserves original files inside the managed folder and new files beside copied pages', async () => {
    const kernel = await startKernel(null)
    const original = await book(join(kernel.paths.library, 'Original.cbz'))
    const [linked] = await importAll(kernel, [original])
    await kernel.local.forget([linked!.mangaId!], true)
    expect(existsSync(original)).toBe(true)
    const dir = writeFolder(join(kernel.folder, 'Comics', 'A View'), await pages())
    const [added] = await importAll(kernel, [dir], { copyFiles: true })
    const [{ path } = { path: '' }] = await kernel.db.chapters.localFiles()
    expect(path).toContain(kernel.paths.library)
    writeFileSync(join(path, 'new.jpg'), 'unrelated')
    await kernel.local.forget([added!.mangaId!], true)
    expect(readdirSync(path)).toEqual(['new.jpg'])
    expect(readdirSync(dir)).toHaveLength(3)
  })

  it('can read each copied chapter folder after its parent library is disconnected', async () => {
    const kernel = await startKernel(null)
    const dir = writeFolder(join(kernel.folder, 'Shelf'), await pagesNamed([
      'Night Garden/Chapter 1/01.jpg', 'Night Garden/Chapter 1/02.jpg',
      'Night Garden/Chapter 2/01.jpg', 'Night Garden/Chapter 2/02.jpg', 'Night Garden/Chapter 2/03.jpg'
    ]))
    const [added] = await importAll(kernel, [dir], { copyFiles: true })
    expect(added).toMatchObject({ title: 'Night Garden', message: '2 chapters added.' })
    renameSync(dir, `${dir}-offline`)
    const files = await kernel.db.chapters.localFiles()
    expect(files).toHaveLength(2)
    for (const file of files) {
      expect(file.path).toContain(kernel.paths.library)
      const count = file.path.endsWith('Chapter 1') ? 2 : 3
      expect((await kernel.reader.open(file.id)).pages).toHaveLength(count)
      expect((await kernel.reader.page(file.id, count - 1)).bytes.length).toBeGreaterThan(0)
    }
  })

  it('gathers loose pictures into one chapter', async () => {
    const kernel = await startKernel(null)
    const folder = writeFolder(join(kernel.folder, 'Holiday Sketches'), await pages())
    const [outcome] = await importAll(kernel, [join(folder, '1.jpg'), join(folder, '3.jpg')])
    expect(outcome!.title).toBe('Holiday Sketches')
    expect((await kernel.reader.open(outcome!.chapterId!)).pages).toHaveLength(2)
  })
})

describe('watched folders', () => {
  it('adds, extends, relocates and marks missing as the folder changes', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'Manga')
    await book(join(folder, 'Night Bakery', 'Night Bakery c01.cbz'), 2)
    await kernel.local.addFolder(folder)
    await kernel.local.rescan()
    const [series] = await kernel.db.manga.library()
    expect(series).toMatchObject({ title: 'Night Bakery', totalCount: 1 })

    await book(join(folder, 'Night Bakery', 'Night Bakery c02.cbz'), 3)
    expect(await kernel.local.rescan()).toEqual({ added: 1, missing: 0 })
    expect(await kernel.db.manga.library()).toMatchObject([{ id: series!.id, totalCount: 2 }])
    expect((await kernel.db.system.notifications())[0]).toMatchObject({ kind: 'new_chapters', body: '1 new chapter found in your folder.' })

    // Renaming a file must not lose the place in it.
    const [first] = await kernel.db.chapters.list(series!.id)
    await kernel.reader.progress({ chapterId: first!.id, page: 1, offset: 0, pageCount: 2, finished: false })
    await kernel.media.release(join(folder, 'Night Bakery', 'Night Bakery c01.cbz'))
    renameSync(join(folder, 'Night Bakery', 'Night Bakery c01.cbz'), join(folder, 'Night Bakery', 'Night Bakery 001.cbz'))
    expect(await kernel.local.rescan()).toEqual({ added: 0, missing: 0 })
    const after = await kernel.db.chapters.list(series!.id)
    expect(after.map((chapter) => [chapter.id, chapter.page])).toContainEqual([first!.id, 1])
    expect(after).toHaveLength(2)

    const second = join(folder, 'Night Bakery', 'Night Bakery c02.cbz')
    copyFileSync(second, join(kernel.folder, 'aside.cbz'))
    rmSync(second)
    expect(await kernel.local.rescan()).toEqual({ added: 0, missing: 1 })
    expect((await kernel.db.manga.library())[0]!.totalCount).toBe(1)
    copyFileSync(join(kernel.folder, 'aside.cbz'), second)
    await kernel.local.rescan()
    expect((await kernel.db.manga.library())[0]!.totalCount).toBe(2)
  })

  it('notices new files by itself', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'Manga')
    mkdirSync(folder)
    await kernel.local.addFolder(folder)
    await kernel.local.rescan()
    await book(join(folder, 'Dropped In 01.cbz'))
    await until(async () => (await kernel.db.manga.library()).length === 1, 'the folder watcher', 15_000)
  })

  it('does not bring back a series that was removed by hand', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'Manga')
    await book(join(folder, 'Unwanted 01.cbz'))
    await kernel.local.addFolder(folder)
    await kernel.local.rescan()
    const [series] = await kernel.db.manga.library()
    await kernel.local.forget([series!.id], false)
    expect(await kernel.local.rescan()).toEqual({ added: 0, missing: 0 })
    // Importing it on purpose still works.
    const [outcome] = await importAll(kernel, [join(folder, 'Unwanted 01.cbz')])
    expect(outcome!.ok).toBe(true)
  })

  it('refuses folders that make no sense', async () => {
    const kernel = await startKernel(null)
    const folder = join(kernel.folder, 'Manga')
    mkdirSync(join(folder, 'inner'), { recursive: true })
    await kernel.local.addFolder(folder)
    await expect(kernel.local.addFolder(join(folder, 'inner'))).rejects.toMatchObject({ message: expect.stringContaining('already') })
    await expect(kernel.local.addFolder(join(kernel.folder, 'missing'))).rejects.toMatchObject({ code: 'invalid' })
    await expect(kernel.local.addFolder(kernel.folder)).rejects.toMatchObject({ message: expect.stringContaining('its own files') })
  })
})
