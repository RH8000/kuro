/**
 * Opens comic files and hands out their pages. Archives are treated as untrusted: names inside
 * them are only ever used for sorting and display, never as a place to write to, and sizes are
 * checked before anything is unpacked.
 */

import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFiumLibrary, type PDFiumDocument } from '@hyzyla/pdfium'
import { createExtractorFromData, UnrarError, type FileHeader } from 'node-unrar-js'
import sharp from 'sharp'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { AppError } from '@shared/errors'
import { isImagePath, isJunkPath, naturalCompare } from '@shared/filenames'
import type { ArchiveFormat } from '@shared/types'

export interface MediaPage {
  name: string
  size: number
}

export interface MediaReader {
  readonly format: ArchiveFormat
  /** Pages in reading order. */
  readonly pages: MediaPage[]
  readonly comicInfo: string | null
  readonly documentInfo: { title: string | null; author: string | null } | null
  readonly warnings: string[]
  read(index: number): Promise<Uint8Array>
  close(): Promise<void>
}

const MB = 1024 * 1024
export const LIMITS = {
  entries: 20_000,
  pageBytes: 150 * MB,
  totalBytes: 12 * 1024 * MB,
  /** Comic pages are already compressed, so a huge ratio means a decompression bomb. */
  ratio: 200,
  ratioFloor: 20 * MB,
  comicInfoBytes: 1 * MB,
  rarBytes: 1500 * MB,
  pdfBytes: 1200 * MB
}

const invalid = (message: string, cause?: unknown) => new AppError('invalid', message, { cause })
const pageMissing = () => new AppError('not-found', 'That page does not exist.')
const isComicInfo = (name: string) => /(?:^|\/)comicinfo\.xml$/i.test(name)

export async function detectFormat(path: string): Promise<ArchiveFormat> {
  const info = await stat(path).catch(() => {
    throw new AppError('not-found', 'The file has been moved or deleted.')
  })
  if (info.isDirectory()) return 'folder'
  const handle = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, 0)
    const head = buffer.subarray(0, bytesRead).toString('latin1')
    // Extensions are often wrong (a .cbz that is really a RAR), so the contents decide.
    if (head.startsWith('PK\x03\x04') || head.startsWith('PK\x05\x06')) return 'zip'
    if (head.startsWith('Rar!\x1a\x07')) return 'rar'
    if (head.includes('%PDF-')) return 'pdf'
    if (head.startsWith("7z\xbc\xaf'\x1c")) {
      throw invalid('7-Zip archives are not supported. Repack the file as CBZ to read it in Kuro.')
    }
  } finally {
    await handle.close()
  }
  throw invalid('This is not a comic archive or PDF that Kuro can read.')
}

export async function openMedia(path: string, scratch: string): Promise<MediaReader> {
  const format = await detectFormat(path)
  switch (format) {
    case 'folder':
      return openFolder(path)
    case 'zip':
      return openZip(path)
    case 'rar':
      return openRar(path, scratch)
    case 'pdf':
      return openPdf(path)
  }
}

function checkSizes(entries: { size: number; packed: number }[]): void {
  if (entries.length > LIMITS.entries) throw invalid('This archive holds far too many files to be a comic.')
  let total = 0
  for (const { size, packed } of entries) {
    total += size
    if (size > LIMITS.pageBytes) throw invalid('This archive contains a page that is too large to open safely.')
    if (size > LIMITS.ratioFloor && size / Math.max(1, packed) > LIMITS.ratio) {
      throw invalid('This archive expands suspiciously far, so Kuro refused to open it.')
    }
  }
  if (total > LIMITS.totalBytes) throw invalid('This archive is too large to open safely.')
}

const sortPages = <T extends { name: string }>(pages: T[]): T[] => pages.sort((a, b) => naturalCompare(a.name, b.name))

// ─── Folders ────────────────────────────────────────────────────────────────

async function openFolder(path: string): Promise<MediaReader> {
  const pages: MediaPage[] = []
  let comicInfo: string | null = null
  const visit = async (directory: string, prefix: string, depth: number): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix + entry.name
      if (isJunkPath(name)) continue
      if (entry.isDirectory()) {
        if (depth < 5) await visit(join(directory, entry.name), `${name}/`, depth + 1)
      } else if (entry.isFile() && isImagePath(entry.name)) {
        if (pages.length >= LIMITS.entries) throw invalid('This folder holds far too many images to be one series.')
        pages.push({ name, size: (await stat(join(directory, entry.name))).size })
      } else if (comicInfo === null && isComicInfo(entry.name)) {
        comicInfo = await readFile(join(directory, entry.name), 'utf8')
      }
    }
  }
  await visit(path, '', 0)
  sortPages(pages)
  return {
    format: 'folder',
    pages,
    comicInfo,
    documentInfo: null,
    warnings: [],
    async read(index) {
      const page = pages[index]
      if (!page) throw pageMissing()
      if (page.size > LIMITS.pageBytes) throw invalid('That page is too large to open.')
      return readFile(join(path, ...page.name.split('/')))
    },
    async close() {}
  }
}

// ─── ZIP and CBZ ────────────────────────────────────────────────────────────

/** Old archives don't say which encoding their names use; Japanese ones are usually Shift-JIS. */
export function decodeEntryName(raw: Buffer, flags: number, extraFields: Entry['extraFields']): string {
  if ((flags & 0x800) === 0 && raw.some((byte) => byte > 127) && !extraFields.some((field) => field.id === 0x7075)) {
    for (const encoding of ['utf-8', 'shift_jis']) {
      try {
        return new TextDecoder(encoding, { fatal: true }).decode(raw).replaceAll('\\', '/')
      } catch {
        // Not this one.
      }
    }
  }
  return yauzl.getFileNameLowLevel(flags, raw, extraFields, false)
}

async function openZip(path: string): Promise<MediaReader> {
  let zip: ZipFile
  try {
    zip = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true })
  } catch (error) {
    throw invalid('This archive is damaged or incomplete.', error)
  }
  // Without a listener, a late failure to close the file would bring the worker down.
  zip.on('error', () => undefined)

  const pages: (MediaPage & { entry: Entry })[] = []
  const warnings: string[] = []
  let info: Entry | null = null
  let locked = 0
  try {
    for await (const entry of zip.eachEntry()) {
      if (pages.length > LIMITS.entries) break
      const name = decodeEntryName(entry.fileNameRaw, entry.generalPurposeBitFlag, entry.extraFields)
      if (name.endsWith('/') || isJunkPath(name) || yauzl.validateFileName(name) !== null) continue
      if (isComicInfo(name)) info ??= entry
      if (!isImagePath(name)) continue
      if (entry.isEncrypted()) locked += 1
      else pages.push({ name, size: entry.uncompressedSize, entry })
    }
    if (locked > 0 && pages.length === 0) throw invalid('This archive is protected with a password.')
    if (locked > 0) warnings.push(`${locked} password-protected pages were skipped.`)
    checkSizes(pages.map(({ entry }) => ({ size: entry.uncompressedSize, packed: entry.compressedSize })))
  } catch (error) {
    zip.close()
    throw error instanceof AppError ? error : invalid('This archive is damaged or incomplete.', error)
  }
  sortPages(pages)

  const extract = async (entry: Entry, limit: number): Promise<Uint8Array> => {
    const stream = await zip.openReadStreamPromise(entry)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > limit) throw invalid('That page is larger than the archive claims.')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }

  const comicInfo =
    info && info.uncompressedSize <= LIMITS.comicInfoBytes
      ? await extract(info, LIMITS.comicInfoBytes).then((bytes) => Buffer.from(bytes).toString('utf8'), () => null)
      : null

  return {
    format: 'zip',
    pages: pages.map(({ name, size }) => ({ name, size })),
    comicInfo,
    documentInfo: null,
    warnings,
    async read(index) {
      const page = pages[index]
      if (!page) throw pageMissing()
      try {
        return await extract(page.entry, LIMITS.pageBytes)
      } catch (error) {
        throw error instanceof AppError ? error : invalid('That page is damaged and could not be unpacked.', error)
      }
    },
    async close() {
      zip.close()
    }
  }
}

// ─── RAR and CBR ────────────────────────────────────────────────────────────

function rarError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof UnrarError) {
    if (error.reason === 'ERAR_MISSING_PASSWORD' || error.reason === 'ERAR_BAD_PASSWORD') {
      return invalid('This archive is protected with a password.', error)
    }
    if (error.reason === 'ERAR_NO_MEMORY') return invalid('There was not enough memory to unpack this archive.', error)
  }
  return invalid('This archive is damaged or incomplete.', error)
}

async function openRar(path: string, scratch: string): Promise<MediaReader> {
  const { size } = await stat(path)
  if (size > LIMITS.rarBytes) {
    throw invalid('RAR files over 1.5 GB cannot be opened. Repack the file as CBZ to read it in Kuro.')
  }
  const file = await readFile(path)
  const whole = file.byteOffset === 0 && file.byteLength === file.buffer.byteLength
  const data = (whole ? file.buffer : file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)) as ArrayBuffer

  const headers: FileHeader[] = []
  let solid = false
  try {
    const extractor = await createExtractorFromData({ data })
    const listing = extractor.getFileList()
    solid = listing.arcHeader.flags.solid
    for (const header of listing.fileHeaders) {
      if (headers.length > LIMITS.entries) throw invalid('This archive holds far too many files to be a comic.')
      headers.push(header)
    }
    if (listing.arcHeader.flags.volume) {
      throw invalid('This is one part of a split archive. Join the parts first, then import the result.')
    }
  } catch (error) {
    throw rarError(error)
  }

  const images = headers.filter(
    (header) => !header.flags.directory && isImagePath(header.name) && !isJunkPath(header.name)
  )
  const pages = sortPages(images.filter((header) => !header.flags.encrypted).map((header) => ({ ...header })))
  if (images.length > 0 && pages.length === 0) throw invalid('This archive is protected with a password.')
  checkSizes(pages.map((header) => ({ size: header.unpSize, packed: header.packSize })))

  const extractOne = async (name: string): Promise<Uint8Array | null> => {
    // A fresh extractor each time, because an extractor keeps everything it has ever unpacked.
    const extractor = await createExtractorFromData({ data })
    let bytes: Uint8Array | null = null
    for (const entry of extractor.extract({ files: [name] }).files) bytes = entry.extraction ?? null
    return bytes
  }

  const info = headers.find((header) => isComicInfo(header.name) && header.unpSize <= LIMITS.comicInfoBytes)
  const comicInfo = info
    ? await extractOne(info.name).then((bytes) => (bytes ? Buffer.from(bytes).toString('utf8') : null), () => null)
    : null

  const sequential = solid ? new SolidPages(data, new Set(pages.map((page) => page.name)), scratch) : null
  return {
    format: 'rar',
    pages: pages.map((header) => ({ name: header.name.replaceAll('\\', '/'), size: header.unpSize })),
    comicInfo,
    documentInfo: null,
    warnings: images.length > pages.length ? [`${images.length - pages.length} password-protected pages were skipped.`] : [],
    async read(index) {
      const page = pages[index]
      if (!page) throw pageMissing()
      try {
        const bytes = sequential ? await sequential.read(page.name) : await extractOne(page.name)
        if (!bytes) throw invalid('That page could not be unpacked.')
        return bytes
      } catch (error) {
        throw rarError(error)
      }
    },
    async close() {
      await sequential?.close()
    }
  }
}

/**
 * Solid archives can only be unpacked from the start, so jumping to page 200 means unpacking
 * the 199 before it. This walks the archive once, keeping what it passes in a scratch folder
 * under numbered names.
 */
class SolidPages {
  private readonly stored = new Map<string, string>()
  private files: Generator<{ fileHeader: FileHeader; extraction?: Uint8Array }> | null = null
  private extractor: unknown = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly data: ArrayBuffer,
    private readonly wanted: ReadonlySet<string>,
    private readonly folder: string
  ) {}

  read(name: string): Promise<Uint8Array | null> {
    const turn = this.queue.then(() => this.advanceTo(name))
    this.queue = turn.catch(() => undefined)
    return turn
  }

  private async advanceTo(name: string): Promise<Uint8Array | null> {
    const known = this.stored.get(name)
    if (known) return readFile(known)
    if (!this.files) {
      await mkdir(this.folder, { recursive: true })
      const extractor = await createExtractorFromData({ data: this.data })
      this.extractor = extractor
      this.files = extractor.extract({ files: (header) => this.wanted.has(header.name) }).files
    }
    for (;;) {
      const { done, value } = this.files.next()
      if (done) return null
      if (!value.extraction) continue
      const file = join(this.folder, `${this.stored.size}.page`)
      await writeFile(file, value.extraction)
      this.stored.set(value.fileHeader.name, file)
      this.release(value.fileHeader.name)
      if (value.fileHeader.name === name) return value.extraction
    }
  }

  /** The library holds on to every file it unpacks; let go of the ones already on disk. */
  private release(name: string): void {
    const held = (this.extractor as { dataFiles?: Record<string, unknown> }).dataFiles
    if (held) delete held[`*Extracted*/${name}`]
  }

  async close(): Promise<void> {
    await this.queue
    this.files = null
    this.extractor = null
    await rm(this.folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

// ─── PDF ────────────────────────────────────────────────────────────────────

let library: Promise<PDFiumLibrary> | null = null

/** Long side of a rendered PDF page. Enough to stay sharp when zoomed on a 1440p screen. */
const PDF_LONG_SIDE = 2400

async function openPdf(path: string): Promise<MediaReader> {
  const { size } = await stat(path)
  if (size > LIMITS.pdfBytes) throw invalid('PDF files over 1.2 GB cannot be opened.')
  library ??= PDFiumLibrary.init()
  let document: PDFiumDocument
  try {
    document = await (await library).loadDocument(await readFile(path))
  } catch (error) {
    const locked = /password/i.test(error instanceof Error ? error.message : '')
    throw invalid(locked ? 'This PDF is protected with a password.' : 'This PDF is damaged or incomplete.', error)
  }
  const count = document.getPageCount()
  if (count > LIMITS.entries) {
    document.destroy()
    throw invalid('This PDF has far too many pages.')
  }
  let closed = false
  // PDFium is not re-entrant, so pages are drawn one after another.
  let queue: Promise<unknown> = Promise.resolve()

  const draw = async (index: number): Promise<Uint8Array> => {
    if (closed) throw invalid('The file was closed.')
    const page = document.getPage(index)
    try {
      const { originalWidth, originalHeight } = page.getOriginalSize()
      const scale = Math.min(6, PDF_LONG_SIDE / Math.max(originalWidth, originalHeight, 1))
      const { data, width, height } = await page.render({ scale, render: 'bitmap' })
      return await sharp(data, { raw: { width, height, channels: 4 } })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
        .toBuffer()
    } finally {
      page.close()
    }
  }

  return {
    format: 'pdf',
    pages: Array.from({ length: count }, (_, index) => ({ name: `Page ${index + 1}`, size: 0 })),
    comicInfo: null,
    documentInfo: { title: document.getMetaText('Title'), author: document.getMetaText('Author') },
    warnings: [],
    read(index) {
      if (index < 0 || index >= count) return Promise.reject(pageMissing())
      const turn = queue.then(() => draw(index))
      queue = turn.catch(() => undefined)
      return turn.catch((error: unknown) => {
        throw error instanceof AppError ? error : invalid('That page could not be drawn.', error)
      })
    },
    async close() {
      await queue
      if (closed) return
      closed = true
      document.destroy()
    }
  }
}
