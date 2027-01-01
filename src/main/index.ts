/**
 * Where Kuro starts. The window and the database open side by side, so the logo is on screen while
 * the library is still being read; background work waits until the interface is up.
 */

import { join } from 'node:path'
import { app, dialog, ipcMain, Menu, net, session, type Session } from 'electron'
import { APP_ID, APP_NAME } from '@shared/app-info'
import { INVOKE_CHANNEL } from '@shared/ipc'
import type { Settings } from '@shared/settings'
import { resolveTheme } from '@shared/themes'
import { LaunchFile } from './core/launch'
import { log, startLog } from './core/log'
import { createPaths, ensurePaths, type AppPaths } from './core/paths'
import { openDatabase, type DbConnection } from './db/client'
import { createHandlers } from './ipc/handlers'
import { createRouter } from './ipc/router'
import { createKernel, type Kernel, type KernelOptions } from './kernel'
import { startMedia } from './media/client'
import type { FetchLike } from './net/http'
import { APP_ORIGIN, registerSchemes, serveApp, serveImages } from './protocols'
import { applyPendingRestore, recoverFromBackup, setDatabaseAside } from './services/backups'
import {
  applyLoginItem,
  cipher,
  createFetch,
  createShell,
  dataFolder,
  isPortable,
  showNotification,
  watchAway
} from './shell'
import { SiteView } from './site'
import { AppUpdates } from './updater'
import { startWeb } from './web/client'
import { iconPath, MainWindow, restrictPermissions } from './window'

/** How long closing may take before Kuro exits regardless. */
const SHUTDOWN_LIMIT = 6000
/** Update checks, folder scans and the like begin this long after the interface has loaded. */
const BACKGROUND_DELAY = 2500

const root = import.meta.dirname
const devUrl = app.isPackaged ? null : (process.env.ELECTRON_RENDERER_URL ?? null)
const icon = iconPath(join(root, '../../resources'))

const data = dataFolder()
app.setName(APP_NAME)
app.setPath('userData', data)
// Chromium's own files stay out of the way of the library.
app.setPath('sessionData', join(data, 'browser'))

process.on('uncaughtException', (error) => log.error('app', 'uncaught error', error))
process.on('unhandledRejection', (error) => log.error('app', 'unhandled rejection', error))

if (app.requestSingleInstanceLock()) {
  app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath)
  app.enableSandbox()
  registerSchemes()
  const launch = new LaunchFile(data)
  if (!launch.current.hardwareAcceleration) app.disableHardwareAcceleration()
  void app.whenReady().then(() => start(launch))
} else {
  app.quit()
}

async function start(launch: LaunchFile): Promise<void> {
  Menu.setApplicationMenu(null)
  const paths = createPaths(data)
  await ensurePaths(paths)
  startLog(paths.logs)
  restrictPermissions(devUrl)

  const backend = startBackend(paths)
  const kernel = backend.then((parts) => parts.kernel)
  serveApp(session.defaultSession, join(root, '../renderer'), () => launch.current)
  serveImages(session.defaultSession, kernel)

  let settings: Kernel['settings'] | null = null
  const window = new MainWindow({
    preload: join(root, '../preload/index.cjs'),
    icon,
    devUrl,
    launch,
    settings: () => settings?.current ?? null,
    startHidden: process.argv.includes('--hidden')
  })
  app.on('second-instance', () => window.show())
  watchAway(window)

  let updates: AppUpdates | null = null
  const handlers = kernel.then((ready) => {
    settings = ready.settings
    updates = new AppUpdates(ready.events, ready.notifications, {
      isPackaged: app.isPackaged,
      isPortable,
      isOnline: () => net.isOnline(),
      enabled: () => ready.settings.current.general.checkForUpdates
    })
    connect(ready, window, launch)
    const site = new SiteView(window, {
      isPrivate: () => ready.settings.current.privacy.privateMode,
      report: (state) => window.send('site:state', state),
      onKey: (press) => window.send('site:key', press),
      onActivity: () => window.send('site:activity', null),
      prepare: standInWebsites
    })
    return createHandlers(ready, createShell(window, site, () => updates!, () => ready.settings.current))
  })
  ipcMain.handle(INVOKE_CHANNEL, createRouter(handlers, devUrl ? [APP_ORIGIN, new URL(devUrl).origin] : [APP_ORIGIN]))

  quitCleanly(async () => {
    await window.close()
    updates?.stop()
    const parts = await backend
    await parts.kernel.stop()
    await parts.connection.close()
  })

  window.browser.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        await (await kernel).start()
        updates?.start()
      } catch (error) {
        log.error('app', 'background work could not start', error)
      }
    }, BACKGROUND_DELAY)
  })

  try {
    await handlers
  } catch (error) {
    log.error('app', 'could not start', error)
    dialog.showErrorBox(`${APP_NAME} could not start`, error instanceof Error ? error.message : String(error))
    app.exit(1)
  }
}

async function startBackend(paths: AppPaths): Promise<{ kernel: Kernel; connection: DbConnection }> {
  if (await applyPendingRestore(paths)) log.info('backup', 'a backup was restored')
  const connection = await openLibrary(paths)
  const kernel = await createKernel({
    paths,
    db: connection.db,
    media: startMedia(new URL('./media-worker.js', import.meta.url), paths.scratch),
    web: startWeb(new URL('./web-worker.js', import.meta.url)),
    fetch: createFetch(),
    cipher,
    openBrowser: async (url) => {
      const { shell } = await import('electron')
      await shell.openExternal(url)
    },
    isOnline: () => net.isOnline(),
    ...standIns()
  })
  return { kernel, connection }
}

/** Opens the database, and offers a way back if the file turns out to be damaged. */
async function openLibrary(paths: AppPaths): Promise<DbConnection> {
  const worker = new URL('./db-worker.js', import.meta.url)
  try {
    return await openDatabase(worker, paths.database)
  } catch (error) {
    log.error('database', 'could not be opened', error)
    if (error instanceof Error && error.name === 'NewerDatabaseError') throw error
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: APP_NAME,
      message: 'Your library could not be opened.',
      detail:
        'The library file seems to be damaged. Kuro can go back to the most recent backup, or start again with an empty library. ' +
        'Either way, the damaged file is kept.',
      buttons: ['Restore latest backup', 'Start empty', 'Quit'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    })
    if (response === 2) {
      app.exit(0)
      throw error
    }
    await setDatabaseAside(paths)
    if (response === 0 && !(await recoverFromBackup(paths))) {
      await dialog.showMessageBox({
        type: 'info',
        title: APP_NAME,
        message: 'There is no usable backup.',
        detail: 'Kuro will start with an empty library. If you keep backups in another folder, restore one from Settings.'
      })
    }
    return openDatabase(worker, paths.database)
  }
}

/** Keeps the window in step with the services and settings. */
function connect(kernel: Kernel, window: MainWindow, launch: LaunchFile): void {
  const { settings, events, notifications } = kernel
  events.subscribe((event, payload) => window.send(event, payload))
  notifications.showDesktop = (notification) => showNotification(notification, window, icon)
  const follow = ({ general, appearance }: Settings) => {
    const theme = settings.themes.find((candidate) => candidate.id === appearance.theme) ?? settings.themes[0]!
    const { background, text, textMuted, accent } = resolveTheme(theme, appearance.accent, appearance.background).colors
    launch.update({
      hardwareAcceleration: general.hardwareAcceleration,
      animate: general.startupAnimation,
      background,
      text,
      accent,
      symbols: textMuted
    })
    window.browser.setBackgroundColor(background)
    if (launch.current.scale !== appearance.uiScale) window.setScale(appearance.uiScale)
    window.updateTray(settings.current)
  }
  follow(settings.current)
  settings.onChange((next, previous) => {
    follow(next)
    if (JSON.stringify(next.general) !== JSON.stringify(previous.general)) applyLoginItem(next)
  })
}

/** Lets everything finish writing before the app goes away, but never hangs. */
function quitCleanly(shutDown: () => Promise<void>): void {
  let state: 'running' | 'closing' | 'done' = 'running'
  app.on('before-quit', (event) => {
    if (state === 'done') return
    event.preventDefault()
    if (state === 'closing') return
    state = 'closing'
    const limit = new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_LIMIT))
    void Promise.race([shutDown().catch((error: unknown) => log.error('app', 'shutdown', error)), limit]).then(() => {
      state = 'done'
      app.quit()
    })
  })
}

/** The end-to-end tests run against a pretend MangaDex and never leave this computer. The packaged app ignores this. */
const standIn = app.isPackaged ? undefined : process.env.KURO_STAND_IN

/** Where the tests answer for a website, under its real address. */
function standInFor(address: string): string {
  const { hostname, host, pathname, search } = new URL(address)
  return hostname === '127.0.0.1' ? address : `${standIn}/websites/${host}${pathname}${search}`
}

function standInWebsites(own: Session): void {
  if (!standIn) return
  // The session of Kuro's own page may not reach any server at all, so this one asks for it.
  const network = session.fromPartition('stand-in', { cache: false })
  network.setUserAgent(own.getUserAgent())
  own.protocol.handle('https', ({ url }) => network.fetch(standInFor(url)))
}

function standIns(): Partial<KernelOptions> {
  if (!standIn) return {}
  const address = standIn
  const real = createFetch()
  const fetch: FetchLike = (url, init) => {
    const target = standInFor(url.replace('https://uploads.mangadex.org', address))
    const headers = new Headers(init?.headers)
    // Chromium drops requests that would tell a server without encryption about a page with it.
    if (target !== url) headers.delete('Referer')
    return real(target, { ...init, headers })
  }
  return {
    fetch,
    endpoints: {
      mangadex: { api: address, reportUrl: `${address}/report`, requestsPerSecond: 500 },
      peppercarrot: `${address}/peppercarrot`,
      gaia: `${address}/gaia`,
      ndl: `${address}/ndl`,
      anilist: { api: `${address}/anilist` }
    }
  }
}
