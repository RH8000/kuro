/** The server as it is run for real: a program of its own, with its workers, started in plain Node. */

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { onCleanup, tempDir } from '../helpers'
import { Browser } from '../mock/website'
import { siteComics, startComicSite } from '../mock/websites'

const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/150.0.0.0'

async function run(folder: string, more: Record<string, string> = {}) {
  const child = spawn(process.execPath, [resolve('dist/server/index.js')], {
    // Nothing of this computer's own settings may leak in.
    env: { SystemRoot: process.env['SystemRoot'], PATH: process.env['PATH'], KURO_PORT: '0', KURO_DATA_DIR: join(folder, 'data'), KURO_REGISTRY_URL: join(folder, 'sources.json'), KURO_ALLOWED_HOSTS: '127.0.0.1', ...more }
  })
  const ended = new Promise<number | null>((done) => child.once('exit', done))
  const stop = async () => {
    child.kill()
    await ended
  }
  onCleanup(stop)
  let output = ''
  const url = await new Promise<string>((found, failed) => {
    const hear = (chunk: Buffer) => {
      output += chunk.toString()
      const [, address] = /Kuro is ready at (http\S+)/.exec(output) ?? []
      if (address) found(address)
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.once('exit', () => failed(new Error(`The server stopped: ${output}`)))
  })
  return { url, stop, output: () => output }
}

it('reads a website, draws pictures and keeps libraries through a restart', async () => {
  const comics = await startComicSite({ comics: siteComics(3) })
  const folder = tempDir()
  writeFileSync(join(folder, 'sources.json'), JSON.stringify({ version: 1, sources: [`${comics.url}/comics`] }))
  const first = await run(folder)
  expect((await fetch(`${first.url}/healthz`)).status).toBe(200)
  expect(await (await fetch(first.url)).text()).toContain('<title>Kuro</title>')
  const browser = new Browser(first.url, AGENT)
  await browser.call('account.start', { invite: null })
  const search = () =>
    browser.call('discover.search', { text: 'Harbour Lights', includedTags: [], excludedTags: [], tagMode: 'AND', status: [], demographics: [], year: null, originalLanguages: [], onlyReadable: true, sort: 'relevance', offset: 0, limit: 30 })
  await expect.poll(async () => (await search()).items.length, { timeout: 60_000, interval: 500 }).toBe(1)
  const { id, cover } = (await search()).items[0]!
  // One worker reads websites, the other one makes pictures smaller.
  const small = await browser.ask(`${cover}&s=small`)
  expect((await sharp(await small.arrayBuffer()).metadata()).width).toBeLessThan(600)
  await browser.call('manga.get', { id })
  const [chapter] = await browser.call('manga.chapters', { id })
  const { pages } = await browser.call('reader.open', { chapterId: chapter!.id })
  expect((await sharp(await (await browser.ask(pages[0]!.url)).arrayBuffer()).metadata()).width).toBe(600)
  const avatar = await browser.send(new Uint8Array(await sharp({ create: { width: 900, height: 900, channels: 3, background: '#ff0000' } }).png().toBuffer()), 'image/png')
  const picture = await browser.call('app.pickImage', { purpose: 'avatar' }, [avatar])
  expect((await browser.ask(picture!)).status).toBe(200)
  await browser.call('library.add', { id, status: 'reading' })
  await browser.call('reader.progress', { chapterId: chapter!.id, page: 1, offset: 0, pageCount: pages.length, finished: false })

  // Computers lose power. What has been answered is kept.
  await first.stop()
  const second = await run(folder)
  const again = new Browser(second.url, AGENT)
  again.cookie = browser.cookie
  expect(await again.call('library.list', undefined)).toMatchObject([{ id, libraryStatus: 'reading' }])
  expect((await again.call('manga.chapters', { id }))[0]).toMatchObject({ page: 1 })
  expect(second.output()).not.toMatch(/error/i)
})

it('says what is wrong with its settings', async () => {
  await expect(run(tempDir(), { KURO_PUBLIC_URL: 'http://kuro.example' })).rejects.toThrow('KURO_PUBLIC_URL has to start with https://')
})