import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { MediaEngine } from '@main/media/engine'
import { decodeEntryName, LIMITS } from '@main/media/readers'
import { onCleanup, tempDir } from '../helpers'
import { COMIC_INFO, pagesNamed, writeFolder, writePdf, writeRar, writeZip } from '../mock/files'

function engine(): { media: MediaEngine; folder: string; scratch: string } {
  const folder = tempDir()
  const scratch = join(folder, 'scratch')
  const media = new MediaEngine(scratch)
  onCleanup(() => media.dispose())
  return { media, folder, scratch }
}

/** The red channel identifies which mock page this is. */
async function pageNumber(bytes: Uint8Array): Promise<number> {
  const { data } = await sharp(bytes).resize(1, 1).raw().toBuffer({ resolveWithObject: true })
  return Math.round((data[0]! - 40) / 12)
}

describe('CBZ and ZIP', () => {
  it('orders pages naturally and ignores everything that is not a page', async () => {
    const { media, folder } = engine()
    const files = await pagesNamed(['page1.jpg', 'page2.jpg', 'page10.jpg'])
    const path = await writeZip(join(folder, 'comic.cbz'), {
      'page10.jpg': files['page10.jpg']!,
      'page2.jpg': files['page2.jpg']!,
      'page1.jpg': files['page1.jpg']!,
      '__MACOSX/._page1.jpg': 'junk',
      'Thumbs.db': 'junk',
      'notes.txt': 'hello',
      'ComicInfo.xml': COMIC_INFO
    })
    expect(await media.names(path, null)).toEqual(['page1.jpg', 'page2.jpg', 'page10.jpg'])
    const inspection = await media.inspect(path)
    expect(inspection.format).toBe('zip')
    expect(inspection.sections).toMatchObject([{ innerPath: '', pages: 3 }])
    expect(inspection.comicInfo).toMatchObject({
      series: 'Winter Letters',
      number: '7',
      volume: '2',
      writers: ['Mori Kana', 'Ito Jun'],
      genres: ['Romance', 'Drama'],
      year: 2022,
      direction: 'rtl'
    })
    const last = await media.page(path, null, 2)
    expect(await pageNumber(last.bytes)).toBe(2)
    expect(last).toMatchObject({ type: 'image/jpeg', width: 300, height: 450 })
    await expect(media.page(path, null, 3)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('numbers pages within one folder of the archive', async () => {
    const { media, folder } = engine()
    const path = await writeZip(join(folder, 'volume.zip'), await pagesNamed(['c1/1.jpg', 'c1/2.jpg', 'c2/1.jpg', 'c2/2.jpg']))
    expect((await media.inspect(path)).sections.map((section) => section.innerPath)).toEqual(['c1', 'c2'])
    expect(await pageNumber((await media.page(path, 'c2', 1)).bytes)).toBe(3)
  })

  it('refuses names that climb out of the archive', async () => {
    const { media, folder } = engine()
    // yazl will not write such a name, so a harmless one of the same length is patched afterwards.
    const path = await writeZip(join(folder, 'evil.cbz'), await pagesNamed(['aaaevil.jpg', 'good.jpg']))
    const { readFileSync } = await import('node:fs')
    const patched = Buffer.from(readFileSync(path).toString('latin1').replaceAll('aaaevil.jpg', '../evil.jpg'), 'latin1')
    writeFileSync(path, patched)
    expect(await media.names(path, null)).toEqual(['good.jpg'])
  })

  it('refuses archives that expand suspiciously far', async () => {
    const { media, folder } = engine()
    const bomb = Buffer.alloc(LIMITS.ratioFloor + 1024)
    const path = await writeZip(join(folder, 'bomb.cbz'), { 'boom.jpg': bomb }, true)
    await expect(media.inspect(path)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('suspiciously') })
  })

  it('explains damaged, foreign and missing files', async () => {
    const { media, folder } = engine()
    const cut = join(folder, 'cut.cbz')
    writeFileSync(cut, Buffer.from('PK\x03\x04 this is not a whole archive', 'latin1'))
    await expect(media.inspect(cut)).rejects.toMatchObject({ message: expect.stringContaining('damaged') })
    const seven = join(folder, 'comic.cb7')
    writeFileSync(seven, Buffer.from("7z\xbc\xaf'\x1c\x00\x04", 'latin1'))
    await expect(media.inspect(seven)).rejects.toMatchObject({ message: expect.stringContaining('7-Zip') })
    const text = join(folder, 'letter.cbz')
    writeFileSync(text, 'just some text')
    await expect(media.inspect(text)).rejects.toMatchObject({ code: 'invalid' })
    await expect(media.inspect(join(folder, 'gone.cbz'))).rejects.toMatchObject({ code: 'not-found' })
  })

  it('reads Japanese names from archives that never declared an encoding', () => {
    // 第1話.jpg in Shift-JIS
    const raw = Buffer.from([0x91, 0xe6, 0x31, 0x98, 0x62, 0x2e, 0x6a, 0x70, 0x67])
    expect(decodeEntryName(raw, 0, [])).toBe('第1話.jpg')
    expect(decodeEntryName(Buffer.from('第1話.jpg', 'utf8'), 0, [])).toBe('第1話.jpg')
    expect(decodeEntryName(Buffer.from('folder\\1.jpg'), 0, [])).toBe('folder/1.jpg')
  })
})

describe('CBR and RAR', () => {
  it('reads pages in any order', async () => {
    const { media, folder } = engine()
    const path = writeRar(join(folder, 'comic.cbr'), {
      ...(await pagesNamed(['01.jpg', '02.jpg', '10.jpg'])),
      'ComicInfo.xml': COMIC_INFO
    })
    const inspection = await media.inspect(path)
    expect(inspection.format).toBe('rar')
    expect(inspection.comicInfo?.series).toBe('Winter Letters')
    expect(await media.names(path, null)).toEqual(['01.jpg', '02.jpg', '10.jpg'])
    expect(await pageNumber((await media.page(path, null, 2)).bytes)).toBe(2)
    expect(await pageNumber((await media.page(path, null, 0)).bytes)).toBe(0)
  })

  it('walks through solid archives once and cleans up after itself', async () => {
    const { media, folder, scratch } = engine()
    const path = writeRar(join(folder, 'solid.cbr'), await pagesNamed(['1.jpg', '2.jpg', '3.jpg', '4.jpg']), { solid: true })
    expect(await pageNumber((await media.page(path, null, 3)).bytes)).toBe(3)
    expect(await pageNumber((await media.page(path, null, 1)).bytes)).toBe(1)
    const [unpacked] = readdirSync(scratch)
    // Unpacked pages are numbered: names from the archive are never used on disk.
    expect(readdirSync(join(scratch, unpacked!))).toEqual(['0.page', '1.page', '2.page', '3.page'])
    await media.release(path)
    expect(existsSync(join(scratch, unpacked!))).toBe(false)
  })

  it('opens a RAR that calls itself a CBZ', async () => {
    const { media, folder } = engine()
    const path = writeRar(join(folder, 'wrong-name.cbz'), await pagesNamed(['1.jpg']))
    expect((await media.inspect(path)).format).toBe('rar')
  })
})

describe('PDF', () => {
  it('draws pages at reading size', async () => {
    const { media, folder } = engine()
    const path = writePdf(join(folder, 'book.pdf'), 3)
    const inspection = await media.inspect(path)
    expect(inspection).toMatchObject({ format: 'pdf', documentInfo: { title: 'Drawn Pages', author: 'P. Author' } })
    expect(inspection.sections[0]!.pages).toBe(3)
    const page = await media.page(path, null, 1)
    expect(page).toMatchObject({ type: 'image/jpeg', width: 1600, height: 2400 })
    const { data } = await sharp(page.bytes).extract({ left: 800, top: 1200, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
    expect([...data]).toEqual([expect.closeTo(128, -1), expect.closeTo(102, -1), expect.closeTo(204, -1)])
  })

  it('draws several pages when asked for them at once', async () => {
    const { media, folder } = engine()
    const path = writePdf(join(folder, 'book.pdf'), 4)
    const pages = await Promise.all([0, 1, 2, 3].map((index) => media.page(path, null, index)))
    expect(pages.every((page) => page.width === 1600)).toBe(true)
  })

  it('says so when a PDF is broken', async () => {
    const { media, folder } = engine()
    const path = join(folder, 'broken.pdf')
    writeFileSync(path, '%PDF-1.7\nnothing useful here')
    await expect(media.inspect(path)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('PDF') })
  })
})

describe('folders', () => {
  it('reads images from a folder and its subfolders', async () => {
    const { media, folder } = engine()
    const path = writeFolder(join(folder, 'My Comic'), await pagesNamed(['2.jpg', '1.jpg', 'extra/1.jpg']))
    expect(await media.names(path, null)).toEqual(['1.jpg', '2.jpg', 'extra/1.jpg'])
    expect((await media.inspect(path)).format).toBe('folder')
  })
})

describe('keeping files open', () => {
  it('notices when a file is replaced', async () => {
    const { media, folder } = engine()
    const path = join(folder, 'comic.cbz')
    await writeZip(path, await pagesNamed(['1.jpg']))
    expect(await media.names(path, null)).toHaveLength(1)
    await writeZip(path, await pagesNamed(['1.jpg', '2.jpg']))
    expect(await media.names(path, null)).toHaveLength(2)
  })

  it('lets go of files so they can be moved', async () => {
    const { media, folder } = engine()
    const path = await writeZip(join(folder, 'comic.cbz'), await pagesNamed(['1.jpg']))
    await media.page(path, null, 0)
    await media.release(path)
    renameSync(path, join(folder, 'moved.cbz'))
    rmSync(join(folder, 'moved.cbz'))
  })

  it('gives identical files the same fingerprint and different ones another', async () => {
    const { media, folder } = engine()
    const files = await pagesNamed(['1.jpg', '2.jpg'])
    const one = await writeZip(join(folder, 'one.cbz'), files)
    const { copyFileSync } = await import('node:fs')
    copyFileSync(one, join(folder, 'two.cbz'))
    const other = await writeZip(join(folder, 'other.cbz'), await pagesNamed(['1.jpg']))
    const print = async (path: string) => (await media.inspect(path)).fingerprint
    expect(await print(one)).toBe(await print(join(folder, 'two.cbz')))
    expect(await print(one)).not.toBe(await print(other))
  })
})

describe('pictures', () => {
  it('shrinks covers and shapes profile pictures', async () => {
    const { media, folder } = engine()
    const picture = join(folder, 'me.png')
    await sharp({ create: { width: 900, height: 600, channels: 3, background: 'teal' } }).png().toFile(picture)
    expect(await media.prepare(picture, 'avatar')).toMatchObject({ type: 'image/webp', width: 512, height: 512 })
    const { bytes } = await media.prepare(picture, 'banner')
    expect(await media.resize(bytes, 256)).toMatchObject({ width: 256, height: 171 })
    // Never larger than the original.
    expect(await media.resize(bytes, 5000)).toMatchObject({ width: 900 })
  })

  it('refuses files that are not pictures', async () => {
    const { media, folder } = engine()
    const path = join(folder, 'fake.png')
    writeFileSync(path, 'MZ this is a program')
    await expect(media.prepare(path, 'cover')).rejects.toMatchObject({ code: 'invalid' })
  })
})
