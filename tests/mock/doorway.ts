/** Talks to the services the way the interface does, through the same checks. */

import { readFileSync, writeFileSync } from 'node:fs'
import { vi } from 'vitest'
import type { IpcChannel, IpcInput, IpcOutput, IpcResult } from '@shared/ipc'
import { createHandlers, type Shell } from '@main/ipc/handlers'
import { createRouter } from '@main/ipc/router'
import type { TestKernel } from './kernel'

export const ORIGIN = 'kuro-app://kuro'
export const page = { senderFrame: { parent: null, url: `${ORIGIN}/index.html` } } as never

export function fakeShell(overrides: Partial<Shell> = {}): Shell {
  const idle = { status: 'unconfigured', version: null, progress: null, message: null } as const
  return {
    version: '1.0.0',
    isPortable: false,
    isDevelopment: false,
    isOnline: () => true,
    openExternal: vi.fn(async () => undefined),
    openFolder: vi.fn(async () => undefined),
    openLicences: vi.fn(async () => undefined),
    relaunch: vi.fn(),
    readClipboard: async () => 'copied',
    writeClipboard: vi.fn(async () => undefined),
    pickFiles: async () => [],
    saveFile: async () => null,
    readText: async (path) => readFileSync(path, 'utf8'),
    writeText: async (path, text) => writeFileSync(path, text),
    copyIcon: async (path) => writeFileSync(path, 'icon'),
    setTitleBar: vi.fn(),
    setFullscreen: vi.fn(),
    setReading: vi.fn(),
    site: { open: vi.fn(), place: vi.fn(), give: vi.fn(), reload: vi.fn(), close: vi.fn(), clear: vi.fn(async () => undefined) },
    sessionSaved: vi.fn(),
    updates: { state: () => idle, check: async () => idle, install: vi.fn() },
    ...overrides
  }
}

export function connect(kernel: TestKernel, shell = fakeShell()) {
  const route = createRouter(Promise.resolve(createHandlers(kernel, shell)), [ORIGIN])
  const call = <C extends IpcChannel>(channel: C, input: IpcInput<C>) =>
    route(page, channel, input) as Promise<IpcResult<IpcOutput<C>>>
  const value = async <C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcOutput<C>> => {
    const result = await call(channel, input)
    if (!result.ok) throw new Error(`${channel}: ${result.error.message}`)
    return result.value
  }
  return { route, call, value, shell }
}
