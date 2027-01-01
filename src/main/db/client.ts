import { Worker } from 'node:worker_threads'
import type { DbClient, KuroDatabase, RepoName } from './database'
import type { DbRequest, DbResponse } from './worker'

export interface DbConnection {
  db: DbClient
  close(): Promise<void>
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

/** Opens the database in a worker thread and returns a typed proxy to it. */
export async function openDatabase(workerFile: URL, file: string): Promise<DbConnection> {
  const worker = new Worker(workerFile, { workerData: { file }, name: 'kuro-database' })
  const pending = new Map<number, Pending>()
  let nextId = 1
  let closed = false

  const failAll = (error: Error) => {
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }

  await new Promise<void>((resolve, reject) => {
    worker.once('error', reject)
    worker.on('message', (message: DbResponse) => {
      switch (message.type) {
        case 'ready':
          resolve()
          break
        case 'fatal': {
          const error = new Error(message.message)
          error.name = message.name
          reject(error)
          break
        }
        case 'result':
          pending.get(message.id)?.resolve(message.value)
          pending.delete(message.id)
          break
        case 'error':
          pending.get(message.id)?.reject(new Error(message.message))
          pending.delete(message.id)
          break
      }
    })
  })
  worker.on('error', failAll)
  worker.on('exit', () => {
    closed = true
    failAll(new Error('The database was closed.'))
  })

  const call = (repo: RepoName, method: string, args: unknown[]) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) {
        reject(new Error('The database is closed.'))
        return
      }
      const id = nextId++
      pending.set(id, { resolve, reject })
      worker.postMessage({ id, repo, method, args } satisfies DbRequest)
    })

  return {
    db: createProxy(call),
    async close() {
      if (closed) return
      await call('maintenance', 'close', []).catch(() => undefined)
      closed = true
      await worker.terminate()
    }
  }
}

/** Gives an in-process database the same asynchronous interface. Used by the tests. */
export function wrapDatabase(database: KuroDatabase): DbClient {
  return createProxy(async (repo, method, args) => {
    const target = database[repo] as unknown as Record<string, (...values: unknown[]) => unknown>
    return structuredClone(await target[method]!(...args))
  })
}

function createProxy(call: (repo: RepoName, method: string, args: unknown[]) => Promise<unknown>): DbClient {
  const repos = new Map<string, unknown>()
  return new Proxy({} as DbClient, {
    get(_target, repo: string) {
      let proxy = repos.get(repo)
      if (!proxy) {
        proxy = new Proxy(
          {},
          { get: (_inner, method: string) => (...args: unknown[]) => call(repo as RepoName, method, args) }
        )
        repos.set(repo, proxy)
      }
      return proxy
    }
  })
}
