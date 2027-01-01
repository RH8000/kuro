/** Puts a whole server together: what everyone shares, the accounts, the libraries, and the website in front of them. */

import { mkdir, readFile } from 'node:fs/promises'
import { createServer as createPlainServer, type RequestListener, type Server } from 'node:http'
import { createSecureServer } from 'node:http2'
import type { AddressInfo, Socket } from 'node:net'
import { DiskCache } from '@main/core/disk-cache'
import { log, startLog } from '@main/core/log'
import { openFile } from '@main/db/database'
import { Sql } from '@main/db/sql'
import type { Media } from '@main/media/client'
import type { FetchLike } from '@main/net/http'
import type { Web } from '@main/web/client'
import { APP_VERSION } from '@shared/app-info'
import { setPictureBase } from '@shared/ids'
import { IMAGES_PATH } from '@shared/web-api'
import { Accounts } from './accounts'
import { Admin } from './admin'
import { App } from './app'
import { serverPaths, type Config } from './config'
import { ACCOUNTS, CATALOGUE } from './db/migrations'
import { createEngine, type Engine, type EngineOptions } from './engine'
import { Files } from './files'
import { Libraries } from './libraries'
import { openOutside } from './net'
import { Site } from './site'

const MINUTE = 60_000
/** Guests who only have a look around leave nothing behind, so there can be quite a few of them. */
const GUESTS_PER_HOUR = 2000

export interface ServerParts {
  /** Work with pictures and with the pages of websites, which is done by workers outside of tests. */
  media: (scratch: string) => Media
  web: () => Web
  /** Shows what happens where the server was started. */
  prints?: boolean
  /** Stand-ins for the tests. */
  fetch?: FetchLike
  engine?: Pick<EngineOptions, 'standIns' | 'builtInFor' | 'now' | 'haste'>
}

export interface KuroServer {
  /** Where to open it. */
  url: string
  engine: Engine
  accounts: Accounts
  libraries: Libraries
  /** What somebody needs in order to run the website, as long as nobody does. */
  adminCode: string | null
  stop(): Promise<void>
}

export async function startServer(config: Config, parts: ServerParts): Promise<KuroServer> {
  const startedAt = Date.now()
  const paths = serverPaths(config.dataDirectory)
  await Promise.all([paths.people, paths.cache, paths.scratch, paths.logs].map((folder) => mkdir(folder, { recursive: true })))
  startLog(paths.logs, { print: parts.prints })
  setPictureBase(`${IMAGES_PATH}/`)

  const outside = openOutside(config.allowedHosts)
  const media = parts.media(paths.scratch)
  const web = parts.web()
  const cache = new DiskCache(paths.cache, () => config.cacheBytes)
  const catalogueFile = new Sql(openFile(paths.catalogue, CATALOGUE))
  const accountsFile = new Sql(openFile(paths.accounts, ACCOUNTS))
  const fetch = parts.fetch ?? outside.fetch
  const engine = createEngine({
    sql: catalogueFile,
    cache,
    media,
    web,
    fetch,
    languages: config.languages,
    indexSize: config.indexSize,
    registry: { url: config.registryUrl, minutes: config.registryMinutes, hasWebhook: config.webhookSecret !== null, allowedHosts: config.allowedHosts },
    ...parts.engine
  })
  const accounts = new Accounts({ sql: accountsFile, access: config.access, guestsPerHour: GUESTS_PER_HOUR })
  const files = new Files(paths.uploads)
  await files.start()
  const libraries = new Libraries({
    folder: paths.people,
    scratch: paths.scratch,
    engine,
    cache,
    media,
    web,
    fetch,
    files,
    most: config.openLibraries,
    maxBytes: config.libraryBytes,
    isKnown: (userId) => accounts.knows(userId)
  })

  const site = await Site.load(config.webDirectory, config.publicUrl.protocol === 'https:')
  let app: App | null = null
  const answer: RequestListener = (request, response) => app?.handle(request, response)
  const server = await listen(config, answer)
  const origin = new URL(config.publicUrl)
  // Whoever lets the system choose a port can't know it before.
  if (config.port === 0 && config.publicUrl.port === '0') origin.port = String((server.address() as AddressInfo).port)
  app = new App({
    config,
    origin,
    engine,
    accounts,
    libraries,
    files,
    site,
    admin: new Admin({ engine, accounts, libraries, cache, cacheLimit: config.cacheBytes, startedAt })
  })
  const adminCode = accounts.needsAdmin ? accounts.issueAdminCode() : null
  engine.start()

  const clearUp = async () => {
    libraries.sweep()
    files.sweep()
    for (const id of accounts.leftBehind()) {
      await libraries.remove(id)
      accounts.remove(id)
    }
  }
  const sweeping = setInterval(() => void clearUp().catch((error: unknown) => log.warn('server', 'could not clear up', error)), 5 * MINUTE)
  sweeping.unref()
  log.info('server', `Kuro ${APP_VERSION} is ready at ${origin.origin}`)

  return {
    url: origin.origin,
    engine,
    accounts,
    libraries,
    adminCode,
    stop: async () => {
      clearInterval(sweeping)
      app.close()
      await closeServer(server)
      await libraries.stop()
      await engine.stop()
      await Promise.all([media.dispose(), web.dispose(), outside.close()].map((work) => Promise.resolve(work).catch(() => undefined)))
      catalogueFile.db.close()
      accountsFile.db.close()
      log.info('server', 'Kuro has stopped')
    }
  }
}

/** With a certificate of its own, Kuro speaks HTTP/2, so that a page can have as many requests going as it likes. */
async function listen({ tls, host, port }: Config, answer: RequestListener): Promise<Server> {
  const limits = { maxHeaderSize: 16_384, headersTimeout: 20_000, requestTimeout: 5 * MINUTE, keepAliveTimeout: 65_000 }
  const server: Server = tls
    ? (createSecureServer({ cert: await readFile(tls.cert), key: await readFile(tls.key), allowHTTP1: true, minVersion: 'TLSv1.2' }, answer as never) as unknown as Server)
    : createPlainServer(limits, answer)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  server.on('error', (error) => log.error('server', 'connection', error))
  trackSockets(server)
  return server
}

const sockets = new WeakMap<Server, Set<Socket>>()

function trackSockets(server: Server): void {
  const open = new Set<Socket>()
  sockets.set(server, open)
  for (const event of ['connection', 'secureConnection'] as const) {
    server.on(event, (socket: Socket) => {
      open.add(socket)
      socket.once('close', () => open.delete(socket))
    })
  }
}

/** Lets answers that are on their way arrive, but doesn't wait for browsers that only keep a connection open. */
async function closeServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()))
  const rest = setTimeout(() => {
    for (const socket of sockets.get(server) ?? []) socket.destroy()
  }, 1500)
  ;(server as Partial<Pick<Server, 'closeIdleConnections'>>).closeIdleConnections?.()
  await closed
  clearTimeout(rest)
}
