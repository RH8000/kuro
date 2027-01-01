/**
 * Discord Rich Presence. Discord's desktop app listens on a local named pipe; nothing here goes
 * over the network, and nothing is sent at all until the person switches it on.
 */

import { connect, type Socket } from 'node:net'
import { APP_NAME } from '@shared/app-info'
import { chapterName } from '@shared/chapters'
import type { DiscordStatus, ReaderPayload } from '@shared/types'
import type { EventHub } from '../core/events'
import type { SettingsService } from '../services/settings'

const enum Op {
  Handshake = 0,
  Frame = 1,
  Close = 2,
  Ping = 3,
  Pong = 4
}

const PIPE = process.platform === 'win32' ? '\\\\?\\pipe\\discord-ipc-' : '/tmp/discord-ipc-'
const RETRY = 60_000

export function encodeFrame(op: number, data: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(data), 'utf8')
  const header = Buffer.alloc(8)
  header.writeInt32LE(op, 0)
  header.writeInt32LE(body.length, 4)
  return Buffer.concat([header, body])
}

interface Reading {
  title: string
  chapter: string
  startedAt: number
}

export class DiscordPresence {
  private socket: Socket | null = null
  private ready = false
  private user: string | null = null
  private error: string | null = null
  private reading: Reading | null = null
  private retry: NodeJS.Timeout | null = null
  private connecting: Promise<void> | null = null

  constructor(
    private readonly settings: SettingsService,
    private readonly events: EventHub,
    private readonly pipe = PIPE
  ) {
    settings.onChange((next, previous) => {
      const [now, before] = [next.integrations.discord, previous.integrations.discord]
      if (now.enabled !== before.enabled || now.clientId !== before.clientId) {
        this.disconnect()
        if (now.enabled) void this.start()
      } else if (JSON.stringify(now) !== JSON.stringify(before) || next.privacy.privateMode !== previous.privacy.privateMode) {
        this.publish()
      }
    })
  }

  private get options() {
    return this.settings.current.integrations.discord
  }

  status(): DiscordStatus {
    return {
      enabled: this.options.enabled,
      configured: this.options.clientId !== '',
      connected: this.ready,
      user: this.user,
      lastError: this.error
    }
  }

  async start(): Promise<void> {
    if (!this.options.enabled || !this.options.clientId || this.socket) return
    this.connecting ??= this.open()
      .then(() => {
        this.error = null
        this.publish()
      })
      .catch((error: unknown) => {
        this.error = error instanceof Error ? error.message : String(error)
        this.scheduleRetry()
      })
      .finally(() => {
        this.connecting = null
        this.events.changed(['integrations'])
      })
    await this.connecting
  }

  /** Tries once, right now, and says how it went. */
  async test(): Promise<{ ok: boolean; message: string }> {
    if (!this.options.clientId) return { ok: false, message: 'Enter your Discord application ID first.' }
    if (!this.options.enabled) return { ok: false, message: 'Switch on Discord activity first.' }
    if (!this.ready) await this.start()
    return this.ready
      ? { ok: true, message: this.user ? `Connected as ${this.user}.` : 'Connected to Discord.' }
      : { ok: false, message: this.error ?? 'Discord did not answer.' }
  }

  private scheduleRetry(): void {
    if (this.retry || !this.options.enabled) return
    this.retry = setTimeout(() => {
      this.retry = null
      // No need to keep knocking while there is nothing to show.
      if (this.reading) void this.start()
    }, RETRY)
    this.retry.unref()
  }

  private async open(): Promise<void> {
    let socket: Socket | null = null
    for (let index = 0; index < 10 && !socket; index++) socket = await tryPipe(`${this.pipe}${index}`)
    if (!socket) throw new Error('Discord isn’t running on this computer.')
    this.socket = socket
    socket.on('close', () => this.lost(null))
    socket.on('error', () => this.lost('The connection to Discord was lost.'))

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Discord did not answer.')), 8000)
      let buffered: Buffer = Buffer.alloc(0)
      socket.on('data', (chunk: Buffer) => {
        buffered = Buffer.concat([buffered, chunk])
        while (buffered.length >= 8) {
          const length = buffered.readInt32LE(4)
          if (length < 0 || length > 1_000_000) {
            socket.destroy()
            return
          }
          if (buffered.length < 8 + length) break
          const op = buffered.readInt32LE(0)
          const body = buffered.subarray(8, 8 + length).toString('utf8')
          buffered = buffered.subarray(8 + length)
          this.receive(op, body, () => {
            clearTimeout(timer)
            resolve()
          }, (message) => {
            clearTimeout(timer)
            reject(new Error(message))
          })
        }
      })
      socket.write(encodeFrame(Op.Handshake, { v: 1, client_id: this.options.clientId }))
    }).catch((error: unknown) => {
      this.socket = null
      socket.destroy()
      throw error
    })
  }

  private receive(op: number, body: string, onReady: () => void, onFailure: (message: string) => void): void {
    let message: { evt?: string; code?: number; message?: string; data?: { user?: { username?: string; global_name?: string } } }
    try {
      message = JSON.parse(body) as typeof message
    } catch {
      return
    }
    if (op === Op.Ping) this.socket?.write(encodeFrame(Op.Pong, message))
    else if (op === Op.Close) {
      onFailure(message.code === 4000 ? 'Discord doesn’t recognise that application ID.' : (message.message ?? 'Discord closed the connection.'))
    } else if (op === Op.Frame && message.evt === 'READY') {
      this.ready = true
      this.user = message.data?.user?.global_name ?? message.data?.user?.username ?? null
      onReady()
    }
  }

  private lost(message: string | null): void {
    if (!this.socket) return
    this.socket.destroy()
    this.socket = null
    this.ready = false
    if (message) this.error = message
    this.events.changed(['integrations'])
    this.scheduleRetry()
  }

  private disconnect(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const { socket } = this
    this.socket = null
    this.ready = false
    this.user = null
    this.error = null
    socket?.destroy()
    this.events.changed(['integrations'])
  }

  stop(): void {
    this.disconnect()
  }

  // ─── What is shown ────────────────────────────────────────────────────────

  show(payload: ReaderPayload): void {
    const same = this.reading?.title === payload.manga.title
    this.reading = {
      title: payload.manga.title,
      chapter: chapterName(payload.chapter),
      // The timer covers the whole sitting, not just the current chapter.
      startedAt: same ? this.reading!.startedAt : Date.now()
    }
    if (this.ready) this.publish()
    else void this.start()
  }

  clear(): void {
    this.reading = null
    this.publish()
  }

  private publish(): void {
    if (!this.ready || !this.socket) return
    const activity = buildActivity(this.reading, this.options, this.settings.current.privacy.privateMode)
    this.socket.write(
      encodeFrame(Op.Frame, {
        cmd: 'SET_ACTIVITY',
        args: { pid: process.pid, activity },
        nonce: crypto.randomUUID()
      })
    )
  }
}

export function buildActivity(
  reading: Reading | null,
  options: { showTitle: boolean; showChapter: boolean; showElapsed: boolean },
  isPrivate: boolean
): Record<string, unknown> | null {
  if (!reading || isPrivate) return null
  // Discord rejects lines shorter than 2 or longer than 128 characters.
  const line = (text: string) => (text.length > 128 ? `${text.slice(0, 127)}…` : text)
  return {
    details: line(options.showTitle ? `Reading ${reading.title}` : 'Reading manga'),
    ...(options.showChapter ? { state: line(reading.chapter) } : {}),
    ...(options.showElapsed ? { timestamps: { start: reading.startedAt } } : {}),
    assets: { large_image: 'kuro', large_text: `Using ${APP_NAME}` },
    instance: false
  }
}

function tryPipe(path: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => {
      socket.removeAllListeners('error')
      resolve(socket)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(null)
    })
  })
}
