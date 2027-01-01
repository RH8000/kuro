import { mkdir, statfs } from 'node:fs/promises'
import { join, parse, resolve, sep } from 'node:path'

/** Where Kuro keeps things. Everything sits under one data folder unless the person moves it. */
export interface AppPaths {
  data: string
  database: string
  /** Images fetched for reading and browsing. Safe to delete at any time. */
  cache: string
  /** Covers of library series, kept so the library looks right offline. */
  covers: string
  /** Pictures the person chose: avatar, banner, backgrounds and custom covers. */
  assets: string
  backups: string
  downloads: string
  library: string
  scratch: string
  logs: string
}

export function createPaths(data: string): AppPaths {
  return {
    data,
    database: join(data, 'kuro.db'),
    cache: join(data, 'cache'),
    covers: join(data, 'covers'),
    assets: join(data, 'assets'),
    backups: join(data, 'backups'),
    downloads: join(data, 'downloads'),
    library: join(data, 'library'),
    scratch: join(data, 'scratch'),
    logs: join(data, 'logs')
  }
}

export async function ensurePaths(paths: AppPaths): Promise<void> {
  const folders = [paths.data, paths.cache, paths.covers, paths.assets, paths.backups, paths.logs]
  await Promise.all(folders.map((folder) => mkdir(folder, { recursive: true })))
}

/** True when `child` is `parent` or somewhere inside it. */
export function isInside(parent: string, child: string): boolean {
  const [outer, inner] = [resolve(parent).toLowerCase(), resolve(child).toLowerCase()]
  return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep)
}

export async function diskSpace(path: string): Promise<{ free: number; total: number }> {
  // The folder may not exist yet; its drive does.
  for (const candidate of [path, parse(resolve(path)).root]) {
    try {
      const info = await statfs(candidate)
      return { free: info.bavail * info.bsize, total: info.blocks * info.bsize }
    } catch {
      // Try the next one.
    }
  }
  return { free: 0, total: 0 }
}
