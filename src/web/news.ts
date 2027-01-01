/**
 * Hears from the server what has changed, in this tab and on every other device. Nobody listens for a tab
 * that can't be seen; once it can be again, everything on screen is looked up anew.
 */

import type { DataTopic, IpcEvent, IpcEvents } from '@shared/ipc'
import { EVENTS_PATH } from '@shared/web-api'
import { ask, post } from './requests'

type Listener = (payload: never) => void

const groups = new Map<IpcEvent, Set<Listener>>()

export function subscribe<E extends IpcEvent>(event: E, listener: (payload: IpcEvents[E]) => void): () => void {
  const group = groups.get(event) ?? new Set()
  groups.set(event, group)
  group.add(listener as Listener)
  return () => void group.delete(listener as Listener)
}

export function emit<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
  for (const listener of groups.get(event) ?? []) (listener as (payload: IpcEvents[E]) => void)(payload)
}

/** All that can change in a library without the page noticing. */
const TOPICS: DataTopic[] = ['library', 'manga', 'chapters', 'history', 'collections', 'bookmarks', 'notifications', 'stats', 'profile']

/** How long a tab may be out of sight before it stops listening. */
const PATIENCE_MS = 45_000
const RETRY_MS = [2000, 5000, 15_000, 60_000]

let source: EventSource | null = null
let connected = false
/** Something may have happened that nobody has told this page. */
let missed = false
let failures = 0
let hiding: ReturnType<typeof setTimeout> | undefined
let retrying: ReturnType<typeof setTimeout> | undefined
let onBuild: (build: string) => void = () => undefined

/** Whether news arrive by themselves at the moment. */
export const isListening = (): boolean => connected

/** Looks everything on screen up again. */
export function refreshAll(): void {
  emit('data:changed', { topics: TOPICS })
}

async function catchUp(): Promise<void> {
  refreshAll()
  const result = await post('app.bootstrap', undefined)
  if (result.ok) emit('settings:changed', result.value.settings)
}

function disconnect(): void {
  clearTimeout(retrying)
  source?.close()
  source = null
  if (connected) missed = true
  connected = false
}

function connect(): void {
  if (source) return
  clearTimeout(retrying)
  const stream = new EventSource(EVENTS_PATH)
  source = stream
  stream.addEventListener('message', ({ data }: MessageEvent<string>) => {
    const { event, payload } = JSON.parse(data) as { event: IpcEvent | 'server'; payload: unknown }
    if (event !== 'server') return emit(event, payload as never)
    connected = true
    failures = 0
    onBuild((payload as { build: string }).build)
    if (missed) void catchUp()
    missed = false
  })
  stream.addEventListener('error', () => {
    if (source !== stream) return
    missed = true
    connected = false
    // The browser tries again by itself as long as the server doesn't refuse.
    if (stream.readyState !== EventSource.CLOSED) return
    source = null
    const wait = RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]
    retrying = setTimeout(() => {
      // This also finds out whether somebody has been signed out.
      void post('notifications.list', undefined).then(() => document.visibilityState === 'visible' && connect())
    }, wait)
  })
}

/** Starts listening. `changed` is called when the website itself has become a newer one. */
export function startNews(build: string, changed: () => void): void {
  let told = false
  onBuild = (current) => {
    if (current === build || told) return
    told = true
    changed()
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hiding)
    if (document.visibilityState === 'visible') connect()
    else hiding = setTimeout(disconnect, PATIENCE_MS)
  })
  window.addEventListener('online', () => {
    disconnect()
    connect()
  })
  // A page that comes back from the browser's memory has to catch up as well.
  window.addEventListener('pageshow', ({ persisted }) => {
    if (!persisted) return
    disconnect()
    missed = true
    connect()
    void ask('web.hello').catch(() => undefined)
  })
  window.addEventListener('pagehide', disconnect)
  if (document.visibilityState === 'visible') connect()
}
