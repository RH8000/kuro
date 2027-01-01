/** OPDS catalogues, against servers that answer the way the popular ones do. */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { MediaEngine } from '@main/media/engine'
import { OpdsSource, type OpdsOptions } from '@main/sources/opds'
import { onCleanup, tempDir } from '../helpers'
import { pagesNamed, writeZip } from '../mock/files'
import { startKernel } from '../mock/kernel'
import { mockPage } from '../mock/mangadex'
import { startServer, type MockReply, type MockRequest } from '../mock/server'

const LIST = 'application/atom+xml;profile=opds-catalog'
const STREAM = 'http://vaemendis.net/opds-pse/stream'

const feed = (title: string, entries: string, links = ''): MockReply => ({
  headers: { 'Content-Type': LIST },
  body: `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns"><id>f</id><title>${title}</title>${links}${entries}</feed>`
})
const folder = (id: string, title: string, href: string) =>
  `<entry><id>${id}</id><title>${title}</title><link rel="subsection" type="${LIST};kind=navigation" href="${href}"/></entry>`
const streamed = (id: string, title: string, href: string, count = 3) =>
  `<entry><id>${id}</id><title>${title}</title><link rel="${STREAM}" type="image/jpeg" pse:count="${count}" href="${href}"/></entry>`
const picture = async (index = 5): Promise<MockReply> => ({ body: await mockPage(index), headers: { 'Content-Type': 'image/jpeg' } })

type Setup = Partial<Omit<OpdsOptions, 'url'>> & { path?: string }

/** A catalogue on a server that answers with `handler`, and a second look at it as if Kuro had been restarted. */
async function connect(handler: (request: MockRequest) => MockReply | null | Promise<MockReply | null>, { path = '/opds', ...options }: Setup = {}) {
  const directory = tempDir()
  const media = new MediaEngine(join(directory, 'scratch'))
  onCleanup(() => media.dispose())
  const server = await startServer(handler)
  const start = (changes: Partial<OpdsOptions> = {}) =>
    new OpdsSource(
      { fetch, settings: () => DEFAULT_SETTINGS },
      {
        id: 'opds-1',
        name: 'Home',
        url: server.url + path,
        key: null,
        username: '',
        password: async () => null,
        files: join(directory, 'files'),
        media,
        ...options,
        ...changes
      }
    )
  return { server, directory, source: start(), restart: start }
}

describe('a library on a comic server', () => {
  const shelf = async (setup: Setup = {}) => {
    const archive = readFileSync(await writeZip(join(tempDir(), 'served.cbz'), await pagesNamed(['1.jpg', '2.jpg', '3.jpg'])))
    const elsewhere = await startServer(() => picture())
    const result = await connect(
      ({ path, headers, query }) => {
        if (headers.authorization !== `Basic ${Buffer.from('mika:secret').toString('base64')}`) return { status: 401 }
        switch (path) {
          case '/opds':
            return feed('Home Library', folder('s1', 'Series One', '/opds/s1'), '<link rel="search" type="application/opensearchdescription+xml" href="/search.xml"/>')
          case '/search.xml':
            return { body: '<OpenSearchDescription><Url type="application/atom+xml" template="/opds/find?q={searchTerms}&amp;p={startPage?}"/></OpenSearchDescription>' }
          case '/opds/find':
            return feed(`Results for ${query.get('q')!.replace('&', '&amp;')}`, '')
          case '/opds/s1':
            return query.get('page') === '2'
              ? feed(
                  'Series One',
                  `<entry><id>b3</id><title>Series One v02 c11</title><link rel="http://opds-spec.org/acquisition/buy" type="application/zip" href="/buy"/></entry>
                   <entry><id>b4</id><title>Series One c12 - Whole File</title><link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/files/b4.cbz"/></entry>`
                )
              : feed(
                  'Series One',
                  `<entry><id>b1</id><title>Series One c10</title><author><name>R. Writer</name></author><published>2024-05-01T00:00:00Z</published>
                     <link rel="http://opds-spec.org/image" type="image/jpeg" href="${elsewhere.url}/thumb.jpg"/>
                     <link rel="${STREAM}" type="image/jpeg" pse:count="12" href="/stream/b1/{pageNumber}?w={maxWidth}"/></entry>`,
                  '<link rel="next" type="application/atom+xml" href="/opds/s1?page=2"/>'
                )
          case '/files/b4.cbz':
            return { body: archive }
          default:
            return path.startsWith('/stream/') ? picture() : null
        }
      },
      { username: 'mika', password: async () => 'secret', ...setup }
    )
    return { ...result, elsewhere }
  }
  const SERIES = OpdsSource.key('{server}/opds/s1', null)

  it('browses folders and searches', async () => {
    const { source } = await shelf()
    const home = await source.browse(null, null)
    // The start goes by the name someone gave it here.
    expect(home).toMatchObject({ title: 'Home', url: '{server}/opds', searchable: true, isSeries: false })
    expect(home.entries[0]).toMatchObject({ title: 'Series One', feed: '{server}/opds/s1', readable: false })
    expect((await source.browse(null, 'blue & green')).title).toBe('Results for blue & green')
    expect(await source.browse(home.entries[0]!.feed, null)).toMatchObject({ title: 'Series One', next: '{server}/opds/s1?page=2' })
  })

  it('turns a list into a series, following every page of it', async () => {
    const { source } = await shelf()
    expect(await source.getManga(SERIES)).toMatchObject({ title: 'Series One', authors: ['R. Writer'], contentRating: 'unknown', url: null })
    // The entry that has to be bought is not offered as a chapter.
    expect((await source.getChapters(SERIES, [])).map((chapter) => [chapter.key, chapter.number, chapter.title, chapter.pageCount])).toEqual([
      ['{server}/opds/s1#b1', '10', null, 12],
      ['{server}/opds/s1#b4', '12', 'Whole File', null]
    ])
  })

  it('streams pages when it can and fetches whole files when it must', async () => {
    const { source, server, directory } = await shelf()
    const chapters = await source.getChapters(SERIES, [])
    const stream = await source.openChapter(chapters[0]!.key)
    expect(stream.pageCount).toBe(12)
    await stream.page(7)
    expect(server.to('/stream/').map((request) => request.target)).toEqual(['/stream/b1/7?w=2400'])
    const whole = await source.openChapter(chapters[1]!.key)
    expect(whole.pageCount).toBe(3)
    expect((await whole.page(1)).contentType).toBe('image/jpeg')
    await source.openChapter(chapters[1]!.key)
    expect(server.to('/files/')).toHaveLength(1)
    // Nothing half-finished is left behind.
    expect(readdirSync(join(directory, 'files'))).toEqual([expect.stringMatching(/^opds-1-[0-9a-f]{40}\.cbz$/)])
  })

  it('finds a chapter again after a restart, wherever it has moved to', async () => {
    const { restart } = await shelf()
    expect((await restart().openChapter('{server}/opds/s1#b4')).pageCount).toBe(3)
    await expect(restart().openChapter('{server}/opds/s1#b9')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('never sends the password to another server', async () => {
    const { source, server, elsewhere } = await shelf()
    const { coverUrl } = await source.getManga(SERIES)
    expect(source.ownsImage(coverUrl!)).toBe(true)
    await source.getImage(coverUrl!, 'medium')
    expect(elsewhere.requests.map((request) => request.headers.authorization)).toEqual([undefined])
    expect(source.ownsImage(`${server.url}/covers/1.jpg`)).toBe(true)
    expect(source.ownsImage('{server}/covers/1.jpg')).toBe(true)
    expect(source.ownsImage('https://unrelated.test/a.jpg')).toBe(false)
  })

  it('explains wrong passwords and wrong addresses', async () => {
    await expect((await shelf({ password: async () => 'nope' })).source.check()).rejects.toMatchObject({ code: 'unauthorised', message: expect.stringContaining('did not accept') })
    await expect((await shelf({ username: '' })).source.check()).rejects.toMatchObject({ code: 'unauthorised', message: expect.stringContaining('asks for a username') })
    const other = (path: string) => connect(() => ({ body: path === '/v2' ? '{"metadata":{}}' : '<html></html>' }), { path })
    await expect((await other('/v2')).source.check()).rejects.toMatchObject({ message: expect.stringContaining('OPDS 2') })
    await expect((await other('/web')).source.check()).rejects.toMatchObject({ message: expect.stringContaining('not an OPDS catalogue') })
  })
})

describe('what popular servers do differently', () => {
  it('Kavita: reading marks, repeated suggestions and pages that would count as read', async () => {
    const KEY = '0a1b2c3d-4e5f-6a7b'
    const chapter = (id: string, title: string) =>
      `<entry><id>${id}</id><title>${title}</title>
         <link rel="http://opds-spec.org/acquisition/open-access" type="application/octet-stream" href="/api/opds/${KEY}/series/7/download/${id}.epub"/>
         <link rel="${STREAM}" type="image/jpeg" pse:count="4" href="/api/opds/${KEY}/image?seriesId=7&amp;chapterId=${id}&amp;pageNumber={pageNumber}"/></entry>`
    const { source, server } = await connect(
      ({ path }) => {
        if (path === `/api/opds/${KEY}`) return feed('Kavita', folder('all', 'All Series', `/api/opds/${KEY}/series`))
        if (path === `/api/opds/${KEY}/series/7`) return feed('Winter Letters - Storyline', chapter('12', '⭘ Continue Reading from: Chapter 2') + chapter('11', '⬤ Chapter 1') + chapter('12', '◔ Chapter 2'))
        return path.endsWith('/image') ? picture() : null
      },
      { path: '/api/opds/{key}', key: KEY }
    )
    const series = '{server}/api/opds/{key}/series/7'
    expect((await source.getManga(series)).title).toBe('Winter Letters')
    const chapters = await source.getChapters(series, [])
    expect(chapters.map((entry) => [entry.key, entry.number, entry.pageCount])).toEqual([
      [`${series}#11`, '1', 4],
      [`${series}#12`, '2', 4]
    ])
    await (await source.openChapter(chapters[1]!.key)).page(3)
    expect(server.requests.at(-1)!.target).toBe(`/api/opds/${KEY}/image?seriesId=7&chapterId=12&pageNumber=3&saveProgress=false`)
  })

  it('calibre and Calibre-Web: every list carries the name of the whole library', async () => {
    const book = (id: string, title: string) =>
      `<entry><id>${id}</id><title>${title}</title><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">RATING: ★★★<br/>Two friends &amp; a <b>long</b> winter.</div></content>
         <link rel="http://opds-spec.org/acquisition" type="application/x-cbz" href="/get/${id}.cbz"/></entry>`
    const { source, restart } = await connect(({ path }) => {
      if (path === '/opds') return feed('calibre Library', folder('series', 'By Series', '/opds/series'))
      if (path === '/opds/series') return feed('calibre Library', folder('w', 'Winter Letters', '/opds/series/1'))
      return path === '/opds/series/1' ? feed('calibre Library', book('1', 'Winter Letters v01') + book('2', 'Winter Letters v02')) : null
    })
    await source.browse(null, null)
    expect((await source.browse('{server}/opds/series', null)).title).toBe('By Series')
    const list = await source.browse('{server}/opds/series/1', null)
    expect(list).toMatchObject({ title: 'Winter Letters', isSeries: true })
    expect(list.entries[0]!.summary).toBe('RATING: ★★★\nTwo friends & a long winter.')
    // Later on, the name it has in the library is used, and failing that the one in the chapters.
    expect((await restart({ storedTitle: async () => 'Winter Letters (Ito)' }).getManga('{server}/opds/series/1')).title).toBe('Winter Letters (Ito)')
    expect((await restart().getManga('{server}/opds/series/1')).title).toBe('Winter Letters')
  })

  it('LANraragi: pages counted from one, and a next page that is always there', async () => {
    const ID = 'ab'.repeat(20)
    const { source, server } = await connect(({ path, query }) => {
      if (path === '/api/opds') {
        const next = Number(query.get('start') ?? 0) + 1
        return feed('LANraragi', next === 1 ? streamed(ID, 'One Shot', `/api/opds/${ID}/pse?page={pageNumber}`) : '', `<link rel="next" type="${LIST}" href="/api/opds?start=${next}"/>`)
      }
      return path.endsWith('/pse') ? picture() : null
    }, { path: '/api/opds' })
    const [only, ...more] = await source.getChapters('{server}/api/opds', [])
    expect(more).toEqual([])
    const chapter = await source.openChapter(only!.key)
    await chapter.page(0)
    await chapter.page(2)
    expect(server.to('/pse').map((request) => request.query.get('page'))).toEqual(['1', '3'])
    expect(server.requests.length).toBeLessThan(6)
  })

  it('Codex: short lists whose entries are described elsewhere, and pages that would mark a comic as read', async () => {
    const { source, server } = await connect(({ path }) => {
      if (path === '/opds/v1.2/') {
        return feed('Codex', `<entry><id>c/9</id><title>Winter Letters #001</title><link rel="alternate" type="application/atom+xml;type=entry;profile=opds-catalog" href="/opds/v1.2/c/9"/></entry>`)
      }
      if (path === '/opds/v1.2/c/9') {
        const entry = streamed('c/9', 'Winter Letters #001', '/c/9/{pageNumber}/page.jpg?ts=5&amp;read_state=1', 2)
        return { headers: { 'Content-Type': 'application/atom+xml;type=entry' }, body: entry.replace('<entry>', '<entry xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns">') }
      }
      return path.endsWith('/page.jpg') ? picture() : null
    }, { path: '/opds/v1.2/' })
    expect((await source.browse(null, null)).entries).toMatchObject([{ readable: true, feed: null, pageCount: null }])
    const [chapter] = await source.getChapters('{server}/opds/v1.2/', [])
    const open = await source.openChapter(chapter!.key)
    expect(open.pageCount).toBe(2)
    await open.page(1)
    expect(server.requests.at(-1)!.target).toBe('/c/9/1/page.jpg?ts=5')
  })

  it('any of them: characters written as numbers, vague file types and odd links', async () => {
    const { source } = await connect(() =>
      feed(
        'Schr&#246;dinger&#39;s Shelf',
        `<entry><id>1</id><title>Cat&#x27;s Eye &#38; Co. c1</title><summary type="html">&lt;p&gt;It&amp;#39;s &lt;i&gt;fine&lt;/i&gt;.&lt;/p&gt;&lt;p&gt;Really.&lt;/p&gt;</summary>
           <link rel="http://opds-spec.org/acquisition" type="application/octet-stream" href="files/Cat's%20Eye.CBR"/></entry>
         <entry><id>2</id><title>A Novel</title><link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/novel.epub"/></entry>
         <entry><id>3</id><title>A Trap</title><link rel="http://opds-spec.org/acquisition" type="application/x-cbz" href="file:///C:/Windows/system.cbz"/><link rel="${STREAM}" type="image/jpeg" pse:count="0" href="/none/{pageNumber}"/></entry>
         <entry><title></title></entry>`
      )
    )
    const list = await source.browse('{server}/shelves/', null)
    expect(list.entries.map((entry) => [entry.title, entry.format, entry.readable])).toEqual([
      ["Cat's Eye & Co. c1", 'CBR', true],
      ['A Novel', null, false],
      ['A Trap', null, false],
      ['Untitled', null, false]
    ])
    expect(list.entries[0]!.summary).toBe("It's fine.\nReally.")
  })
})

describe('signing in with a password', () => {
  const md5 = (text: string) => createHash('md5').update(text, 'utf8').digest('hex')

  /** Checks the proof the way calibre does: right password, right address, and no count used twice. */
  const digest = () => {
    const state = { nonce: 'first', used: new Set<string>() }
    const allowed = ({ method, target, headers }: MockRequest): boolean => {
      const sent = Object.fromEntries(
        [...(headers.authorization ?? '').matchAll(/(\w+)=(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g)].map(([, name, quoted, plain]) => [name!, quoted ?? plain!])
      ) as Record<string, string>
      const proof = `${state.nonce}:${sent.nc}:${sent.cnonce}:auth:${md5(`${method}:${target}`)}`
      const isNew = !state.used.has(`${sent.nonce}/${sent.nc}`)
      state.used.add(`${sent.nonce}/${sent.nc}`)
      return isNew && sent.uri === target && sent.nonce === state.nonce && sent.response === md5(`${md5('mika:calibre "home":geheim ü')}:${proof}`)
    }
    const refusal = (): MockReply => ({ status: 401, headers: { 'WWW-Authenticate': `Digest realm="calibre \\"home\\"", nonce="${state.nonce}", algorithm=MD5, qop="auth", opaque="x"` } })
    return { state, allowed, refusal }
  }

  it('proves the password without sending it where the server allows that', async () => {
    const { state, allowed, refusal } = digest()
    const { source, server } = await connect(
      (request) => (allowed(request) ? (request.path === '/opds' ? feed('Books', streamed('1', 'Winter c1', '/page/{pageNumber}?size=a%20b')) : picture()) : refusal()),
      { username: 'mika', password: async () => 'geheim ü' }
    )
    const chapter = await source.openChapter('{server}/opds#1')
    await Promise.all([0, 1, 2].map((index) => chapter.page(index)))
    // Only the very first question is turned away.
    expect(server.requests.map((request) => request.headers.authorization?.split(' ')[0])).toEqual([undefined, 'Digest', 'Digest', 'Digest', 'Digest'])
    expect(server.requests[2]!.headers.authorization).toContain('opaque="x"')

    // When the server asks a new question, it is answered without bothering anyone.
    state.nonce = 'second'
    expect((await chapter.page(1)).contentType).toBe('image/jpeg')
    expect(server.requests).toHaveLength(7)
  })

  it('says so when the password is wrong, without trying it over and over', async () => {
    const { allowed, refusal } = digest()
    const { source, server } = await connect((request) => (allowed(request) ? feed('Books', '') : refusal()), { username: 'mika', password: async () => 'wrong' })
    await expect(source.check()).rejects.toMatchObject({ code: 'unauthorised' })
    expect(server.requests).toHaveLength(3)
    expect(server.requests.some((request) => request.headers.authorization?.startsWith('Basic'))).toBe(false)
  })
})

describe('managing catalogues', () => {
  it('separates credentials pasted in an address and keeps them tied to one server and account', async () => {
    const { sources, credentials, db } = await startKernel(null)
    const server = await startServer(() => feed('Private', ''))
    const other = await startServer(() => feed('Other', ''))
    const url = new URL('/books', server.url)
    url.username = 'mika@example.test'
    url.password = 'p@ss:word!'
    const first = await sources.saveOpds({ id: null, url: url.href, name: 'Books', username: '', password: '', key: null })
    expect(first.status.ok).toBe(true)
    const saved = first.sources.find((item) => item.type === 'opds')!
    expect(saved.config).toMatchObject({ url: `${server.url}/books`, username: 'mika@example.test', hasPassword: true, hasKey: false })
    const name = `source:${saved.id}`
    expect(await credentials.get(name)).toBe('p@ss:word!')
    expect(JSON.stringify(await db.system.sources())).not.toMatch(/p@ss|p%40ss/)
    // This server is not encrypted, so it is asked first whether it needs to see the password.
    const basic = `Basic ${Buffer.from('mika@example.test:p@ss:word!').toString('base64')}`
    const sent = () => server.requests.splice(0).map((request) => request.headers.authorization)
    expect(sent()).toEqual([undefined, basic])
    const edit = { id: saved.id, url: `${server.url}/feed`, name: 'Home', username: 'mika@example.test', password: null, key: null }
    await sources.saveOpds(edit)
    expect(sent()).toEqual([undefined, basic])
    await expect(sources.saveOpds({ ...edit, url: other.url })).rejects.toMatchObject({ code: 'invalid' })
    await expect(sources.saveOpds({ ...edit, username: 'another' })).rejects.toMatchObject({ code: 'invalid' })
    expect(other.requests).toHaveLength(0)
    await sources.saveOpds({ ...edit, password: '' })
    expect(await credentials.get(name)).toBeNull()
    await expect(sources.saveOpds({ ...edit, id: 'mangadex' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(sources.saveOpds({ ...edit, url: 'ftp://example.test/books' })).rejects.toMatchObject({ code: 'invalid' })
    await sources.remove(saved.id)
    expect(sources.find(saved.id)).toBeNull()
  })

  it('keeps an API key out of the database, every address and every backup', async () => {
    const KEY = 'kavita-key-0123456789'
    const kavita = (key: string) => ({ path }: MockRequest) => {
      const base = `/api/opds/${key}`
      if (path === '/api/image/series-cover') return picture()
      if (!path.startsWith(base)) return { status: 401 }
      if (path === base) return feed('Kavita', folder('7', 'Winter Letters', `${base}/series/7`))
      if (path === `${base}/image`) return picture()
      return feed('Winter Letters - Storyline', ['1', '2'].map((id) => streamed(id, `Chapter ${id}`, `${base}/image?chapterId=${id}&amp;pageNumber={pageNumber}`)
        .replace('</entry>', `<link rel="http://opds-spec.org/image" type="image/png" href="/api/image/series-cover?seriesId=7&amp;apiKey=${key}"/></entry>`)).join(''))
    }
    const server = await startServer(kavita(KEY))
    const kernel = await startKernel(null)
    const { sources, credentials, catalogue, reader, images, paths, db } = kernel
    const input = { id: null, url: `${server.url}/api/opds/${KEY}`, name: 'Kavita', username: '', password: '', key: null }
    const { sources: list, status } = await sources.saveOpds(input)
    expect(status).toMatchObject({ ok: true })
    const { id, config } = list.find((item) => item.type === 'opds')!
    expect(config).toMatchObject({ url: `${server.url}/api/opds/{key}`, hasKey: true, hasPassword: false })
    expect(await credentials.get(`source-key:${id}`)).toBe(KEY)

    const home = await sources.opds(id).browse(null, null)
    const mangaId = `${id}:${home.entries[0]!.feed}`
    const manga = await catalogue.open(mangaId)
    expect(manga).toMatchObject({ title: 'Winter Letters', totalCount: 2 })
    await db.manga.add(mangaId, 'reading')
    const chapterId = (await catalogue.chapters(mangaId))[0]!.id
    expect((await reader.open(chapterId)).pages).toHaveLength(3)
    expect((await reader.page(chapterId, 0)).contentType).toBe('image/jpeg')
    expect((await images.cover(mangaId, 'medium')).contentType).toBe('image/webp')
    expect(server.to('series-cover')[0]!.query.get('apiKey')).toBe(KEY)

    const copy = join(kernel.folder, 'copy.db')
    await db.maintenance.backup(copy)
    const files = [copy, ...['kuro.db', 'kuro.db-wal'].map((name) => join(paths.data, name))].filter(existsSync)
    expect(files.length).toBeGreaterThan(1)
    for (const file of files) expect(readFileSync(file).includes(KEY), file).toBe(false)
    expect(JSON.stringify(kernel.heard)).not.toContain(KEY)

    // A new key, or a new home for the server, changes nothing for what is in the library.
    const moved = await startServer(kavita('another-key-9876543210'))
    const edit = { ...input, id, url: `${moved.url}/api/opds/{key}` }
    await expect(sources.saveOpds(edit)).rejects.toMatchObject({ message: 'Enter the API key of this server.' })
    expect(moved.requests).toHaveLength(0)
    await sources.saveOpds({ ...edit, key: 'another-key-9876543210' })
    await kernel.cache.clear()
    expect((await reader.open(chapterId)).chapter.mangaId).toBe(mangaId)
    expect((await reader.page(chapterId, 2)).contentType).toBe('image/jpeg')
    expect(moved.to('/image').at(-1)!.query.get('pageNumber')).toBe('2')
    // Someone who edits only the name doesn't have to enter it again.
    expect((await sources.saveOpds({ ...edit, name: 'Shelf' })).status.ok).toBe(true)
    await sources.remove(id)
    expect(await credentials.get(`source-key:${id}`)).toBeNull()
  })

  it('asks for the key again when it was lost, for example after restoring a backup', async () => {
    const { source } = await connect(() => feed('Kavita', ''), { path: '/api/opds/{key}', key: null })
    await expect(source.check()).rejects.toMatchObject({ code: 'unauthorised', message: expect.stringContaining('needs its API key again') })
  })
})
