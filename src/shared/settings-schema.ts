/**
 * Runtime validation for settings. Used in the main process only, so the interface bundle
 * does not have to carry a schema library.
 */

import { z } from 'zod'
import {
  DEFAULT_READER,
  DEFAULT_SETTINGS,
  HOME_SECTIONS,
  type HomeSectionId,
  type ReaderSettings,
  type Settings
} from './settings'
import { SHORTCUTS } from './shortcuts'

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const language = z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i)
const status = z.enum(['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'])
const number = (min: number, max: number) => z.number().finite().min(min).max(max)

const seriesReader = {
  mode: z.enum(['rtl', 'ltr', 'vertical', 'continuous', 'webtoon']),
  layout: z.enum(['single', 'double', 'auto']),
  coverAlone: z.boolean(),
  widePages: z.enum(['spread', 'split', 'fit']),
  fit: z.enum(['screen', 'width', 'height', 'original']),
  zoom: number(0.25, 5),
  brightness: number(20, 160),
  contrast: number(40, 200),
  grayscale: z.boolean(),
  pageGap: number(0, 120),
  maxWidth: number(320, 2400),
  background: hex
}

export const readerOverridesSchema = z.object(seriesReader).partial() satisfies z.ZodType<Partial<ReaderSettings>>

const homeIds = HOME_SECTIONS.map((section) => section.id) as [HomeSectionId, ...HomeSectionId[]]

const sections = {
  general: z.object({
    launchOnStartup: z.boolean(),
    startMinimized: z.boolean(),
    minimizeToTray: z.boolean(),
    closeToTray: z.boolean(),
    restoreSession: z.boolean(),
    startPage: z.enum(['home', 'discover', 'library', 'history', 'downloads']),
    preferredLanguages: z.array(language).min(1).max(12),
    titlePreference: z.enum(['english', 'romanised', 'original']),
    hardwareAcceleration: z.boolean(),
    checkForUpdates: z.boolean(),
    startupAnimation: z.boolean()
  }),
  appearance: z.object({
    theme: z.string().min(1).max(80),
    accent: hex.nullable(),
    background: hex.nullable(),
    font: z.enum(['geist', 'inter', 'system']),
    fontSize: number(12, 18),
    uiScale: number(0.75, 1.5),
    sidebarWidth: number(200, 320),
    sidebarCollapsed: z.boolean(),
    coverSize: number(110, 280),
    cardRadius: number(0, 28),
    animationSpeed: number(0.25, 3),
    reducedMotion: z.enum(['system', 'on', 'off']),
    japaneseLabels: z.boolean(),
    artwork: z.object({
      asset: z.string().max(200).nullable(),
      opacity: number(0, 100),
      blur: number(0, 60)
    })
  }),
  home: z.object({
    showBanner: z.boolean(),
    rotateBanner: z.boolean(),
    bannerSeconds: number(4, 60),
    sections: z.array(z.object({ id: z.enum(homeIds), visible: z.boolean() })).max(30)
  }),
  reader: z.object({
    ...seriesReader,
    autoHide: z.boolean(),
    autoHideDelay: number(500, 15_000),
    hideCursor: z.boolean(),
    smoothScroll: z.boolean(),
    wheelTurnsPages: z.boolean(),
    clickTurnsPages: z.boolean(),
    invertClicks: z.boolean(),
    showPageNumber: z.boolean(),
    showProgressBar: z.boolean(),
    autoNextChapter: z.boolean(),
    autoNextDelay: number(0, 30),
    preloadPages: number(0, 15),
    quality: z.enum(['original', 'saver']),
    keepAwake: z.boolean(),
    turnAnimation: z.enum(['slide', 'fade', 'none']),
    immersion: z.boolean(),
    immersionFullscreen: z.boolean(),
    immersionBackground: hex
  }),
  library: z.object({
    view: z.enum(['grid', 'list']),
    sort: z.enum(['title', 'added', 'read', 'updated', 'rating', 'unread', 'year', 'progress', 'random']),
    descending: z.boolean(),
    showUnread: z.boolean(),
    showProgress: z.boolean(),
    showSource: z.boolean(),
    addOnRead: z.boolean(),
    addStatus: status.nullable(),
    completeWhenFinished: z.boolean()
  }),
  updates: z.object({
    automatic: z.boolean(),
    intervalHours: number(1, 168),
    statuses: z.array(status),
    skipFinishedSeries: z.boolean()
  }),
  sources: z.object({
    contentFilter: z.enum(['safe', 'teen']),
    hideGore: z.boolean(),
    bannerArtwork: z.boolean(),
    blockedGroups: z.array(z.string().min(1).max(200)).max(500),
    hiddenWebsites: z.array(z.string().max(64)).max(50)
  }),
  downloads: z.object({
    directory: z.string().max(1000).nullable(),
    simultaneous: number(1, 5),
    quality: z.enum(['original', 'saver']),
    removeAfterReading: z.boolean(),
    downloadNewChapters: z.boolean()
  }),
  local: z.object({ copyFiles: z.boolean(), directory: z.string().max(1000).nullable() }),
  notifications: z.object({
    desktop: z.boolean(),
    newChapters: z.boolean(),
    mangaUpdates: z.boolean(),
    downloadsCompleted: z.boolean(),
    downloadsFailed: z.boolean(),
    appUpdates: z.boolean(),
    goals: z.boolean(),
    quietWhileReading: z.boolean()
  }),
  shortcuts: z.object(
    Object.fromEntries(SHORTCUTS.map((shortcut) => [shortcut.id, z.array(z.string().min(1).max(40)).max(6)]))
  ) as unknown as z.ZodType<Settings['shortcuts']>,
  integrations: z.object({
    discord: z.object({
      enabled: z.boolean(),
      clientId: z.string().regex(/^\d{0,25}$/),
      showTitle: z.boolean(),
      showChapter: z.boolean(),
      showElapsed: z.boolean()
    }),
    anilist: z.object({
      clientId: z.string().regex(/^\d{0,12}$/),
      syncProgress: z.boolean(),
      syncRatings: z.boolean(),
      syncStatus: z.boolean()
    }),
    myanimelist: z.object({
      clientId: z.string().regex(/^[0-9a-f]{0,64}$/i),
      syncProgress: z.boolean(),
      syncRatings: z.boolean(),
      syncStatus: z.boolean()
    })
  }),
  privacy: z.object({
    privateMode: z.boolean(),
    saveHistory: z.boolean(),
    trackStatistics: z.boolean()
  }),
  storage: z.object({ cacheLimitMb: number(64, 51_200) }),
  backup: z.object({
    automatic: z.boolean(),
    intervalDays: number(1, 30),
    keep: number(1, 60),
    directory: z.string().max(1000).nullable()
  }),
  advanced: z.object({ idleMinutes: number(0.5, 30), requestTimeoutSeconds: number(5, 180) })
}

export const settingsSchema: z.ZodType<Settings> = z.object(sections)

/**
 * Rebuilds a complete, valid settings object from whatever was stored. Unknown keys are
 * dropped and invalid values fall back to their default one at a time, so a single bad value
 * (or a newer version's file) never resets everything else.
 */
export function normaliseSettings(input: unknown, usual: Settings = DEFAULT_SETTINGS): Settings {
  const stored = asRecord(input)
  const result: Record<string, unknown> = {}
  for (const [name, schema] of Object.entries(sections)) {
    const defaults = usual[name as keyof Settings] as unknown as Record<string, unknown>
    result[name] = repair(schema as z.ZodType, defaults, asRecord(stored[name]))
  }
  const settings = result as unknown as Settings
  settings.home.sections = completeSections(settings.home.sections)
  return settings
}

function repair(schema: z.ZodType, defaults: Record<string, unknown>, stored: Record<string, unknown>): unknown {
  const candidate: Record<string, unknown> = { ...defaults }
  for (const key of Object.keys(defaults)) {
    if (!(key in stored)) continue
    const fallback = defaults[key]
    const value = stored[key]
    const attempt = isRecord(fallback) && isRecord(value) ? { ...fallback, ...pick(value, fallback) } : value
    if (schema.safeParse({ ...candidate, [key]: attempt }).success) candidate[key] = attempt
  }
  return schema.parse(candidate)
}

/** Adds sections introduced by newer versions, each after its usual neighbour, and removes repeats. */
function completeSections(stored: Settings['home']['sections']): Settings['home']['sections'] {
  const seen = new Set<string>()
  const kept = stored.filter((section) => !seen.has(section.id) && seen.add(section.id))
  for (const [index, { id }] of HOME_SECTIONS.entries()) {
    if (seen.has(id)) continue
    const neighbour = HOME_SECTIONS[index - 1]?.id
    kept.splice(kept.findIndex((section) => section.id === neighbour) + 1, 0, { id, visible: true })
  }
  return kept
}

function pick(value: Record<string, unknown>, shape: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key in shape))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

export { DEFAULT_READER }
