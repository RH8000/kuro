/** Hosts the database on its own thread so queries never hold up the window or image loading. */

import { parentPort, workerData } from 'node:worker_threads'
import { KuroDatabase, type RepoName } from './database'

export interface DbRequest {
  id: number
  repo: RepoName
  method: string
  args: unknown[]
}

export type DbResponse =
  | { type: 'ready' }
  | { type: 'fatal'; message: string; name: string }
  | { type: 'result'; id: number; value: unknown }
  | { type: 'error'; id: number; message: string }

const port = parentPort!
const send = (message: DbResponse) => port.postMessage(message)

try {
  const database = new KuroDatabase((workerData as { file: string }).file)
  port.on('message', async (request: DbRequest) => {
    try {
      const repo = database[request.repo] as unknown as Record<string, (...args: unknown[]) => unknown>
      const value = await repo[request.method]!(...request.args)
      send({ type: 'result', id: request.id, value })
    } catch (error) {
      send({ type: 'error', id: request.id, message: error instanceof Error ? error.message : String(error) })
    }
  })
  send({ type: 'ready' })
} catch (error) {
  const failure = error instanceof Error ? error : new Error(String(error))
  send({ type: 'fatal', message: failure.message, name: failure.name })
}
