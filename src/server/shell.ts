/**
 * What takes the place of the window on a server. Where the app would open a dialog, a request has already
 * brought the file along, and where it would save one, the answer says where to fetch it.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { readFile, writeFile } from 'node:fs/promises'
import type { Shell } from '@main/ipc/handlers'
import { APP_VERSION } from '@shared/app-info'
import { AppError } from '@shared/errors'
import type { Files } from './files'

export interface Luggage {
  userId: string
  /** Files that came with the request and that nobody has asked for yet. */
  files: string[]
  /** A file that goes with the answer. */
  download: { token: string; name: string } | null
}

/** What belongs to the request that is being answered. Handlers don't know that there are others. */
export const luggage = new AsyncLocalStorage<Luggage>()

const notHere = (): never => {
  throw new AppError('unavailable', 'That only works in the app for Windows.')
}

export function createShell(files: Files): Shell {
  return {
    version: APP_VERSION,
    isPortable: false,
    isDevelopment: false,
    isOnline: () => true,
    pickFiles: async () => luggage.getStore()?.files.slice() ?? [],
    saveFile: async ({ name }) => {
      const own = luggage.getStore()
      if (!own) return null
      const { token, path } = files.prepare(own.userId, name)
      own.download = { token, name }
      return path
    },
    readText: (path) => readFile(path, 'utf8'),
    writeText: (path, text) => writeFile(path, text),
    openExternal: notHere,
    openFolder: notHere,
    openLicences: notHere,
    relaunch: notHere,
    readClipboard: notHere,
    writeClipboard: notHere,
    copyIcon: notHere,
    setTitleBar: notHere,
    setFullscreen: notHere,
    setReading: notHere,
    site: { open: notHere, place: notHere, give: notHere, reload: notHere, close: notHere, clear: notHere },
    sessionSaved: notHere,
    updates: { state: notHere, check: notHere, install: notHere }
  }
}
