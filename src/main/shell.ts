/** Everything the services need from Windows, done through Electron. */

import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import {
  app,
  clipboard,
  dialog,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  safeStorage,
  session,
  shell as desktop,
  type Session
} from 'electron'
import { APP_NAME, APP_VERSION, HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import type { Settings } from '@shared/settings'
import type { AppNotification } from '@shared/types'
import type { Shell } from './ipc/handlers'
import type { FetchLike } from './net/http'
import type { Cipher } from './services/credentials'
import type { SiteView } from './site'
import type { AppUpdates } from './updater'
import type { MainWindow } from './window'

/** Set by the portable launcher to the real location of the .exe, which itself runs from a temporary folder. */
const portableFile = process.env.PORTABLE_EXECUTABLE_FILE
export const isPortable = app.isPackaged && !!portableFile

const MAX_TEXT_FILE = 200 * 1024 * 1024

/** The portable version keeps its data beside itself, so it can live on a USB stick. */
export function dataFolder(): string {
  if (process.env.KURO_DATA_DIR) return process.env.KURO_DATA_DIR
  if (isPortable) return join(dirname(portableFile!), `${APP_NAME} Data`)
  // Work on the source code must never touch the library of the installed app.
  return join(app.getPath('appData'), app.isPackaged ? APP_NAME : `${APP_NAME} (development)`)
}

export const cipher: Cipher = {
  available: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptStringAsync(text),
  decrypt: async (data) => (await safeStorage.decryptStringAsync(Buffer.from(data))).result
}

/**
 * Requests to manga providers use their own session: nothing they send is stored on disk or
 * shared with the interface, and Windows proxy settings and certificates apply as usual.
 */
export function createFetch(): FetchLike {
  const network = session.fromPartition('kuro-net', { cache: false })
  network.setUserAgent(HTTP_USER_AGENT)
  network.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  return (url, init) => (init?.redirect === 'manual' ? fetchOnce(network, url, init) : network.fetch(url, init))
}

/** Hands a redirect back instead of following it, where Electron's own `fetch` would only fail. */
function fetchOnce(network: Session, url: string, { headers, signal }: RequestInit): Promise<Response> {
  const { promise, resolve, reject } = Promise.withResolvers<Response>()
  const request = net.request({ url, session: network, redirect: 'manual', credentials: 'omit' })
  new Headers(headers).forEach((value, name) => request.setHeader(name, value))
  request.on('redirect', (status, _method, address) => resolve(new Response(null, { status, headers: { Location: address } })))
  request.on('response', (reply) => {
    const { statusCode: status } = reply
    try {
      const received = new Headers()
      for (const [name, value] of Object.entries(reply.headers)) received.set(name, Array.isArray(value) ? value.join(', ') : value)
      const body = [204, 205, 304].includes(status) ? null : (Readable.toWeb(reply as unknown as Readable) as ReadableStream)
      resolve(new Response(body, { status, headers: received }))
    } catch (error) {
      reject(error)
      request.abort()
    }
  })
  request.on('error', reject)
  const stop = () => {
    reject(signal!.reason)
    request.abort()
  }
  if (signal?.aborted) stop()
  else {
    signal?.addEventListener('abort', stop, { once: true })
    request.end()
  }
  return promise
}

export function createShell(window: MainWindow, site: SiteView, updates: () => AppUpdates, settings: () => Settings): Shell {
  let blocker: number | null = null

  return {
    version: APP_VERSION,
    isPortable,
    isDevelopment: !app.isPackaged,
    isOnline: () => net.isOnline(),
    openExternal: (url) => desktop.openExternal(url),
    openFolder: async (path) => {
      await mkdir(path, { recursive: true }).catch(() => undefined)
      const problem = await desktop.openPath(path)
      if (problem) throw new AppError('unavailable', 'Windows could not open that folder.')
    },
    openLicences: async () => {
      const directory = app.isPackaged ? dirname(process.execPath) : app.getAppPath()
      const problem = await desktop.openPath(join(directory, 'THIRD-PARTY-LICENSES.txt'))
      if (problem) throw new AppError('unavailable', 'Windows could not open the licence file.')
    },
    relaunch: () => {
      app.relaunch(isPortable ? { execPath: portableFile } : undefined)
      app.quit()
    },
    readClipboard: async () => (await clipboard.readText()).slice(0, 100_000),
    writeClipboard: async (text) => {
      await clipboard.writeText(text)
    },
    pickFiles: async ({ title, filters, folder, multiple, current }) => {
      const result = await dialog.showOpenDialog(window.browser, {
        title,
        filters,
        defaultPath: current,
        properties: [folder ? 'openDirectory' : 'openFile', ...(multiple ? (['multiSelections'] as const) : [])]
      })
      return result.canceled ? [] : result.filePaths
    },
    saveFile: async ({ title, name, filters }) => {
      const result = await dialog.showSaveDialog(window.browser, {
        title,
        filters,
        defaultPath: join(app.getPath('documents'), name)
      })
      return result.canceled || !result.filePath ? null : result.filePath
    },
    readText: async (path) => {
      if ((await stat(path)).size > MAX_TEXT_FILE) throw new AppError('invalid', 'That file is too large.')
      return readFile(path, 'utf8')
    },
    writeText: (path, text) => writeFile(path, text),
    copyIcon: (path) => copyFile(join(import.meta.dirname, '../../resources/icon.png'), path),
    setTitleBar: (color, symbolColor) => window.setTitleBar(color, symbolColor),
    setFullscreen: (fullscreen) => window.browser.setFullScreen(fullscreen),
    setReading: (reading) => {
      const wanted = reading && settings().reader.keepAwake
      if (wanted && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep')
      if (!wanted && blocker !== null) {
        powerSaveBlocker.stop(blocker)
        blocker = null
      }
    },
    site,
    sessionSaved: () => window.readyToClose(),
    updates: {
      state: () => updates().state(),
      check: () => updates().check(),
      install: () => updates().install()
    }
  }
}

/** Windows starts Kuro at sign-in only while the setting is on. */
export function applyLoginItem(settings: Settings): void {
  if (!app.isPackaged) return
  const { launchOnStartup, startMinimized } = settings.general
  app.setLoginItemSettings({
    openAtLogin: launchOnStartup,
    path: isPortable ? portableFile : process.execPath,
    args: startMinimized ? ['--hidden'] : []
  })
}

export function showNotification(notification: AppNotification, window: MainWindow, icon: string): void {
  if (!Notification.isSupported()) return
  const popup = new Notification({ title: notification.title, body: notification.body, icon: nativeImage.createFromPath(icon) })
  popup.on('click', () => {
    window.show()
    const { kind, mangaId } = notification
    if (mangaId) window.send('app:command', { command: 'open', mangaId })
    else if (kind === 'download_complete' || kind === 'download_failed') window.send('app:command', { command: 'downloads' })
  })
  popup.show()
}

/** Reading time stops counting while the computer is locked or asleep. */
export function watchAway(window: MainWindow): void {
  const report = (away: boolean) => () => window.send('system:away', { away })
  powerMonitor.on('lock-screen', report(true))
  powerMonitor.on('suspend', report(true))
  powerMonitor.on('unlock-screen', report(false))
  powerMonitor.on('resume', report(false))
}
