/**
 * Backups and exports. A backup is a ZIP holding a consistent copy of the database and the
 * pictures the person added. Sign-ins are left out on purpose.
 *
 * Restoring never touches the live database: the backup is unpacked and checked next to it,
 * and the swap happens the next time Kuro starts, before anything is open.
 */

import { createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { z } from 'zod'
import { APP_VERSION } from '@shared/app-info'
import { AppError, toAppError } from '@shared/errors'
import { dayKey, plural } from '@shared/format'
import type { BackupInfo } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { AppPaths } from '../core/paths'
import type { DbClient } from '../db/database'
import { SCHEMA_VERSION } from '../db/migrations'
import { verifyBackup } from '../db/repos/maintenance'
import type { LibraryExport } from '../db/repos/portable'
import { libraryExportSchema } from './portable-schema'
import { tryJson, type SettingsService } from './settings'

const EXTENSION = '.kurobackup'
const NAME = /^kuro-(?:auto-|before-restore-)?\d{8}-\d{6}(?:-\d+)?\.kurobackup$/
const ASSET = /^assets\/[a-z0-9-]{1,80}\.(?:webp|jpg|png|avif|gif|bmp)$/
const MAX_DATABASE = 4 * 1024 * 1024 * 1024
const MAX_ASSET = 100 * 1024 * 1024

const manifestSchema = z.object({
  kind: z.literal('kuro-backup'),
  version: z.literal(1),
  schema: z.number().int().positive(),
  createdAt: z.number()
})

const stagingFolder = (paths: AppPaths): string => join(paths.data, 'restore-pending')

export class BackupService {
  private timers: NodeJS.Timeout[] = []

  constructor(
    private readonly db: DbClient,
    private readonly paths: AppPaths,
    private readonly settings: SettingsService,
    private readonly events: EventHub
  ) {}

  get directory(): string {
    return this.settings.current.backup.directory ?? this.paths.backups
  }

  start(): void {
    this.timers = [
      setTimeout(() => void this.backupIfDue(), 60_000),
      setInterval(() => void this.backupIfDue(), 3_600_000)
    ]
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
  }

  private async backupIfDue(): Promise<void> {
    const { automatic, intervalDays, keep } = this.settings.current.backup
    if (!automatic) return
    try {
      const existing = (await this.list()).filter((backup) => backup.automatic)
      if (existing[0] && Date.now() - existing[0].createdAt < intervalDays * 86_400_000) return
      if ((await this.db.manga.library()).length === 0) return
      await this.create('auto-')
      for (const old of (await this.list()).filter((backup) => backup.automatic).slice(keep)) await rm(old.file, { force: true })
    } catch (error) {
      log.warn('backup', 'automatic backup failed', error)
    }
  }

  async list(): Promise<BackupInfo[]> {
    const names = await readdir(this.directory).catch(() => [])
    const backups = await Promise.all(
      names
        .filter((name) => NAME.test(name))
        .map(async (name): Promise<BackupInfo | null> => {
          const file = join(this.directory, name)
          const info = await stat(file).catch(() => null)
          return info && { file, name, createdAt: Math.round(info.mtimeMs), bytes: info.size, automatic: name.startsWith('kuro-auto-') }
        })
    )
    return backups.filter((backup): backup is BackupInfo => backup !== null).sort((a, b) => b.createdAt - a.createdAt)
  }

  /** Writes a backup and returns its path. */
  async create(prefix: '' | 'auto-' | 'before-restore-' = '', target?: string): Promise<string> {
    const now = new Date()
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, '0')).join('')
    const file = target ?? join(this.directory, `kuro-${prefix}${dayKey(now).replaceAll('-', '')}-${time}${EXTENSION}`)
    const copy = join(this.paths.data, `backup-${crypto.randomUUID()}.db`)
    this.events.emit('task:progress', { task: 'backup', done: 0, total: 2, label: 'Copying the library', finished: false })
    try {
      await this.db.maintenance.backup(copy)
      this.events.emit('task:progress', { task: 'backup', done: 1, total: 2, label: 'Packing', finished: false })
      await mkdir(this.directory, { recursive: true })
      const zip = new yazl.ZipFile()
      const manifest = { kind: 'kuro-backup', version: 1, app: APP_VERSION, schema: SCHEMA_VERSION, createdAt: now.getTime() }
      zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json')
      zip.addFile(copy, 'kuro.db')
      for (const name of await readdir(this.paths.assets).catch(() => [])) {
        if (ASSET.test(`assets/${name}`)) zip.addFile(join(this.paths.assets, name), `assets/${name}`, { compress: false })
      }
      zip.end()
      await pipeline(zip.outputStream, createWriteStream(`${file}.part`))
      await rename(`${file}.part`, file)
      return file
    } catch (error) {
      await rm(`${file}.part`, { force: true }).catch(() => undefined)
      throw toAppError(error)
    } finally {
      await rm(copy, { force: true }).catch(() => undefined)
      this.events.emit('task:progress', { task: 'backup', done: 2, total: 2, label: '', finished: true })
    }
  }

  async delete(file: string): Promise<BackupInfo[]> {
    const known = (await this.list()).find((backup) => backup.file === file)
    if (known) await rm(known.file, { force: true })
    return this.list()
  }

  /** Unpacks and checks a backup so it can take over at the next start. */
  async stageRestore(file: string): Promise<void> {
    const folder = stagingFolder(this.paths)
    await rm(folder, { recursive: true, force: true })
    await mkdir(join(folder, 'assets'), { recursive: true })
    try {
      await unpackBackup(file, folder)
      await this.db.maintenance.verify(join(folder, 'kuro.db'))
      // The current sign-ins carry over, because backups don't contain any.
      await this.db.maintenance.copyCredentialsTo(join(folder, 'kuro.db'))
      await this.create('before-restore-')
      await writeFile(join(folder, 'ready'), '')
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      throw error instanceof AppError ? error : new AppError('invalid', 'That backup is damaged, so nothing was changed.', { cause: error })
    }
  }

  // ─── Readable exports ─────────────────────────────────────────────────────

  async exportLibrary(file: string): Promise<string> {
    const data = await this.db.portable.exportLibrary()
    await writeFile(file, JSON.stringify(data, null, 2))
    return `${plural(data.manga.length, 'series', 'series')} exported.`
  }

  async importLibrary(file: string): Promise<string> {
    const result = await this.db.portable.importLibrary(readExport(await readFile(file, 'utf8')))
    this.events.changed(['library', 'manga', 'chapters', 'collections', 'bookmarks'])
    return `${plural(result.manga, 'series', 'series')} and ${plural(result.chapters, 'chapter')} merged into your library.`
  }

  async exportHistory(file: string): Promise<string> {
    const rows = await this.db.portable.exportHistory()
    await writeFile(file, file.toLowerCase().endsWith('.csv') ? toCsv(rows) : JSON.stringify(rows, null, 2))
    return `${plural(rows.length, 'entry', 'entries')} exported.`
  }

  async exportCollections(file: string, id: number | null): Promise<string> {
    const collections = await this.db.portable.exportCollections(id)
    await writeFile(file, JSON.stringify({ kind: 'kuro-collections', version: 1, collections }, null, 2))
    return `${plural(collections.length, 'collection')} exported.`
  }
}

export function readExport(text: string): LibraryExport {
  const parsed = libraryExportSchema.safeParse(tryJson(text))
  if (!parsed.success) throw new AppError('invalid', 'That file is not a Kuro library export.')
  return parsed.data
}

async function unpackBackup(file: string, folder: string): Promise<void> {
  const zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false })
  zip.on('error', () => undefined)
  try {
    let manifest: z.infer<typeof manifestSchema> | null = null
    let hasDatabase = false
    let count = 0
    let total = 0
    for await (const entry of zip.eachEntry()) {
      total += entry.uncompressedSize
      if (++count > 20_000 || total > MAX_DATABASE * 2) throw new AppError('invalid', 'That file is too large to be a Kuro backup.')
      const { fileName: name } = entry
      if (name === 'manifest.json') {
        const chunks: Buffer[] = []
        if (entry.uncompressedSize > 65_536) throw new AppError('invalid', 'That file is not a Kuro backup.')
        for await (const chunk of (await zip.openReadStreamPromise(entry)) as AsyncIterable<Buffer>) chunks.push(chunk)
        const parsed = manifestSchema.safeParse(tryJson(Buffer.concat(chunks).toString('utf8')))
        if (!parsed.success) throw new AppError('invalid', 'That file is not a Kuro backup.')
        manifest = parsed.data
      } else if (name === 'kuro.db') {
        if (entry.uncompressedSize > MAX_DATABASE) throw new AppError('invalid', 'That backup is too large to be genuine.')
        await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(join(folder, 'kuro.db')))
        hasDatabase = true
      } else if (ASSET.test(name) && entry.uncompressedSize <= MAX_ASSET) {
        // The pattern allows plain file names only, so this cannot leave the folder.
        await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(join(folder, 'assets', basename(name))))
      }
    }
    if (!manifest || !hasDatabase) throw new AppError('invalid', 'That file is not a Kuro backup.')
    if (manifest.schema > SCHEMA_VERSION) {
      throw new AppError('invalid', 'That backup was made by a newer version of Kuro. Update Kuro first, then restore it.')
    }
  } finally {
    zip.close()
  }
}

/** Runs at launch, before the database is opened. Returns true when a restore was applied. */
export async function applyPendingRestore(paths: AppPaths): Promise<boolean> {
  const folder = stagingFolder(paths)
  const ready = await stat(join(folder, 'ready')).then(() => true, () => false)
  if (!ready) {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    return false
  }
  const previous = join(paths.data, 'kuro.db.replaced')
  await rm(previous, { force: true })
  await rename(paths.database, previous).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  await rm(`${paths.database}-wal`, { force: true })
  await rm(`${paths.database}-shm`, { force: true })
  try {
    await rename(join(folder, 'kuro.db'), paths.database)
  } catch (error) {
    await rename(previous, paths.database).catch(() => undefined)
    throw error
  }
  await mkdir(paths.assets, { recursive: true })
  for (const name of await readdir(join(folder, 'assets')).catch(() => [])) {
    await rm(join(paths.assets, name), { force: true })
    await rename(join(folder, 'assets', name), join(paths.assets, name))
  }
  await rm(folder, { recursive: true, force: true })
  await rm(previous, { force: true })
  return true
}

/** Moves a library that won't open out of the way. It is kept, in case someone can still rescue it. */
export async function setDatabaseAside(paths: AppPaths): Promise<void> {
  const aside = join(paths.data, `kuro-damaged-${Date.now()}.db`)
  await rename(paths.database, aside).catch(() => undefined)
  await rename(`${paths.database}-wal`, `${aside}-wal`).catch(() => undefined)
  await rm(`${paths.database}-shm`, { force: true })
}

/** Puts the newest intact backup in place of a library that could not be opened. */
export async function recoverFromBackup(paths: AppPaths): Promise<boolean> {
  const folder = stagingFolder(paths)
  const names = (await readdir(paths.backups).catch(() => [])).filter((name) => NAME.test(name))
  const files = await Promise.all(
    names.map(async (name) => {
      const file = join(paths.backups, name)
      return { file, time: (await stat(file)).mtimeMs }
    })
  )
  for (const { file } of files.sort((a, b) => b.time - a.time)) {
    try {
      await rm(folder, { recursive: true, force: true })
      await mkdir(join(folder, 'assets'), { recursive: true })
      await unpackBackup(file, folder)
      verifyBackup(join(folder, 'kuro.db'))
      await writeFile(join(folder, 'ready'), '')
      return await applyPendingRestore(paths)
    } catch (error) {
      log.warn('backup', 'a backup could not be used for recovery', error)
    }
  }
  return false
}

/** Values are quoted, and ones a spreadsheet would run as a formula are defused. */
export function toCsv(rows: Record<string, string | number | boolean | null>[]): string {
  const columns = Object.keys(rows[0] ?? { manga: '', chapter: '', readAt: '', finished: '', page: '', url: '' })
  const cell = (value: string | number | boolean | null | undefined) => {
    const text = String(value ?? '')
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`
  }
  // The byte order mark is what makes Excel read Japanese titles correctly.
  return `\uFEFF${[columns.map(cell), ...rows.map((row) => columns.map((column) => cell(row[column])))].map((line) => line.join(',')).join('\r\n')}\r\n`
}
