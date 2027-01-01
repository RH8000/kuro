import BetterSqlite3 from 'better-sqlite3'
import { migrate, type Migration } from './migrations'
import { ActivityRepo } from './repos/activity'
import { ChaptersRepo } from './repos/chapters'
import { MaintenanceRepo } from './repos/maintenance'
import { MangaRepo } from './repos/manga'
import { CollectionsRepo, DownloadsRepo } from './repos/organise'
import { PortableRepo } from './repos/portable'
import { SystemRepo } from './repos/system'
import { Sql } from './sql'

/** What a database may take up, for when there are many of them on one computer. */
export interface DatabaseLimits {
  /** Memory for what was read last, in KB. */
  cacheKb?: number
  /** Size of the file, in bytes. */
  maxBytes?: number
}

/** Opens a file with the settings all of Kuro's databases have, and brings it up to date. */
export function openFile(file: string, migrations?: readonly Migration[], { cacheKb = 16_000, maxBytes }: DatabaseLimits = {}): BetterSqlite3.Database {
  const db = new BetterSqlite3(file)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('temp_store = MEMORY')
  db.pragma(`cache_size = -${cacheKb}`)
  if (maxBytes) db.pragma(`max_page_count = ${Math.floor(maxBytes / (db.pragma('page_size', { simple: true }) as number))}`)
  try {
    migrate(db, migrations)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

/** All persistent state, grouped by subject. Runs inside the database worker, or directly in tests and on a server. */
export class KuroDatabase {
  readonly manga: MangaRepo
  readonly chapters: ChaptersRepo
  readonly activity: ActivityRepo
  readonly collections: CollectionsRepo
  readonly downloads: DownloadsRepo
  readonly system: SystemRepo
  readonly portable: PortableRepo
  readonly maintenance: MaintenanceRepo

  constructor(file: string, now: () => number = Date.now, limits?: DatabaseLimits) {
    const db = openFile(file, undefined, limits)
    const sql = new Sql(db)
    this.manga = new MangaRepo(sql, now)
    this.chapters = new ChaptersRepo(sql, now)
    this.activity = new ActivityRepo(sql, now)
    this.collections = new CollectionsRepo(sql, now)
    this.downloads = new DownloadsRepo(sql, now)
    this.system = new SystemRepo(sql, now)
    this.portable = new PortableRepo(sql, this.manga, now)
    this.maintenance = new MaintenanceRepo(db)
  }
}

type AsyncMethods<T> = {
  [K in keyof T as T[K] extends (...args: never[]) => unknown ? K : never]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never
}

/** The database as the rest of the app sees it: the same methods, but every call is asynchronous. */
export type DbClient = { [K in keyof KuroDatabase]: AsyncMethods<KuroDatabase[K]> }
export type RepoName = keyof KuroDatabase
