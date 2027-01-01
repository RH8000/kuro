/**
 * The only bridge between the interface and the rest of the app. The page gets three functions and
 * no access to Node or Electron, and names that are not in the contract go nowhere.
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { EVENT_CHANNEL, INVOKE_CHANNEL, IPC_CHANNELS, IPC_EVENTS, type KuroBridge } from '@shared/ipc'

const channels = new Set<string>(IPC_CHANNELS)
const listeners = new Map<string, Set<(payload: unknown) => void>>(IPC_EVENTS.map((event) => [event, new Set()]))

ipcRenderer.on(EVENT_CHANNEL, (_event, name: string, payload: unknown) => {
  for (const listener of listeners.get(name) ?? []) listener(payload)
})

const bridge: KuroBridge = {
  invoke: (channel, input) =>
    channels.has(channel)
      ? ipcRenderer.invoke(INVOKE_CHANNEL, channel, input)
      : Promise.resolve({ ok: false, error: { message: 'Unknown request.', code: 'invalid' } }),
  on: (event, listener) => {
    const group = listeners.get(event)
    group?.add(listener as (payload: unknown) => void)
    return () => {
      group?.delete(listener as (payload: unknown) => void)
    }
  },
  pathsForFiles: (files) => files.map((file) => webUtils.getPathForFile(file)).filter((path) => path !== '')
}

contextBridge.exposeInMainWorld('kuro', bridge)
