/** A small log file for troubleshooting. It stays on this computer and never holds titles or searches. */

import { appendFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 512 * 1024

let file: string | null = null
let size = 0
let prints = !!process.env.KURO_DEBUG

/** `print` also shows what is written down, which is where people look for it on a server. */
export function startLog(folder: string, { print = false } = {}): void {
  file = join(folder, 'kuro.log')
  prints ||= print
  try {
    size = statSync(file).size
  } catch {
    // First run.
  }
  makeRoom()
}

/** The one from before is kept, so that there is always something to look at. */
function makeRoom(): void {
  if (!file || size <= MAX_BYTES) return
  size = 0
  try {
    renameSync(file, file.replace(/kuro\.log$/, 'kuro.previous.log'))
  } catch {
    // It goes on in the same file then.
  }
}

function write(level: string, area: string, message: string): void {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} [${area}] ${message}\n`
  if (prints) process.stdout.write(line)
  if (!file) return
  try {
    makeRoom()
    appendFileSync(file, line)
    size += Buffer.byteLength(line)
  } catch {
    // Logging must never be the reason something fails.
  }
}

export const log = {
  info: (area: string, message: string) => write('info', area, message),
  warn: (area: string, message: string, error?: unknown) => write('warn', area, withError(message, error)),
  error: (area: string, message: string, error?: unknown) => write('error', area, withError(message, error))
}

function withError(message: string, error: unknown): string {
  if (error === undefined) return message
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
  // Addresses can identify what someone reads, so only the host is kept.
  return `${message}: ${detail.replace(/(https?:\/\/[^/\s?#]+)[^\s)]*/g, '$1/…')}`
}
