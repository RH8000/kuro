import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { StorageReport } from '@shared/types'
import type { DiskCache } from '../core/disk-cache'
import { diskSpace, type AppPaths } from '../core/paths'
import type { DbClient } from '../db/database'
import type { DownloadManager } from './downloads'
import type { LocalLibraryService } from './local'
import type { SettingsService } from './settings'

/** Total size of a folder, including everything below it. */
export async function folderSize(path: string): Promise<number> {
  let total = 0
  const entries = await readdir(path, { withFileTypes: true, recursive: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isFile()) total += await stat(join(entry.parentPath, entry.name)).then((info) => info.size, () => 0)
  }
  return total
}

export class StorageService {
  constructor(
    private readonly db: DbClient,
    private readonly paths: AppPaths,
    private readonly cache: DiskCache,
    /** Whole files fetched from catalogues that can't stream pages. */
    private readonly fetchedFiles: string,
    private readonly downloads: DownloadManager,
    private readonly local: LocalLibraryService,
    private readonly settings: SettingsService
  ) {
    settings.onChange((next, previous) => {
      if (next.storage.cacheLimitMb < previous.storage.cacheLimitMb) void cache.trim()
    })
  }

  async report(): Promise<StorageReport> {
    await this.cache.load()
    const fileSize = (path: string) => stat(path).then((info) => info.size, () => 0)
    const [database, log, covers, assets, fetched, downloadsBytes, localBytes, space, perManga] = await Promise.all([
      fileSize(this.paths.database),
      fileSize(`${this.paths.database}-wal`),
      folderSize(this.paths.covers),
      folderSize(this.paths.assets),
      folderSize(this.fetchedFiles),
      this.db.downloads.totalBytes(),
      folderSize(this.local.directory),
      diskSpace(this.downloads.directory),
      this.db.downloads.usage()
    ])
    return {
      databaseBytes: database + log,
      cacheBytes: this.cache.bytes + fetched,
      cacheLimitBytes: this.settings.current.storage.cacheLimitMb * 1024 * 1024,
      coversBytes: covers + assets,
      downloadsBytes,
      localBytes,
      freeBytes: space.free,
      totalBytes: space.total,
      dataDirectory: this.paths.data,
      downloadsDirectory: this.downloads.directory,
      libraryDirectory: this.local.directory,
      perManga
    }
  }

  /** Clears fetched images and provider replies. Downloads, covers and the library are untouched. */
  async clearCache(): Promise<number> {
    const files = await folderSize(this.fetchedFiles)
    await rm(this.fetchedFiles, { recursive: true, force: true }).catch(() => undefined)
    await this.db.system.clearCached()
    return files + (await this.cache.clear())
  }
}
