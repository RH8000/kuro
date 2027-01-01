/** A small log file for troubleshooting. It stays on this computer and never holds titles or searches. */

import { appendFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 512 * 1024

let file: string | null = null

export function startLog(folder: string): void {
  file = join(folder, 'kuro.log')
  try {
    if (statSync(file).size > MAX_BYTES) renameSync(file, join(folder, 'kuro.previous.log'))
  } catch {
    // First run.
  }
}

function write(level: string, area: string, message: string): void {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} [${area}] ${message}\n`
  if (process.env.KURO_DEBUG) process.stdout.write(line)
  if (!file) return
  try {
    appendFileSync(file, line)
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
