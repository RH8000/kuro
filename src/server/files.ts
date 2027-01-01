/** Files on their way between a browser and its library. None of them stays for longer than that takes. */

import { randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { AppError } from '@shared/errors'
import { MAX_UPLOAD_MB } from '@shared/web-api'

const MB = 1024 * 1024
const LIFE = 10 * 60_000
/** How many files one person can have on the way, and how much room all of them together may take. */
const PER_PERSON = 6
const MAX_TOTAL = 4096 * MB

interface Parcel {
  userId: string
  path: string
  name: string
  bytes: number
  at: number
}

export class Files {
  private readonly incoming = new Map<string, Parcel>()
  private readonly outgoing = new Map<string, Parcel>()

  constructor(private readonly folder: string) {}

  /** Nobody comes back for what was on its way when the server stopped. */
  async start(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true })
    await mkdir(this.folder, { recursive: true })
  }

  private token(): string {
    return randomBytes(24).toString('base64url')
  }

  private discardOldest(parcels: Map<string, Parcel>, userId: string): void {
    const own = [...parcels].filter(([, parcel]) => parcel.userId === userId)
    for (const [token] of own.slice(0, Math.max(0, own.length - PER_PERSON + 1))) this.drop(parcels, token)
  }

  private drop(parcels: Map<string, Parcel>, token: string): void {
    const parcel = parcels.get(token)
    parcels.delete(token)
    if (parcel) void discard([parcel.path])
  }

  /** Takes in a file somebody sends, and returns the name it goes by from then on. */
  async receive(userId: string, content: Readable): Promise<string> {
    this.discardOldest(this.incoming, userId)
    if ([...this.incoming.values()].reduce((sum, { bytes }) => sum + bytes, 0) > MAX_TOTAL) {
      throw new AppError('unavailable', 'Too many files are on their way at the moment. Try again in a few minutes.')
    }
    const token = this.token()
    const path = join(this.folder, token)
    let bytes = 0
    const counter = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        bytes += chunk.length
        done(bytes > MAX_UPLOAD_MB * MB ? new AppError('invalid', `That file is larger than ${MAX_UPLOAD_MB} MB.`) : null, chunk)
      }
    })
    try {
      await pipeline(content, counter, createWriteStream(path))
    } catch (error) {
      await discard([path])
      throw error
    }
    this.incoming.set(token, { userId, path, name: '', bytes, at: Date.now() })
    return token
  }

  /** Hands over files somebody has sent. Whoever takes them has to throw them away. */
  take(userId: string, tokens: readonly string[]): string[] {
    return tokens.map((token) => {
      const parcel = this.incoming.get(token)
      if (parcel?.userId !== userId) throw new AppError('not-found', 'That file didn’t arrive. Choose it again.')
      this.incoming.delete(token)
      return parcel.path
    })
  }

  /** Somewhere to put a file that somebody is about to fetch. */
  prepare(userId: string, name: string): { token: string; path: string } {
    this.discardOldest(this.outgoing, userId)
    const token = this.token()
    const path = join(this.folder, token + extname(name).replace(/[^.\w]/g, ''))
    this.outgoing.set(token, { userId, path, name, bytes: 0, at: Date.now() })
    return { token, path }
  }

  find(userId: string, token: string): { path: string; name: string } | null {
    const parcel = this.outgoing.get(token)
    return parcel?.userId === userId ? parcel : null
  }

  sweep(): void {
    const old = Date.now() - LIFE
    for (const parcels of [this.incoming, this.outgoing]) for (const [token, { at }] of parcels) if (at < old) this.drop(parcels, token)
  }

  forget(userId: string): void {
    for (const parcels of [this.incoming, this.outgoing]) for (const [token, parcel] of parcels) if (parcel.userId === userId) this.drop(parcels, token)
  }
}

export async function discard(paths: readonly string[]): Promise<void> {
  await Promise.all(paths.map((path) => rm(path, { force: true }).catch(() => undefined)))
}
