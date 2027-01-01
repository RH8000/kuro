import BetterSqlite3, { type Database } from 'better-sqlite3'
import { MIGRATIONS, SCHEMA_VERSION } from '../migrations'

/** Recovery also needs this check when there is no live database worker to ask. */
export function verifyBackup(file: string): void {
  const other = new BetterSqlite3(file, { readonly: true, fileMustExist: true })
  const reference = new BetterSqlite3(':memory:')
  try {
    other.pragma('trusted_schema = OFF')
    const version = other.pragma('user_version', { simple: true }) as number
    if (version < 1 || version > SCHEMA_VERSION) throw new Error(`Unexpected schema version ${version}.`)
    for (const migration of MIGRATIONS) if (migration.version <= version) reference.exec(migration.sql)
    const schema = (db: Database) => db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
    if (JSON.stringify(schema(other)) !== JSON.stringify(schema(reference))) throw new Error('Unexpected backup schema.')
    const result = other.pragma('integrity_check', { simple: true }) as string
    if (result !== 'ok') throw new Error(`Integrity check failed: ${result}`)
    if (other.prepare('SELECT 1 FROM credentials LIMIT 1').get()) throw new Error('Unexpected sign-ins in backup.')
  } finally {
    reference.close()
    other.close()
  }
}

/** The server a catalogue's stored password or key belongs to, and the account on it. */
function account(db: Database, id: string): string | undefined {
  const row = db.prepare("SELECT config FROM sources WHERE type = 'opds' AND id = ?").get(id) as { config: string } | undefined
  if (!row) return
  const config = JSON.parse(row.config) as { url: string; username?: string }
  const url = URL.parse(config.url)
  if (url && ['https:', 'http:'].includes(url.protocol)) return JSON.stringify([url.origin, config.username ?? ''])
}

/** Upkeep of the database file itself. */
export class MaintenanceRepo {
  constructor(private readonly db: Database) {}

  /**
   * Copies the live database to a file, safely while the app is in use. Sign-ins and cached
   * provider replies are left out: the first don't belong in a file people pass around, and
   * the second can be fetched again.
   */
  async backup(file: string): Promise<void> {
    await this.db.backup(file)
    const copy = new BetterSqlite3(file)
    try {
      copy.pragma('journal_mode = DELETE')
      // Reader progress belongs to the library. The last route belongs to this window:
      // restoring a stale checkpoint could open a chapter and start the clock again.
      copy.exec("DELETE FROM credentials; DELETE FROM response_cache; DELETE FROM key_values WHERE name = 'session'; VACUUM;")
    } finally {
      copy.close()
    }
  }

  /** Throws unless the file is an intact Kuro database this version can open. */
  verify(file: string): void {
    verifyBackup(file)
  }

  copyCredentialsTo(file: string): void {
    const rows = this.db.prepare<[], { name: string; value: Buffer; updated_at: number }>('SELECT name, value, updated_at FROM credentials').all()
    const other = new BetterSqlite3(file)
    try {
      const insert = other.prepare('INSERT OR REPLACE INTO credentials (name, value, updated_at) VALUES (@name, @value, @updated_at)')
      other.transaction(() => {
        for (const row of rows) {
          const id = /^source(?:-key)?:(.+)$/.exec(row.name)?.[1]
          if (id) {
            const current = account(this.db, id)
            if (!current || current !== account(other, id)) continue
          }
          insert.run(row)
        }
      })()
    } finally {
      other.close()
    }
  }

  integrity(): string {
    return this.db.pragma('integrity_check', { simple: true }) as string
  }

  optimise(): void {
    this.db.pragma('optimize')
    this.db.pragma('wal_checkpoint(TRUNCATE)')
  }

  close(): void {
    if (!this.db.open) return
    this.optimise()
    this.db.close()
  }
}
