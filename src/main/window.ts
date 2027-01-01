/** The main window, the tray icon, and the rules that keep the page inside its box. */

import { join } from 'node:path'
import { app, BrowserWindow, Menu, nativeImage, screen, session, Tray, type Rectangle } from 'electron'
import { APP_NAME } from '@shared/app-info'
import { EVENT_CHANNEL, type IpcEvent, type IpcEvents } from '@shared/ipc'
import type { Settings } from '@shared/settings'
import type { LaunchFile } from './core/launch'
import { log } from './core/log'
import { APP_ORIGIN } from './protocols'

/** Height of the app's own top bar; the native window buttons are centred in it. */
export const TITLE_BAR_HEIGHT = 56

const MIN_SIZE = { width: 940, height: 600 }
/** How long the page gets to save its place before the window closes regardless. */
const FLUSH_TIMEOUT = 1500

export interface WindowOptions {
  preload: string
  icon: string
  /** Address of the development server, or null for the built interface. */
  devUrl: string | null
  launch: LaunchFile
  settings: () => Settings | null
  startHidden: boolean
}

export class MainWindow {
  readonly browser: BrowserWindow
  private tray: Tray | null = null
  private quitting = false
  private closed = false
  private flushed: (() => void) | null = null
  private titleBar: { color: string; symbolColor: string }
  private crashes = 0

  constructor(private readonly options: WindowOptions) {
    const { launch } = options
    const { background, symbols, maximized, scale } = launch.current
    this.titleBar = { color: '#00000000', symbolColor: symbols }
    const bounds = visibleBounds(launch.current.bounds)
    this.browser = new BrowserWindow({
      ...(bounds ?? { width: 1380, height: 880 }),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: APP_NAME,
      icon: options.icon,
      backgroundColor: background,
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...this.titleBar, height: Math.round(TITLE_BAR_HEIGHT * scale) },
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        zoomFactor: scale,
        devTools: !app.isPackaged
      }
    })
    if (maximized) this.browser.maximize()
    this.guard()
    this.follow()
    this.browser.once('ready-to-show', () => {
      if (!options.startHidden) this.show()
      else if (!this.tray) this.browser.minimize()
    })
    void this.browser.loadURL(options.devUrl ?? `${APP_ORIGIN}/`).catch((error: unknown) => {
      if (!this.closed) log.error('window', 'could not load the interface', error)
    })
  }

  // ─── Safety ───────────────────────────────────────────────────────────────

  private guard(): void {
    const { webContents } = this.browser
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    webContents.on('will-navigate', (event) => event.preventDefault())
    webContents.on('will-redirect', (event) => event.preventDefault())
    webContents.on('will-attach-webview', (event) => event.preventDefault())
    webContents.on('render-process-gone', (_event, details) => {
      log.error('window', `the interface stopped: ${details.reason} (${details.exitCode})`)
      if (this.quitting || details.reason === 'clean-exit' || ++this.crashes > 3) return
      this.browser.webContents.reload()
    })
    webContents.on('did-finish-load', () => {
      void webContents.setVisualZoomLevelLimits(1, 1)
      webContents.setZoomFactor(this.options.launch.current.scale)
    })
  }

  // ─── Following the window around ──────────────────────────────────────────

  private follow(): void {
    const { browser } = this
    const report = () => {
      if (this.closed) return
      this.send('window:state', {
        fullscreen: browser.isFullScreen(),
        maximized: browser.isMaximized(),
        focused: browser.isFocused()
      })
    }
    for (const event of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'focus', 'blur'] as const) {
      browser.on(event as 'focus', report)
    }
    const remember = () => {
      if (browser.isMinimized() || browser.isFullScreen() || !browser.isVisible()) return
      this.options.launch.update({ bounds: browser.getNormalBounds(), maximized: browser.isMaximized() })
    }
    let timer: NodeJS.Timeout | null = null
    const rememberSoon = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(remember, 400)
    }
    for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) browser.on(event as 'resize', rememberSoon)
    browser.on('minimize', () => {
      if (this.options.settings()?.general.minimizeToTray && this.tray) browser.hide()
    })
    browser.on('close', (event) => {
      if (timer) clearTimeout(timer)
      remember()
      if (this.quitting) return
      event.preventDefault()
      if (this.options.settings()?.general.closeToTray && this.tray) browser.hide()
      else app.quit()
    })
    browser.on('closed', () => {
      this.closed = true
      if (timer) clearTimeout(timer)
    })
  }

  send<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
    if (!this.closed && !this.browser.webContents.isDestroyed()) this.browser.webContents.send(EVENT_CHANNEL, event, payload)
  }

  show(): void {
    if (this.closed) return
    if (this.browser.isMinimized()) this.browser.restore()
    this.browser.show()
    this.browser.focus()
  }

  /** Lets the page save where the reader was, then closes for good. */
  async close(): Promise<void> {
    if (this.closed) return
    this.quitting = true
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FLUSH_TIMEOUT)
      this.flushed = () => {
        clearTimeout(timer)
        resolve()
      }
      this.send('app:beforeQuit', null)
    })
    this.tray?.destroy()
    this.tray = null
    if (!this.closed) this.browser.destroy()
  }

  readyToClose(): void {
    this.flushed?.()
  }

  // ─── Appearance ───────────────────────────────────────────────────────────

  setTitleBar(color: string, symbolColor: string): void {
    this.titleBar = { color, symbolColor }
    this.applyTitleBar()
  }

  /** How large the interface is drawn, which is also what its own measurements have to be multiplied by. */
  get scale(): number {
    return this.options.launch.current.scale
  }

  setScale(scale: number): void {
    this.options.launch.update({ scale })
    this.browser.webContents.setZoomFactor(scale)
    this.applyTitleBar()
  }

  private applyTitleBar(): void {
    if (this.closed) return
    this.browser.setTitleBarOverlay({ ...this.titleBar, height: Math.round(TITLE_BAR_HEIGHT * this.options.launch.current.scale) })
  }

  // ─── Tray ─────────────────────────────────────────────────────────────────

  updateTray(settings: Settings): void {
    const wanted = settings.general.minimizeToTray || settings.general.closeToTray || settings.general.startMinimized
    if (!wanted) {
      this.tray?.destroy()
      this.tray = null
      return
    }
    if (this.tray) return
    this.tray = new Tray(nativeImage.createFromPath(this.options.icon))
    this.tray.setToolTip(APP_NAME)
    this.tray.on('click', () => this.show())
    const run = (command: IpcEvents['app:command']) => () => {
      this.show()
      this.send('app:command', command)
    }
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Open ${APP_NAME}`, click: () => this.show() },
        { label: 'Continue reading', click: run({ command: 'continue' }) },
        { label: 'Import manga…', click: run({ command: 'import' }) },
        { label: 'Downloads', click: run({ command: 'downloads' }) },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() }
      ])
    )
  }
}

/** Remembered positions are only used while a screen still shows them. */
function visibleBounds(bounds: Rectangle | null): Rectangle | null {
  if (!bounds) return null
  const { workArea } = screen.getDisplayMatching(bounds)
  const overlap = {
    x: Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x),
    y: Math.min(bounds.y + bounds.height, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y)
  }
  if (overlap.x < 200 || overlap.y < 120) return null
  return {
    ...bounds,
    width: Math.min(bounds.width, workArea.width),
    height: Math.min(bounds.height, workArea.height)
  }
}

/** The page may enter fullscreen and copy text. Everything else a website could ask for is refused. */
export function restrictPermissions(devUrl: string | null): void {
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write'])
  const { defaultSession } = session
  defaultSession.setPermissionRequestHandler((_contents, permission, respond) => respond(allowed.has(permission)))
  defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
  defaultSession.setDevicePermissionHandler(() => false)
  // The interface gets its data through IPC and its pictures through a private scheme, so any
  // web request from the page itself would be a mistake or an attack.
  const devHost = devUrl ? new URL(devUrl).host : null
  defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, respond) => {
    respond({ cancel: devHost === null || new URL(details.url).host !== devHost })
  })
}

export const iconPath = (resources: string): string => join(resources, 'icon.ico')
