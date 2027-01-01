/**
 * Every picture the interface shows passes through here. Covers of library series are kept for
 * good so the library works offline; everything else lives in a cache with a size limit.
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AppError } from '@shared/errors'
import { assetUrl, KURO_SOURCE, MANGADEX_SOURCE, type CoverSize } from '@shared/ids'
import type { AppPaths } from '../core/paths'
import type { DiskCache } from '../core/disk-cache'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import type { Media } from '../media/client'
import type { PictureKind } from '../media/engine'
import { extensionFor, sniffImage } from '../net/images'
import type { SourceRegistry } from '../sources/registry'
import type { ImageData } from '../sources/types'

const WIDTHS: Record<Exclude<CoverSize, 'full'>, number> = { small: 256, medium: 512 }
/** Sources whose covers come in several sizes already. */
const SIZED_SOURCES = new Set([MANGADEX_SOURCE, KURO_SOURCE])
const ASSET_NAME = /^[a-z0-9-]{1,80}\.(?:webp|jpg|png|avif|gif|bmp)$/

/** Ranks stored covers: the current artwork first, then the larger file. */
const closeness = (name: string, revision: number): number =>
  (name.startsWith(`${revision}-`) ? 10 : 0) + (name.endsWith('full') ? 3 : name.endsWith('medium') ? 2 : 1)

export class ImageService {
  private readonly pending = new Map<string, Promise<ImageData>>()

  constructor(
    private readonly db: DbClient,
    private readonly paths: AppPaths,
    readonly cache: DiskCache,
    private readonly media: Media,
    private readonly sources: SourceRegistry,
    /** Keeps the covers of the library for when there is no connection. */
    private readonly keepsCovers = true
  ) {}

  // ─── Covers ───────────────────────────────────────────────────────────────

  async cover(mangaId: string, size: CoverSize): Promise<ImageData> {
    const row = await this.db.manga.row(mangaId)
    if (!row) throw new AppError('not-found', 'That series is no longer stored.')
    const key = `cover/${mangaId}/${row.cover_rev}/${size}`
    return this.once(key, async () => {
      if (row.custom_cover) {
        const original = () => this.asset(row.custom_cover!)
        if (size === 'full') return original()
        // What everyone shares has no place for somebody's own pictures.
        return this.keepsCovers ? this.cached(key, async () => this.shrink(await original(), size)) : this.shrink(await original(), size)
      }
      if (!row.cover_url) throw new AppError('not-found', 'That series has no cover.')
      const url = row.cover_url
      const load = () => this.fetchCover(row.source_id, url, size)
      const seen = `remote/${row.source_id}/${url}/${size}`
      if (row.in_library !== 1 || !this.keepsCovers) return this.cached(seen, load)
      return this.kept(mangaId, row.cover_rev, size, async () => {
        // It may have been seen in search results moments ago.
        return (await this.cache.get(seen)) ?? load()
      })
    })
  }

  /** Artwork that belongs to a provider but not to a stored series. */
  async remote(sourceId: string, url: string, size: CoverSize): Promise<ImageData> {
    const adapter = this.sources.get(sourceId)
    if (!adapter.ownsImage(url)) throw new AppError('blocked', 'That picture does not belong to the source.')
    // Two catalogues may well use the same address on their own servers.
    const key = `remote/${sourceId}/${url}/${size}`
    return this.once(key, () => this.cached(key, () => this.fetchCover(sourceId, url, size)))
  }

  /** Wide artwork for the banner on Home. The address has already been checked by its service. */
  async banner(url: string, load: (url: string) => Promise<ImageData>): Promise<ImageData> {
    const key = `banner/${url}`
    return this.once(key, () => this.cached(key, () => load(url)))
  }

  private async fetchCover(sourceId: string, url: string, size: CoverSize): Promise<ImageData> {
    const image = await this.sources.get(sourceId).getImage(url, size)
    if (size === 'full' || SIZED_SOURCES.has(sourceId)) return image
    return this.shrink(image, size)
  }

  private async shrink(image: ImageData, size: Exclude<CoverSize, 'full'>): Promise<ImageData> {
    const { bytes, type } = await this.media.resize(image.bytes, WIDTHS[size])
    return { bytes, contentType: type }
  }

  private async cached(key: string, load: () => Promise<ImageData>): Promise<ImageData> {
    const known = await this.cache.get(key)
    if (known) return known
    const image = await load()
    await this.cache.put(key, image)
    return image
  }

  private coverFolder(mangaId: string): string {
    return join(this.paths.covers, createHash('sha1').update(mangaId).digest('hex').slice(0, 24))
  }

  private async kept(mangaId: string, revision: number, size: CoverSize, load: () => Promise<ImageData>): Promise<ImageData> {
    const folder = this.coverFolder(mangaId)
    const read = async (file: string): Promise<ImageData | null> => {
      const bytes = await readFile(join(folder, file)).catch(() => null)
      const contentType = bytes && sniffImage(bytes)
      return bytes && contentType ? { bytes: new Uint8Array(bytes), contentType } : null
    }
    const name = `${revision}-${size}`
    const known = await read(name)
    if (known) return known

    let image: ImageData
    try {
      image = await load()
      if (!sniffImage(image.bytes)) throw new AppError('invalid', 'The cover arrived damaged.')
    } catch (error) {
      // Without a connection, the same cover at another size (or an older one) still does the job.
      const stored = (await readdir(folder).catch(() => [])).filter((file) => !file.endsWith('.part'))
      const best = stored.toSorted((a, b) => closeness(b, revision) - closeness(a, revision))[0]
      const fallback = best ? await read(best) : null
      if (fallback) return fallback
      throw error
    }
    try {
      await mkdir(folder, { recursive: true })
      // Only a whole file gets the final name: one cut short by a crash would stay broken for good.
      const part = join(folder, `${name}.part`)
      await writeFile(part, image.bytes)
      await rename(part, join(folder, name))
      for (const file of await readdir(folder)) {
        if (!file.startsWith(`${revision}-`)) await rm(join(folder, file), { force: true }).catch(() => undefined)
      }
    } catch (error) {
      log.warn('images', 'could not keep a cover', error)
    }
    return image
  }

  async forgetCovers(mangaIds: string[]): Promise<void> {
    await Promise.all(mangaIds.map((id) => rm(this.coverFolder(id), { recursive: true, force: true }).catch(() => undefined)))
  }

  private once(key: string, load: () => Promise<ImageData>): Promise<ImageData> {
    const running = this.pending.get(key)
    if (running) return running
    const task = load().finally(() => this.pending.delete(key))
    this.pending.set(key, task)
    return task
  }

  // ─── Pictures the person picked ───────────────────────────────────────────

  async asset(name: string): Promise<ImageData> {
    if (!ASSET_NAME.test(name)) throw new AppError('invalid', 'That is not a stored picture.')
    const bytes = await readFile(join(this.paths.assets, name)).catch(() => {
      throw new AppError('not-found', 'That picture has been removed.')
    })
    return { bytes: new Uint8Array(bytes), contentType: sniffImage(bytes) ?? 'image/webp' }
  }

  /** Copies a picture into Kuro's own folder and returns its name there. */
  async importAsset(path: string, kind: PictureKind): Promise<string> {
    const { bytes, type } = await this.media.prepare(path, kind)
    return this.saveAsset(kind, { bytes, contentType: type })
  }

  async saveAsset(kind: string, image: ImageData): Promise<string> {
    const type = sniffImage(image.bytes)
    if (!type) throw new AppError('invalid', 'That file is not a picture Kuro can read.')
    const name = `${kind}-${crypto.randomUUID()}.${extensionFor(type)}`
    await mkdir(this.paths.assets, { recursive: true })
    await writeFile(join(this.paths.assets, name), image.bytes)
    return name
  }

  async deleteAsset(name: string | null): Promise<void> {
    if (name && ASSET_NAME.test(name)) await rm(join(this.paths.assets, name), { force: true }).catch(() => undefined)
  }

  /** Deletes every other picture of this kind, including ones that were tried on but never saved. */
  async keepOnly(kind: PictureKind, name: string | null): Promise<void> {
    const stored = await readdir(this.paths.assets).catch(() => [])
    await Promise.all(stored.filter((file) => file.startsWith(`${kind}-`) && file !== name).map((file) => this.deleteAsset(file)))
  }

  static assetNameOf(url: string | null): string | null {
    const prefix = assetUrl('')
    return url?.startsWith(prefix) ? decodeURIComponent(url.slice(prefix.length)) : null
  }
}
