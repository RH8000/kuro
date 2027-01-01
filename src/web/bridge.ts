/**
 * Stands where the preload script of the app is. The interface asks for the same things either way: most of
 * them are answered by the server, and whatever is about the window or the clipboard by the browser itself.
 */

import './polyfills'
import { toAppError } from '@shared/errors'
import type { IpcChannel, IpcInput, IpcOutput, IpcResult, KuroBridge } from '@shared/ipc'
import type { ReaderPayload } from '@shared/types'
import { SHARED_CHANNELS, type SharedChannel } from '@shared/web-api'
import { emit, isListening, refreshAll, subscribe } from './news'
import { saveProgress, sent, unsentPlace } from './outbox'
import { chooseFile, onlyAsks, post, upload } from './requests'

type Local = { [C in IpcChannel]?: (input: IpcInput<C>) => IpcOutput<C> | Promise<IpcOutput<C>> }

const shared = new Set<string>(SHARED_CHANNELS)
const isShared = (channel: IpcChannel): channel is SharedChannel => shared.has(channel)

// ─── What the browser does ──────────────────────────────────────────────────

const PICTURES = 'image/jpeg,image/png,image/webp,image/avif'
const JSON_FILES = '.json,application/json'

/** What has to be chosen on this computer before the server can do anything. */
const TAKES_FILE: Partial<Record<SharedChannel, string>> = {
  'app.pickImage': PICTURES,
  'manga.pickCover': PICTURES,
  'settings.import': JSON_FILES,
  'themes.import': JSON_FILES,
  'import.library': JSON_FILES
}

/** Keeps the screen on while somebody reads, as long as the page can be seen. */
let lock: WakeLockSentinel | null = null
let wantsLight = false
async function holdLight(): Promise<void> {
  if (!wantsLight || lock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return
  try {
    lock = await navigator.wakeLock.request('screen')
    lock.addEventListener('release', () => (lock = null))
    if (!wantsLight) await lock.release()
  } catch {
    // A battery that is nearly empty is a good reason to say no.
  }
}

const local: Local = {
  'app.openExternal': ({ url }) => {
    const target = URL.parse(url)
    // Anything else could start programs.
    if (target?.protocol !== 'https:' && target?.protocol !== 'http:') return { ok: false, message: 'Kuro only opens web addresses.' }
    window.open(target, '_blank', 'noopener,noreferrer')
    return { ok: true, message: null }
  },
  'app.openLicences': () => void window.open('/licenses.txt', '_blank', 'noopener'),
  'app.relaunch': () => window.location.reload(),
  'app.readClipboard': () => navigator.clipboard.readText(),
  'app.writeClipboard': ({ text }) => navigator.clipboard.writeText(text),
  // Every screen has an address of its own, which the browser remembers.
  'app.saveSession': () => undefined,
  'window.setTitleBar': () => undefined,
  'window.setFullscreen': async ({ fullscreen }) => {
    if (fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    else if (!fullscreen && document.fullscreenElement) await document.exitFullscreen()
  },
  'window.setReading': ({ reading }) => {
    wantsLight = reading
    if (reading) void holdLight()
    else void lock?.release()
  }
}

const windowState = () => ({ fullscreen: document.fullscreenElement !== null, maximized: false, focused: document.visibilityState === 'visible' && document.hasFocus() })
const report = () => emit('window:state', windowState())

window.addEventListener('focus', report)
window.addEventListener('blur', report)
document.addEventListener('fullscreenchange', report)
document.addEventListener('visibilitychange', () => {
  // Phones throw pages away without a word, so this may be the last chance to write something down.
  if (document.visibilityState === 'hidden') emit('app:beforeQuit', null)
  else void holdLight()
  report()
})

// ─── Passing requests on ────────────────────────────────────────────────────

const failed = (error: unknown): IpcResult<never> => {
  const { code, message } = toAppError(error)
  return { ok: false, error: { code, message } }
}

/**
 * Leaves out what nobody needs to bring a library over: chapters somebody has never opened. That makes the
 * file of a large library small enough to be sent from a phone.
 */
async function lighten(file: Blob): Promise<Blob> {
  try {
    const data = JSON.parse(await file.text()) as { kind?: unknown; manga?: { chapters: { read: boolean; page: number; bookmarked: boolean; bookmarkedPages: number[] }[] }[] }
    if (data.kind !== 'kuro-library' || !Array.isArray(data.manga)) return file
    const manga = data.manga.map((entry) => ({
      ...entry,
      chapters: entry.chapters.filter(({ read, page, bookmarked, bookmarkedPages }) => read || page > 0 || bookmarked || bookmarkedPages.length > 0)
    }))
    return new Blob([JSON.stringify({ ...data, manga })], { type: 'application/json' })
  } catch {
    // The server says what is wrong with it.
    return file
  }
}

async function withFile<C extends SharedChannel>(channel: C, input: IpcInput<C>, accept: string): Promise<IpcResult<IpcOutput<C>>> {
  // This has to happen right away: browsers only open the dialog in answer to a click.
  const file = await chooseFile(accept)
  try {
    return await post(channel, input as never, file ? [await upload(channel === 'import.library' ? await lighten(file) : file)] : undefined)
  } catch (error) {
    return failed(error)
  }
}

/** Hears about every chapter that has been opened. */
let opened = (_payload: ReaderPayload): void => undefined
export function whenOpened(listener: (payload: ReaderPayload) => void): void {
  opened = listener
}

/** Opens a chapter at the last place somebody got to, even if the server hasn't heard of that yet. */
async function openChapter(input: IpcInput<'reader.open'>): Promise<IpcResult<ReaderPayload>> {
  if (input.ahead) return post('reader.open', input)
  await sent(1000)
  const result = await post('reader.open', input)
  if (!result.ok) return result
  const place = unsentPlace(result.value.chapter.id)
  if (place) Object.assign(result.value.chapter, place)
  opened(result.value)
  return result
}

export const bridge: KuroBridge = {
  invoke: async <C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcResult<IpcOutput<C>>> => {
    const here = local[channel]
    if (here) {
      try {
        return { ok: true, value: (await here(input)) as IpcOutput<C> }
      } catch (error) {
        return failed(error)
      }
    }
    if (!isShared(channel)) return { ok: false, error: { code: 'unavailable', message: 'That only works in the app for Windows.' } }
    if (channel === 'reader.progress') {
      await saveProgress(input as IpcInput<'reader.progress'>)
      if (!isListening()) refreshAll()
      return { ok: true, value: undefined as IpcOutput<C> }
    }
    if (channel === 'reader.open') return (await openChapter(input as IpcInput<'reader.open'>)) as IpcResult<IpcOutput<C>>
    const accept = TAKES_FILE[channel]
    const result = (await (accept ? withFile(channel, input as never, accept) : post(channel, input as never))) as IpcResult<IpcOutput<C>>
    // Usually the server says what has changed. Without a connection for that, it is all looked up again.
    if (!isListening() && !onlyAsks(channel) && channel !== 'reader.tick') refreshAll()
    return result
  },
  on: subscribe,
  pathsForFiles: () => []
}
