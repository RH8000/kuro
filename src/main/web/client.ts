import { Worker } from 'node:worker_threads'
import { AppError } from '@shared/errors'
import type { WebEngine } from './engine'
import type { WebMethod, WebRequest, WebResponse } from './worker'

type Remote<T> = T extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never

/** The web engine as the rest of the app sees it. */
export type Web = { [M in WebMethod]: Remote<WebEngine[M]> } & { dispose(): Promise<void> }

const METHODS: readonly WebMethod[] = ['list', 'series', 'chapters', 'pages', 'parent', 'survey']
/** A page takes a fraction of a second. Only a search pattern gone wrong takes this long. */
const TIME_LIMIT = 15_000
/** The thread goes away when nobody has needed it for a while. */
const IDLE = 120_000
const MEMORY_MB = 768

interface Job {
  request: WebRequest
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

/** Runs the engine in a worker, one page at a time, and gives up on pages that take too long. */
export function startWeb(workerFile: URL, timeLimit = TIME_LIMIT): Web {
  let worker: Worker | null = null
  let current: Job | null = null
  let timer: NodeJS.Timeout | null = null
  let disposed = false
  const waiting: Job[] = []

  const stop = () => {
    const instance = worker
    worker = null
    return instance?.terminate()
  }

  /** Ends the current job one way or another and takes the next. */
  const finish = (settle: (job: Job) => void) => {
    if (timer) clearTimeout(timer)
    timer = null
    const job = current
    current = null
    if (job) settle(job)
    next()
  }

  const start = (): Worker => {
    const instance = new Worker(workerFile, { name: 'kuro-web', resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB } })
    const failed = () => {
      if (worker !== instance) return
      worker = null
      finish((job) => job.reject(new AppError('invalid', 'Kuro could not make sense of that page.')))
    }
    instance.on('message', (message: WebResponse) => {
      if (worker !== instance) return
      finish((job) => (message.ok ? job.resolve(message.value) : job.reject(new AppError(message.code, message.message))))
    })
    instance.on('error', failed)
    instance.on('exit', failed)
    return instance
  }

  const next = () => {
    if (current) return
    current = waiting.shift() ?? null
    if (!current) {
      timer = setTimeout(() => void stop(), IDLE)
      timer.unref()
      return
    }
    worker ??= start()
    timer = setTimeout(() => {
      void stop()
      finish((job) => job.reject(new AppError('invalid', 'Kuro took too long to make sense of that page, so it stopped.')))
    }, timeLimit)
    worker.postMessage(current.request)
  }

  const call = (method: WebMethod, args: unknown[]): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (disposed) {
        reject(new AppError('cancelled', 'Cancelled.'))
        return
      }
      waiting.push({ request: { method, args }, resolve, reject })
      if (!current) {
        if (timer) clearTimeout(timer)
        next()
      }
    })

  const methods = Object.fromEntries(METHODS.map((method) => [method, (...args: unknown[]) => call(method, args)]))
  return {
    ...(methods as Omit<Web, 'dispose'>),
    dispose: async () => {
      disposed = true
      if (timer) clearTimeout(timer)
      for (const job of [...(current ? [current] : []), ...waiting.splice(0)]) job.reject(new AppError('cancelled', 'Cancelled.'))
      current = null
      await stop()
    }
  }
}

/** The same without a thread of its own. */
export function webHere(engine: WebEngine): Web {
  const methods = Object.fromEntries(METHODS.map((method) => [method, async (...args: unknown[]) => (engine[method] as (...args: unknown[]) => unknown).apply(engine, args)]))
  return { ...(methods as Omit<Web, 'dispose'>), dispose: async () => undefined }
}
