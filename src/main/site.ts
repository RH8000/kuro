/**
 * The website of a publisher inside Kuro's window, just as it is. Nothing is put into its pages and
 * nothing is taken out of them: Kuro only follows their address and title, to know what is open. The
 * website's own adverts, cookies and questions belong to it, so they are left alone too.
 */

import { app, net, session, shell, WebContentsView, type Input, type Session, type WebContents } from 'electron'
import { APP_NAME, APP_VERSION } from '@shared/app-info'
import { AppError } from '@shared/errors'
import type { SiteInsets, SiteState } from '@shared/ipc'
import { chapterPage, publisherOf } from '@shared/publishers'
import { comboFromEvent, passesWebsite, type KeyPress } from '@shared/shortcuts'
import { log } from './core/log'
import type { MainWindow } from './window'

/** Remembers what the websites store, such as an answer about cookies. */
const KEPT = 'persist:publishers'
/** Stays in memory, for private reading. */
const PRIVATE = 'publishers-private'

/** What a website may do besides showing itself. */
const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write'])

/** How long after a click a website may still open another page because of it. */
const CLICK_LASTS = 5000
/** Signs of life are passed on this often at most. */
const ACTIVITY_EVERY = 2000

const PRESSES = new Set(['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'gestureTap', 'touchEnd'])
const MOVES = new Set(['mouseMove', 'mouseWheel', 'gestureScrollUpdate', 'touchMove'])

/** Chromium's numbers for not getting through to anything at all. */
const NO_CONNECTION = new Set([-105, -106, -109, -118, -130, -137, -138])
const ABORTED = -3

const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

export interface SiteOptions {
  /** Private reading leaves nothing behind. */
  isPrivate: () => boolean
  report: (state: SiteState) => void
  onKey: (press: KeyPress) => void
  onActivity: () => void
  /** Lets the tests answer for the websites. */
  prepare?: (session: Session) => void
}

export class SiteView {
  private view: WebContentsView | null = null
  private isPrivate = false
  private insets: SiteInsets | null = null
  /** The website is showing something in fullscreen. */
  private filling = false
  private wanted = ''
  private title = ''
  private ready = false
  private failure: SiteState['failure'] = null
  private keys: ReadonlySet<string> = new Set()
  private pressedAt = -Infinity
  private toldAt = -Infinity
  private readonly prepared = new WeakSet<Session>()

  constructor(
    private readonly window: MainWindow,
    private readonly options: SiteOptions
  ) {
    const { browser } = window
    browser.on('resize', () => this.arrange())
    // Without the page that put it there, nobody could close the website again.
    browser.webContents.on('did-start-loading', () => this.close())
    app.on('select-client-certificate', (event, contents, _url, _certificates, choose) => {
      if (contents !== this.view?.webContents) return
      event.preventDefault()
      choose()
    })
  }

  /** Shows an address of a publisher. `keys` are the combinations that Kuro wants to hear about. */
  open(address: string, keys: string[]): void {
    if (!publisherOf(address)) throw new AppError('invalid', 'Kuro doesn’t show this website in its own window.')
    this.keys = new Set(keys)
    if (this.view && this.isPrivate !== this.options.isPrivate()) this.close()
    this.view ??= this.create()
    const { webContents } = this.view
    if (this.failure === null && isSamePage(webContents.getURL(), address)) this.tell()
    else this.load(webContents, address)
    this.focus()
  }

  /** Says how much of the window belongs to Kuro on each side. Null hides the website for a while. */
  place(insets: SiteInsets | null): void {
    const hidden = this.insets === null
    this.insets = insets
    this.arrange()
    if (insets !== null && hidden) this.focus()
  }

  /** Hands the keyboard to the website, or takes it back for Kuro. */
  give(keyboard: 'site' | 'kuro'): void {
    if (keyboard === 'site') this.focus()
    else if (this.window.browser.isFocused()) this.window.browser.webContents.focus()
  }

  reload(): void {
    const contents = this.view?.webContents
    if (!contents) return
    if (this.failure === null) contents.reload()
    else this.load(contents, this.wanted)
  }

  close(): void {
    const { view, isPrivate } = this
    if (!view) return
    this.handOver(view)
    this.view = null
    this.insets = null
    this.filling = false
    this.window.browser.contentView.removeChildView(view)
    const { session: used } = view.webContents
    view.webContents.close()
    if (isPrivate) void forget(used)
  }

  /** Forgets cookies and everything else the websites have stored on this computer. */
  async clear(): Promise<void> {
    this.close()
    await forget(session.fromPartition(KEPT))
  }

  // ─── Building it ──────────────────────────────────────────────────────────

  private create(): WebContentsView {
    this.isPrivate = this.options.isPrivate()
    const view = new WebContentsView({
      webPreferences: {
        session: this.session(this.isPrivate ? PRIVATE : KEPT),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
        safeDialogs: true,
        autoplayPolicy: 'document-user-activation-required',
        zoomFactor: this.window.scale,
        devTools: !app.isPackaged
      }
    })
    this.ready = false
    this.pressedAt = -Infinity
    view.setVisible(false)
    this.guard(view.webContents)
    this.follow(view.webContents)
    this.window.browser.contentView.addChildView(view)
    return view
  }

  private session(partition: string): Session {
    const own = session.fromPartition(partition)
    if (this.prepared.has(own)) return own
    this.prepared.add(own)
    // Says who is asking, next to what Chromium says about itself.
    own.setUserAgent(own.getUserAgent().replace(/\bkuro\/\S+/i, `${APP_NAME}/${APP_VERSION}`))
    own.setPermissionRequestHandler((_contents, permission, respond) => respond(ALLOWED.has(permission)))
    own.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission))
    own.setDevicePermissionHandler(() => false)
    own.on('will-download', (event) => event.preventDefault())
    this.options.prepare?.(own)
    return own
  }

  // ─── Keeping it in its place ──────────────────────────────────────────────

  private guard(contents: WebContents): void {
    contents.setWindowOpenHandler(({ url }) => {
      if (publisherOf(url)) this.load(contents, url)
      else this.leaveTo(url)
      return { action: 'deny' }
    })
    const stay = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      if (!event.isMainFrame || publisherOf(event.url)) return
      event.preventDefault()
      this.leaveTo(event.url)
    }
    contents.on('will-navigate', stay)
    contents.on('will-redirect', stay)
    contents.on('will-attach-webview', (event) => event.preventDefault())
    // "Do you want to leave this page?" is a question for browsers with tabs.
    contents.on('will-prevent-unload', (event) => event.preventDefault())
  }

  /** Other websites open in the browser, but only when someone has just clicked. */
  private leaveTo(url: string): void {
    if (performance.now() - this.pressedAt > CLICK_LASTS || !/^https?:$/.test(URL.parse(url)?.protocol ?? '')) return
    this.pressedAt = -Infinity
    shell.openExternal(url).catch((error: unknown) => log.warn('site', 'the browser did not open', error))
  }

  // ─── Following it ─────────────────────────────────────────────────────────

  private load(contents: WebContents, address: string): void {
    this.wanted = address
    this.failure = null
    // The title is still the one of the page before, which would say that this chapter is open.
    this.title = ''
    // How it went arrives as an event as well.
    contents.loadURL(address).catch(() => undefined)
    this.arrange()
    this.tell()
  }

  private follow(contents: WebContents): void {
    let page: string | null = null
    const arrived = (address: string) => {
      this.wanted = address
      // Websites that build their pages as they go keep the old title for a moment.
      if (chapterPage(address) !== page) this.title = ''
      page = chapterPage(address)
      this.tell()
    }
    contents.on('did-navigate', (_event, address) => {
      page = null
      this.title = ''
      arrived(address)
    })
    contents.on('did-navigate-in-page', (_event, address, isMainFrame) => isMainFrame && arrived(address))
    contents.on('page-title-updated', (_event, title, explicitSet) => {
      this.title = explicitSet ? title : ''
      this.tell()
    })
    contents.on('did-start-loading', () => this.tell())
    contents.on('did-stop-loading', () => this.show())
    contents.on('dom-ready', () => this.show())
    contents.on('did-fail-load', (_event, code, description, address, isMainFrame) => {
      if (!isMainFrame || code === ABORTED) return
      log.warn('site', `${publisherOf(address)?.name ?? 'a website'} did not open: ${description}`)
      this.fail(NO_CONNECTION.has(code) || !net.isOnline() ? 'offline' : 'unavailable')
    })
    contents.on('render-process-gone', (_event, { reason }) => {
      if (contents !== this.view?.webContents) return
      log.warn('site', `a website stopped: ${reason}`)
      this.fail('stopped')
    })
    contents.on('enter-html-full-screen', () => this.fill(true))
    contents.on('leave-html-full-screen', () => this.fill(false))
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && this.take(contents, input)) event.preventDefault()
    })
    contents.on('input-event', (_event, { type }) => {
      const now = performance.now()
      if (PRESSES.has(type)) this.pressedAt = now
      else if (!MOVES.has(type)) return
      if (now - this.toldAt < ACTIVITY_EVERY) return
      this.toldAt = now
      this.options.onActivity()
    })
  }

  private show(): void {
    const first = !this.ready
    this.ready = true
    this.arrange()
    if (first) this.focus()
    this.tell()
  }

  private fail(failure: SiteState['failure']): void {
    this.failure = failure
    this.fill(false)
    this.tell()
  }

  private fill(filling: boolean): void {
    this.filling = filling
    this.arrange()
    // Nothing else can be seen, so the keys can't be meant for anything else.
    if (filling) this.focus()
  }

  private tell(): void {
    const contents = this.view?.webContents
    if (!contents || contents.isDestroyed()) return
    const { title, ready, failure, wanted: address } = this
    this.options.report({ address, title, loading: failure === null && contents.isLoadingMainFrame(), ready, failure })
  }

  /** Whether a key press belongs to Kuro. Anything that could be typed is the website's. */
  private take(contents: WebContents, { key, code, control, alt, shift, meta }: Input): boolean {
    const press = { key, code, ctrlKey: control, altKey: alt, shiftKey: shift, metaKey: meta }
    const combo = comboFromEvent(press)
    if (combo === null) return false
    const step = { 'Ctrl+Plus': 1, 'Ctrl+Minus': -1, 'Ctrl+0': 0 }[combo]
    if (step !== undefined) {
      this.zoom(contents, step)
      return true
    }
    // In its own fullscreen, the website is the one to leave with Escape.
    if (!this.keys.has(combo) || !passesWebsite(combo) || (combo === 'Escape' && this.filling)) return false
    this.options.onKey(press)
    return true
  }

  private zoom(contents: WebContents, step: number): void {
    const now = contents.getZoomFactor()
    const next =
      step === 0
        ? this.window.scale
        : step > 0
          ? ZOOM_STEPS.find((factor) => factor > now + 0.01)
          : ZOOM_STEPS.findLast((factor) => factor < now - 0.01)
    if (next) contents.setZoomFactor(next)
  }

  private focus(): void {
    if (this.view && this.view.getVisible() && this.window.browser.isFocused()) this.view.webContents.focus()
  }

  /** Gives the keyboard back to Kuro. A view that disappears would take it along, and no key would do anything. */
  private handOver(view: WebContentsView): void {
    if (view.webContents.isFocused()) this.window.browser.webContents.focus()
  }

  private arrange(): void {
    if (!this.view) return
    const { width, height } = this.window.browser.contentView.getBounds()
    const { insets, filling } = this
    const visible = (filling || insets !== null) && this.ready && this.failure === null
    if (!visible) this.handOver(this.view)
    this.view.setVisible(visible)
    if (filling) this.view.setBounds({ x: 0, y: 0, width, height })
    else if (insets) {
      const [top, right, bottom, left] = [insets.top, insets.right, insets.bottom, insets.left].map((inset) => Math.round(inset * this.window.scale)) as [number, number, number, number]
      this.view.setBounds({ x: left, y: top, width: Math.max(0, width - left - right), height: Math.max(0, height - top - bottom) })
    }
  }
}

/** A chapter keeps its page when the website adds something to the address, such as the language. */
function isSamePage(address: string, wanted: string): boolean {
  if (address === new URL(wanted).href) return true
  const chapter = chapterPage(wanted)
  return chapter !== null && chapter === chapterPage(address)
}

async function forget(used: Session): Promise<void> {
  try {
    await used.clearData()
    await used.clearCache()
  } catch (error) {
    log.warn('site', 'could not forget what a website stored', error)
  }
}
