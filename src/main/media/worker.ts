/** Hosts the media engine on its own thread, so unpacking and drawing never stall the app. */

import { isMarkedAsUntransferable, parentPort, workerData } from 'node:worker_threads'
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

/** Memory is handed over rather than copied, unless it belongs to somebody else: to a native library, or to other data next to it. */
function movable(value: unknown): ArrayBuffer[] {
  const bytes = (value as { bytes?: Uint8Array<ArrayBuffer> } | undefined)?.bytes
  return bytes && bytes.byteLength === bytes.buffer.byteLength && !isMarkedAsUntransferable(bytes.buffer) ? [bytes.buffer] : []
}

const port = parentPort!
const engine = new MediaEngine((workerData as { scratch: string }).scratch)
const ready = engine.clean()

port.on('message', async (request: MediaRequest) => {
  try {
    await ready
    const method = engine[request.method] as (...args: unknown[]) => Promise<unknown>
    const value = await method.apply(engine, request.args)
    port.postMessage({ id: request.id, ok: true, value } satisfies MediaResponse, movable(value))
  } catch (error) {
    port.postMessage({
      id: request.id,
      ok: false,
      code: error instanceof AppError ? error.code : 'unknown',
      message: error instanceof Error ? error.message : String(error)
    } satisfies MediaResponse)
  }
})
