import { Worker } from 'node:worker_threads'
import { AppError } from '@shared/errors'
import type { MediaEngine } from './engine'
import type { MediaMethod, MediaRequest, MediaResponse } from './worker'

/** The media engine as the rest of the app sees it. */
export type Media = Pick<MediaEngine, 'inspect' | 'page' | 'names' | 'resize' | 'join' | 'prepare' | 'release' | 'dispose'>

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

/** Runs the engine in a worker and restarts it if a damaged file manages to crash it. */
export function startMedia(workerFile: URL, scratch: string): Media {
  let worker: Worker | null = null
  let nextId = 1
  let disposed = false
  const pending = new Map<number, Pending>()

  const start = (): Worker => {
    const instance = new Worker(workerFile, { workerData: { scratch }, name: 'kuro-media' })
    const stopped = () => {
      if (worker !== instance) return
      worker = null
      for (const request of pending.values()) {
        request.reject(new AppError('invalid', 'The file could not be opened. It may be damaged.'))
      }
      pending.clear()
    }
    instance.on('message', (message: MediaResponse) => {
      const request = pending.get(message.id)
      pending.delete(message.id)
      if (message.ok) request?.resolve(message.value)
      else request?.reject(new AppError(message.code, message.message))
    })
    instance.on('error', stopped)
    instance.on('exit', stopped)
    return instance
  }

  const call = <T>(method: MediaMethod, ...args: unknown[]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (disposed) {
        reject(new AppError('cancelled', 'Cancelled.'))
        return
      }
      worker ??= start()
      const id = nextId++
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      worker.postMessage({ id, method, args } satisfies MediaRequest)
    })

  return {
    inspect: (path) => call('inspect', path),
    page: (path, innerPath, index) => call('page', path, innerPath, index),
    names: (path, innerPath) => call('names', path, innerPath),
    resize: (bytes, width, quality) => call('resize', bytes, width, quality),
    join: (pictures) => call('join', pictures),
    prepare: (path, kind) => call('prepare', path, kind),
    release: async (path) => {
      if (worker) await call('release', path)
    },
    dispose: async () => {
      if (worker) await call('dispose').catch(() => undefined)
      disposed = true
      await worker?.terminate()
    }
  }
}
