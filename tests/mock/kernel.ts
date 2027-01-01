/** Runs the complete back end in a temporary folder, talking to mock servers instead of the internet. */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { IpcEvent, IpcEvents } from '@shared/ipc'
import { createPaths, ensurePaths } from '@main/core/paths'
import { wrapDatabase } from '@main/db/client'
import { KuroDatabase } from '@main/db/database'
import { createKernel, type Kernel, type KernelOptions } from '@main/kernel'
import { MediaEngine } from '@main/media/engine'
import type { FetchLike } from '@main/net/http'
import { webHere } from '@main/web/client'
import { WebEngine } from '@main/web/engine'
import { onCleanup, tempDir } from '../helpers'
import type { MangaDexMock } from './mangadex'

export interface TestKernel extends Kernel {
  folder: string
  raw: KuroDatabase
  heard: { event: IpcEvent; payload: IpcEvents[IpcEvent] }[]
  network: { online: boolean }
}

/** Reversible and obviously not the plain text, which is all the tests need. */
export const testCipher = {
  available: async () => true,
  encrypt: async (text: string) => Buffer.from(text, 'utf8').map((byte) => byte ^ 0x5a),
  decrypt: async (data: Uint8Array) => Buffer.from(data.map((byte) => byte ^ 0x5a)).toString('utf8')
}

export async function startKernel(
  mangadex: MangaDexMock | null,
  options: Partial<KernelOptions> & { folder?: string } = {}
): Promise<TestKernel> {
  const folder = options.folder ?? tempDir()
  const paths = createPaths(join(folder, 'data'))
  mkdirSync(paths.data, { recursive: true })
  await ensurePaths(paths)
  const raw = new KuroDatabase(paths.database)
  const media = new MediaEngine(paths.scratch)
  const network = { online: true }

  const mapped: FetchLike = (url, init) => {
    if (!network.online) return Promise.reject(new TypeError('net::ERR_INTERNET_DISCONNECTED'))
    const target = mangadex ? url.replace('https://uploads.mangadex.org', mangadex.url) : url
    if (!target.startsWith('http://127.0.0.1')) throw new Error(`A test tried to reach the internet: ${url}`)
    return fetch(target, init)
  }

  const kernel = await createKernel({
    paths,
    db: wrapDatabase(raw),
    media,
    web: webHere(new WebEngine()),
    fetch: mapped,
    cipher: testCipher,
    openBrowser: async () => undefined,
    isOnline: () => network.online,
    ...options,
    endpoints: {
      mangadex: mangadex ? { api: mangadex.url, reportUrl: `${mangadex.url}/report`, requestsPerSecond: 500 } : { api: 'http://127.0.0.1:9' },
      peppercarrot: 'http://127.0.0.1:9',
      gaia: 'http://127.0.0.1:9',
      ndl: 'http://127.0.0.1:9',
      anilist: { api: 'http://127.0.0.1:9' },
      discordPipe: `\\\\?\\pipe\\kuro-test-nobody-`,
      ...options.endpoints
    }
  })
  const heard: TestKernel['heard'] = []
  kernel.events.subscribe((event, payload) => heard.push({ event, payload }))
  // Importing a series fetches its cover without waiting for it. One that arrives late would bring
  // back the folder of a test that has already ended.
  const covers: Promise<unknown>[] = []
  const cover = kernel.images.cover.bind(kernel.images)
  kernel.images.cover = (...request) => {
    const task = cover(...request)
    covers.push(task.catch(() => undefined))
    return task
  }
  let stopped = false
  const shutDown = kernel.stop
  const stop = async () => {
    if (stopped) return
    stopped = true
    await shutDown()
    await Promise.all(covers)
    raw.maintenance.close()
  }
  onCleanup(stop)
  return Object.assign(kernel, { folder, raw, heard, network, stop })
}

export async function until(check: () => boolean | Promise<boolean>, what = 'something', timeout = 8000): Promise<void> {
  // Tests may have stopped the clock.
  const deadline = performance.now() + timeout
  while (!(await check())) {
    if (performance.now() > deadline) throw new Error(`Waited too long for ${what}.`)
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}
