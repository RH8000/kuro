/**
 * The handful of facts needed before the database is open: whether to use the graphics card, and
 * how the window looked last time, so it appears in the right place and colours immediately.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)

const schema = z.object({
  hardwareAcceleration: z.boolean().catch(true),
  background: color.catch('#0D0D10'),
  text: color.catch('#FFFFFF'),
  accent: color.catch('#8B5CF6'),
  /** Colour of the minimise, maximise and close buttons. */
  symbols: color.catch('#A1A1AA'),
  /** Whether the logo is drawn stroke by stroke at startup. */
  animate: z.boolean().catch(true),
  scale: z.number().min(0.75).max(1.5).catch(1),
  maximized: z.boolean().catch(false),
  bounds: z
    .object({ x: z.number().int(), y: z.number().int(), width: z.number().int().min(400), height: z.number().int().min(300) })
    .nullable()
    .catch(null)
})

export type LaunchState = z.infer<typeof schema>

export class LaunchFile {
  private readonly file: string
  private state: LaunchState

  constructor(folder: string) {
    this.file = join(folder, 'launch.json')
    let stored: unknown = {}
    try {
      stored = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      // First launch, or the file was damaged; the defaults are fine.
    }
    const parsed = schema.safeParse(stored)
    this.state = parsed.success ? parsed.data : schema.parse({})
  }

  get current(): LaunchState {
    return this.state
  }

  update(patch: Partial<LaunchState>): void {
    const next = { ...this.state, ...patch }
    if (JSON.stringify(next) === JSON.stringify(this.state)) return
    this.state = next
    try {
      writeFileSync(this.file, JSON.stringify(next, null, 2))
    } catch {
      // Only costs a slightly less polished next launch.
    }
  }
}
