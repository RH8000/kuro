/** From an address in the list of sources to a page on the screen, and what people see when there is none. */

import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { mockChapter, mockManga, startMangaDex, uuid } from '../mock/mangadex'
import { plusAddress } from '../mock/publishers'
import { siteComics, startComicSite } from '../mock/websites'
import { chapterPath, openWebsite, pagesReady, visit, type Visitor } from './visit'

const PASSWORD = 'violet lantern 42'

const search = async ({ page, go }: Visitor, text: string) => {
  await go(`/search?q=${encodeURIComponent(text)}`)
  await page.locator('article[data-manga]').first().waitFor()
  return page.locator('article[data-manga]')
}

it('takes in a website as soon as its address is on the list, and says what is wrong with one it can’t read', async () => {
  const comics = await startComicSite({ comics: siteComics(6) })
  const closed = await startComicSite({ comics: siteComics(6), name: 'Closed Comics', robots: 'User-agent: *\nDisallow: /\n' })
  const mangadex = await startMangaDex([mockManga('Quiet Garden')])
  const site = await openWebsite(mangadex)
  const admin = await visit(site)
  const { page } = admin
  await admin.go('/setup')
  await page.getByLabel('Name', { exact: true }).fill('Noa')
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Go on' }).click()
  await page.getByText('I have kept it somewhere safe').click()
  await page.getByRole('button', { name: 'Go on' }).click()
  await page.getByLabel('Code').fill(site.adminCode!)
  await page.getByRole('button', { name: 'Run this website' }).click()
  await page.getByRole('heading', { name: 'MangaDex' }).waitFor()

  writeFileSync(site.list, JSON.stringify({ version: 1, sources: ['https://mangadex.org', `${comics.url}/comics`, closed.url, 'http://192.168.0.1/comics'] }))
  await page.getByRole('button', { name: 'Read it now' }).click()
  const card = (name: string) => page.locator('li', { has: page.getByRole('heading', { name }) })
  await expect.poll(() => card('Lantern Comics').innerText(), { timeout: 30_000 }).toMatch(/Working[\s\S]*Found out by Kuro itself/)
  // An address inside somebody's own network never gets that far.
  await page.getByText('Entry 4: http://192.168.0.1/comics').waitFor()
  await expect.poll(() => page.locator('li', { hasText: closed.url }).innerText(), { timeout: 30_000 }).toMatch(/Needs an adapter|Not allowed/)

  // For everybody else, there are simply more titles.
  await site.settled()
  const reader = await visit(site, 'phone')
  const cards = await search(reader, 'Harbour Lights')
  await cards.first().click()
  await reader.page.getByRole('button', { name: 'Start reading' }).click()
  await pagesReady(reader.page, 0)
  await reader.go('/sources')
  await reader.page.getByRole('heading', { name: 'Lantern Comics' }).waitFor()
  await reader.go('/admin/sources')
  expect(await reader.page.getByRole('button', { name: 'Read it now' }).count()).toBe(0)
})

it('shows a title of two sources once, and reads on from the other one when the first is gone', async () => {
  const comics = await startComicSite({ comics: siteComics(8) })
  const mangadex = await startMangaDex([mockManga('Harbour Lights', { author: 'Ada Lindqvist', artist: 'Ada Lindqvist', year: 2018, links: {} })])
  const site = await openWebsite(mangadex, { sources: ['https://mangadex.org', `${comics.url}/comics`] })
  const visitor = await visit(site)
  const { page } = visitor
  const cards = await search(visitor, 'Harbour Lights')
  expect(await cards.count()).toBe(1)
  await cards.getByRole('button', { name: 'Harbour Lights' }).click()
  const row = (name: string) => page.getByRole('button', { name: `Read ${name}`, exact: true }).locator('..')
  await row('Chapter 2').waitFor()
  expect(await row('Chapter 2').count()).toBe(1)
  // Each says where it comes from.
  await expect.poll(() => row('Chapter 3.5').innerText()).toContain('MangaDex')
  expect(await row('Chapter 5.5').innerText()).toContain('Lantern Comics')

  site.network.down.add(mangadex.url)
  await page.getByRole('button', { name: 'Read Chapter 2', exact: true }).click()
  await pagesReady(page, 0)
  expect(await page.locator('header').innerText()).toContain('Chapter 2')
})

it('says plainly that a title can’t be read, and keeps its coloured edition apart', async () => {
  const lost = (name: string) => ['1', '2'].map((number) => mockChapter(name, number, { unavailable: true, group: 'Colour Club' }))
  const plain = mockManga('Jujutsu Kaisen', { title: { en: 'Jujutsu Kaisen' } })
  const coloured = mockManga('Jujutsu Kaisen (Fan Colored)', { title: { en: 'Jujutsu Kaisen (Fan Colored)' }, altTitles: [], chapters: lost('Jujutsu Kaisen (Fan Colored)') })
  const visitor = await visit(await openWebsite(await startMangaDex([plain, coloured])))
  const { page, go } = visitor
  const cards = await search(visitor, 'Jujutsu Kaisen')
  expect(await cards.count()).toBe(2)
  const card = page.locator(`[data-manga="kuro:mangadex.${coloured.id}"]`)
  expect(await card.innerText()).toContain('No chapter can be read')
  expect(await page.locator(`[data-manga="kuro:mangadex.${plain.id}"]`).innerText()).not.toContain('No chapter can be read')
  await card.getByRole('button', { name: coloured.title.en }).click()
  await page.getByText('No chapter can be read at the moment').waitFor()
  expect(await page.getByRole('button', { name: 'Not readable' }).isDisabled()).toBe(true)
  await page.getByText('None of the 2 listed chapters can be read at the moment.').waitFor()
  await page.getByRole('button', { name: 'Show them' }).click()
  await page.getByRole('button', { name: 'Chapter 1, can’t be read at the moment' }).click()
  await page.getByText('It is listed, but no source Kuro may use has its pages').waitFor()
  expect(new URL(page.url()).pathname).toContain('/manga/')
  // Sent its address, somebody gets to know why instead of an empty page.
  const chapter = await chapterPath(visitor, 'Jujutsu Kaisen (Fan Colored)', '1')
  await go(chapter)
  await page.getByText('No source has the pages of this chapter at the moment.').waitFor()
  expect(await page.locator('[data-page]').count()).toBe(0)
})

it('opens what only its publisher shows in a tab of its own, and goes on from there', async () => {
  const chapters = [
    mockChapter('Sword School', '1', { externalUrl: plusAddress('1'), pages: 0 }),
    mockChapter('Sword School', '2', { externalUrl: plusAddress('2'), pages: 0 }),
    mockChapter('Sword School', '3')
  ]
  const visitor = await visit(await openWebsite(await startMangaDex([mockManga('Sword School', { chapters })])))
  const { page, context, go } = visitor
  const openedBy = async (act: () => Promise<void>) => {
    // No test goes out to the publisher, so what counts is where the tab was sent.
    const [tab, asked] = [context.waitForEvent('page'), context.waitForEvent('request', (request) => request.url().startsWith('https://'))]
    await act()
    const url = (await asked).url()
    await (await tab).close()
    return url
  }
  await go(`/manga/mangadex.${uuid('Sword School')}`)
  expect(await openedBy(() => page.getByRole('button', { name: 'Read Chapter 1', exact: true }).click())).toBe(plusAddress('1'))
  await page.getByText('It is open in another tab, on MANGA Plus').waitFor()
  // The next one is there too, and the first counts as read.
  expect(await openedBy(() => page.getByRole('button', { name: 'I’ve read it, on to Chapter 2' }).click())).toBe(plusAddress('2'))
  await page.getByRole('heading', { name: 'Chapter 2' }).waitFor()
  expect(await openedBy(() => page.getByRole('button', { name: 'Open it again' }).click())).toBe(plusAddress('2'))
  // This one is here, and no tab is needed.
  await page.getByRole('button', { name: 'I’ve read it, on to Chapter 3' }).click()
  await pagesReady(page, 0)
  expect(context.pages()).toHaveLength(1)
  const list = await visitor.call('manga.chapters', { id: `kuro:mangadex.${uuid('Sword School')}` })
  expect(list.toSorted((a, b) => Number(a.number) - Number(b.number)).map(({ read }) => read)).toEqual([true, true, false])

  // Somebody who comes by its address is asked first, since browsers only open tabs for a click.
  const friend = await visitor.again()
  await friend.go(await chapterPath(visitor, 'Sword School', '1'))
  await friend.page.getByRole('button', { name: 'Open on MANGA Plus' }).waitFor()
})