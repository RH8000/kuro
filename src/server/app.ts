/** Answers everything a browser asks for. What there is to ask for is decided here, and who may do so. */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { log } from '@main/core/log'
import { loadPicture, statusOf } from '@main/services/pictures'
import { APP_VERSION } from '@shared/app-info'
import { AppError, toAppError } from '@shared/errors'
import { KURO_SOURCE, makeId, splitId } from '@shared/ids'
import type { IpcEvents } from '@shared/ipc'
import {
  API_PATH,
  EVENTS_PATH,
  FILES_PATH,
  IMAGES_PATH,
  MAX_UPLOAD_MB,
  WEB_EVENTS,
  type ApiChannel,
  type ApiResult,
  type Hello,
  type WebChannel,
  type WebContract
} from '@shared/web-api'
import { SESSION_LIFE, toAccount, type Accounts, type Session, type User } from './accounts'
import type { Admin } from './admin'
import { readerOf } from './catalogue/source'
import type { Config } from './config'
import type { Engine } from './engine'
import { discard, type Files } from './files'
import { deviceOf, originOf, readBody, readCookie, Refusal, sendJson, sendText, writeCookie } from './http'
import type { Libraries } from './libraries'
import { Budget } from './limits'
import { isOwn, isShared, readInput, readRequest } from './schemas'
import { luggage, type Luggage } from './shell'
import type { Site } from './site'

const MB = 1024 * 1024
const MAX_CALL = 4 * MB
const MAX_HOOK = 5 * MB
const HEARTBEAT = 25_000
const MAX_LISTENERS = 12
/** More than that, and a page that is listening has stopped doing so. */
const MAX_WAITING = 2 * MB

/** What somebody can ask for before they have come in. */
const OUTSIDE: ReadonlySet<ApiChannel> = new Set<ApiChannel>(['web.hello', 'account.start', 'account.signIn', 'account.recover'])

/** What puts something into a library that somebody would miss. Guests who do none of this are forgotten soon. */
const KEEPS: ReadonlySet<ApiChannel> = new Set<ApiChannel>([
  'library.add',
  'library.setStatus',
  'library.setFavourite',
  'reader.progress',
  'chapters.setRead',
  'chapters.setReadUpTo',
  'chapters.setBookmarked',
  'bookmarks.toggle',
  'collections.create',
  'import.commit',
  'import.library',
  'manga.setRating',
  'manga.setNotes',
  'manga.setCurrentChapter',
  'profile.update',
  'themes.save'
])

/** What makes more work than the rest, and how much more. */
const COSTS: Partial<Record<ApiChannel, number>> = {
  'import.resolve': 15,
  'import.commit': 15,
  'import.library': 40,
  'export.library': 15,
  'library.checkUpdates': 10,
  'manga.refresh': 5,
  'manga.pickCover': 5,
  'app.pickImage': 5,
  'reader.retryPages': 5,
  'catalogue.availability': 3,
  'discover.search': 2,
  'admin.examine': 10,
  'admin.checkRegistry': 10
}

const PICTURES = new Set(['cover', 'remote', 'page', 'asset'])
/** These belong to one person, so a browser that somebody else signs in with has to ask again. */
const PERSONAL = new Set(['cover', 'asset'])

export interface AppOptions {
  config: Config
  /** Where browsers find the website. */
  origin: URL
  engine: Engine
  accounts: Accounts
  libraries: Libraries
  files: Files
  site: Site
  admin: Admin
}

/** One request to the interface for pages, and what its answer has to do with who is signed in. */
interface Visit {
  session: Session | null
  /** What the browser has shown to say who it is. */
  token: string | null
  address: string
  device: string
  /** Signs the browser in, or out again with null. */
  remember(token: string | null): void
}

type Own = { [C in WebChannel]: (input: WebContract[C]['in'], visit: Visit) => WebContract[C]['out'] | Promise<WebContract[C]['out']> }

export class App {
  private readonly cookie: { name: string; secure: boolean; seconds: number }
  private readonly hosts: ReadonlySet<string>
  private readonly origins: ReadonlySet<string>
  private readonly headers: Record<string, string>
  private readonly calls = new Budget(25, 400)
  private readonly pictures = new Budget(80, 1200)
  private readonly uploads = new Budget(0.2, 12)
  /** Requests by people who haven't come in, and for the website itself. */
  private readonly strangers = new Budget(3, 60)
  private readonly visitors = new Budget(50, 600)
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly own: Own

  constructor(private readonly options: AppOptions) {
    const { origin } = options
    const secure = origin.protocol === 'https:'
    // The name makes browsers insist that only this very host has set it, and only over an encrypted connection.
    this.cookie = { name: secure ? '__Host-kuro' : 'kuro', secure, seconds: SESSION_LIFE / 1000 }
    const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    const hosts = isHere ? ['localhost', '127.0.0.1', '[::1]'].map((name) => `${name}${origin.port ? `:${origin.port}` : ''}`) : [origin.host]
    this.hosts = new Set(hosts)
    this.origins = new Set(hosts.map((host) => `${origin.protocol}//${host}`))
    this.headers = {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {})
    }
    this.own = this.createOwn()
  }

  // ─── Where a request goes ─────────────────────────────────────────────────

  readonly handle = (request: IncomingMessage, response: ServerResponse): void => {
    for (const [name, value] of Object.entries(this.headers)) response.setHeader(name, value)
    this.route(request, response).catch((error: unknown) => this.fail(request, response, error))
  }

  private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = URL.parse(request.url ?? '/', 'http://kuro')
    if (!url || url.host !== 'kuro') throw new Refusal(400, 'That is not a valid address.')
    const { pathname: path } = url
    if (path === '/healthz') return sendJson(request, response, 200, { ok: true })
    const host = String(request.headers[':authority'] ?? request.headers.host ?? '').toLowerCase()
    // Somebody else's name for this server could belong to a website that wants to get at what is in here.
    if (!this.hosts.has(host)) throw new Refusal(421, `This is not ${host || 'a website with that name'}. Open ${this.options.origin.origin} instead.`)
    if (path === '/api/hooks/github') return this.hook(request, response)
    const address = originOf(request, this.options.config.proxies)
    if (path.startsWith(API_PATH)) return this.call(request, response, path.slice(API_PATH.length), address)
    if (path === EVENTS_PATH) return this.listen(request, response)
    if (path === FILES_PATH) return this.receive(request, response)
    if (path.startsWith(`${FILES_PATH}/`)) return this.hand(request, response, path.slice(FILES_PATH.length + 1))
    if (path.startsWith(`${IMAGES_PATH}/`)) return this.picture(request, response, url)
    if (path.startsWith('/api/')) throw new Refusal(404, 'There is nothing at that address.')
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new Refusal(405, 'That can only be looked at.', { Allow: 'GET, HEAD' })
    // A whole school can be behind one address, and each first visit takes dozens of these small files.
    if (!this.visitors.take(address, Date.now(), path.startsWith('/assets/') ? 0.05 : 1)) throw tooFast()
    return this.options.site.serve(request, response, decodePath(path))
  }

  private fail(request: IncomingMessage, response: ServerResponse, error: unknown): void {
    if (response.headersSent || response.destroyed) {
      response.destroy()
      return
    }
    const refusal = error instanceof Refusal ? error : null
    if (!refusal) log.error('http', `${request.method} ${new URL(request.url ?? '/', 'http://kuro').pathname.split('/').slice(0, 3).join('/')}`, error)
    const status = refusal?.status ?? 500
    const message = refusal?.message ?? 'Something went wrong on Kuro’s side. Try again in a moment.'
    const isCall = request.url?.startsWith('/api/')
    if (isCall) void sendJson(request, response, status, { ok: false, error: { code: refusal?.code ?? 'unknown', message } } satisfies ApiResult<never>, refusal?.headers).catch(() => response.destroy())
    else sendText(response, status, message, refusal?.headers)
  }

  /** Other websites may link to Kuro, but they can't make it do anything. */
  private assertOwnPage(request: IncomingMessage): void {
    const site = request.headers['sec-fetch-site']
    const { origin } = request.headers
    if ((site !== undefined && site !== 'same-origin') || (origin !== undefined && !this.origins.has(origin))) throw new Refusal(403, 'That request didn’t come from Kuro.')
  }

  private requireSession(request: IncomingMessage): Session {
    const session = this.options.accounts.session(readCookie(request, this.cookie.name))
    if (!session) throw new Refusal(401, 'You have been signed out.')
    return session
  }

  // ─── Requests of the pages ────────────────────────────────────────────────

  private async call(request: IncomingMessage, response: ServerResponse, channel: string, address: string): Promise<void> {
    if (request.method !== 'POST') throw new Refusal(405, 'That has to be sent.', { Allow: 'POST' })
    if (!isShared(channel) && !isOwn(channel)) throw new Refusal(404, 'Unknown request.')
    this.assertOwnPage(request)
    if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) throw new Refusal(415, 'Kuro only understands JSON.')
    const token = readCookie(request, this.cookie.name)
    const session = this.options.accounts.session(token)
    if (!session && !OUTSIDE.has(channel)) throw new Refusal(401, 'You have been signed out.')
    if (channel.startsWith('admin.') && session?.user.role !== 'admin') throw new Refusal(403, 'Only whoever runs this website can do that.')
    const isAllowed = session ? this.calls.take(session.user.id, Date.now(), COSTS[channel] ?? 1) : this.strangers.take(address, Date.now())
    if (!isAllowed) throw tooFast()

    const body = readRequest((await readBody(request, MAX_CALL)).toString('utf8'))
    const input = body && readInput(channel, body.input)
    if (!body || !input) throw new Refusal(400, 'Some of that information is not valid.')
    const cookies: string[] = []
    const visit: Visit = {
      session,
      token,
      address,
      device: deviceOf(request.headers['user-agent']),
      remember: (next) => cookies.splice(0, 1, writeCookie(this.cookie.name, next, this.cookie))
    }
    const result = await this.answer(channel, input.value, body.files ?? [], visit)
    await sendJson(request, response, 200, result, cookies.length ? { 'Set-Cookie': cookies } : {})
  }

  /** What goes wrong while Kuro does something is an answer as well. */
  private async answer(channel: ApiChannel, input: unknown, tokens: readonly string[], visit: Visit): Promise<ApiResult<unknown>> {
    const { accounts, files, libraries } = this.options
    const own: Luggage = { userId: visit.session?.user.id ?? '', files: [], download: null }
    try {
      own.files = files.take(own.userId, tokens)
      const taken = [...own.files]
      try {
        const value = await luggage.run(own, () => {
          if (isOwn(channel)) return (this.own[channel] as (input: unknown, visit: Visit) => unknown)(input, visit)
          return libraries.use(own.userId, ({ handlers }) => (handlers[channel as keyof typeof handlers] as (input: unknown) => unknown)(input))
        })
        if (KEEPS.has(channel) && visit.session && !visit.session.user.used) accounts.markUsed(own.userId)
        return { ok: true, value, ...(own.download ? { download: own.download } : {}) }
      } finally {
        void discard(taken)
      }
    } catch (error) {
      const isFull = (error as { code?: string } | null)?.code === 'SQLITE_FULL'
      const failure = isFull ? new AppError('invalid', 'This library can’t get any larger. Remove something you don’t need any more.') : toAppError(error)
      if (failure.code === 'unknown') {
        log.error('api', channel, error)
        return { ok: false, error: { code: 'unknown', message: 'Something went wrong on Kuro’s side. Try again in a moment.' } }
      }
      return { ok: false, error: { code: failure.code, message: failure.message } }
    }
  }

  private hello(user: User | null): Hello {
    const { accounts, config, site } = this.options
    return {
      version: APP_VERSION,
      build: site.build,
      access: config.access,
      account: user && toAccount(user),
      operator: config.operator,
      contact: config.contact,
      needsAdmin: accounts.needsAdmin
    }
  }

  private createOwn(): Own {
    const { accounts, libraries, admin, engine, files } = this.options
    const sessionIn = ({ session }: Visit): Session => {
      if (!session) throw new AppError('unauthorised', 'You have been signed out.')
      return session
    }
    const userIn = (visit: Visit): User => sessionIn(visit).user
    /** Deletes somebody together with everything that is theirs. */
    const erase = async (id: string) => {
      this.hangUp(id)
      files.forget(id)
      await libraries.remove(id)
      accounts.remove(id)
    }
    /** Whoever was here as a guest can't come back to that library once they are signed in to another one. */
    const leaveGuest = async (visit: Visit, userId: string, bring: boolean): Promise<string | null> => {
      const guest = visit.session?.user
      if (!guest || guest.name !== null || guest.id === userId) return null
      let message: string | null = null
      if (bring && guest.used) {
        const own = await libraries.use(guest.id, ({ kernel }) => kernel.db.portable.exportLibrary())
        if (own.manga.length || own.collections.length) {
          await libraries.use(userId, async ({ kernel }) => {
            const { manga } = await kernel.db.portable.importLibrary(own)
            kernel.events.changed(['library', 'manga', 'chapters', 'collections', 'bookmarks'])
            message = manga === 1 ? 'One series from this browser is now in your library.' : `${manga} series from this browser are now in your library.`
          })
        }
      }
      await erase(guest.id)
      return message
    }

    return {
      'web.hello': (_, visit) => {
        // For as long as somebody keeps coming back, they stay signed in.
        if (visit.session) visit.remember(visit.token)
        return this.hello(visit.session?.user ?? null)
      },

      'account.start': ({ invite }, visit) => {
        if (visit.session) return this.hello(visit.session.user)
        const { token, user } = accounts.welcome(invite, visit.device, visit.address)
        visit.remember(token)
        return this.hello(user)
      },
      'account.claim': async ({ name, password }, visit) => {
        const { user, recovery } = await accounts.claim(userIn(visit), name, password)
        return { account: toAccount(user), recovery }
      },
      'account.signIn': async ({ name, password, bring }, visit) => {
        const { token, user } = await accounts.signIn(name, password, visit.device, visit.address)
        visit.remember(token)
        const message = await leaveGuest(visit, user.id, bring)
        return { account: toAccount(user), message }
      },
      'account.recover': async ({ name, recovery, password }, visit) => {
        const { token, user, recovery: next } = await accounts.recover(name, recovery, password, visit.device, visit.address)
        this.hangUp(user.id)
        visit.remember(token)
        await leaveGuest(visit, user.id, true)
        return { account: toAccount(user), recovery: next }
      },
      'account.rename': async ({ name, password }, visit) => toAccount(await accounts.rename(userIn(visit), name, password, visit.address)),
      'account.changePassword': async ({ password, next }, visit) => {
        await accounts.changePassword(sessionIn(visit), password, next, visit.address)
      },
      'account.newRecovery': async ({ password }, visit) => ({ recovery: await accounts.newRecovery(userIn(visit), password, visit.address) }),
      'account.signOut': async (_, visit) => {
        const session = sessionIn(visit)
        accounts.signOut(session)
        visit.remember(null)
        // Nobody can open the library of a guest again after that.
        if (session.user.name === null) await erase(session.user.id)
      },
      'account.devices': (_, visit) => accounts.devices(sessionIn(visit)),
      'account.endDevice': ({ id }, visit) => {
        const session = sessionIn(visit)
        accounts.endDevice(session, id)
        return accounts.devices(session)
      },
      'account.delete': async ({ password }, visit) => {
        const user = userIn(visit)
        await accounts.confirmDelete(user, password, visit.address)
        await erase(user.id)
        visit.remember(null)
      },
      'account.becomeAdmin': ({ code }, visit) => toAccount(accounts.becomeAdmin(userIn(visit), code, visit.address)),

      'catalogue.overview': () => admin.catalogue(),
      'catalogue.availability': ({ ids }, visit) =>
        libraries.use(userIn(visit).id, async ({ kernel }) => {
          const own = ids.map(splitId).filter(({ sourceId }) => sourceId === KURO_SOURCE)
          const found = await engine.catalogue.availability(own.map(({ key }) => key), readerOf(kernel.settings.current))
          return Object.fromEntries([...found].map(([key, coverage]) => [makeId(KURO_SOURCE, key), coverage]))
        }),
      'catalogue.offers': ({ id }) => engine.catalogue.offers(splitId(id).key),

      'admin.overview': () => admin.overview(),
      'admin.checkRegistry': () => admin.checkRegistry(),
      'admin.examine': ({ id }) => admin.examine(id),
      'admin.people': ({ text, offset }) => accounts.people(text, offset),
      'admin.setRole': ({ id, role }) => accounts.setRole(id, role),
      'admin.deletePerson': async ({ id }, visit) => {
        if (id === userIn(visit).id) throw new AppError('invalid', 'Delete your own account from its own page.')
        if (!accounts.knows(id)) throw new AppError('not-found', 'That account is gone.')
        await erase(id)
      },
      'admin.invites': () => accounts.invites(),
      'admin.invite': ({ note, days }, visit) => {
        accounts.invite(userIn(visit), note, days)
        return accounts.invites()
      },
      'admin.withdrawInvite': ({ code }) => {
        accounts.withdrawInvite(code)
        return accounts.invites()
      },
      'admin.hidden': () => engine.intake.hiddenTitles(),
      'admin.hide': ({ id, reason }) => admin.hide(id, reason),
      'admin.show': ({ sourceId, key }) => admin.show(sourceId, key)
    }
  }

  // ─── News for pages that are open ─────────────────────────────────────────

  private async listen(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'GET') throw new Refusal(405, 'That can only be listened to.', { Allow: 'GET' })
    this.assertOwnPage(request)
    const token = readCookie(request, this.cookie.name)
    const { user } = this.requireSession(request)
    const others = this.listeners.get(user.id) ?? new Set()
    if (others.size >= MAX_LISTENERS) throw new Refusal(429, 'Too many pages are open at once.')
    let end = (): void => undefined
    const hangUp = () => end()
    const library = await this.options.libraries.hold(user.id, hangUp)
    if (response.destroyed) return library.release()

    const send = <E extends keyof IpcEvents | 'server'>(event: E, payload: unknown) => {
      if (response.writableLength > MAX_WAITING) return end()
      response.write(`data: ${JSON.stringify({ event, payload })}\n\n`)
    }
    const names = new Set<string>(WEB_EVENTS)
    const unsubscribe = library.kernel.events.subscribe((event, payload) => {
      if (names.has(event)) send(event, payload)
    })
    const beat = setInterval(() => {
      // Whoever has been signed out on another device doesn't get to hear any more.
      if (!this.options.accounts.session(token)) return end()
      response.write(':\n\n')
    }, HEARTBEAT)
    end = () => {
      end = () => undefined
      clearInterval(beat)
      unsubscribe()
      library.release()
      others.delete(hangUp)
      if (others.size === 0) this.listeners.delete(user.id)
      response.end()
    }
    others.add(hangUp)
    this.listeners.set(user.id, others)
    response.on('close', hangUp)
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      // Servers in between shouldn't wait for more before they pass it on.
      'X-Accel-Buffering': 'no'
    })
    response.write('retry: 3000\n\n')
    send('server', { build: this.options.site.build })
  }

  private hangUp(userId: string): void {
    for (const end of this.listeners.get(userId) ?? []) end()
  }

  /** Ends everything that would go on for as long as somebody has a page open. */
  close(): void {
    for (const userId of this.listeners.keys()) this.hangUp(userId)
  }

  // ─── Pictures and files ───────────────────────────────────────────────────

  private async picture(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    if (request.method !== 'GET') throw new Refusal(405, 'That can only be looked at.', { Allow: 'GET' })
    const [kind = '', ...rest] = url.pathname.slice(IMAGES_PATH.length + 1).split('/')
    if (!PICTURES.has(kind)) throw new Refusal(404, 'There is no picture at that address.')
    const { user } = this.requireSession(request)
    if (!this.pictures.take(user.id, Date.now())) throw tooFast()
    const stop = new AbortController()
    response.on('close', () => {
      if (!response.writableFinished) stop.abort()
    })
    try {
      const { bytes, contentType } = await this.options.libraries.use(user.id, ({ kernel }) => loadPicture(kernel, kind, rest.join('/'), url.searchParams, stop.signal))
      response.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': bytes.byteLength,
        // An address never stands for two different pictures.
        'Cache-Control': 'private, max-age=31536000, immutable',
        ...(PERSONAL.has(kind) ? { Vary: 'Cookie' } : {})
      })
      response.end(bytes)
    } catch (error) {
      if (response.destroyed) return
      const { code, message } = error instanceof URIError ? new AppError('invalid', 'That is not a valid address.') : toAppError(error)
      if (code === 'unknown') log.error('pictures', kind, error)
      // The text is what the reader shows on a page that would not load.
      sendText(response, statusOf(code), code === 'unknown' ? 'Something went wrong on Kuro’s side.' : message)
    }
  }

  /** Takes in a file. What is to be done with it comes with the request after that. */
  private async receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'POST') throw new Refusal(405, 'That has to be sent.', { Allow: 'POST' })
    this.assertOwnPage(request)
    const { user } = this.requireSession(request)
    if (!this.uploads.take(user.id, Date.now())) throw tooFast()
    const length = Number(request.headers['content-length'] ?? 0)
    if (length > MAX_UPLOAD_MB * MB) {
      request.resume()
      throw new Refusal(413, `That file is larger than ${MAX_UPLOAD_MB} MB.`)
    }
    if (String(request.headers['content-type']).startsWith('image/') && !(await this.options.libraries.hasRoom(user.id, length))) {
      request.resume()
      throw new Refusal(400, 'There is no room for more pictures in this library. Remove some of the ones you have chosen first.')
    }
    const token = await this.options.files.receive(user.id, request).catch((error: unknown) => {
      throw error instanceof AppError ? new Refusal(error.code === 'unavailable' ? 503 : 413, error.message) : error
    })
    await sendJson(request, response, 200, { ok: true, value: { token } } satisfies ApiResult<{ token: string }>)
  }

  /** Hands out a file that was made for somebody. */
  private async hand(request: IncomingMessage, response: ServerResponse, token: string): Promise<void> {
    if (request.method !== 'GET') throw new Refusal(405, 'That can only be fetched.', { Allow: 'GET' })
    const { user } = this.requireSession(request)
    const file = this.options.files.find(user.id, token)
    const size = file && (await stat(file.path).catch(() => null))?.size
    if (!file || size === undefined || size === null) throw new Refusal(404, 'That file is gone. Export it again.')
    const plain = file.name.replace(/[^\w.-]+/g, '_')
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': size,
      'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'no-store'
    })
    await pipeline(createReadStream(file.path), response)
  }

  // ─── News from GitHub ─────────────────────────────────────────────────────

  /** GitHub says that the list of sources has changed, and proves that it is GitHub. */
  private async hook(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { config, engine } = this.options
    if (request.method !== 'POST' || !config.webhookSecret) throw new Refusal(404, 'There is nothing at that address.')
    const body = await readBody(request, MAX_HOOK)
    const expected = Buffer.from(`sha256=${createHmac('sha256', config.webhookSecret).update(body).digest('hex')}`)
    const given = Buffer.from(String(request.headers['x-hub-signature-256'] ?? ''))
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Refusal(401, 'That signature isn’t right.')
    const commit = request.headers['x-github-event'] === 'push' ? pushedCommit(body, config.registryUrl) : null
    // Reading the list can take longer than GitHub waits for an answer.
    if (commit) engine.registry.check(commit).catch((error: unknown) => log.warn('registry', 'could not follow a change', error))
    await sendJson(request, response, commit ? 202 : 200, { ok: true })
  }
}

/** The commit that was pushed, if it was pushed to where the list is read from. */
export function pushedCommit(body: Buffer, registryUrl: string): string | null {
  const [, owner, name, branch] = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?([^/]+)\//.exec(registryUrl) ?? []
  try {
    const { ref, after, repository } = JSON.parse(body.toString('utf8')) as { ref?: unknown; after?: unknown; repository?: { full_name?: unknown } }
    if (typeof after !== 'string' || !/^[0-9a-f]{40}$/.test(after) || /^0+$/.test(after)) return null
    const isSame = ref === `refs/heads/${branch}` && String(repository?.full_name).toLowerCase() === `${owner}/${name}`.toLowerCase()
    return isSame ? after : null
  } catch {
    return null
  }
}

const tooFast = (): Refusal => new Refusal(429, 'That was a lot at once. Wait a moment, and try again.', { 'Retry-After': '5' })

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    throw new Refusal(400, 'That is not a valid address.')
  }
}
