/** A folder of images with a size limit. The least recently used ones make room for new ones. */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { extensionFor, sniffImage } from '../net/images'
import type { ImageData } from '../sources/types'
import { log } from './log'

interface CacheEntry {
  file: string
  size: number
  usedAt: number
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp'
}

export const hashName = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 40)

export class DiskCache {
  private readonly entries = new Map<string, CacheEntry>()
  private total = 0
  private ready: Promise<void> | null = null
  private isTrimming = false
  private counter = 0

  constructor(
    private readonly folder: string,
    private readonly limitBytes: () => number
  ) {}

  get bytes(): number {
    return this.total
  }

  /** Reads the folder once, on first use. */
  load(): Promise<void> {
    this.ready ??= this.scan().catch((error: unknown) => log.warn('cache', 'could not read the image cache', error))
    return this.ready
  }

  private async scan(): Promise<void> {
    await mkdir(this.folder, { recursive: true })
    for (const name of await readdir(this.folder)) {
      const file = join(this.folder, name)
      if (name.endsWith('.part')) {
        await rm(file, { force: true })
        continue
      }
      const info = await stat(file).catch(() => null)
      if (!info?.isFile()) continue
      this.entries.set(name.slice(0, name.lastIndexOf('.')), { file, size: info.size, usedAt: info.mtimeMs })
      this.total += info.size
    }
  }

  async get(key: string): Promise<ImageData | null> {
    await this.load()
    const name = hashName(key)
    const entry = this.entries.get(name)
    if (!entry) return null
    try {
      const bytes = new Uint8Array(await readFile(entry.file))
      const now = Date.now()
      // The file time doubles as "last used", but there is no need to touch it on every read.
      if (now - entry.usedAt > 3_600_000) void utimes(entry.file, new Date(), new Date()).catch(() => undefined)
      entry.usedAt = now
      return { bytes, contentType: MIME[entry.file.slice(entry.file.lastIndexOf('.') + 1)] ?? 'application/octet-stream' }
    } catch {
      this.forget(name)
      return null
    }
  }

  async put(key: string, image: ImageData): Promise<void> {
    await this.load()
    const type = sniffImage(image.bytes)
    if (!type) return
    const name = hashName(key)
    const file = join(this.folder, `${name}.${extensionFor(type)}`)
    const part = `${file}.${++this.counter}.part`
    try {
      await writeFile(part, image.bytes)
      await rename(part, file)
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      log.warn('cache', 'could not store an image', error)
      return
    }
    this.forget(name)
    this.entries.set(name, { file, size: image.bytes.byteLength, usedAt: Date.now() })
    this.total += image.bytes.byteLength
    if (this.total > this.limitBytes() && !this.isTrimming) {
      this.isTrimming = true
      void this.trim().finally(() => (this.isTrimming = false))
    }
  }

  async delete(key: string): Promise<void> {
    await this.load()
    const name = hashName(key)
    const entry = this.entries.get(name)
    if (!entry) return
    this.forget(name)
    await rm(entry.file, { force: true }).catch(() => undefined)
  }

  /** Brings the folder below the limit, for example after the limit was lowered. */
  async trim(target = this.limitBytes() * 0.9): Promise<void> {
    await this.load()
    if (this.total <= target) return
    for (const [name, entry] of [...this.entries].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
      if (this.total <= target) break
      this.forget(name)
      await rm(entry.file, { force: true }).catch(() => undefined)
    }
  }

  /** Empties the cache and returns how much space that freed. */
  async clear(): Promise<number> {
    await this.load()
    const freed = this.total
    await this.trim(-1)
    return freed
  }

  private forget(name: string): void {
    const entry = this.entries.get(name)
    if (!entry) return
    this.entries.delete(name)
    this.total -= entry.size
  }
}
