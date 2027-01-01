/** Preferences, themes and the profile, kept in step with the main process and applied to the page. */

import { create } from 'zustand'
import type { Bootstrap } from '@shared/ipc'
import { DEFAULT_SETTINGS, mergeSettings, type FontChoice, type Settings, type SettingsPatch } from '@shared/settings'
import { BUILT_IN_THEMES, resolveTheme, themeVariables, type Theme } from '@shared/themes'
import type { Profile } from '@shared/types'
import { call, listen } from './api'
import { isWeb } from './platform'
import { toast } from './toast'

interface Preferences {
  settings: Settings
  themes: Theme[]
  profile: Profile
  /** Facts about this copy of the app that don't change while it runs. */
  app: Pick<Bootstrap, 'version' | 'isPortable' | 'isDevelopment'> & { hardwareAcceleration: boolean }
  /** A theme being edited is shown live without being saved. */
  previewTheme: Theme | null
}

export const usePreferences = create<Preferences>()(() => ({
  settings: DEFAULT_SETTINGS,
  themes: BUILT_IN_THEMES,
  profile: {
    username: '',
    bio: '',
    avatar: null,
    banner: null,
    favouriteGenres: [],
    showcase: [],
    goals: { dailyMinutes: null, weeklyChapters: null, monthlyChapters: null, yearlyCompleted: null },
    createdAt: Date.now()
  },
  app: { version: '', isPortable: false, isDevelopment: false, hardwareAcceleration: true },
  previewTheme: null
}))

export const useSettings = (): Settings => usePreferences((state) => state.settings)
export const useSection = <K extends keyof Settings>(section: K): Settings[K] => usePreferences((state) => state.settings[section])
export const useProfile = (): Profile => usePreferences((state) => state.profile)
export const currentSettings = (): Settings => usePreferences.getState().settings

let pending = 0
/** Changes that are already on screen but not saved yet. */
let unsaved: SettingsPatch | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined

const accept = (saved: Settings) => usePreferences.setState({ settings: unsaved ? mergeSettings(saved, unsaved) : saved })
const show = (patch: SettingsPatch) => usePreferences.setState(({ settings }) => ({ settings: mergeSettings(settings, patch) }))

/** Shows the change at once and saves it. If saving fails, the stored value comes back. */
export async function updateSettings(patch: SettingsPatch): Promise<void> {
  show(patch)
  pending += 1
  try {
    const saved = await call('settings.update', patch)
    // Of several changes in flight, only the last answer matters.
    if (pending === 1) accept(saved)
  } catch (error) {
    toast.error(error, 'That setting could not be saved')
    const { settings } = await call('app.bootstrap')
    usePreferences.setState({ settings })
  } finally {
    pending -= 1
  }
}

/** For sliders and colour pickers: every step is shown, but only the place where the hand rests is saved. */
export function adjustSettings(patch: SettingsPatch): void {
  show(patch)
  unsaved = mergeSettings((unsaved ?? {}) as Settings, patch)
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushSettings, 250)
}

export function flushSettings(): void {
  clearTimeout(saveTimer)
  const patch = unsaved
  unsaved = null
  if (patch) void updateSettings(patch)
}

export async function updateProfile(patch: Partial<Omit<Profile, 'createdAt'>>): Promise<void> {
  const before = usePreferences.getState().profile
  usePreferences.setState({ profile: { ...before, ...patch } })
  try {
    usePreferences.setState({ profile: await call('profile.update', patch) })
  } catch (error) {
    usePreferences.setState({ profile: before })
    toast.error(error)
  }
}

listen('settings:changed', (settings) => {
  if (pending === 0) accept(settings)
})

// ─── Applying them ──────────────────────────────────────────────────────────

const FONTS: Record<FontChoice, string> = {
  geist: "'Geist Variable'",
  inter: "'Inter Variable'",
  system: isWeb ? 'system-ui' : "'Segoe UI Variable Text'"
}

const systemReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

export const motionIsReduced = (setting: Settings['appearance']['reducedMotion']): boolean =>
  setting === 'on' || (setting === 'system' && systemReducedMotion.matches)

/** The chosen theme as it was designed, before anyone picked an accent or background of their own. */
const plainTheme = ({ settings, themes }: Pick<Preferences, 'settings' | 'themes'>): Theme =>
  themes.find((candidate) => candidate.id === settings.appearance.theme) ?? themes[0]!

export function activeTheme({ settings, themes, previewTheme }: Preferences): Theme {
  if (previewTheme) return previewTheme
  const { accent, background } = settings.appearance
  return resolveTheme(plainTheme({ settings, themes }), accent, background)
}

/** The accent that comes with the theme, which is used when none has been chosen. */
export const useThemeAccent = (): string => usePreferences((state) => plainTheme(state).colors.accent)

/** Shows the whole window in another accent colour without saving it. */
export function previewAccent(accent: string | null): void {
  usePreferences.setState((state) => ({
    previewTheme: activeTheme({ ...state, previewTheme: null, settings: mergeSettings(state.settings, { appearance: { accent } }) })
  }))
}

export const useTheme = (): Theme => {
  const appearance = usePreferences((state) => state.settings.appearance)
  const themes = usePreferences((state) => state.themes)
  const previewTheme = usePreferences((state) => state.previewTheme)
  return activeTheme({ settings: { ...DEFAULT_SETTINGS, appearance }, themes, previewTheme } as Preferences)
}

function apply(state: Preferences): void {
  const { appearance } = state.settings
  const theme = activeTheme(state)
  const { style, dataset } = document.documentElement
  for (const [name, value] of Object.entries(themeVariables(theme))) style.setProperty(name, value)
  style.setProperty('--k-font', FONTS[appearance.font])
  style.setProperty('--k-font-size', String(appearance.fontSize))
  style.setProperty('--k-radius', `${appearance.cardRadius}px`)
  style.setProperty('--k-speed', String(appearance.animationSpeed))
  style.setProperty('--k-cover', `${appearance.coverSize}px`)
  dataset.scheme = theme.scheme
  dataset.motion = motionIsReduced(appearance.reducedMotion) ? 'reduced' : 'full'
  dataset.japanese = appearance.japaneseLabels ? 'on' : 'off'
}

usePreferences.subscribe((state, previous) => {
  if (
    state.settings.appearance !== previous.settings.appearance ||
    state.themes !== previous.themes ||
    state.previewTheme !== previous.previewTheme
  ) {
    apply(state)
  }
})
systemReducedMotion.addEventListener('change', () => apply(usePreferences.getState()))

/** For what is on screen before anybody's own settings are known. */
export const applyDefaults = (): void => apply(usePreferences.getState())

export function loadPreferences(start: Bootstrap): void {
  const { settings, themes, profile, version, isPortable, isDevelopment } = start
  const { hardwareAcceleration } = settings.general
  usePreferences.setState({ settings, themes, profile, app: { version, isPortable, isDevelopment, hardwareAcceleration } })
  apply(usePreferences.getState())
}
