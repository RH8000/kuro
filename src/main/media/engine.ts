/** Everything that touches comic files or resizes pictures. Runs inside the media worker. */

import { createHash } from 'node:crypto'
import { open, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { AppError } from '@shared/errors'
import type { ArchiveFormat } from '@shared/types'
import { imageSize, sniffImage } from '../net/images'
import { parseComicInfo, type ComicInfo } from './comicinfo'
import { openMedia, type MediaReader } from './readers'

export interface MediaImage {
  bytes: Uint8Array<ArrayBuffer>
  type: string
  width: number | null
  height: number | null
}

/** A folder of pages inside an archive. Most comics have exactly one. */
export interface MediaSection {
  /** Folder name inside the archive; empty for the top level. */
  innerPath: string
  pages: number
  size: number
}

export interface MediaInspection {
  format: ArchiveFormat
  sections: MediaSection[]
  comicInfo: ComicInfo | null
  documentInfo: { title: string | null; author: string | null } | null
  fingerprint: string
  size: number
  modifiedAt: number
  warnings: string[]
}

export type PictureKind = 'avatar' | 'banner' | 'artwork' | 'cover'

const MAX_OPEN = 3
const IDLE_MS = 45_000

const folderOf = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf('/')))

interface OpenFile {
  stamp: string
  reader: Promise<MediaReader>
  usedAt: number
}

export class MediaEngine {
  private readonly files = new Map<string, OpenFile>()
  private readonly sweeper: NodeJS.Timeout

  constructor(private readonly scratch: string) {
    sharp.cache(false)
    sharp.concurrency(2)
    this.sweeper = setInterval(() => void this.closeIdle(), 15_000)
    this.sweeper.unref()
  }

  /** Removes unpacked pages left over from a session that ended abruptly. */
  async clean(): Promise<void> {
    await rm(this.scratch, { recursive: true, force: true }).catch(() => undefined)
  }

  async inspect(path: string): Promise<MediaInspection> {
    const reader = await this.open(path)
    const info = await stat(path)
    const sections = new Map<string, MediaSection>()
    for (const page of reader.pages) {
      const innerPath = folderOf(page.name)
      const section = sections.get(innerPath) ?? { innerPath, pages: 0, size: 0 }
      section.pages += 1
      section.size += page.size
      sections.set(innerPath, section)
    }
    const folderSize = reader.pages.reduce((sum, page) => sum + page.size, 0)
    return {
      format: reader.format,
      sections: [...sections.values()],
      comicInfo: reader.comicInfo ? parseComicInfo(reader.comicInfo) : null,
      documentInfo: reader.documentInfo,
      fingerprint: await fingerprint(path, reader),
      size: reader.format === 'folder' ? folderSize : info.size,
      modifiedAt: Math.round(info.mtimeMs),
      warnings: reader.warnings
    }
  }

  /** `innerPath` limits the page numbering to one folder of the archive; null means all of it. */
  async page(path: string, innerPath: string | null, index: number): Promise<MediaImage> {
    const reader = await this.open(path)
    const position = innerPath === null ? index : nthInFolder(reader, innerPath, index)
    return describe(await reader.read(position))
  }

  async names(path: string, innerPath: string | null): Promise<string[]> {
    const { pages } = await this.open(path)
    return pages.map((page) => page.name).filter((name) => innerPath === null || folderOf(name) === innerPath)
  }

  /** Re-encodes a picture at a smaller width. Pictures that are already smaller are left at their size. */
  async resize(bytes: Uint8Array, width: number, quality = 82): Promise<MediaImage> {
    try {
      const { data, info } = await sharp(bytes, { failOn: 'none' })
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality })
        .toBuffer({ resolveWithObject: true })
      return { bytes: toOwnBuffer(data), type: 'image/webp', width: info.width, height: info.height }
    } catch (error) {
      throw new AppError('invalid', 'That picture could not be read.', { cause: error })
    }
  }

  /** Puts pictures below each other, for websites that cut a page into several. */
  async join(pictures: Uint8Array[]): Promise<MediaImage> {
    try {
      const parts = await Promise.all(
        pictures.map(async (bytes) => {
          const { data, info } = await sharp(bytes, { failOn: 'none' }).rotate().png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true })
          return { input: data, width: info.width, height: info.height }
        })
      )
      const width = Math.max(...parts.map((part) => part.width))
      let height = 0
      const layers = parts.map((part) => {
        const layer = { input: part.input, left: Math.floor((width - part.width) / 2), top: height }
        height += part.height
        return layer
      })
      const sheet = sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite(layers)
      // A WebP picture can't be taller than this.
      const { data, info } = await (height > 16_000 ? sheet.jpeg({ quality: 92 }) : sheet.webp({ quality: 92 })).toBuffer({ resolveWithObject: true })
      return { bytes: toOwnBuffer(data), type: `image/${info.format}`, width: info.width, height: info.height }
    } catch (error) {
      throw new AppError('invalid', 'The pictures of that page could not be read.', { cause: error })
    }
  }

  /** Prepares a picture someone chose for their profile, a cover or the app background. */
  async prepare(path: string, kind: PictureKind): Promise<MediaImage> {
    const { size } = await stat(path)
    if (size > 80 * 1024 * 1024) throw new AppError('invalid', 'That picture is too large. Choose one under 80 MB.')
    const image = sharp(path, { failOn: 'none', animated: false }).rotate()
    const shaped =
      kind === 'avatar'
        ? image.resize(512, 512, { fit: 'cover', position: 'attention' })
        : image.resize({ width: { banner: 1920, artwork: 2560, cover: 1200 }[kind], withoutEnlargement: true })
    try {
      const { data, info } = await shaped.webp({ quality: 88 }).toBuffer({ resolveWithObject: true })
      return { bytes: toOwnBuffer(data), type: 'image/webp', width: info.width, height: info.height }
    } catch (error) {
      throw new AppError('invalid', 'That file is not a picture Kuro can read.', { cause: error })
    }
  }

  /** Lets go of a file so it can be moved or deleted. Everything is closed when no path is given. */
  async release(path: string | null): Promise<void> {
    for (const [key, file] of this.files) {
      if (path !== null && key !== path) continue
      this.files.delete(key)
      await close(file)
    }
  }

  async dispose(): Promise<void> {
    clearInterval(this.sweeper)
    await this.release(null)
    await this.clean()
  }

  private async open(path: string): Promise<MediaReader> {
    const info = await stat(path).catch(() => {
      throw new AppError('not-found', 'The file has been moved or deleted.')
    })
    const stamp = `${info.size}/${info.mtimeMs}`
    let file = this.files.get(path)
    if (file && file.stamp !== stamp) {
      this.files.delete(path)
      await close(file)
      file = undefined
    }
    if (!file) {
      const folder = join(this.scratch, createHash('sha1').update(`${path}/${stamp}`).digest('hex').slice(0, 20))
      file = { stamp, reader: openMedia(path, folder), usedAt: Date.now() }
      this.files.set(path, file)
      // A failed attempt must not be remembered.
      file.reader.catch(() => this.files.delete(path))
      await this.trim(path)
    }
    file.usedAt = Date.now()
    return file.reader
  }

  private async trim(keep: string): Promise<void> {
    const others = [...this.files].filter(([path]) => path !== keep).sort((a, b) => a[1].usedAt - b[1].usedAt)
    while (this.files.size > MAX_OPEN && others.length) {
      const [path, file] = others.shift()!
      this.files.delete(path)
      await close(file)
    }
  }

  private async closeIdle(): Promise<void> {
    for (const [path, file] of this.files) {
      if (Date.now() - file.usedAt < IDLE_MS) continue
      this.files.delete(path)
      await close(file)
    }
  }
}

async function close(file: OpenFile): Promise<void> {
  await file.reader.then((reader) => reader.close()).catch(() => undefined)
}

function nthInFolder(reader: MediaReader, innerPath: string, index: number): number {
  let seen = -1
  for (const [position, page] of reader.pages.entries()) {
    if (folderOf(page.name) === innerPath && ++seen === index) return position
  }
  throw new AppError('not-found', 'That page does not exist.')
}

function describe(raw: Uint8Array): MediaImage {
  const type = sniffImage(raw)
  if (!type) throw new AppError('invalid', 'That page is not an image Kuro can show.')
  const bytes = toOwnBuffer(raw)
  const size = imageSize(bytes)
  return { bytes, type, width: size?.width ?? null, height: size?.height ?? null }
}

/** Small Node buffers share memory with others; a private copy can be handed to another thread. */
function toOwnBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes as Uint8Array<ArrayBuffer>
  }
  return new Uint8Array(bytes)
}

/** Identifies a file by its size and both ends, which is quick even for large volumes. */
async function fingerprint(path: string, reader: MediaReader): Promise<string> {
  const hash = createHash('sha1')
  if (reader.format === 'folder') {
    for (const page of reader.pages) hash.update(`${page.name}/${page.size}\n`)
    return `f${hash.digest('hex')}`
  }
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const chunk = Math.min(size, 65_536)
    hash.update(String(size))
    for (const position of [0, size - chunk]) {
      const { buffer } = await handle.read(Buffer.alloc(chunk), 0, chunk, position)
      hash.update(buffer)
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}
