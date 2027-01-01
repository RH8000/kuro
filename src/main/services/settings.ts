import { z } from 'zod'
import { AppError } from '@shared/errors'
import { DEFAULT_SETTINGS, mergeSettings, type Settings, type SettingsPatch, type SettingsSection } from '@shared/settings'
import { normaliseSettings } from '@shared/settings-schema'
import { BUILT_IN_THEMES, THEME_FILE_KIND, type Theme } from '@shared/themes'
import type { Profile } from '@shared/types'
import type { EventHub } from '../core/events'
import type { DbClient } from '../db/database'

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const themeSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(160).default(''),
  scheme: z.enum(['dark', 'light']),
  builtIn: z.boolean().default(false),
  colors: z.object({
    background: hex,
    sidebar: hex,
    surface: hex,
    card: hex,
    accent: hex,
    accentSoft: hex,
    text: hex,
    textMuted: hex,
    border: hex
  })
})

const goal = z.number().int().min(1).max(100_000).nullable()

export const profileSchema = z.object({
  username: z.string().trim().max(40),
  bio: z.string().max(400),
  avatar: z.string().max(300).nullable(),
  banner: z.string().max(300).nullable(),
  favouriteGenres: z.array(z.string().min(1).max(60)).max(24),
  showcase: z.array(z.string().max(500)).max(12),
  goals: z.object({ dailyMinutes: goal, weeklyChapters: goal, monthlyChapters: goal, yearlyCompleted: goal }),
  createdAt: z.number()
}) satisfies z.ZodType<Profile>

type ChangeListener = (next: Settings, previous: Settings) => void

/** Preferences, custom themes and the local profile. */
export class SettingsService {
  private readonly listeners = new Set<ChangeListener>()
  /** What the person can't decide where Kuro runs. */
  private fixed: SettingsPatch = {}
  /** How everything is until somebody changes it. */
  private usual: Settings = DEFAULT_SETTINGS

  private constructor(
    private readonly db: DbClient,
    private readonly events: EventHub,
    private settings: Settings,
    private customThemes: Theme[],
    private person: Profile
  ) {}

  static async load(db: DbClient, events: EventHub, fixed: SettingsPatch = {}, defaults: SettingsPatch = {}): Promise<SettingsService> {
    const usual = mergeSettings(DEFAULT_SETTINGS, defaults)
    const [settings, themes, stored] = await Promise.all([
      db.system.read('settings'),
      db.system.read('themes'),
      db.system.read('profile')
    ])
    // Nothing is stored until the person makes their profile, which is the first thing they see.
    const blank: Profile = {
      username: '',
      bio: '',
      avatar: null,
      banner: null,
      favouriteGenres: [],
      showcase: [],
      goals: { dailyMinutes: 20, weeklyChapters: 10, monthlyChapters: null, yearlyCompleted: null },
      createdAt: Date.now()
    }
    const profile = profileSchema.safeParse({ ...blank, ...(typeof stored === 'object' ? stored : null) })
    const service = new SettingsService(db, events, mergeSettings(normaliseSettings(settings, usual), fixed), validThemes(themes), profile.success ? profile.data : blank)
    service.fixed = fixed
    service.usual = usual
    return service
  }

  get current(): Settings {
    return this.settings
  }

  get profile(): Profile {
    return this.person
  }

  get themes(): Theme[] {
    return [...BUILT_IN_THEMES, ...this.customThemes]
  }

  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    return this.replace(mergeSettings(this.settings, patch))
  }

  async reset(section: SettingsSection | null): Promise<Settings> {
    return this.replace(section ? { ...this.settings, [section]: this.usual[section] } : this.usual)
  }

  /** Accepts anything and keeps the parts that make sense. */
  async replace(input: unknown): Promise<Settings> {
    const previous = this.settings
    const next = mergeSettings(normaliseSettings(input, this.usual), this.fixed)
    if (JSON.stringify(next) === JSON.stringify(previous)) return previous
    this.settings = next
    await this.db.system.write('settings', next)
    for (const listener of this.listeners) listener(next, previous)
    this.events.emit('settings:changed', next)
    return next
  }

  // ─── Themes ───────────────────────────────────────────────────────────────

  async saveTheme(theme: Theme): Promise<Theme[]> {
    if (BUILT_IN_THEMES.some((builtIn) => builtIn.id === theme.id)) {
      throw new AppError('invalid', 'The built-in themes cannot be changed. Save your version under a new name.')
    }
    const saved = { ...theme, builtIn: false }
    const position = this.customThemes.findIndex((existing) => existing.id === theme.id)
    this.customThemes =
      position < 0 ? [...this.customThemes, saved] : this.customThemes.with(position, saved)
    await this.db.system.write('themes', this.customThemes)
    return this.themes
  }

  async deleteTheme(id: string): Promise<Theme[]> {
    this.customThemes = this.customThemes.filter((theme) => theme.id !== id)
    await this.db.system.write('themes', this.customThemes)
    if (this.settings.appearance.theme === id) await this.update({ appearance: { theme: 'kuro' } })
    return this.themes
  }

  static themeFile(theme: Theme): string {
    return JSON.stringify({ kind: THEME_FILE_KIND, version: 1, theme: { ...theme, builtIn: false } }, null, 2)
  }

  async importTheme(text: string): Promise<Theme> {
    const file = z.object({ kind: z.literal(THEME_FILE_KIND), theme: themeSchema }).safeParse(tryJson(text))
    if (!file.success) throw new AppError('invalid', 'That file is not a Kuro theme.')
    const theme: Theme = { ...file.data.theme, id: `custom-${crypto.randomUUID()}`, builtIn: false }
    await this.saveTheme(theme)
    return theme
  }

  // ─── Whole-file export ────────────────────────────────────────────────────

  exportFile(): string {
    const settings = structuredClone(this.settings) as unknown as Record<string, Record<string, unknown>>
    // What nobody could decide here shouldn't be decided for wherever this goes either.
    for (const [section, values] of Object.entries(this.fixed)) for (const name of Object.keys(values)) delete settings[section]![name]
    return JSON.stringify({ kind: 'kuro-settings', version: 1, settings, themes: this.customThemes }, null, 2)
  }

  async importFile(text: string): Promise<void> {
    const file = z
      .object({ kind: z.literal('kuro-settings'), settings: z.unknown(), themes: z.unknown() })
      .safeParse(tryJson(text))
    if (!file.success) throw new AppError('invalid', 'That file does not contain Kuro settings.')
    for (const theme of validThemes(file.data.themes)) await this.saveTheme(theme)
    await this.replace(file.data.settings)
  }

  // ─── Profile ──────────────────────────────────────────────────────────────

  async updateProfile(patch: Partial<Profile>): Promise<Profile> {
    // "Reading since" counts from the day the profile got its name.
    const createdAt = this.person.username ? this.person.createdAt : Date.now()
    const next = profileSchema.safeParse({ ...this.person, ...patch, createdAt })
    if (!next.success) throw new AppError('invalid', 'Some of those profile details are not valid.')
    this.person = next.data
    await this.db.system.write('profile', this.person)
    this.events.changed(['profile', 'stats'])
    return this.person
  }
}

function validThemes(input: unknown): Theme[] {
  if (!Array.isArray(input)) return []
  return input.flatMap((entry) => {
    const theme = themeSchema.safeParse(entry)
    return theme.success && !BUILT_IN_THEMES.some((builtIn) => builtIn.id === theme.data.id)
      ? [{ ...theme.data, builtIn: false }]
      : []
  })
}

export function tryJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}
