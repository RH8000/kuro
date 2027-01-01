/** The shape and defaults of every preference in the app. Validation lives in settings-schema.ts. */

import type { LibraryStatus } from './types'
import { DEFAULT_SHORTCUTS, type ShortcutMap } from './shortcuts'

export type StartPage = 'home' | 'discover' | 'library' | 'history' | 'downloads'
export type ReaderMode = 'rtl' | 'ltr' | 'vertical' | 'continuous' | 'webtoon'
export type PageLayout = 'single' | 'double' | 'auto'
/** What to do with pages that are wider than they are tall. */
export type WidePageMode = 'spread' | 'split' | 'fit'
export type FitMode = 'screen' | 'width' | 'height' | 'original'
export type ImageQuality = 'original' | 'saver'
/** How one page gives way to the next. */
export type TurnAnimation = 'slide' | 'fade' | 'none'
export type ReducedMotion = 'system' | 'on' | 'off'
export type FontChoice = 'geist' | 'inter' | 'system'
export type ContentFilter = 'safe' | 'teen'
export type TitlePreference = 'english' | 'romanised' | 'original'

export type HomeSectionId =
  | 'continueReading'
  | 'newChapters'
  | 'recentlyUpdated'
  | 'official'
  | 'recommended'
  | 'trending'
  | 'becauseYouRead'
  | 'popularWeek'
  | 'favourites'
  | 'recentlyAdded'
  | 'statistics'

export type LibrarySort =
  | 'title'
  | 'added'
  | 'read'
  | 'updated'
  | 'rating'
  | 'unread'
  | 'year'
  | 'progress'
  | 'random'

export interface ReaderSettings {
  mode: ReaderMode
  layout: PageLayout
  /** Show the first page by itself in double-page layout, like a printed cover. */
  coverAlone: boolean
  widePages: WidePageMode
  fit: FitMode
  zoom: number
  brightness: number
  contrast: number
  grayscale: boolean
  pageGap: number
  /** Widest a page may be drawn in the strip modes, in pixels. */
  maxWidth: number
  background: string
}

export interface Settings {
  general: {
    launchOnStartup: boolean
    startMinimized: boolean
    minimizeToTray: boolean
    closeToTray: boolean
    restoreSession: boolean
    startPage: StartPage
    preferredLanguages: string[]
    titlePreference: TitlePreference
    hardwareAcceleration: boolean
    checkForUpdates: boolean
    startupAnimation: boolean
  }
  appearance: {
    theme: string
    accent: string | null
    background: string | null
    font: FontChoice
    fontSize: number
    uiScale: number
    sidebarWidth: number
    sidebarCollapsed: boolean
    coverSize: number
    cardRadius: number
    animationSpeed: number
    reducedMotion: ReducedMotion
    japaneseLabels: boolean
    artwork: { asset: string | null; opacity: number; blur: number }
  }
  home: {
    showBanner: boolean
    rotateBanner: boolean
    bannerSeconds: number
    sections: { id: HomeSectionId; visible: boolean }[]
  }
  reader: ReaderSettings & {
    autoHide: boolean
    autoHideDelay: number
    hideCursor: boolean
    smoothScroll: boolean
    wheelTurnsPages: boolean
    clickTurnsPages: boolean
    invertClicks: boolean
    showPageNumber: boolean
    showProgressBar: boolean
    autoNextChapter: boolean
    autoNextDelay: number
    preloadPages: number
    quality: ImageQuality
    keepAwake: boolean
    turnAnimation: TurnAnimation
    /** Immersion Mode: nothing but the page, until the controls are asked for. Stays as it was left. */
    immersion: boolean
    immersionFullscreen: boolean
    immersionBackground: string
  }
  library: {
    view: 'grid' | 'list'
    sort: LibrarySort
    descending: boolean
    showUnread: boolean
    showProgress: boolean
    showSource: boolean
    addOnRead: boolean
    addStatus: LibraryStatus | null
    completeWhenFinished: boolean
  }
  updates: {
    automatic: boolean
    intervalHours: number
    statuses: LibraryStatus[]
    skipFinishedSeries: boolean
  }
  sources: {
    contentFilter: ContentFilter
    hideGore: boolean
    bannerArtwork: boolean
    blockedGroups: string[]
    hiddenWebsites: string[]
  }
  downloads: {
    directory: string | null
    simultaneous: number
    quality: ImageQuality
    removeAfterReading: boolean
    downloadNewChapters: boolean
  }
  local: {
    copyFiles: boolean
    directory: string | null
  }
  notifications: {
    desktop: boolean
    newChapters: boolean
    mangaUpdates: boolean
    downloadsCompleted: boolean
    downloadsFailed: boolean
    appUpdates: boolean
    goals: boolean
    quietWhileReading: boolean
  }
  shortcuts: ShortcutMap
  integrations: {
    discord: {
      enabled: boolean
      clientId: string
      showTitle: boolean
      showChapter: boolean
      showElapsed: boolean
    }
    anilist: {
      clientId: string
      syncProgress: boolean
      syncRatings: boolean
      syncStatus: boolean
    }
    myanimelist: {
      clientId: string
      syncProgress: boolean
      syncRatings: boolean
      syncStatus: boolean
    }
  }
  privacy: {
    privateMode: boolean
    saveHistory: boolean
    trackStatistics: boolean
  }
  storage: { cacheLimitMb: number }
  backup: { automatic: boolean; intervalDays: number; keep: number; directory: string | null }
  advanced: { idleMinutes: number; requestTimeoutSeconds: number }
}

export type SettingsSection = keyof Settings

export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'home',
  'reader',
  'library',
  'updates',
  'sources',
  'downloads',
  'local',
  'notifications',
  'shortcuts',
  'integrations',
  'privacy',
  'storage',
  'backup',
  'advanced'
] as const satisfies readonly SettingsSection[]

/** A patch replaces whole values inside a section; nested objects are merged one level deep. */
export type SettingsPatch = { [K in SettingsSection]?: Partial<Settings[K]> }

export const HOME_SECTIONS: { id: HomeSectionId; label: string; ja: string }[] = [
  { id: 'continueReading', label: 'Continue Reading', ja: '続きを読む' },
  { id: 'newChapters', label: 'New Chapters', ja: '新しい話' },
  { id: 'recentlyUpdated', label: 'Recently Updated', ja: '最近の更新' },
  { id: 'official', label: 'Official And Free', ja: '公式・無料' },
  { id: 'recommended', label: 'Recommended For You', ja: 'おすすめ' },
  { id: 'trending', label: 'Trending Manga', ja: '話題' },
  { id: 'becauseYouRead', label: 'Because You Read', ja: '似た作品' },
  { id: 'popularWeek', label: 'Popular This Week', ja: '今週の人気' },
  { id: 'favourites', label: 'Favourites', ja: 'お気に入り' },
  { id: 'recentlyAdded', label: 'Recently Added', ja: '追加した作品' },
  { id: 'statistics', label: 'Reading Statistics', ja: '読書記録' }
]

export const DEFAULT_READER: Settings['reader'] = {
  mode: 'rtl',
  layout: 'single',
  coverAlone: true,
  widePages: 'spread',
  fit: 'screen',
  zoom: 1,
  brightness: 100,
  contrast: 100,
  grayscale: false,
  pageGap: 12,
  maxWidth: 860,
  background: '#000000',
  autoHide: true,
  autoHideDelay: 2500,
  hideCursor: true,
  smoothScroll: true,
  wheelTurnsPages: true,
  clickTurnsPages: true,
  invertClicks: false,
  showPageNumber: true,
  showProgressBar: true,
  autoNextChapter: true,
  autoNextDelay: 4,
  preloadPages: 4,
  quality: 'original',
  keepAwake: true,
  turnAnimation: 'slide',
  immersion: false,
  immersionFullscreen: true,
  immersionBackground: '#000000'
}

/** Reader options that may be overridden for a single series. */
export const SERIES_READER_KEYS = [
  'mode',
  'layout',
  'coverAlone',
  'widePages',
  'fit',
  'zoom',
  'brightness',
  'contrast',
  'grayscale',
  'pageGap',
  'maxWidth',
  'background'
] as const satisfies (keyof ReaderSettings)[]

export const DEFAULT_SETTINGS: Settings = {
  general: {
    launchOnStartup: false,
    startMinimized: false,
    minimizeToTray: false,
    closeToTray: false,
    restoreSession: true,
    startPage: 'home',
    preferredLanguages: ['en'],
    titlePreference: 'english',
    hardwareAcceleration: true,
    checkForUpdates: true,
    startupAnimation: true
  },
  appearance: {
    theme: 'kuro',
    accent: null,
    background: null,
    font: 'geist',
    fontSize: 14,
    uiScale: 1,
    sidebarWidth: 232,
    sidebarCollapsed: false,
    coverSize: 172,
    cardRadius: 12,
    animationSpeed: 1,
    reducedMotion: 'system',
    japaneseLabels: true,
    artwork: { asset: null, opacity: 18, blur: 12 }
  },
  home: {
    showBanner: true,
    rotateBanner: true,
    bannerSeconds: 9,
    sections: HOME_SECTIONS.map((section) => ({ id: section.id, visible: true }))
  },
  reader: DEFAULT_READER,
  library: {
    view: 'grid',
    sort: 'read',
    descending: true,
    showUnread: true,
    showProgress: true,
    showSource: false,
    addOnRead: false,
    addStatus: 'reading',
    completeWhenFinished: true
  },
  updates: {
    automatic: true,
    intervalHours: 6,
    statuses: ['reading', 'plan_to_read', 'on_hold'],
    skipFinishedSeries: true
  },
  sources: {
    contentFilter: 'safe',
    hideGore: false,
    bannerArtwork: true,
    blockedGroups: [],
    hiddenWebsites: []
  },
  downloads: {
    directory: null,
    simultaneous: 2,
    quality: 'original',
    removeAfterReading: false,
    downloadNewChapters: false
  },
  local: { copyFiles: false, directory: null },
  notifications: {
    desktop: false,
    newChapters: true,
    mangaUpdates: true,
    downloadsCompleted: true,
    downloadsFailed: true,
    appUpdates: true,
    goals: true,
    quietWhileReading: true
  },
  shortcuts: DEFAULT_SHORTCUTS,
  integrations: {
    discord: {
      enabled: false,
      clientId: '',
      showTitle: true,
      showChapter: true,
      showElapsed: true
    },
    anilist: { clientId: '', syncProgress: true, syncRatings: true, syncStatus: true },
    myanimelist: { clientId: '', syncProgress: true, syncRatings: true, syncStatus: true }
  },
  privacy: { privateMode: false, saveHistory: true, trackStatistics: true },
  storage: { cacheLimitMb: 1024 },
  backup: { automatic: true, intervalDays: 1, keep: 7, directory: null },
  advanced: { idleMinutes: 2, requestTimeoutSeconds: 30 }
}

/** Applies a patch without mutating the original. */
export function mergeSettings(current: Settings, patch: SettingsPatch): Settings {
  const next = { ...current } as Record<string, unknown>
  for (const [section, values] of Object.entries(patch)) {
    if (values === undefined) continue
    const before = next[section] as Record<string, unknown>
    const merged: Record<string, unknown> = { ...before }
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) continue
      const previous = before?.[key]
      merged[key] = isPlainObject(previous) && isPlainObject(value) ? { ...previous, ...value } : value
    }
    next[section] = merged
  }
  return next as unknown as Settings
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
