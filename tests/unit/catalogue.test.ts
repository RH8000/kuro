/** Making one catalogue out of many sources: which titles are the same, which chapters are, and what can be read. */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findMatch, kindOf, namesOf, sharePeople, type Candidate } from '@server/catalogue/match'
import { coverageByLanguage, mergeChapters, mergeDetails, type Part } from '@server/catalogue/merge'
import { coverRef, editionIdFor, editionOf, placeRef, readCoverRef, readPlaceRef } from '@server/catalogue/refs'
import { rankTitles } from '@server/catalogue/search'
import { readConfig } from '@server/config'
import { isInternal } from '@server/net'
import { parseRegistry, RegistryError } from '@server/registry/format'
import { builtInFor } from '@server/sources/hub'
import type { SourceManga } from '@shared/types'
import { sourceChapter, sourceManga } from '../helpers'

const titled = (title: string, overrides: Partial<SourceManga> = {}) => sourceManga({ title, altTitles: [{ lang: 'en', title }], externalIds: {}, ...overrides })

describe('which edition a title is', () => {
  it.each([
    ['Jujutsu Kaisen', 'original'],
    ['Jujutsu Kaisen (Fan Colored)', 'fan-colored'],
    ['Jujutsu Kaisen [Fan-Coloured]', 'fan-colored'],
    ['One Piece (Official Colored)', 'official-colored'],
    ['One Piece - Digital Colored Comics', 'official-colored'],
    ['Solo Leveling (Novel)', 'novel'],
    ['Chainsaw Man (Pilot)', 'pilot'],
    ['Spy x Family (Anthology)', 'anthology'],
    ['Rurouni Kenshin (Remake)', 'remake'],
    ['Vinland Saga (Season 2)', 'season2'],
    // Brackets that are only part of the name.
    ['Oshi no Ko (My Star)', 'original'],
    ['Coloured Pencils', 'original']
  ])('%s', (title, kind) => {
    expect(kindOf(titled(title, { tags: [] }))).toBe(kind)
  })

  it('goes by tags that say so, and not by ones that sources use for everything', () => {
    const tag = (name: string) => [{ id: name, name, group: 'format' as const }]
    expect(kindOf(titled('Jujutsu Kaisen', { tags: tag('Fan Colored') }))).toBe('fan-colored')
    expect(kindOf(titled('Tower of God', { tags: tag('Full Color') }))).toBe('original')
    expect(kindOf(titled('Frieren', { tags: tag('Doujinshi') }))).toBe('doujinshi')
  })

  it('takes that out of the name to compare it', () => {
    expect(namesOf(titled('Jujutsu Kaisen (Fan Colored)'))[0]).toMatchObject({ plain: 'jujutsukaisenfancolored', bare: 'jujutsukaisen' })
    expect(namesOf(titled('One Piece - Digital Colored Comics'))[0]!.bare).toBe('onepiece')
    // Two ways of writing the same name are one.
    expect(namesOf(sourceManga({ title: 'Solo Leveling', altTitles: [{ lang: 'en', title: 'Solo Leveling' }, { lang: 'en', title: 'Solo-Leveling' }] }))).toHaveLength(1)
  })
})

describe('recognising the same people', () => {
  const made = (...authors: string[]) => ({ authors, artists: [] })
  it.each([
    ['Oda Eiichirou', 'Eiichiro ODA', true],
    ['Akutami Gege', 'Gege Akutami', true],
    ['Kohei Horikoshi', 'Horikoshi Kouhei', true],
    ['Akutami', 'Gege Akutami', true],
    ['Kentaro Miura', 'Kentarou Miura', true],
    ['Kentaro Miura', 'Naoki Urasawa', false],
    ['Kentaro Miura', 'Kentaro Yabuki', false],
    // Nobody can tell whether these are the same without a dictionary.
    ['尾田栄一郎', 'Eiichiro Oda', null]
  ])('%s and %s', (one, other, same) => {
    expect(sharePeople(made(one), made(other))).toBe(same)
  })

  it('says nothing where nobody is named', () => {
    expect(sharePeople(made(), made('Kentaro Miura'))).toBeNull()
  })
})

describe('finding the edition a title belongs to', () => {
  const candidate = (details: SourceManga, overrides: Partial<Candidate> = {}): Candidate => {
    const title = titled('x')
    void title
    return { id: details.key, kind: kindOf(details), details, shared: namesOf(details).map(({ bare }) => bare), linked: false, ...overrides }
  }
  const original = titled('Jujutsu Kaisen', { key: 'jjk', authors: ['Akutami Gege'], artists: [], year: 2018 })

  it('joins what has the same name and people', () => {
    const other = titled('Jujutsu Kaisen', { sourceId: 'web-a', authors: ['Gege Akutami'], artists: [], year: 2019 })
    expect(findMatch(other, [candidate(original)])).toEqual({ id: 'jjk', because: 'people' })
  })

  it('keeps editions apart, even when they share a number on AniList', () => {
    const coloured = titled('Jujutsu Kaisen (Fan Colored)', { authors: ['Gege Akutami'], artists: [], externalIds: { anilist: 101517 } })
    expect(findMatch(coloured, [candidate(original, { linked: true })])).toBeNull()
    const other = candidate(titled('Jujutsu Kaisen (Fan Colored)', { key: 'jjk-fan', authors: ['Akutami Gege'], artists: [] }))
    expect(findMatch(coloured, [candidate(original, { linked: true }), other])).toEqual({ id: 'jjk-fan', because: 'people' })
  })

  it('trusts a number on AniList over names, but not against the people', () => {
    const renamed = titled('Sorcery Fight', { authors: [], artists: [] })
    expect(findMatch(renamed, [candidate(original, { linked: true, shared: [] })])).toEqual({ id: 'jjk', because: 'link' })
    const wrong = titled('Sorcery Fight', { authors: ['Someone Else'], artists: [] })
    expect(findMatch(wrong, [candidate(original, { linked: true, shared: [] })])).toBeNull()
  })

  it('does not join two works that only share a name', () => {
    const urasawa = candidate(titled('Monster', { key: 'monster', authors: ['Urasawa Naoki'], artists: [], year: 1994 }))
    expect(findMatch(titled('Monster', { authors: ['Someone Else'], artists: [] }), [urasawa])).toBeNull()
    // Too short a name to go by, when nothing else is known.
    expect(findMatch(titled('Monster', { authors: [], artists: [], year: null }), [urasawa])).toBeNull()
    // Nor can a Korean comic be a Japanese one.
    expect(findMatch(titled('The Beginning After the End', { authors: [], artists: [], originalLanguage: 'ko' }), [candidate(titled('The Beginning After the End', { key: 'b' }))])).toBeNull()
    expect(findMatch(titled('Hunter and the Hunted', { authors: [], artists: [], year: 2020 }), [candidate(titled('Hunter and the Hunted', { key: 'h', year: 2004 }))])).toBeNull()
  })

  it('joins a long name when there is only one by it', () => {
    const website = titled('The Quintessential Quintuplets', { authors: [], artists: [], year: null, originalLanguage: null })
    const known = candidate(titled('The Quintessential Quintuplets', { key: 'qq' }))
    expect(findMatch(website, [known])).toEqual({ id: 'qq', because: 'name' })
    expect(findMatch(website, [known, candidate(titled('The Quintessential Quintuplets', { key: 'other', authors: ['Nobody'] }))])).toBeNull()
  })
})

describe('one list of chapters out of several', () => {
  const part = (sourceId: string, chapters: Part['chapters'], broken: string[] = []): Part => ({ sourceId, key: 'title', chapters, broken: new Set(broken) })

  it('lists a chapter once, with everyone who has it', () => {
    const merged = mergeChapters('mangadex.a', [part('mangadex', [sourceChapter('1'), sourceChapter('2')]), part('web-a', [sourceChapter('2', { key: '/2' }), sourceChapter('3', { key: '/3' })])], false)
    expect(merged.map(({ number, offers }) => [number, offers.map(({ sourceId }) => sourceId)])).toEqual([
      ['1', ['mangadex']],
      ['2', ['mangadex', 'web-a']],
      ['3', ['web-a']]
    ])
    expect(new Set(merged.map(({ key }) => key)).size).toBe(3)
    for (const { key } of merged) expect(editionOf(key)).toBe('mangadex.a')
  })

  it('keeps languages and translations apart', () => {
    const merged = mergeChapters('e', [part('a', [sourceChapter('1'), sourceChapter('1', { key: 'fr', language: 'fr' }), sourceChapter('1', { key: 'b', groups: ['Group B'] })]), part('b', [sourceChapter('1', { key: 'x', groups: ['group-b!'] })])], false)
    expect(merged.map(({ language, groups, offers }) => [language, groups[0], offers.length])).toEqual([['en', 'Group A', 1], ['fr', 'Group A', 1], ['en', 'Group B', 2]])
  })

  it('keeps the key of a chapter whichever source is there', () => {
    const [both] = mergeChapters('e', [part('a', [sourceChapter('7')]), part('b', [sourceChapter('7', { key: 'other' })])], false)
    const [alone] = mergeChapters('e', [part('b', [sourceChapter('7', { key: 'other' })])], false)
    expect(alone!.key).toBe(both!.key)
    // A second upload by the same people is another thing, and doesn't change the first.
    const twice = mergeChapters('e', [part('a', [sourceChapter('7', { key: 'later', uploadedAt: 2e12 }), sourceChapter('7')])], false)
    expect(twice.map(({ key }) => key)).toHaveLength(2)
    expect(twice[1]!.key).toBe(both!.key)
    expect(twice[0]!.key).not.toBe(both!.key)
  })

  it('puts an offer that works before one that does not', () => {
    const gone = sourceChapter('1', { unavailable: true, pageCount: null })
    const [chapter] = mergeChapters('e', [part('a', [gone]), part('b', [sourceChapter('1', { key: 'x', pageCount: 9 })])], false)
    expect(chapter).toMatchObject({ pageCount: 9, externalUrl: null })
    expect(chapter!.unavailable).toBeUndefined()
    expect(chapter!.offers.map(({ sourceId, gone: isGone }) => [sourceId, isGone])).toEqual([['b', false], ['a', true]])
    // One that turned out not to open counts as gone, too.
    const [broken] = mergeChapters('e', [part('b', [sourceChapter('1', { key: 'x' })], ['x'])], false)
    expect(broken!.unavailable).toBe(true)
    // A publisher's website is better than nothing, but not than pages.
    const site = sourceChapter('1', { externalUrl: 'https://mangaplus.shueisha.co.jp/viewer/1', pageCount: null, groups: ['Group A'] })
    expect(mergeChapters('e', [part('a', [site]), part('b', [sourceChapter('1', { key: 'x' })])], false)[0]!.externalUrl).toBeNull()
  })

  it('says how much of it can be read in each language, and thanks to whom', () => {
    const merged = mergeChapters(
      'e',
      [
        part('a', [sourceChapter('1'), sourceChapter('2', { unavailable: true }), sourceChapter('1', { key: 'fr', language: 'fr', unavailable: true })]),
        part('b', [sourceChapter('1', { key: 'x' }), sourceChapter('1', { key: 'y', groups: ['Group B'] })])
      ],
      false
    )
    const coverage = new Map(coverageByLanguage(merged, 'ongoing', false).map((entry) => [entry.language, entry]))
    expect(coverage.get('en')).toMatchObject({ state: 'partial', readable: 1, missing: 1 })
    expect(coverage.get('en')!.sources).toEqual(new Map([['a', 1], ['b', 1]]))
    expect(coverage.get('fr')).toMatchObject({ state: 'metadata', readable: 0, missing: 1 })
  })
})

describe('one description out of several', () => {
  it('goes by the first and fills in what it leaves open', () => {
    const first = sourceManga({ description: '', year: null, rating: null, contentRating: 'safe' })
    const second = sourceManga({ sourceId: 'web-a', title: 'Another Name', altTitles: [{ lang: 'en', title: 'Another Name' }], description: 'Something.', year: 2020, rating: 7, contentRating: 'suggestive', availableLanguages: ['de'], tags: [{ id: '9', name: 'School life', group: 'genre' }] })
    const merged = mergeDetails('mangadex.series-1', 'kuro', [first, second])
    expect(merged).toMatchObject({ sourceId: 'kuro', key: 'mangadex.series-1', title: 'Example Series', description: 'Something.', year: 2020, rating: 7, availableLanguages: ['en', 'fr', 'de'] })
    // Whoever thinks that it is for older readers is right.
    expect(merged.contentRating).toBe('suggestive')
    // The same genre is listed once, however each source writes it.
    expect(merged.tags.map(({ id }) => id)).toEqual(['romance', 'comedy', 'school-life'])
    expect(merged.altTitles.map(({ title }) => title)).toContain('Another Name')
  })
})

describe('names of things', () => {
  it('can be read again', () => {
    expect(editionIdFor('mangadex', 'c52b2ce3-7f95-469c-96b0-479524fb7a1a')).toBe('mangadex.c52b2ce3-7f95-469c-96b0-479524fb7a1a')
    // Addresses become something that fits into other addresses.
    expect(editionIdFor('web-a', '/comic/paper lanterns?x=1')).toMatch(/^web-a\.h[0-9a-f]{16}$/)
    expect(readCoverRef(coverRef('web-a', '/comic/a b', 'https://a/b.jpg'))).toEqual({ sourceId: 'web-a', key: '/comic/a b' })
    expect(readPlaceRef(placeRef('web-a', '/comic/a%20b/1'))).toEqual({ sourceId: 'web-a', key: '/comic/a%20b/1' })
    expect(readCoverRef('https://example.com/x.jpg')).toBeNull()
    expect(readCoverRef('cover:../../etc/passwd/12345678')).toBeNull()
  })
})

describe('putting results in order', () => {
  const ranked = (title: string, follows: number, overrides: Partial<SourceManga> = {}) => {
    const details = titled(title, { key: title, tags: [], ...overrides })
    return { id: title, kind: kindOf(details), details, follows }
  }
  const order = (titles: ReturnType<typeof ranked>[], text: string) => rankTitles(titles, text, ['en']).map(({ title }) => title.id)

  it('puts what someone means before what fans made of it', () => {
    const titles = [ranked('Jujutsu Kaisen (Fan Colored)', 9000), ranked('Jujutsu Kaisen', 8000), ranked('Kaisen Don', 50), ranked('My Jujutsu Diary', 20_000)]
    expect(order(titles, 'jujutsu kaisen')[0]).toBe('Jujutsu Kaisen')
    expect(order(titles, 'jujutsu kaisen (fan colored)')[0]).toBe('Jujutsu Kaisen (Fan Colored)')
  })

  it('goes by how many people follow them otherwise', () => {
    expect(order([ranked('Paper Lanterns', 5), ranked('Paper Moon', 900), ranked('Newspaper', 5000)], 'paper')).toEqual(['Paper Moon', 'Paper Lanterns', 'Newspaper'])
  })
})

describe('the list of sources', () => {
  const read = (sources: unknown) => parseRegistry(JSON.stringify({ version: 1, sources }))

  it('takes addresses, and objects with more to say', () => {
    const { entries, problems } = read(['https://mangadex.org', 'www.peppercarrot.com', { url: 'https://example.com/comics/', name: 'Example', rating: 'teen', maxTitles: 50, adapter: 'adapters/example.json', permission: 'CC BY 4.0' }])
    expect(problems).toEqual([])
    expect(entries.map(({ url }) => url)).toEqual(['https://mangadex.org/', 'https://www.peppercarrot.com/', 'https://example.com/comics/'])
    expect(parseRegistry('["https://example.com"]').entries).toHaveLength(1)
  })

  it.each([
    [{ url: 'https://example.com', enabld: true }, 'Kuro doesn’t know “enabld”'],
    [{ name: 'No address' }, '“url”'],
    [42, 'It has to be an address'],
    ['ftp://example.com/', 'is not the address of a website'],
    ['javascript:alert(1)', 'is not the address of a website'],
    ['http://localhost:8080/', 'is not an address on the internet'],
    ['http://127.0.0.1/', 'is not an address on the internet'],
    ['http://2130706433/', 'is not an address on the internet'],
    ['http://[::1]/', 'is not an address on the internet'],
    ['http://[::ffff:10.0.0.1]/', 'is not an address on the internet'],
    ['http://169.254.169.254/latest/meta-data', 'is not an address on the internet'],
    ['http://router.lan/', 'is not an address on the internet'],
    ['https://user:secret@example.com/', 'holds a sign-in'],
    [{ url: 'https://example.com', adapter: '../../etc/passwd' }, 'folder “adapters”'],
    [{ url: 'https://example.com', adapter: 'https://evil.example/x.json' }, 'folder “adapters”'],
    [{ url: 'https://example.com', adapter: 'adapters/../secret.json' }, 'folder “adapters”'],
    [{ url: 'https://example.com', requestsPerSecond: 500 }, 'can be at most 5'],
    [{ url: 'https://example.com', rating: 'adult' }, '"everyone" or "teen"']
  ])('leaves out %j and says why', (entry, message) => {
    const { entries, problems } = read(['https://mangadex.org', entry])
    expect(entries).toHaveLength(1)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ entry: 2, message: expect.stringContaining(message) })
  })

  it('is in order in Kuro’s own repository', () => {
    const { entries, problems } = parseRegistry(readFileSync(new URL('../../sources.json', import.meta.url), 'utf8'))
    expect(problems).toEqual([])
    // Each of them has an adapter of its own and says why it may be shown.
    expect(entries.map(({ url }) => builtInFor(url)?.id)).toEqual(['mangadex', 'peppercarrot', 'gaia', 'ndl'])
    for (const { permission } of entries) expect(permission).toBeTruthy()
  })

  it('counts an address once', () => {
    expect(read(['https://example.com', 'https://example.com/#top']).problems[0]!.message).toBe('This address is in the list twice.')
  })

  it('takes nothing from a list that makes no sense', () => {
    for (const text of ['', '{', '"https://example.com"', '{"version":2,"sources":[]}', '{"sites":[]}', JSON.stringify({ sources: Array(301).fill('https://example.com') })]) {
      expect(() => parseRegistry(text)).toThrow(RegistryError)
    }
  })
})

describe('the server’s own network', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '224.0.0.1', '255.255.255.255', 'localhost', ''])('%s is inside', (address) => {
    expect(isInternal(address)).toBe(true)
  })
  it.each(['1.1.1.1', '172.15.0.1', '172.32.0.1', '100.128.0.1', '8.8.8.8', '2606:4700:4700::1111', '::ffff:1.1.1.1'])('%s is outside', (address) => {
    expect(isInternal(address)).toBe(false)
  })
})

describe('the settings of a server', () => {
  it('has sensible ones without any', () => {
    expect(readConfig({}, '/web')).toMatchObject({ host: '127.0.0.1', port: 8420, trustProxy: false, tls: null, access: 'open', languages: ['en'], registryMinutes: 5, webDirectory: '/web' })
  })

  it('insists on encryption for everyone else', () => {
    expect(() => readConfig({ KURO_PUBLIC_URL: 'http://kuro.example' }, '/web')).toThrow('https://')
    expect(readConfig({ KURO_PUBLIC_URL: 'https://kuro.example', KURO_TRUST_PROXY: '1' }, '/web')).toMatchObject({ trustProxy: true })
    expect(() => readConfig({ KURO_TLS_CERT: 'cert.pem' }, '/web')).toThrow('only work together')
  })

  it.each([
    [{ KURO_PORT: 'eighty' }, 'KURO_PORT'],
    [{ KURO_ACCESS: 'everyone' }, 'KURO_ACCESS'],
    [{ KURO_LANGUAGES: 'english' }, 'KURO_LANGUAGES']
  ])('says what is wrong with %j', (environment, message) => {
    expect(() => readConfig(environment, '/web')).toThrow(message)
  })
})
