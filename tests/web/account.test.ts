/** One library, wherever somebody is: accounts, invitations, and what a browser keeps without either. */

import { expect, it } from 'vitest'
import { mockManga, startMangaDex, uuid } from '../mock/mangadex'
import { openWebsite, visit, type Visitor } from './visit'

const GARDEN = `kuro:mangadex.${uuid('Quiet Garden')}`
const MARKET = `kuro:mangadex.${uuid('Night Market')}`
const PASSWORD = 'violet lantern 42'
const garden = () => startMangaDex([mockManga('Quiet Garden'), mockManga('Night Market', { links: {} })])

const titles = async ({ call }: Visitor) => (await call('library.list', undefined)).map(({ title }) => title).toSorted()

async function fill({ page }: Visitor, fields: Record<string, string>) {
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value)
}

it('keeps a guest’s library, and opens it on a phone with what was there already', async () => {
  const site = await openWebsite(await garden())
  const computer = await visit(site)
  await computer.go(`/manga/${GARDEN.slice(5)}`)
  await computer.page.getByRole('button', { name: 'Add to library' }).first().click()
  await expect.poll(() => titles(computer)).toEqual(['Quiet Garden'])
  await computer.go('/settings/account')
  await computer.page.getByRole('button', { name: 'Keep this library' }).click()
  await fill(computer, { Name: 'Mika', Password: 'short' })
  const dialog = computer.page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Keep this library' }).click()
  await dialog.getByRole('alert').waitFor()
  await fill(computer, { Password: PASSWORD })
  await dialog.getByRole('button', { name: 'Keep this library' }).click()
  const code = await computer.page.locator('output').innerText()
  await computer.page.getByText('I have kept it somewhere safe').click()
  await computer.page.getByRole('button', { name: 'Go on' }).click()
  await computer.page.getByText('Where you are signed in').waitFor()

  const phone = await visit(site, 'phone')
  await phone.go('/')
  await phone.call('library.add', { id: MARKET, status: 'reading' })
  await phone.go('/settings/account')
  await phone.page.getByRole('button', { name: 'Sign in' }).tap()
  await fill(phone, { Name: 'mika', Password: 'something else' })
  const form = phone.page.getByRole('dialog')
  await form.getByRole('button', { name: 'Sign in' }).tap()
  await form.getByRole('alert').waitFor()
  await fill(phone, { Password: PASSWORD })
  await form.getByText('Bring along what is in this browser').waitFor()
  await form.getByRole('button', { name: 'Sign in' }).tap()
  await phone.page.waitForURL((url) => url.pathname === '/')
  await expect.poll(() => titles(phone)).toEqual(['Night Market', 'Quiet Garden'])
  // The open page on the computer hears of it.
  await computer.go('/library')
  await expect.poll(() => computer.page.locator('article[data-manga]').count()).toBe(2)
  await phone.call('library.remove', { ids: [MARKET], deleteDownloads: false })
  await expect.poll(() => computer.page.locator('article[data-manga]').count()).toBe(1)

  // A lost password, and the code that was kept.
  const other = await visit(site)
  await other.go('/sign-in')
  await other.page.getByRole('button', { name: 'Forgotten your password?' }).click()
  await fill(other, { Name: 'Mika', 'Recovery code': code, 'New password': 'another long password' })
  await other.page.getByRole('button', { name: 'Set the new password' }).click()
  expect(await other.page.locator('output').innerText()).not.toBe(code)
  await other.page.getByText('I have kept it somewhere safe').click()
  await other.page.getByRole('button', { name: 'Go on' }).click()
  await other.page.waitForURL((url) => url.pathname === '/')
  await expect.poll(() => titles(other)).toEqual(['Quiet Garden'])
  // Everywhere else is signed out with that.
  expect(await phone.page.evaluate(async () => (await fetch('/api/call/library.list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status)).toBe(401)
})

it('lets in whoever has an invitation, by its link', async () => {
  const site = await openWebsite(await garden(), { environment: { KURO_ACCESS: 'invite' } })
  const admin = await visit(site)
  await admin.go(`/join/${site.adminCode!}`)
  await admin.go('/setup')
  await fill(admin, { Name: 'Noa', Password: PASSWORD })
  await admin.page.getByRole('button', { name: 'Go on' }).click()
  await admin.page.getByText('I have kept it somewhere safe').click()
  await admin.page.getByRole('button', { name: 'Go on' }).click()
  await admin.page.getByLabel('Code').fill(site.adminCode!)
  await admin.page.getByRole('button', { name: 'Run this website' }).click()
  await admin.page.waitForURL(/\/admin$/)
  const [invite] = await admin.call('admin.invite', { note: 'For Mika', days: 7 })

  const stranger = await visit(site, 'phone')
  await stranger.go('/library')
  await stranger.page.getByRole('heading', { name: 'You need an invitation' }).waitFor()
  await stranger.page.getByLabel('Invitation').fill('AAAA-BBBB-CCCC')
  await stranger.page.getByRole('button', { name: 'Come in' }).tap()
  await stranger.page.getByRole('alert').waitFor()
  await stranger.go(`/join/${invite!.code}`)
  await stranger.page.getByText('Your shelf is empty').waitFor()
  await stranger.go('/admin/people')
  expect(await stranger.page.getByText('Noa').count()).toBe(0)
})

it('takes a library along as a file', async () => {
  const site = await openWebsite(await garden())
  const visitor = await visit(site)
  const { page, go, call } = visitor
  await go('/')
  await call('library.add', { id: GARDEN, status: 'reading' })
  await go('/settings/files')
  const row = page.locator('[data-setting]', { hasText: 'Series, progress, categories' })
  const download = page.waitForEvent('download')
  await row.getByRole('button', { name: 'Export' }).click()
  const file = await (await download).path()
  await call('library.remove', { ids: [GARDEN], deleteDownloads: false })
  expect(await titles(visitor)).toEqual([])
  const chooser = page.waitForEvent('filechooser')
  await row.getByRole('button', { name: 'Import' }).click()
  await (await chooser).setFiles(file)
  await page.getByText('1 series brought over.').waitFor()
  expect(await titles(visitor)).toEqual(['Quiet Garden'])
})

it('goes back one step at a time, the way a browser does', async () => {
  const visitor = await visit(await openWebsite(await garden()), 'phone')
  const { page, go } = visitor
  await go('/discover')
  await page.locator('article[data-manga]').first().tap()
  await page.waitForURL(/\/manga\//)
  await page.getByRole('button', { name: 'More options' }).first().tap()
  await page.getByRole('dialog').waitFor()
  await page.goBack()
  await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
  expect(page.url()).toContain('/manga/')
  await page.goBack()
  await page.waitForURL((url) => url.pathname === '/discover')
  // An address nobody has anything for says so, and leads back.
  await go('/nowhere')
  await page.getByRole('button', { name: /Home/ }).first().waitFor()
})