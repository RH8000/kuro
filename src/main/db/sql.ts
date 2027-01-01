import type { Database, RunResult, Statement } from 'better-sqlite3'

/** Thin wrapper that caches prepared statements and keeps call sites short. */
export class Sql {
  private readonly statements = new Map<string, Statement>()

  constructor(readonly db: Database) {}

  all<T>(sql: string, ...params: unknown[]): T[] {
    return this.statement(sql).all(...params) as T[]
  }

  get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.statement(sql).get(...params) as T | undefined
  }

  run(sql: string, ...params: unknown[]): RunResult {
    return this.statement(sql).run(...params)
  }

  /** First column of the first row. */
  value<T>(sql: string, ...params: unknown[]): T | undefined {
    const row = this.get<Record<string, T>>(sql, ...params)
    return row === undefined ? undefined : Object.values(row)[0]
  }

  transaction<T>(work: () => T): T {
    return this.db.transaction(work)()
  }

  private statement(sql: string): Statement {
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = this.db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }
}

/** Binds a list as JSON, for use with `IN (SELECT value FROM json_each(?))`. */
export const list = (values: readonly (string | number)[]): string => JSON.stringify(values)

export const IN_LIST = '(SELECT value FROM json_each(?))'

export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (character) => `\\${character}`)
