/** Typed access to the main process. Failures arrive as `AppError`s whose message can be shown as is. */

import { bridge } from '@bridge'
import { AppError } from '@shared/errors'
import type { IpcChannel, IpcEvent, IpcEvents, IpcInput, IpcOutput } from '@shared/ipc'

type Input<C extends IpcChannel> = IpcInput<C> extends void ? [] : [input: IpcInput<C>]

export async function call<C extends IpcChannel>(channel: C, ...input: Input<C>): Promise<IpcOutput<C>> {
  const result = await bridge.invoke(channel, input[0] as IpcInput<C>)
  if (result.ok) return result.value
  throw new AppError(result.error.code, result.error.message)
}

export function listen<E extends IpcEvent>(event: E, listener: (payload: IpcEvents[E]) => void): () => void {
  return bridge.on(event, listener)
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
