import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { EVENT_CHANNEL } from '../../src/shared/ipc'
import { mockPage } from '../mock/mangadex'
import { button, desktop, drop, nav } from './desktop.mjs'
import { invoke } from './support.mjs'

/** Answers every file dialog from now on with the given file. */
const answerDialogs = (app, file) =>
  app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
  }, file)

const accent = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--k-accent'))
const profile = async (page) => (await invoke(page, 'app.bootstrap')).profile

test('a new reader makes a profile, keeps it across restarts and changes it later', async () => {
  const desk = await desktop({ newcomer: true })
  const { app, page } = await desk.open()
  const heading = page.getByRole('heading', { level: 1, name: 'Welcome to Kuro' })
  await heading.waitFor()

  // Nothing else is in reach yet: not the sidebar, the shortcuts or the tray menu, nor a file dropped on the window.
  expect(await page.getByRole('navigation').count()).toBe(0)
  await page.keyboard.press('Control+i')
  await app.evaluate(({ BrowserWindow }, channel) => {
    BrowserWindow.getAllWindows()[0].webContents.send(channel, 'app:command', { command: 'import' })
  }, EVENT_CHANNEL)
  const picture = join(desk.root, 'me.jpg')
  writeFileSync(picture, await mockPage(1))
  await drop(page, picture)
  await page.waitForTimeout(400)
  expect(await page.getByRole('dialog').count()).toBe(0)
  await heading.waitFor()

  // A name is needed. The field already has the focus, and gets it back when the name is missing.
  await button(page, 'Start reading').click()
  await page.getByRole('alert').getByText('Type a name first').waitFor()
  await page.keyboard.type('Mika')
  await expect.poll(() => page.getByRole('alert').count()).toBe(0)
  for (const genre of ['Romance', 'Horror', 'Mystery', 'Horror']) await button(page, genre).click()
  expect(await button(page, 'Romance').getAttribute('aria-pressed')).toBe('true')
  expect(await button(page, 'Horror').getAttribute('aria-pressed')).toBe('false')
  await page.getByRole('radio', { name: 'Cyan' }).click()
  await expect.poll(() => accent(page)).toBe('#22B8CF')
  await answerDialogs(app, picture)
  await button(page, 'Add a picture of your own').click()
  await button(page, 'Change your picture').click()
  await button(page, 'Remove picture').click()
  await button(page, 'Add a picture of your own').click()
  await button(page, 'Remove picture').waitFor()
  expect(await profile(page)).toMatchObject({ username: '', avatar: null, favouriteGenres: [] })
  await button(page, 'Start reading').click()

  await page.getByRole('navigation', { name: 'Main' }).getByText('Mika', { exact: true }).waitFor()
  await heading.waitFor({ state: 'detached' })
  const made = await profile(page)
  expect(made).toMatchObject({ username: 'Mika', bio: '', favouriteGenres: ['Romance', 'Mystery'] })
  // Of the two pictures that were chosen, only the last one stays.
  await expect.poll(() => readdirSync(join(desk.data, 'assets')).map((name) => made.avatar.endsWith(name))).toEqual([true])
  // Home already suggests something from the genres that were just picked.
  await page.getByRole('heading', { name: 'Recommended For You' }).waitFor()

  const { page: again } = await desk.restart()
  await again.getByRole('navigation', { name: 'Main' }).getByText('Mika', { exact: true }).waitFor()
  expect(await again.getByLabel('Your name').count()).toBe(0)
  expect(await accent(again)).toBe('#22B8CF')
  expect(await profile(again)).toEqual(made)

  // The same maker changes a profile. Cancelling puts everything back, the colour of the window included.
  await button(again, 'Your profile').first().click()
  await button(again, 'Edit profile').click()
  const dialog = again.getByRole('dialog', { name: 'Edit your profile' })
  await dialog.getByLabel('Your name').fill('Someone else')
  await dialog.getByRole('radio', { name: 'Red' }).click()
  await expect.poll(() => accent(again)).toBe('#E5383B')
  await button(dialog, 'Cancel').click()
  await dialog.waitFor({ state: 'hidden' })
  await expect.poll(() => accent(again)).toBe('#22B8CF')
  expect(await profile(again)).toEqual(made)

  await button(again, 'Edit profile').click()
  await dialog.getByLabel('Your name').fill('Mika K.')
  await dialog.getByLabel('About you').fill('Reads on the night train.')
  await button(dialog, 'Drama').click()
  await dialog.getByRole('radio', { name: 'Purple' }).click()
  await button(dialog, 'Save').click()
  await dialog.waitFor({ state: 'hidden' })
  await again.getByRole('heading', { level: 1, name: 'Mika K.', exact: true }).waitFor()
  await again.getByText('Reads on the night train.', { exact: true }).waitFor()
  await expect.poll(() => profile(again)).toEqual({ ...made, username: 'Mika K.', bio: 'Reads on the night train.', favouriteGenres: ['Romance', 'Mystery', 'Drama'] })
  // Purple is what the theme comes with, so choosing it leaves the theme in charge.
  expect((await invoke(again, 'app.bootstrap')).settings.appearance.accent).toBeNull()
})

test('someone moving to a new computer restores a backup instead of starting over', async () => {
  const old = await desktop()
  const { page: before } = await old.open()
  await old.add(before)
  await invoke(before, 'backup.create', { chooseLocation: false })
  const [backup] = await invoke(before, 'backup.list')
  const kept = await profile(before)
  await old.close()

  const desk = await desktop({ newcomer: true })
  const { app, page } = await desk.open()
  // Keep the test runner in control of launching the replacement process.
  await app.evaluate(({ app }) => { app.relaunch = () => {} })
  await answerDialogs(app, backup.file)
  const closed = page.waitForEvent('close')
  await button(page, 'Restore a backup').click()
  await closed
  const { page: again } = await desk.restart()
  await again.getByRole('navigation', { name: 'Main' }).waitFor()
  expect(await profile(again)).toEqual(kept)
  await nav(again, 'My Library')
  await again.locator(`[data-manga="${desk.id}"]`).first().waitFor()
})
