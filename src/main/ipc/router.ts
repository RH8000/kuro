/** The single doorway between the interface and the main process. */

import type { IpcMainInvokeEvent } from 'electron'
import { toAppError } from '@shared/errors'
import type { IpcChannel, IpcResult } from '@shared/ipc'
import { log } from '../core/log'
import type { Handlers } from './handlers'
import { schemas } from './schemas'

type Sender = Pick<IpcMainInvokeEvent, 'senderFrame'>

/** Only the app's own top-level page may ask for anything. */
export function isTrusted(event: Sender, origins: readonly string[]): boolean {
  const frame = event.senderFrame
  if (!frame || frame.parent !== null) return false
  try {
    const url = new URL(frame.url)
    // Custom schemes report an origin of "null", so it is put together by hand.
    return origins.includes(`${url.protocol}//${url.host}`)
  } catch {
    return false
  }
}

export function createRouter(handlers: Promise<Handlers>, origins: readonly string[]) {
  return async (event: Sender, channel: unknown, input: unknown): Promise<IpcResult<unknown>> => {
    if (!isTrusted(event, origins)) return refuse('That request did not come from Kuro.')
    if (typeof channel !== 'string' || !Object.hasOwn(schemas, channel)) return refuse('Unknown request.')
    const name = channel as IpcChannel
    const parsed = schemas[name].safeParse(input)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      log.warn('ipc', `${name} refused: ${issue?.path.join('.')} ${issue?.message}`)
      return refuse('Some of that information is not valid.')
    }
    try {
      const handler = (await handlers)[name] as (value: unknown) => unknown
      return { ok: true, value: await handler(parsed.data) }
    } catch (error) {
      const failure = toAppError(error)
      if (failure.code === 'unknown') log.error('ipc', name, error)
      return { ok: false, error: { message: failure.message, code: failure.code } }
    }
  }
}

const refuse = (message: string): IpcResult<never> => ({ ok: false, error: { message, code: 'invalid' } })
