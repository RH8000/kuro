import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/errors'
import { HttpClient, refererFor, retryTime } from '@main/net/http'
import { imageSize, sniffImage } from '@main/net/images'
import { RateLimiter, Semaphore, type LimiterClock } from '@main/net/limiter'
import { PasswordSignIn, readChallenge } from '@main/net/sign-in'
import { decodeEntities, decodeNumbers, htmlText, xmlReader } from '@main/net/xml'
import { tempDir } from '../helpers'
import { mockPage } from '../mock/mangadex'
import { startServer, type MockReply } from '../mock/server'

/** Time that only moves when something sleeps, so limits can be tested instantly. */
function fakeClock(): LimiterClock & { time: number } {
  const clock = {
    time: 1_000_000,
    now: () => clock.time,
    sleep: async (ms: number) => {
      clock.time += ms
    }
  }
  return clock
}

describe('rate limiter', () => {
  it('never allows more than the limit within the window', async () => {
    const clock = fakeClock()
    const limiter = new RateLimiter(4, 1000, clock)
    const times: number[] = []
    await Promise.all(
      Array.from({ length: 13 }, () => limiter.acquire().then(() => times.push(clock.time)))
    )
    for (const start of times) {
      expect(times.filter((time) => time >= start && time < start + 1000).length).toBeLessThanOrEqual(4)
    }
    expect(clock.time - 1_000_000).toBe(3000)
  })

  it('holds everyone back after a provider asks for a pause', async () => {
    const clock = fakeClock()
    const limiter = new RateLimiter(10, 1000, clock)
    limiter.pauseUntil(clock.time + 5000)
    await limiter.acquire()
    expect(clock.time).toBe(1_005_000)
  })

  it('keeps serving the queue after a request in it is cancelled', async () => {
    const limiter = new RateLimiter(1, 40)
    const controller = new AbortController()
    await limiter.acquire()
    const cancelled = limiter.acquire(controller.signal)
    const next = limiter.acquire()
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({ code: 'cancelled' })
    await expect(next).resolves.toBeUndefined()
  })

  it('limits how many tasks run side by side', async () => {
    const slots = new Semaphore(2)
    let running = 0
    let most = 0
    await Promise.all(
      Array.from({ length: 7 }, () =>
        slots.run(async () => {
          most = Math.max(most, ++running)
          await new Promise((resolve) => setTimeout(resolve, 5))
          running -= 1
        })
      )
    )
    expect(most).toBe(2)
  })
})

describe('http client', () => {
  const connect = async (handler: Parameters<typeof startServer>[0], timeoutMs = 2000, limiter?: RateLimiter) => {
    const server = await startServer(handler)
    const client = new HttpClient({ name: 'Test', fetch, userAgent: 'Tester/1', timeoutMs: () => timeoutMs, clock: fakeClock(), limiter })
    return { server, client }
  }

  it('identifies itself and parses JSON', async () => {
    const { server, client } = await connect(() => ({ body: { hello: 'world' } }))
    expect(await client.json(`${server.url}/a`)).toEqual({ hello: 'world' })
    expect(server.requests[0]!.headers['user-agent']).toBe('Tester/1')
  })

  it('retries when a server has a hiccup, then succeeds', async () => {
    const replies: MockReply[] = [{ status: 503 }, { status: 500 }, { body: { fine: true } }]
    const { server, client } = await connect(() => replies.shift()!)
    expect(await client.json(`${server.url}/a`)).toEqual({ fine: true })
    expect(server.requests).toHaveLength(3)
  })

  it('does not repeat requests that can never work', async () => {
    const { server, client } = await connect(() => ({ status: 404 }))
    await expect(client.json(`${server.url}/a`)).rejects.toMatchObject({ code: 'not-found' })
    expect(server.requests).toHaveLength(1)
  })

  it('pauses the whole provider after a 429', async () => {
    const limiter = new RateLimiter(100, 1000, fakeClock())
    const replies: MockReply[] = [{ status: 429, headers: { 'Retry-After': '7' } }, { body: { ok: 1 } }]
    const { server, client } = await connect(() => replies.shift()!, 2000, limiter)
    await client.json(`${server.url}/a`)
    expect(server.requests).toHaveLength(2)
  })

  it('reads every flavour of "try again later" header', () => {
    const now = 1_800_000_000_000
    expect(retryTime(new Headers({ 'X-RateLimit-Retry-After': String(now / 1000 + 10) }), now)).toBe(now + 10_250)
    expect(retryTime(new Headers({ 'Retry-After': '3' }), now)).toBe(now + 3000)
    expect(retryTime(new Headers({ 'Retry-After': '99999' }), now)).toBe(now + 120_000)
    expect(retryTime(new Headers(), now)).toBe(now + 2000)
  })

  it('gives up on servers that never answer', async () => {
    const { server, client } = await connect(() => ({ delayMs: 400 }), 60)
    await expect(client.json(`${server.url}/a`, { retries: 0 })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('has patience with large files that arrive slowly but steadily, and none with short answers', async () => {
    const body = JSON.stringify('x'.repeat(5000))
    // All of it takes longer than the limit, but no piece comes near it, even on a busy computer.
    const { server, client } = await connect(() => ({ body, dripMs: 250 }), 900)
    expect((await client.bytes(`${server.url}/book`)).bytes).toHaveLength(body.length)
    await expect(client.json(`${server.url}/list`)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('writes large files straight to disk, within the same limits', async () => {
    const body = new Uint8Array(300_000).fill(7)
    const { server, client } = await connect(({ path }) => (path === '/cut' ? { body, cut: true } : path === '/none' ? { status: 404 } : { body }))
    const folder = tempDir()
    await client.save(`${server.url}/fine`, join(folder, 'fine'))
    expect(readFileSync(join(folder, 'fine')).equals(Buffer.from(body))).toBe(true)
    await expect(client.save(`${server.url}/fine`, join(folder, 'big'), { maxBytes: 1000 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(client.save(`${server.url}/cut`, join(folder, 'cut'))).rejects.toMatchObject({ code: 'unavailable' })
    await expect(client.save(`${server.url}/none`, join(folder, 'none'))).rejects.toMatchObject({ code: 'not-found' })
    expect(existsSync(join(folder, 'none'))).toBe(false)
  })

  it('reports a lost connection as being offline', async () => {
    const client = new HttpClient({ name: 'Test', fetch, userAgent: 'x', timeoutMs: () => 500, clock: fakeClock() })
    await expect(client.json('http://127.0.0.1:9/')).rejects.toMatchObject({ code: 'offline' })
  })

  it('refuses files over the limit and notices downloads that stop halfway', async () => {
    const body = new Uint8Array(5000).fill(7)
    const { server, client } = await connect(({ path }) => (path === '/cut' ? { body, cut: true } : { body }))
    await expect(client.bytes(`${server.url}/big`, { maxBytes: 1000 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(client.text(`${server.url}/big`, { maxBytes: 1000 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(client.json(`${server.url}/big`, { maxBytes: 1000 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(client.bytes(`${server.url}/cut`)).rejects.toMatchObject({ code: 'unavailable' })
    expect((await client.bytes(`${server.url}/fine`)).bytes).toHaveLength(5000)
  })

  it('follows redirects itself, so it knows where a reply came from', async () => {
    const elsewhere = await startServer(({ path }) => (path === '/end' ? { body: 'arrived' } : null))
    const places: Record<string, string> = { '/start': 'middle?x=1', '/middle': `${elsewhere.url}/end`, '/round': '/round', '/mail': 'mailto:me@example.test' }
    const { server, client } = await connect(({ path }) => (places[path] ? { status: 302, headers: { Location: places[path] } } : null))
    expect(await client.text(`${server.url}/start`)).toMatchObject({ text: 'arrived', url: `${elsewhere.url}/end` })
    expect(server.requests.map(({ target }) => target)).toEqual(['/start', '/middle?x=1'])
    await expect(client.text(`${server.url}/round`)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('in circles') })
    expect(server.to('/round')).toHaveLength(11)
    await expect(client.text(`${server.url}/mail`)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('asks before it goes anywhere else, and takes no for an answer', async () => {
    const elsewhere = await startServer(() => ({ body: 'secret' }))
    const { server, client } = await connect(() => ({ status: 301, headers: { Location: `${elsewhere.url}/admin` } }))
    const beforeRedirect = (address: string) => {
      if (address.startsWith(elsewhere.url)) throw new AppError('blocked', 'Not there.')
    }
    await expect(client.text(`${server.url}/a`, { beforeRedirect })).rejects.toMatchObject({ code: 'blocked', message: 'Not there.' })
    expect(elsewhere.requests).toHaveLength(0)
  })

  it('tells other servers no more about a page than a browser would', async () => {
    const pictures = await startServer(() => ({ body: 'picture' }))
    const { server, client } = await connect(({ path }) => (path === '/moved.jpg' ? { status: 302, headers: { Location: `${pictures.url}/b.jpg` } } : { body: 'picture' }))
    const from = `${server.url}/comic/one?page=2#top`
    for (const address of [`${server.url}/a.jpg`, `${pictures.url}/a.jpg`, `${server.url}/moved.jpg`]) await client.bytes(address, { from })
    const sent = (requests: typeof server.requests) => requests.map(({ path, headers }) => [path, headers.referer])
    expect(sent(server.requests)).toEqual([['/a.jpg', `${server.url}/comic/one?page=2`], ['/moved.jpg', `${server.url}/comic/one?page=2`]])
    expect(sent(pictures.requests)).toEqual([['/a.jpg', `${server.url}/`], ['/b.jpg', `${server.url}/`]])
    expect(refererFor('https://me:secret@comics.test/one', 'https://comics.test/a.jpg')).toBe('https://comics.test/one')
    expect(refererFor('https://comics.test/one', 'http://comics.test/a.jpg')).toBeNull()
  })

  it('never takes a password along to another server', async () => {
    const elsewhere = await startServer(() => ({ body: { ok: true } }))
    const server = await startServer(({ path, headers }): MockReply => {
      if (!headers.authorization) return { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="books"' } }
      return path === '/opds' ? { status: 301, headers: { Location: '/opds/' } } : path === '/opds/' ? { body: { list: true } } : { status: 302, headers: { Location: `${elsewhere.url}/cover` } }
    })
    const signIn = new PasswordSignIn({ address: `${server.url}/opds`, username: 'guest', password: async () => 'example', fetch, userAgent: 'Tester/1' })
    const client = new HttpClient({ name: 'Test', fetch, userAgent: 'Tester/1', timeoutMs: () => 2000, clock: fakeClock(), signIn: (request, refused) => signIn.headers(request, refused) })
    expect((await client.text(`${server.url}/opds`)).url).toBe(`${server.url}/opds/`)
    expect(server.to('/opds/')[0]!.headers.authorization).toMatch(/^Basic /)
    expect(await client.json(`${server.url}/cover`)).toEqual({ ok: true })
    expect(elsewhere.requests[0]!.headers.authorization).toBeUndefined()
  })

  it('stops at once when cancelled', async () => {
    const { server, client } = await connect(() => ({ delayMs: 1000 }))
    const controller = new AbortController()
    const request = client.json(`${server.url}/a`, { signal: controller.signal })
    setTimeout(() => controller.abort(), 30)
    await expect(request).rejects.toMatchObject({ code: 'cancelled' })
  })
})

describe('signing in', () => {
  const md5 = (text: string) => createHash('md5').update(text).digest('hex')
  /** The example in RFC 2617, section 3.5, with the two halves of the calculation it leads to. */
  const RFC = 'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"'
  const WHO = '939e7578ed9e3c518a452acee763bce9'
  const WHAT = '39aff3a2bab6126f332b942af96d3366'
  const PAGE = { url: 'https://books.test/dir/index.html', method: 'GET' }

  const signIn = (address: string, reply = new Response(null)) => {
    const asked: string[] = []
    const client = new PasswordSignIn({
      address,
      username: 'Mufasa',
      password: async () => 'Circle Of Life',
      userAgent: 'Tester/1',
      fetch: async (url, init) => {
        asked.push(url)
        expect(JSON.stringify(init?.headers)).not.toMatch(/authorization/i)
        return reply
      }
    })
    return { asked, headers: (request: { url: string; method: string }, refused: string | null = null) => client.headers(request, refused === null ? null : new Headers({ 'WWW-Authenticate': refused })) }
  }

  it('calculates the same answer as the standard', async () => {
    const { headers } = signIn('https://books.test/dir')
    const { Authorization: answer } = (await headers(PAGE, RFC))!
    const own = /cnonce="([0-9a-f]+)"/.exec(answer!)![1]!
    expect(answer).toContain(`response="${md5(`${WHO}:dcd98b7102dd2f0e8b11d0f600bfb0c093:00000001:${own}:auth:${WHAT}`)}"`)
    expect(answer).toContain('uri="/dir/index.html"')
    expect(answer).toContain('opaque="5ccc069c403ebaf9f0171e9517f40e41"')
    expect((await headers(PAGE))!.Authorization).toContain('nc=00000002')
    // Older servers don't count requests.
    const older = (await headers(PAGE, RFC.replace('qop="auth,auth-int", ', '')))!.Authorization!
    expect(older).toContain(`response="${md5(`${WHO}:dcd98b7102dd2f0e8b11d0f600bfb0c093:${WHAT}`)}"`)
    expect(older).not.toMatch(/qop|cnonce|nc=/)
  })

  it('sends the password at once where the connection is encrypted, and never to another server', async () => {
    const { asked, headers } = signIn('https://books.test/opds')
    const basic = { Authorization: `Basic ${Buffer.from('Mufasa:Circle Of Life').toString('base64')}` }
    expect(await headers(PAGE)).toEqual(basic)
    expect(asked).toEqual([])
    expect(await headers({ ...PAGE, url: 'http://books.test/dir/index.html' })).toEqual({})
    expect(await headers({ ...PAGE, url: 'https://pictures.test/cover.jpg' })).toEqual({})
    expect(await headers({ ...PAGE, url: 'https://pictures.test/cover.jpg' }, RFC)).toBeNull()
    // A refusal that offers nothing better is final.
    expect(await headers(PAGE, 'Basic realm="books"')).toBeNull()
  })

  it('asks an unencrypted server once whether it needs to see the password', async () => {
    const plain = signIn('http://nas:8080/opds', new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="calibre"' } }))
    const page = { url: 'http://nas:8080/page/1', method: 'GET' }
    const [first, second] = await Promise.all([plain.headers(page), plain.headers(page)])
    expect([first!.Authorization, second!.Authorization].every((value) => value!.startsWith('Basic '))).toBe(true)
    expect(plain.asked).toEqual(['http://nas:8080/opds'])
    const careful = signIn('http://nas:8080/opds', new Response(null, { status: 401, headers: { 'WWW-Authenticate': `Basic realm="calibre", ${RFC}` } }))
    expect((await careful.headers(page))!.Authorization).toMatch(/^Digest /)
  })

  it('understands what servers ask for, and leaves alone what it cannot do', () => {
    expect(readChallenge('Digest realm="a \\"b\\", c", nonce=abc, algorithm=sha-256, qop=auth')).toEqual({ realm: 'a "b", c', nonce: 'abc', opaque: null, algorithm: 'SHA-256', counted: true })
    for (const header of [null, '', 'Basic realm="x"', 'Digest realm="x"', 'Digest realm="x", nonce="y", algorithm=MD5-sess', 'Digest realm="x", nonce="y", qop="auth-int"']) {
      expect(readChallenge(header), String(header)).toBeNull()
    }
  })
})

describe('text from other programs', () => {
  it('reads characters that are written as numbers', () => {
    const read = xmlReader({ ignoreAttributes: false, attributeNamePrefix: '@' })
    expect(read('<a b="Cat&#39;s &#x26; &quot;Co&#34;">Schr&#246;dinger &#60;3 &#128049;</a>')).toEqual({ a: { '#text': 'Schrödinger <3 🐱', '@b': 'Cat\'s & "Co"' } })
    // Characters that cannot exist are left as they were written.
    expect(decodeNumbers('&#0; &#xD800; &#x110000; &#33;')).toBe('&#0; &#xD800; &#x110000; !')
  })

  it('turns pieces of a web page into plain text', () => {
    expect(decodeEntities('Caf&eacute; &amp; &#8220;Tea&#x201D; &unknown; &AMP;')).toBe('Café & “Tea” &unknown; &')
    expect(htmlText('<p>One\n  two<br>three</p>\n<ul><li>a &lt;b&gt;</li><li>c</li></ul>')).toBe('One two\nthree\na <b>\nc')
  })
})

describe('image headers', () => {
  it('recognises formats by content and reads their size', async () => {
    const { default: sharp } = await import('sharp')
    const source = await mockPage(1, 320, 480)
    const encoded = {
      'image/jpeg': source,
      'image/png': await sharp(source).png().toBuffer(),
      'image/webp': await sharp(source).webp().toBuffer(),
      'image/avif': await sharp(source).avif({ effort: 0 }).toBuffer(),
      'image/gif': await sharp(source).gif().toBuffer()
    }
    for (const [type, bytes] of Object.entries(encoded)) {
      expect(sniffImage(bytes), type).toBe(type)
      expect(imageSize(bytes), type).toEqual({ width: 320, height: 480 })
    }
    expect(imageSize(await sharp(source).webp({ lossless: true }).toBuffer())).toEqual({ width: 320, height: 480 })
    const sideways = await sharp(source).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect(imageSize(sideways)).toEqual({ width: 480, height: 320 })
  })

  it('does not mistake other files for pictures', () => {
    expect(sniffImage(new TextEncoder().encode('<html><body>not found</body></html>'))).toBeNull()
    expect(sniffImage(new Uint8Array(4))).toBeNull()
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull()
  })
})
