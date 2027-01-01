/** Starts the built app in a throwaway data folder and hands back its window. */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'

export const root = join(import.meta.dirname, '../..')
const electronPath = createRequire(import.meta.url)('electron')

export function tempFolder(prefix = 'kuro-e2e-') {
  return mkdtempSync(join(process.env.KURO_TEST_TMP ?? tmpdir(), prefix))
}

/**
 * @param {{ data: string, standIn?: string, size?: [number, number], args?: string[] }} options
 */
export async function launch({ data, standIn, size = [1440, 900], args = [] }) {
  mkdirSync(data, { recursive: true })
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [root, ...args],
    env: { ...process.env, KURO_DATA_DIR: data, ...(standIn ? { KURO_STAND_IN: standIn } : {}) }
  })
  const page = await app.firstWindow()
  const problems = []
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}\n${error.stack ?? ''}`))
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`console ${message.type()}: ${message.text()}`)
  })
  await app.evaluate(({ BrowserWindow }, [width, height]) => {
    const [window] = BrowserWindow.getAllWindows()
    window.unmaximize()
    window.setContentSize(width, height)
    window.center()
  }, size)
  return { app, page, problems }
}

/** Calls the main process the way the interface does. */
export function invoke(page, channel, input) {
  return page.evaluate(
    async ([name, value]) => {
      const result = await window.kuro.invoke(name, value ?? undefined)
      if (!result.ok) throw new Error(`${name}: ${result.error.message}`)
      return result.value
    },
    [channel, input]
  )
}

export async function ready(page) {
  await page.waitForSelector('#splash', { state: 'detached', timeout: 20_000 })
}

export const remove = (folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
