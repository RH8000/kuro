/** What Kuro knows about websites in general: addresses, wishes, dates, places on a page and source files. */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { addressKey, AddressPattern, isPrivateHost, isSameSite, learnPatterns, seriesOfChapter, tidyAddress } from '@main/web/address'
import { groupChapters } from '@shared/chapters'
import { bundlePages, chapterPart } from '@main/web/bundles'
import { startWeb } from '@main/web/client'
import { dateInAddress, parseDate } from '@main/web/dates'
import { readPage, type WebReply } from '@main/web/document'
import { WebEngine } from '@main/web/engine'
import { nameOfSite } from '@main/web/explore'
import { checkSource, parseSourceFile, sourceIdFor, writeSourceFile, type Rule, type SourceFile } from '@main/web/format'
import { inReadingOrder, readChapterName } from '@main/web/finders'
import { settleNumbers } from '@main/web/order'
import { parseRobots } from '@main/web/robots'
import { valuesOf, whole, type Wanted } from '@main/web/rules'
import { decode } from '@main/web/visitor'
import { onCleanup, tempDir } from '../helpers'

const SITE = 'https://lantern.test/'
const html = (body: string, url = `${SITE}page`): WebReply => ({ text: `<html lang="en"><body>${body}</body></html>`, url, contentType: 'text/html' })

describe('addresses', () => {
  it('are tidied before they are kept, and anything but a web page is refused', () => {
    expect(tidyAddress('/a?utm_source=x&page=2#top', 'https://Lantern.test/b')).toBe('https://lantern.test/a?page=2')
    expect(tidyAddress('https://me:secret@lantern.test/')).toBe('https://lantern.test/')
    for (const address of ['javascript:alert(1)', 'file:///C:/Windows', 'data:text/html,x', '']) expect(tidyAddress(address), address).toBeNull()
    expect(addressKey('http://www.lantern.test/a/?x=1')).toBe(addressKey('https://lantern.test/a?x=1'))
  })

  it('belong together when one website has them all, and not when it only hosts others', () => {
    expect(isSameSite('https://read.lantern.test/x', SITE)).toBe(true)
    expect(isSameSite('https://one.co.uk/', 'https://two.co.uk/')).toBe(false)
    expect(isSameSite('https://one.tumblr.com/', 'https://two.tumblr.com/')).toBe(false)
    expect(isSameSite('http://10.0.0.1/', 'http://10.0.0.2/')).toBe(false)
  })

  it('of somebody’s own network are recognised however they are written', () => {
    const at = (host: string) => isPrivateHost(new URL(`http://${host}/`).hostname)
    for (const host of [
      '127.0.0.1', '2130706433', '0x7f.1', '0.0.0.0', '10.1.2.3', '172.20.0.5', '192.168.178.20', '169.254.1.1', '100.100.1.1',
      '[::1]', '[::]', '[fe80::1]', '[fd12::1]', '[::ffff:127.0.0.1]', '[::ffff:172.16.0.1]', '[64:ff9b::10.0.0.1]', 'localhost', 'nas', 'printer.local', 'router.lan'
    ]) expect(at(host), host).toBe(true)
    for (const host of ['8.8.8.8', '172.32.0.1', '100.200.1.1', 'lantern.test', '[2606:4700::1111]', '[::ffff:8.8.8.8]']) expect(at(host), host).toBe(false)
  })

  it('follow patterns, which also bring them into one form', () => {
    const match = (pattern: string, address: string, series?: string) => new AddressPattern(pattern, SITE, series).match(address)
    expect(match('/comic/*', 'http://www.lantern.test/comic/one/?ref=home')).toBe('http://www.lantern.test/comic/one')
    expect(match('/comic/*', `${SITE}comic/one/chapter-2`)).toBeNull()
    expect(match('/read/{number}', `${SITE}read/12.5`)).toBe(`${SITE}read/12.5`)
    expect(match('/read/{number}', `${SITE}read/extra`)).toBeNull()
    expect(match('{series}/*', `${SITE}comic/one/chapter-2`, `${SITE}comic/one`)).toBe(`${SITE}comic/one/chapter-2`)
    expect(match('{series}/*', `${SITE}comic/two/chapter-2`, `${SITE}comic/one`)).toBeNull()
    expect(match('/title?id=*', `${SITE}title?lang=en&id=7`)).toBe(`${SITE}title?id=7`)
    expect(match('/**', 'https://elsewhere.test/comic/one')).toBeNull()
  })

  it('teach what they have in common', () => {
    const series = `${SITE}comic/one`
    const addresses = [1, 2, 3].map((number) => `${series}/chapter-${number}`).concat(['a', 'b', 'c', 'd'].map((name) => `${SITE}comic/${name}`), `${SITE}about`)
    const learned = Object.fromEntries(learnPatterns(addresses, SITE, series).map(({ text, members }) => [text, members.length]))
    expect(learned).toMatchObject({ '{series}/*': 3, '/comic/*': 4 })
    expect(seriesOfChapter(`${series}/chapter-2`, '{series}/*', '/comic/*', SITE)).toBe(series)
    expect(seriesOfChapter(`${SITE}read/one/7`, '/read/{id}/{number}', '/comic/*', SITE)).toBe(series)
    expect(seriesOfChapter(`${SITE}read/7`, '/read/{number}', '/comic/*', SITE)).toBeNull()
  })
})

describe('robots.txt', () => {
  it('is followed the way the standard says', () => {
    const rules = parseRobots('# hello\nUser-agent: *\nDisallow: /private/\nAllow: /private/open\nDisallow: /*.json$\nCrawl-delay: 2\n\nUser-agent: OtherBot\nDisallow: /', 'Kuro')
    expect(rules.delay).toBe(2)
    expect(['/', '/comic/one', '/private/open', '/data.json?x=1'].map((path) => rules.allows(path))).toEqual([true, true, true, true])
    expect(['/private/', '/private/x', '/data.json'].map((path) => rules.allows(path))).toEqual([false, false, false])
  })

  it('may have something to say to Kuro alone', () => {
    const rules = parseRobots('User-agent: *\nDisallow:\n\nUser-agent: Someone\nUser-agent: kuro\nDisallow: /comic/', 'Kuro')
    expect([rules.allows('/'), rules.allows('/comic/one')]).toEqual([true, false])
    expect(parseRobots('<html>no such file</html>', 'Kuro').allows('/anything')).toBe(true)
  })
})

describe('dates', () => {
  const NOW = Date.UTC(2026, 5, 15, 12)
  const day = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date)

  it('are read in the usual ways of writing them', () => {
    for (const [text, expected, language] of [
      ['2 days ago', NOW - 2 * 86_400_000],
      ['an hour ago', NOW - 3_600_000],
      ['3 mths ago', NOW - 90 * 86_400_000],
      ['Yesterday', NOW - 86_400_000],
      ['May 1st, 2023', day(2023, 5, 1)],
      ['Posted on: Mon, 1 May 2023', day(2023, 5, 1)],
      ['2023-05-01', day(2023, 5, 1)],
      ['2023年5月1日', day(2023, 5, 1)],
      ['5/1/2023', day(2023, 5, 1), 'en'],
      ['5/1/2023', day(2023, 1, 5), 'fr'],
      ['01.05.23', day(2023, 5, 1)],
      ['1 de mayo de 2023', day(2023, 5, 1)],
      ['June 3', day(2026, 6, 3)],
      ['December 24', day(2025, 12, 24)]
    ] as [string, number, string?][]) expect(parseDate(text, NOW, language), text).toBe(expected)
  })

  it('are not seen where there are none', () => {
    for (const text of ['Chapter 12', 'Part 3', 'Extra 12', '12', '2023', 'May the fourth be with you', 'May 1, 2099', '99/99/2023']) expect(parseDate(text, NOW), text).toBeNull()
    expect(dateInAddress('https://lantern.test/2024/01/29/some-page/')).toBe(day(2024, 1, 29))
    expect(dateInAddress('https://lantern.test/2024-01-29')).toBe(day(2024, 1, 29))
    expect(dateInAddress('https://lantern.test/comic.php?date=20240129')).toBe(day(2024, 1, 29))
    expect(dateInAddress('https://lantern.test/d/20240129.html')).toBe(day(2024, 1, 29))
    for (const path of ['2024/some-page/', 'read/20241329', 'read/2024012', 'read/120240129']) expect(dateInAddress(`https://lantern.test/${path}`), path).toBeNull()
  })
})

describe('places on a page', () => {
  const find = (reply: WebReply, rule: Rule, wanted: Wanted = 'text') => {
    const page = readPage(reply)
    return valuesOf(page, rule, whole(page), wanted)
  }

  it('are found with selectors, attributes and patterns', () => {
    const page = html(`<h1> The  <b>Clockmaker</b></h1><p class="by">Story: Mina Okabe</p>
      <a class="next" href="../two?utm_source=x">On</a><img class="page" src="/wait.gif" data-src="//img.lantern.test/1.jpg"><img class="page" data-src="/2.jpg">`)
    expect(find(page, 'h1')).toEqual(['The Clockmaker'])
    expect(find(page, { from: '.by', match: 'Story: (.+)' })).toEqual(['Mina Okabe'])
    expect(find(page, { from: '.by', match: '(\\w+) (\\w+)$', make: '$2, $1' })).toEqual(['Okabe, Mina'])
    expect(find(page, ['.missing', 'h1 b'])).toEqual(['Clockmaker'])
    expect(find(page, '.next', 'link')).toEqual([`${SITE}two`])
    expect(find(page, '.page', 'picture')).toEqual(['https://img.lantern.test/1.jpg', `${SITE}2.jpg`])
    expect(find(page, '.page@data-src', 'picture')).toEqual(['https://img.lantern.test/1.jpg', `${SITE}2.jpg`])
    expect(() => find(page, 'div[')).toThrow('“div[” is not a CSS selector Kuro can use')
  })

  it('are paths in a reply that is data', () => {
    const data: WebReply = { text: JSON.stringify({ data: { title: 'One', tags: ['a', 'b'] }, chapters: { 1: { file: '/1.jpg' }, 2: { file: '/2.jpg' } } }), url: `${SITE}api/one`, contentType: 'application/json' }
    expect(find(data, 'data.title')).toEqual(['One'])
    expect(find(data, 'data.tags')).toEqual(['a', 'b'])
    expect(find(data, 'chapters.*@key')).toEqual(['1', '2'])
    expect(find(data, 'chapters.*.file', 'picture')).toEqual([`${SITE}1.jpg`, `${SITE}2.jpg`])
    expect(find(data, 'data.title.length')).toEqual([])
    expect(find(data, '__proto__.toString')).toEqual([])
  })
})

describe('old websites', () => {
  it('are read in the alphabet they were written in', () => {
    const japanese = new Uint8Array([0x93, 0xfa, 0x96, 0x7b])
    expect(decode(japanese, 'text/html; charset=Shift_JIS')).toBe('日本')
    const said = new Uint8Array([...new TextEncoder().encode('<meta http-equiv="Content-Type" content="text/html; charset=shift_jis">'), ...japanese])
    expect(decode(said, 'text/html')).toContain('日本')
    expect(decode(new Uint8Array([0xe9]), 'text/html; charset=iso-8859-1')).toBe('é')
    expect(decode(new Uint8Array([0xff, 0xfe, 0x42, 0x30]), 'text/html')).toBe('あ')
    // One that nobody knows is no reason to give up.
    expect(decode(new TextEncoder().encode('fine'), 'text/html; charset=x-made-up')).toBe('fine')
  })
})

describe('source files', () => {
  const file: SourceFile = { kind: 'kuro-source', version: 1, id: 'lantern', name: 'Lantern Comics', site: SITE, series: { address: '/comic/*' } }
  const text = (changes: object) => JSON.stringify({ ...file, ...changes })

  it('are read, checked and written without a loss', () => {
    expect(parseSourceFile(`\uFEFF${text({})}`)).toEqual(file)
    expect(parseSourceFile(writeSourceFile(file))).toEqual(file)
    expect(sourceIdFor('https://www.Lantern.test/comics/one.html')).toBe('lantern-test')
    expect(sourceIdFor('https://www.Lantern.test/comics/one.html', true)).toBe('lantern-test-comics-one')
  })

  it('say what is wrong with them, and where', () => {
    for (const [changes, message] of [
      [{ name: undefined }, '“name” is missing.'],
      [{ id: 'Not Good' }, '“id” can only have small letters'],
      [{ site: 'lantern.test' }, '“site” has to be a full web address'],
      [{ site: 'file:///C:/' }, '“site” has to be a full web address'],
      [{ version: 2 }, '“version” is one this copy of Kuro doesn’t know'],
      [{ chapter: {} }, 'doesn’t know “chapter”'],
      [{ chapters: { nmae: 'a' } }, 'doesn’t know “chapters.nmae”'],
      [{ chapters: { name: { from: 'a', match: '(' } } }, '“chapters.name.match” is not a valid regular expression'],
      [{ chapters: { name: 5 } }, '“chapters.name” is not something Kuro can look for'],
      [{ search: { url: '/search' } }, 'needs {query}'],
      [{ titles: [{ title: 'One', address: '/one' }] }, '“titles[0].address” has to be a full web address'],
      [{ series: {} }, 'there is nothing to open']
    ] as [object, string][]) expect(() => parseSourceFile(text(changes)), JSON.stringify(changes)).toThrow(message)
  })

  it('are told apart from other files', () => {
    expect(() => parseSourceFile('not json')).toThrow('has to be a JSON file')
    expect(() => parseSourceFile('{"a":1}')).toThrow('not a Kuro source')
    expect(() => parseSourceFile('[]')).toThrow('not a Kuro source')
    expect(() => parseSourceFile('[{"name":"Tachiyomi: X","pkg":"eu.kanade.x","apk":"x.apk"}]')).toThrow('Android')
    expect(() => parseSourceFile('{"kind":"kuro-theme"}')).toThrow('Appearance')
    expect(() => parseSourceFile('{"kind":"kuro-library"}')).toThrow('Backup')
    expect(() => parseSourceFile(' '.repeat(300_000))).toThrow('too large')
    expect(() => checkSource(null)).toThrow('can’t be used')
  })
})

describe('comics with one page at a time', () => {
  const strips = (count: number) => Array.from({ length: count }, (_, index) => ({ address: `${SITE}strip/${index + 1}`, name: `Strip ${index + 1}`, at: null }))

  it('are put together by the dozen', () => {
    const bundles = bundlePages(strips(60).toReversed(), { address: '/strip/{number}', together: 25 }, [], SITE)
    expect(bundles.map(({ id, title, pages }) => [id, title, pages.length])).toEqual([['1', 'Pages 1–25', 25], ['2', 'Pages 26–50', 25], ['3', 'Pages 51–60', 10]])
    expect(bundles[2]!.pages.at(-1)).toBe(`${SITE}strip/60`)
  })

  it('are put together by what their pages are called', () => {
    const pages = ['Cover', 'The Red Hall 1', 'The Red Hall 2', 'Chapter 2: Rain 1', 'Chapter 2: Rain 2', 'The Red Hall 3'].map((name, index) => ({ address: `${SITE}page/${index}`, name, at: null }))
    expect(bundlePages(pages, { together: 'name' }, [], SITE).map(({ number, title, name, pages: { length } }) => [number, title, name, length])).toEqual([
      [null, 'Before the first chapter', 'Before the first chapter', 1],
      [null, 'The Red Hall', 'The Red Hall', 3],
      ['2', 'Rain', 'Chapter 2: Rain', 2]
    ])
    expect(bundlePages(strips(3), { together: 'name' }, [], SITE).map(({ title, pages: { length } }) => [title, length])).toEqual([['Strip', 3]])
    expect(['The Red Hall p. 12', 'The Red Hall – Page 3', 'The Red Hall #4', 'Camp 7', 'Rain 12-13', 'Rain Cover', 'Rain'].map(chapterPart)).toEqual(['The Red Hall', 'The Red Hall', 'The Red Hall', 'Camp', 'Rain', 'Rain', 'Rain'])
  })

  it('begin their chapters where the website says, even if it forgets a page', () => {
    const listed = strips(12).filter((_, index) => index !== 6)
    const starts = [{ address: `${SITE}strip/1`, name: 'Chapter 1: Snow' }, { address: `${SITE}strip/5`, name: 'Chapter 2: Thaw' }]
    const bundles = bundlePages(listed, { address: '/strip/{number}', starts: '#chapters a' }, starts, SITE)
    expect(bundles.map(({ id, number, title, pages }) => [id, number, title, pages.length])).toEqual([['strip/1', '1', 'Snow', 4], ['strip/5', '2', 'Thaw', 8]])
    expect(bundles[1]!.pages).toContain(`${SITE}strip/7`)
  })

  it('are told apart even if their addresses only differ behind the question mark', () => {
    const at = (number: number) => `${SITE}?p=${number}`
    const listed = Array.from({ length: 9 }, (_, index) => ({ address: at(index + 1), name: `Page ${index + 1}`, at: null }))
    const starts = [1, 4, 8].map((number, index) => ({ address: at(number), name: `Chapter ${index + 1}` }))
    const bundles = bundlePages(listed, { address: '/?p={number}', starts: 'select a' }, starts, SITE)
    expect(bundles.map(({ id, number, pages }) => [id, number, pages])).toEqual([
      ['?p=1', '1', [1, 2, 3].map(at)],
      ['?p=4', '2', [4, 5, 6, 7].map(at)],
      ['?p=8', '3', [8, 9].map(at)]
    ])
  })
})

describe('what a chapter is called', () => {
  it('leaves out the series, unless that is a part of the name', () => {
    const read = (name: string) => readChapterName(name, null, 'Harbour Lights')
    expect(read('Harbour Lights Chapter 5: Rain')).toEqual({ number: '5', volume: null, title: 'Rain' })
    expect(read('Harbour Lights 12')).toMatchObject({ number: '12', title: null })
    expect(read('Harbour Lights – The Storm')).toMatchObject({ number: null, title: 'The Storm' })
    expect(read('Harbour Lights Epilogue')).toMatchObject({ number: null, title: 'Epilogue' })
    expect(read('Harbour Lights Go Out')).toMatchObject({ number: null, title: 'Harbour Lights Go Out' })
    expect(read('Harbour Lights')).toMatchObject({ number: null, title: 'Harbour Lights' })
  })
})

describe('the order of chapters', () => {
  it('is told by the numbers in their addresses when nothing else says it', () => {
    const order = (...names: string[]) => inReadingOrder(names.map((name) => ({ number: null, at: null, address: `${SITE}${name}.html` }))).map(({ address }) => address.slice(SITE.length, -5))
    expect(order('clay0003', 'clay0002', 'clay0001')).toEqual(['clay0001', 'clay0002', 'clay0003'])
    expect(order('clay0001', 'clay0002', 'clay0003')).toEqual(['clay0001', 'clay0002', 'clay0003'])
    // Numbers that jump up and down mean something else.
    expect(order('snow-81', 'fog-64', 'thaw-70', 'rain-7', 'ice-2')).toEqual(['snow-81', 'fog-64', 'thaw-70', 'rain-7', 'ice-2'])
  })

  /** What Kuro makes of a website's list: the names in its order, each with the number it is sorted by. */
  const settled = (...names: string[]) => {
    const chapters = settleNumbers(names.map((name) => ({ ...readChapterName(name, null, ''), name })))
    const stored = chapters.map((chapter, position) => ({ ...chapter, id: String(position), groups: [], access: 'pages' as const, uploadedAt: null, position }))
    return groupChapters(stored).map(({ versions }) => versions.map((version) => `${version.number ?? '–'} ${version.title ?? ''}`.trim()).join(' = '))
  }

  it('leaves alone what is in order already', () => {
    expect(settled('Chapter 1: Snow', 'Chapter 2', 'Chapter 2.5', 'Chapter 10: Thaw')).toEqual(['1 Snow', '2', '2.5', '10 Thaw'])
    expect(settled('Prologue', 'Chapter 1', 'Chapter 2')).toEqual(['– Prologue', '1', '2'])
    expect(settled('Snow', 'Thaw', 'Rain')).toEqual(['– Snow', '– Thaw', '– Rain'])
    expect(settled('Volume 1', 'Volume 2: Fog', 'Volume 3')).toEqual(['–', '– Fog', '–'])
    // One that is out of place belongs where its number says.
    expect(settled('Chapter 1', 'Chapter 2', 'Chapter 4', 'Chapter 3', 'Chapter 5')).toEqual(['1', '2', '3', '4', '5'])
  })

  it('keeps extras where the website has them', () => {
    expect(settled('Chapter 1', 'Chapter 2', 'The Red Friend Gets a Name', 'Chapter 3', 'Epilogue')).toEqual(['1', '2', '2.5 The Red Friend Gets a Name', '3', '3.5 Epilogue'])
    expect(settled('Chapter 7', 'A Picnic', 'A Storm', 'Chapter 8', 'Chapter 9')).toEqual(['7', '7.1 A Picnic', '7.2 A Storm', '8', '9'])
    // Someone forgot to write down that this one is chapter 61.
    expect(settled('Chapter 59', 'Chapter 60', 'The Red Friend Gets a Name', 'Chapter 62')).toEqual(['59', '60', '61 The Red Friend Gets a Name', '62'])
    expect(settled('Chapter 7', 'A Picnic', 'Chapter 7.5', 'A Storm', 'Chapter 8', 'Chapter 9')).toEqual(['7', '7.25 A Picnic', '7.5', '7.75 A Storm', '8', '9'])
  })

  it('takes numbers for a part of the name when hardly anything has one', () => {
    expect(settled('Introductions', 'The Goo', 'Q&A 1', 'Shade, Part 1', 'Q&A 2', 'Shade, Part 2')).toEqual(['– Introductions', '– The Goo', '– Q&A 1', '– Shade, Part 1', '– Q&A 2', '– Shade, Part 2'])
  })

  it('does not let a few volumes tear a list apart', () => {
    expect(settled('Volume 1', 'Snow', 'Fog', 'Volume 2', 'Thaw')).toEqual(['– Volume 1', '– Snow', '– Fog', '– Volume 2', '– Thaw'])
  })

  it('never hides a chapter behind another one with the same number', () => {
    expect(settled('Book 1 Chapter 1', 'Book 1 Chapter 2', 'Book 2 Chapter 1', 'Book 2 Chapter 2')).toEqual(['– Book 1 Chapter 1', '– Book 1 Chapter 2', '– Book 2 Chapter 1', '– Book 2 Chapter 2'])
    expect(settled('S1 Ep. 1', 'S1 Ep. 2', 'S1 Ep. 3', 'S2 Ep. 1')).toHaveLength(4)
    expect(settled('Chapter 4', 'Chapter 5: Part 1', 'Chapter 5: Part 2', 'Chapter 6')).toEqual(['4', '5 Part 1', '5.5 Part 2', '6'])
    // The same thing put up twice is still the same.
    expect(settled('Chapter 4', 'Chapter 5', 'Chapter 5', 'Chapter 6')).toEqual(['4', '5 = 5', '6'])
  })
})

describe('reading a page nobody has described', () => {
  const engine = new WebEngine(() => Date.UTC(2026, 5, 15))
  const file: SourceFile = { kind: 'kuro-source', version: 1, id: 'lantern', name: 'Lantern', site: SITE, language: 'en', series: { address: '/comic/*' }, chapters: { address: '{series}/*' } }

  it('tells the pages of a chapter from everything around them', () => {
    const pages = [1, 2, 3].map((number) => `<img src="/wait.gif" data-src="https://img.test/one/${number}.jpg" alt="Page ${number}">`).join('')
    const reply = html(`<header><img src="/logo.png" alt="Lantern"></header><div class="reader">${pages}</div>
      <aside><a href="/comic/two"><img src="https://img.test/covers/two.jpg" width="60"></a></aside><footer><img src="/pixel.gif" width="1" height="1"></footer>`, `${SITE}comic/one/chapter-1`)
    expect(engine.pages(reply, file, reply.url).pictures).toEqual([1, 2, 3].map((number) => `https://img.test/one/${number}.jpg`))
  })

  it('tells a strip from the logos around it by what the parts of the page are for', () => {
    const linked = (href: string, picture: string) => `<a href="${href}"><img src="${picture}"></a>`
    const body = `<div><div id="comicbody"><p>${linked('/shop', '/art/shop.gif')}</p><p>${linked('/letter', '/art/letter.jpg')}</p>${linked('/comic?date=20260106', '/strips/20260105.jpg')}</div></div>
      <div><div id="friends">${linked('https://one.test/', '/friends/one.png')}${linked('https://two.test/', '/friends/two.png')}</div></div>`
    expect(engine.survey(html(body), SITE, null).groups[0]).toMatchObject({ pictures: [`${SITE}strips/20260105.jpg`], isMenu: false })
    // Pages that are numbered one by one still belong together.
    const pages = [1, 2, 3, 4].map((number) => `<div id="page-${number}" class="p${number} page"><img src="/scans/${number}.jpg"></div>`).join('')
    expect(engine.survey(html(`<div>${pages}</div>`), SITE, null).groups[0]).toMatchObject({ pictures: { length: 4 } })
  })

  it('finds the strip on old pages that give nothing a name', () => {
    const banner = `<table><tr>${['top', 'news', 'forum'].map((name) => `<td><img src="/design/${name}.gif"></td>`).join('')}</tr></table>`
    const groups = (picture: string) =>
      engine.survey(html(`${banner}<table><tr><td><center><img src="${picture}"></center></td></tr></table>`, `${SITE}comics/clay0677.html`), SITE, null).groups.map(({ selector, pictures }) => [selector, pictures.length])
    // It is called the same as its page.
    expect(groups('/comics/clay/clay0677.gif')[0]).toEqual([null, 1])
    // Otherwise it can still be chosen, because it is in a folder of its own.
    expect(groups('/comics/clay/2026/snow.gif')).toEqual([[null, 3], ['img[src*="/comics/clay/"]', 1]])
    expect(groups('https://img.test/comics/snow.gif?v=2')).toEqual([[null, 3], ['img[src*="/comics/"]', 1]])
    expect(groups('../comics/snow.gif')).toEqual([[null, 3], ['img[src*="comics/"]', 1]])
    expect(groups('snow.gif')).toEqual([[null, 3], [null, 1]])
    // Not if there is something else in it.
    expect(groups('/design/snow.gif')[1]).toEqual([null, 1])
  })

  it('makes sense of thousands of strips on one page in moments', () => {
    const numbers = Array.from({ length: 5000 }, (_, index) => 5000 - index)
    const strips = numbers.map((number) => `<img class="strip" data-src="/comics/${number}.png" width="800" height="1410"><div class="under"><a href="/view?comic=${number}">See #${number}</a></div>`)
    const menu = `<select onchange="location.href = '/view?comic=' + this.value">${numbers.map((number) => `<option value="${number}">${number}</option>`).join('')}</select>`
    const started = performance.now()
    const { kinds, groups } = engine.survey(html(`<div>${strips.join('')}</div>${menu}`), SITE, null)
    // Going through all of them once for each of them would take several minutes.
    expect(performance.now() - started).toBeLessThan(8000)
    expect(kinds[0]).toMatchObject({ pattern: '/view?comic={number}', addresses: { length: 5000 } })
    expect(groups[0]).toMatchObject({ selector: 'img.strip' })
  })

  it('calls a series what its address says, even if the page is about its newest strip', () => {
    const head = (shared: string, title: string) => `<html><head><title>${title}</title><meta property="og:title" content="${shared}"><meta name="description" content="Three women and their secrets."><meta property="og:description" content="Sorry for the wait!"></head>`
    const facts = (name: string, shared: string, title: string, heading: string) => {
      const { title: called, description } = engine.series({ text: `${head(shared, title)}<body><h1>${heading}</h1></body></html>`, url: `${SITE}comic/${name}/`, contentType: 'text/html' }, file)
      return [called, description]
    }
    expect(facts('Used_Books', 'Used Books on The Lantern : Page 1693', 'Used Books on Lantern', '1693')).toEqual(['Used Books', 'Three women and their secrets.'])
    expect(facts('phineus-magician', 'Phineus: Magician – The Storm', 'Phineus: Magician | Lantern', 'The Storm')).toEqual(['Phineus: Magician', 'Three women and their secrets.'])
    // Usually the heading is right, whatever the address may be.
    expect(facts('one', 'Harbour Lights', 'Harbour Lights – Lantern', 'Harbour Lights')).toEqual(['Harbour Lights', 'Sorry for the wait!'])
    expect(facts('harbour-lights', 'Harbour Lights (2018)', 'Harbour Lights – Lantern', 'Harbour Lights (2018)')[0]).toBe('Harbour Lights (2018)')
  })

  it('calls a website what its address says, too', () => {
    const name = (title: string, site: string, siteName: string | null = null) => nameOfSite({ siteName, documentTitle: title }, site)
    expect(name('Freefall 4472 December 30, 2026', 'https://freefall.lantern.test/')).toBe('Freefall')
    expect(name('Snow Mercenary - Snow Mercenary', 'https://www.snowmercenary.test/', 'Snow')).toBe('Snow Mercenary')
    expect(name('Lantern: The Storm', SITE)).toBe('Lantern')
    expect(name('Lantern Court – By Tom', SITE)).toBe('Lantern Court')
    expect(name('Read comics online for free', SITE, 'Lantern Comics')).toBe('Lantern Comics')
    expect(name('Home | The Quiet Orchard', 'https://tqo.test/')).toBe('The Quiet Orchard')
  })

  it('knows where a menu leads, even if a form around it says so', () => {
    const pattern = (menu: string) => engine.survey(html(menu, `${SITE}comic.php`), SITE, null).kinds.map(({ pattern, addresses }) => [pattern, addresses.length])[0]
    const options = ['20260105', '20260202', '20260302'].map((day, index) => `<option value="${day}">--- Part ${index + 1} ---</option>`).join('')
    expect(pattern(`<form method="GET" action="/comic.php"><input type="hidden" name="lang" value="en"><select name="date" onchange="this.form.submit()"><option value="">Go to</option>${options}</select></form>`)).toEqual(['/comic.php?lang=en&date={number}', 3])
    expect(pattern(`<select onchange="location.href = '/comic/' + this.value + '.html'">${options}</select>`)).toEqual(['/comic/*', 3])
    // The links around it lead to other pages of the same kind, but the menu is what lists the chapters.
    const around = `<p id="nav"><a href="/comic.php?date=20260105">First</a><a href="/comic.php?date=20260309">Previous</a></p><form action="/comic.php"><select name="date" onchange="this.form.submit()">${options}</select></form>`
    const page = html(around, `${SITE}comic.php`)
    const [kind] = engine.survey(page, SITE, null).kinds
    expect(kind).toMatchObject({ pattern: '/comic.php?date={number}', within: 'select[name="date"]' })
    const chapters = engine.chapters(page, { ...file, chapters: { address: kind!.pattern, within: kind!.within! } }, { address: `${SITE}comic.php`, title: '' })
    expect(chapters.chapters.map(({ name, address }) => [name, address.slice(-8)])).toEqual([['Part 1', '20260105'], ['Part 2', '20260202'], ['Part 3', '20260302']])
    // What a form sends to change something is nothing to visit.
    expect(pattern(`<form method="POST" action="/vote"><select name="date" onchange="this.form.submit()">${options}</select></form>`)).toBeUndefined()
    const next = (link: string) => engine.survey(html(link, `${SITE}comic.php`), SITE, null).next
    expect(next('<a href="?date=20260106"><img src="/n.gif" alt="The Next Comic"></a>')).toBe(`${SITE}comic.php?date=20260106`)
    expect(next('<a href="/shop">The next big thing</a>')).toBeNull()
  })

  it('completes names a list has cut off', () => {
    const names = (links: string) => engine.list(html(`<main>${links}</main>`, `${SITE}comics`), file, { url: '/comics' }).entries.map(({ title }) => title)
    expect(names(`<a href="/comic/Phineus_Magician_for_Hire">Phineus Magician for ...</a><a href="/comic/the-quiet-orchard">The Quiet Orch…</a>
      <a href="/comic/x1"><img src="/x1.jpg" alt="A Map of Small Gods">A Map of…</a><a href="/comic/x2">Rain on…</a>`)).toEqual(['Phineus Magician for Hire', 'The Quiet Orchard', 'A Map of Small Gods', 'Rain on…'])
  })

  it('reads chapters with their numbers, names and dates, and leaves out those of other series', () => {
    const reply = html(`<h1>One</h1><ul><li><a href="/comic/one/ch-10.5"><b>Ch.10.5</b> – The Lake</a> <i>May 2, 2026</i></li><li><a href="/comic/one/ch-10">Ch.10</a> <i>3 days ago</i></li></ul>
      <aside><a href="/comic/two/ch-99">Chapter 99</a></aside>`, `${SITE}comic/one`)
    const { chapters } = engine.chapters(reply, file, { address: reply.url, title: 'One' })
    expect(chapters.map(({ number, title, at }) => [number, title, at])).toEqual([
      ['10.5', 'The Lake', Date.UTC(2026, 4, 2)],
      ['10', null, Date.UTC(2026, 5, 12)]
    ])
  })
})

describe('the thread for web pages', () => {
  it('survives a page that takes forever, and one that brings it down', async () => {
    const script = join(tempDir(), 'worker.mjs')
    writeFileSync(
      script,
      `import { parentPort } from 'node:worker_threads'
      parentPort.on('message', ({ args: [task] }) => {
        if (task === 'forever') for (;;);
        if (task === 'crash') process.exit(1)
        parentPort.postMessage(task === 'refuse' ? { ok: false, code: 'not-found', message: 'Nothing here.' } : { ok: true, value: task })
      })`
    )
    // Starting a thread counts as well, which takes a moment on a busy computer.
    const web = startWeb(pathToFileURL(script), 3000)
    onCleanup(() => web.dispose())
    const ask = (task: string) => web.list(task as never, undefined as never, undefined as never)
    const results = await Promise.allSettled(['one', 'forever', 'two', 'crash', 'refuse', 'three'].map(ask))
    expect(results.map((result) => (result.status === 'fulfilled' ? result.value : (result.reason as Error).message))).toEqual([
      'one',
      'Kuro took too long to make sense of that page, so it stopped.',
      'two',
      'Kuro could not make sense of that page.',
      'Nothing here.',
      'three'
    ])
    await web.dispose()
    await expect(ask('four')).rejects.toMatchObject({ code: 'cancelled' })
  })
})
