/** Hosts the media engine on its own thread, so unpacking and drawing never stall the app. */

import { parentPort, workerData } from 'node:worker_threads'
import { AppError } from '@shared/errors'
import type { ErrorCode } from '@shared/ipc'
import { MediaEngine } from './engine'

export type MediaMethod = Exclude<keyof MediaEngine, symbol>

export interface MediaRequest {
  id: number
  method: MediaMethod
  args: unknown[]
}

export type MediaResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; code: ErrorCode; message: string }

const port = parentPort!
const engine = new MediaEngine((workerData as { scratch: string }).scratch)
const ready = engine.clean()

port.on('message', async (request: MediaRequest) => {
  try {
    await ready
    const method = engine[request.method] as (...args: unknown[]) => Promise<unknown>
    const value = await method.apply(engine, request.args)
    const bytes = (value as { bytes?: Uint8Array<ArrayBuffer> } | undefined)?.bytes
    port.postMessage({ id: request.id, ok: true, value } satisfies MediaResponse, bytes ? [bytes.buffer] : [])
  } catch (error) {
    port.postMessage({
      id: request.id,
      ok: false,
      code: error instanceof AppError ? error.code : 'unknown',
      message: error instanceof Error ? error.message : String(error)
    } satisfies MediaResponse)
  }
})
