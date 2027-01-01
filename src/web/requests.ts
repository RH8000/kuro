/** Talks to the server. All of it goes through here, so there is one place that knows what can go wrong on the way. */

import { AppError } from '@shared/errors'
import { API_PATH, FILES_PATH, MAX_UPLOAD_MB, type ApiChannel, type ApiInput, type ApiOutput, type ApiResult, type WebChannel, type WebContract } from '@shared/web-api'

/** These only ask for something. Asking again does no harm, so that is what happens when an answer got lost. */
const ONLY_ASKING: ReadonlySet<ApiChannel> = new Set<ApiChannel>([
  'app.bootstrap',
  'home.library',
  'home.featured',
  'shelf.get',
  'discover.tags',
  'discover.search',
  'discover.hidden',
  'discover.random',
  'library.list',
  'manga.get',
  'manga.chapters',
  'manga.related',
  'collections.list',
  'reader.open',
  'bookmarks.list',
  'history.list',
  'import.resolve',
  'import.chapterNumbers',
  'webmarks.list',
  'sources.list',
  'stats.report',
  'notifications.list',
  'web.hello',
  'account.devices',
  'catalogue.overview',
  'catalogue.availability',
  'catalogue.offers',
  'admin.overview',
  'admin.people',
  'admin.invites',
  'admin.hidden'
])

/** These have to arrive even if the page is being closed at that very moment. */
const MUST_ARRIVE: ReadonlySet<ApiChannel> = new Set<ApiChannel>(['reader.progress', 'reader.tick', 'reader.close', 'settings.update', 'manga.setReader'])

/** How long to wait before asking again. A server that is being updated is back after a few seconds. */
const PAUSES = [400, 1800, 4000]

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Answer<C extends ApiChannel> = ApiResult<ApiOutput<C>>

let signedOut = (): void => undefined
/** What to do when the server doesn't know this browser any more. */
export function whenSignedOut(act: () => void): void {
  signedOut = act
}

const lost = (): ApiResult<never> => ({
  ok: false,
  error: navigator.onLine
    ? { code: 'unavailable', message: 'Kuro’s server doesn’t answer at the moment. Try again in a few seconds.' }
    : { code: 'offline', message: 'You’re offline. Connect to the internet and try again.' }
})

/** One attempt. Null when nothing came back that Kuro itself has said. */
async function send<C extends ApiChannel>(channel: C, body: string): Promise<Answer<C> | null> {
  try {
    const response = await fetch(API_PATH + channel, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: MUST_ARRIVE.has(channel) && body.length < 30_000 })
    if (response.headers.get('content-type')?.startsWith('application/json') !== true) return null
    const answer = (await response.json()) as Answer<C>
    if (response.status === 401) signedOut()
    return answer
  } catch {
    return null
  }
}

/** Sends a request, and says what came of it without ever throwing. */
export async function post<C extends ApiChannel>(channel: C, input: ApiInput<C>, files?: string[]): Promise<Answer<C>> {
  const body = JSON.stringify({ input, files })
  for (let attempt = 0; ; attempt++) {
    const answer = await send(channel, body)
    if (answer) {
      if (answer.ok && answer.download) fetchFile(answer.download)
      return answer
    }
    const wait = PAUSES[attempt]
    if (wait === undefined || !navigator.onLine || !ONLY_ASKING.has(channel)) return lost()
    await pause(wait)
  }
}

export const onlyAsks = (channel: ApiChannel): boolean => ONLY_ASKING.has(channel)

type Input<C extends WebChannel> = WebContract[C]['in'] extends void ? [] : [input: WebContract[C]['in']]

/** Asks for something only the website has. Failures are thrown, with a message that can be shown as it is. */
export async function ask<C extends WebChannel>(channel: C, ...input: Input<C>): Promise<WebContract[C]['out']> {
  const result = await post(channel, input[0] as ApiInput<C>)
  if (result.ok) return result.value as WebContract[C]['out']
  throw new AppError(result.error.code, result.error.message)
}

// ─── Files ──────────────────────────────────────────────────────────────────

/** Lets somebody choose a file. Resolves to null if they have thought better of it. */
export function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    // Some browsers forget about a field that isn't part of the page.
    input.hidden = true
    document.body.append(input)
    const done = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => done(null), { once: true })
    input.click()
  })
}

/** Sends a file ahead, and returns the name the server has given it. */
export async function upload(file: File): Promise<string> {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new AppError('invalid', `That file is larger than ${MAX_UPLOAD_MB} MB.`)
  let result: ApiResult<{ token: string }>
  try {
    const response = await fetch(FILES_PATH, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file })
    result = (await response.json()) as ApiResult<{ token: string }>
  } catch {
    const failure = lost()
    throw new AppError('unavailable', failure.ok ? '' : failure.error.message)
  }
  if (!result.ok) throw new AppError(result.error.code, result.error.message)
  return result.value.token
}

/** Hands a file over to the browser, which puts it where its downloads go. */
function fetchFile({ token, name }: { token: string; name: string }): void {
  const link = document.createElement('a')
  link.href = `${FILES_PATH}/${token}`
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
}
