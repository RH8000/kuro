/** Runs the whole server in a temporary folder, together with browsers that use it just like its pages do. */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MediaEngine } from '@main/media/engine'
import { webHere } from '@main/web/client'
import { WebEngine } from '@main/web/engine'
import { readConfig, type Config } from '@server/config'
import { startServer, type KuroServer } from '@server/server'
import { AppError } from '@shared/errors'
import type { ApiChannel, ApiInput, ApiOutput, ApiResult } from '@shared/web-api'
import { onCleanup, tempDir } from '../helpers'
import { fetchHere, settle, standInsFor, type TestEngine } from './engine'
import type { MangaDexMock } from './mangadex'

export const PAGE = '<!doctype html><html lang="en"><head><title>Kuro</title><script>document.documentElement.dataset.look = "dark"</script><script type="module" src="/assets/index-abc.js"></script></head><body></body></html>'
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0'

export interface TestWebsite extends KuroServer {
  folder: string
  list: string
  network: TestEngine['network']
  browser(agent?: string): Browser
  /** A browser with a library of its own. */
  guest(agent?: string): Promise<Browser>
  settled(): Promise<void>
}

export async function startWebsite(
  mangadex: MangaDexMock | null,
  { folder = tempDir(), sources = mangadex ? ['https://mangadex.org'] : [], github, environment = {}, config: overrides = {}, waits = true }: {
    folder?: string
    sources?: unknown
    /** Where a stand-in for GitHub runs, for a list that is read from there. */
    github?: string
    environment?: Record<string, string>
    config?: Partial<Config>
    waits?: boolean
  } = {}
): Promise<TestWebsite> {
  const web = join(folder, 'web')
  mkdirSync(join(web, 'assets'), { recursive: true })
  writeFileSync(join(web, 'index.html'), PAGE)
  writeFileSync(join(web, 'assets', 'index-abc.js'), `console.log(${JSON.stringify('Kuro '.repeat(400))})`)
  const list = join(folder, 'sources.json')
  writeFileSync(list, JSON.stringify({ version: 1, sources }))
  const config: Config = {
    ...readConfig(
      { KURO_PORT: '0', KURO_DATA_DIR: join(folder, 'data'), KURO_REGISTRY_URL: github ? 'https://raw.githubusercontent.com/RH8000/kuro/main/sources.json' : list, KURO_REGISTRY_MINUTES: '60', KURO_ALLOWED_HOSTS: '127.0.0.1', ...environment },
      web
    ),
    ...overrides
  }
  const network: TestEngine['network'] = { online: true, down: new Set() }
  const server = await startServer(config, {
    media: (scratch) => new MediaEngine(scratch),
    web: () => webHere(new WebEngine()),
    fetch: fetchHere(mangadex, network, github),
    engine: { standIns: standInsFor(mangadex), haste: 400 }
  })
  let stopped = false
  const shutDown = server.stop
  const stop = async () => {
    if (stopped) return
    stopped = true
    await shutDown()
  }
  onCleanup(stop)
  const browser = (agent = AGENT) => new Browser(server.url, agent)
  const website: TestWebsite = Object.assign(server, {
    folder,
    list,
    network,
    stop,
    browser,
    guest: async (agent?: string) => {
      const own = browser(agent)
      await own.call('account.start', { invite: null })
      return own
    },
    settled: () => settle(server.engine)
  })
  if (waits) await website.settled()
  return website
}

export interface Heard {
  event: string
  payload: unknown
}

/** Keeps its cookie and says where its requests come from, as every browser does. */
export class Browser {
  cookie: string | null = null
  /** All that the last answer said about the cookie. */
  lastCookie: string | null = null

  constructor(
    private readonly url: string,
    private readonly agent: string
  ) {}

  async ask(path: string, { headers, ...init }: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
    const response = await fetch(`${this.url}${path}`, {
      ...init,
      headers: { 'User-Agent': this.agent, 'Sec-Fetch-Site': 'same-origin', ...(init.method === 'POST' ? { Origin: this.url } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers }
    })
    for (const line of response.headers.getSetCookie()) {
      this.lastCookie = line
      const [pair = ''] = line.split(';')
      this.cookie = pair.endsWith('=') ? null : pair
    }
    return response
  }

  /** What a request is answered with, whether or not it worked. */
  async result<C extends ApiChannel>(channel: C, input: ApiInput<C>, files?: string[]): Promise<ApiResult<ApiOutput<C>> & { status: number }> {
    const response = await this.ask(`/api/call/${channel}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input, files }) })
    return { ...((await response.json()) as ApiResult<ApiOutput<C>>), status: response.status }
  }

  async call<C extends ApiChannel>(channel: C, input: ApiInput<C>, files?: string[]): Promise<ApiOutput<C>> {
    const result = await this.result(channel, input, files)
    if (!result.ok) throw new AppError(result.error.code, result.error.message)
    return result.value
  }

  /** Sends a file, and returns the name it goes by from then on. */
  async send(content: string | Uint8Array<ArrayBuffer>, type = 'application/json'): Promise<string> {
    const response = await this.ask('/api/files', { method: 'POST', headers: { 'Content-Type': type }, body: content })
    const result = (await response.json()) as ApiResult<{ token: string }>
    if (!result.ok) throw new AppError(result.error.code, result.error.message)
    return result.value.token
  }

  /** Listens for news until the test is over. */
  async listen(): Promise<{ heard: Heard[]; ended: Promise<void>; stop: () => void }> {
    const control = new AbortController()
    onCleanup(() => control.abort())
    const response = await this.ask('/api/events', { signal: control.signal })
    if (!response.ok) throw new Error(`Listening was answered with ${response.status}.`)
    const heard: Heard[] = []
    const ended = (async () => {
      let rest = ''
      const decoder = new TextDecoder()
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const parts = rest.split('\n\n')
        rest = parts.pop()!
        for (const part of parts) if (part.startsWith('data: ')) heard.push(JSON.parse(part.slice(6)) as Heard)
      }
    })().catch(() => undefined)
    return { heard, ended, stop: () => control.abort() }
  }
}
