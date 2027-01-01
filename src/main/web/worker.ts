/** Hosts the web engine on its own thread, so that no page, however large or strange, can stall the app. */

import { parentPort } from 'node:worker_threads'
import { AppError } from '@shared/errors'
import type { ErrorCode } from '@shared/ipc'
import { WebEngine } from './engine'

export type WebMethod = Exclude<keyof WebEngine, symbol>

export interface WebRequest {
  method: WebMethod
  args: unknown[]
}

export type WebResponse = { ok: true; value: unknown } | { ok: false; code: ErrorCode; message: string }

const port = parentPort!
const engine = new WebEngine()

port.on('message', ({ method, args }: WebRequest) => {
  try {
    const run = engine[method] as (...args: unknown[]) => unknown
    port.postMessage({ ok: true, value: run.apply(engine, args) } satisfies WebResponse)
  } catch (error) {
    port.postMessage({
      ok: false,
      code: error instanceof AppError ? error.code : 'unknown',
      message: error instanceof AppError ? error.message : 'Kuro could not make sense of that page.'
    } satisfies WebResponse)
  }
})
