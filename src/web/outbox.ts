/**
 * Places in chapters that haven't reached the server yet. They are kept in the browser until they have,
 * so that a tunnel on the way to work, or a tab that is closed in one, costs nobody their page.
 */

import type { Chapter, ProgressUpdate } from '@shared/types'
import { post } from './requests'

const KEY = 'kuro.unsent'
const RETRY_MS = 15_000

interface Unsent {
  /** Somebody else may use this browser next. */
  account: string
  updates: ProgressUpdate[]
}

let account = ''
let sending: Promise<void> | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function read(): ProgressUpdate[] {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Unsent | null
    return stored?.account === account && Array.isArray(stored.updates) ? stored.updates : []
  } catch {
    return []
  }
}

function write(updates: ProgressUpdate[]): void {
  try {
    if (updates.length) localStorage.setItem(KEY, JSON.stringify({ account, updates } satisfies Unsent))
    else localStorage.removeItem(KEY)
  } catch {
    // Without storage, places are only as safe as the connection.
  }
}

const isSame = (a: ProgressUpdate, b: ProgressUpdate) => JSON.stringify(a) === JSON.stringify(b)

/** Sends what is waiting, oldest first. What can't be sent now is tried again later. */
function flush(): Promise<void> {
  sending ??= sendAll().finally(() => {
    sending = null
  })
  return sending
}

async function sendAll(): Promise<void> {
  clearTimeout(timer)
  for (let [next] = read(); next; [next] = read()) {
    const update = next
    const result = await post('reader.progress', update)
    if (!result.ok && (result.error.code === 'offline' || result.error.code === 'unavailable' || result.error.code === 'rate-limited')) {
      timer = setTimeout(() => void flush(), RETRY_MS)
      return
    }
    // Anything else won't get better by asking again. A place that has changed since then is still to be sent.
    write(read().filter((other) => !isSame(other, update)))
  }
}

/** Waits until everything has been sent, but not for longer than that. */
export async function sent(ms: number): Promise<void> {
  if (sending) await Promise.race([sending, new Promise((resolve) => setTimeout(resolve, ms))])
}

/** Where somebody has got to in a chapter, if the server hasn't heard of it yet. */
export function unsentPlace(chapterId: string): Pick<Chapter, 'page' | 'offset'> | null {
  const update = read().find((other) => other.chapterId === chapterId)
  return update ? { page: update.page, offset: update.offset } : null
}

/** Saves how far somebody has got in a chapter. Only the latest place counts. */
export async function saveProgress(update: ProgressUpdate): Promise<void> {
  write([...read().filter(({ chapterId }) => chapterId !== update.chapterId), update])
  // A page that is being closed can't wait for an earlier one to arrive.
  if (document.visibilityState === 'hidden') {
    const result = await post('reader.progress', update)
    if (result.ok) write(read().filter((other) => !isSame(other, update)))
    return
  }
  await flush()
}

/** Sends what was left over from last time. */
export function startOutbox(accountId: string): void {
  account = accountId
  window.addEventListener('online', () => void flush())
  void flush()
}
