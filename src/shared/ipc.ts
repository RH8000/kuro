/**
 * The complete contract between the interface and the main process. Every request is listed here
 * with its input and output, the preload script refuses anything that is not in the list, and
 * the main process validates each input before acting on it.
 */

import type { Settings, SettingsPatch, SettingsSection } from './settings'
import type { KeyPress } from './shortcuts'
import type { Theme } from './themes'
import type {
  AppNotification,
  BackupInfo,
  Chapter,
  Collection,
  DiscoverQuery,
  DownloadOverview,
  DownloadProgress,
  FeaturedManga,
  HiddenTitles,
  HistoryEntry,
  HomeLibrary,
  ImportCandidate,
  ImportOutcome,
  ImportRequest,
  IntegrationsStatus,
  LibraryItem,
  LibraryStatus,
  LocalCandidate,
  LocalImportRequest,
  MangaCard,
  MangaDetails,
  MetadataEdit,
  OpdsFeed,
  PageBookmark,
  PagedCards,
  Profile,
  ProgressUpdate,
  ReaderPayload,
  SessionTick,
  Shelf,
  ShelfId,
  SourceDraft,
  SourceInfo,
  SourceStatus,
  StatsReport,
  StorageReport,
  Tag,
  TaskProgress,
  TrackerId,
  TrackerImportReport,
  UpdateResult,
  UpdateState,
  WatchedFolder,
  WebBookmark
} from './types'
import type { ReaderSettings } from './settings'

export interface SessionState {
  /** Serialised route the app was showing when it last closed. */
  route: unknown
}

export interface Bootstrap {
  version: string
  settings: Settings
  themes: Theme[]
  profile: Profile
  sources: SourceInfo[]
  session: SessionState | null
  isPortable: boolean
  isDevelopment: boolean
  unreadNotifications: number
  online: boolean
}

export interface AppliedResult {
  ok: boolean
  message: string | null
}

/** How much of Kuro's page stays visible on each side of a website, measured by that page. */
export interface SiteInsets {
  top: number
  right: number
  bottom: number
  left: number
}

/** All that is known about a publisher's website while Kuro shows it. */
export interface SiteState {
  address: string
  /** Empty until the page that is open has said what it is called. */
  title: string
  loading: boolean
  /** There is something to see. */
  ready: boolean
  failure: 'offline' | 'unavailable' | 'stopped' | null
}

export interface IpcContract {
  'app.bootstrap': { in: void; out: Bootstrap }
  'app.saveSession': { in: SessionState & { closing?: boolean }; out: void }
  'app.openExternal': { in: { url: string }; out: AppliedResult }
  'app.openFolder': { in: { folder: 'data' | 'downloads' | 'library' | 'backups' }; out: void }
  'app.openLicences': { in: void; out: void }
  'app.relaunch': { in: void; out: void }
  'app.readClipboard': { in: void; out: string }
  'app.writeClipboard': { in: { text: string }; out: void }
  'app.pickImage': { in: { purpose: 'avatar' | 'banner' | 'artwork' }; out: string | null }
  'app.pickFolder': { in: { title: string; current: string | null }; out: string | null }
  /** Saves Kuro's icon as a picture, for services that want to be given one. */
  'app.saveIcon': { in: void; out: AppliedResult }
  'window.setTitleBar': { in: { color: string; symbolColor: string }; out: void }
  'window.setFullscreen': { in: { fullscreen: boolean }; out: void }
  'window.setReading': { in: { reading: boolean }; out: void }

  /** Shows a page of a publisher's website on top of Kuro's own, once it has been given a place. */
  'site.open': { in: { url: string }; out: void }
  /** Null hides the website for as long as something of Kuro's has to be seen instead. */
  'site.place': { in: { insets: SiteInsets | null }; out: void }
  /** Who hears the keyboard. A click on either side decides that as well. */
  'site.keyboard': { in: { to: 'site' | 'kuro' }; out: void }
  'site.reload': { in: void; out: void }
  'site.close': { in: void; out: void }
  /** Forgets what the websites of publishers have stored on this computer. */
  'site.clear': { in: void; out: void }

  'settings.update': { in: SettingsPatch; out: Settings }
  'settings.reset': { in: { section: SettingsSection | null }; out: Settings }
  'settings.export': { in: void; out: AppliedResult }
  'settings.import': { in: void; out: AppliedResult }
  'themes.save': { in: Theme; out: Theme[] }
  'themes.delete': { in: { id: string }; out: Theme[] }
  'themes.export': { in: { theme: Theme }; out: AppliedResult }
  'themes.import': { in: void; out: { themes: Theme[]; imported: Theme | null; message: string | null } }
  'profile.update': { in: Partial<Omit<Profile, 'createdAt'>>; out: Profile }

  'home.library': { in: void; out: HomeLibrary }
  'home.featured': { in: { refresh: boolean }; out: FeaturedManga[] }
  'shelf.get': { in: { id: ShelfId; refresh: boolean }; out: Shelf | null }

  'discover.tags': { in: { sourceId: string | null }; out: Tag[] }
  'discover.search': { in: DiscoverQuery; out: PagedCards }
  /** What the content filter keeps out of that search. */
  'discover.hidden': { in: DiscoverQuery; out: HiddenTitles | null }
  'discover.random': { in: void; out: MangaCard }

  'library.list': { in: void; out: LibraryItem[] }
  'library.setStatus': { in: { ids: string[]; status: LibraryStatus | null }; out: void }
  'library.setFavourite': { in: { ids: string[]; favourite: boolean }; out: void }
  'library.add': { in: { id: string; status: LibraryStatus | null }; out: void }
  'library.remove': { in: { ids: string[]; deleteDownloads: boolean }; out: void }
  'library.setTags': { in: { ids: string[]; add: string[]; remove: string[] }; out: void }
  'library.checkUpdates': { in: { ids: string[] | null }; out: UpdateResult }

  'manga.get': { in: { id: string }; out: MangaDetails }
  'manga.refresh': { in: { id: string }; out: MangaDetails }
  'manga.chapters': { in: { id: string }; out: Chapter[] }
  'manga.related': { in: { id: string }; out: MangaCard[] }
  'manga.setRating': { in: { id: string; rating: number | null }; out: void }
  'manga.setNotes': { in: { id: string; notes: string }; out: void }
  'manga.setLanguages': { in: { id: string; languages: string[] }; out: void }
  'manga.setNotify': { in: { id: string; notify: boolean }; out: void }
  'manga.setReader': { in: { id: string; settings: Partial<ReaderSettings> | null }; out: void }
  'manga.edit': { in: { id: string; edit: MetadataEdit | null }; out: void }
  'manga.pickCover': { in: { id: string }; out: boolean }
  'manga.resetCover': { in: { id: string }; out: void }
  'manga.setCurrentChapter': { in: { id: string; number: string }; out: number }

  'chapters.setRead': { in: { ids: string[]; read: boolean }; out: void }
  'chapters.setReadUpTo': { in: { mangaId: string; chapterId: string }; out: number }
  'chapters.setBookmarked': { in: { ids: string[]; bookmarked: boolean }; out: void }

  'collections.list': { in: void; out: Collection[] }
  'collections.create': { in: { name: string; description: string; color: string }; out: Collection }
  'collections.update': { in: { id: number; name: string; description: string; color: string }; out: void }
  'collections.delete': { in: { id: number }; out: void }
  'collections.reorder': { in: { ids: number[] }; out: void }
  'collections.setMembers': { in: { id: number; add: string[]; remove: string[] }; out: void }

  /** With `ahead`, a chapter is only got ready, and doesn't count as opened yet. */
  'reader.open': { in: { chapterId: string; ahead?: boolean | undefined }; out: ReaderPayload }
  'reader.progress': { in: ProgressUpdate; out: void }
  'reader.tick': { in: SessionTick; out: void }
  /** Answers with new addresses for the pages, in the same order. */
  'reader.retryPages': { in: { chapterId: string; pages: number[] }; out: string[] }
  'reader.close': { in: { chapterId: string | null }; out: void }

  'bookmarks.list': { in: { mangaId: string | null }; out: PageBookmark[] }
  'bookmarks.toggle': { in: { chapterId: string; page: number }; out: number[] }
  'bookmarks.setNote': { in: { id: number; note: string }; out: void }
  'bookmarks.remove': { in: { ids: number[] }; out: void }

  'history.list': { in: { offset: number; limit: number; text: string }; out: { items: HistoryEntry[]; total: number } }
  'history.remove': { in: { chapterIds: string[] }; out: void }
  'history.clear': { in: void; out: void }

  'downloads.overview': { in: void; out: DownloadOverview }
  'downloads.add': { in: { chapterIds: string[] }; out: { added: number; skipped: number; message: string | null } }
  'downloads.pause': { in: { chapterIds: string[] | null }; out: void }
  'downloads.resume': { in: { chapterIds: string[] | null }; out: void }
  'downloads.cancel': { in: { chapterIds: string[] }; out: void }
  'downloads.retry': { in: { chapterIds: string[] | null }; out: void }
  'downloads.delete': { in: { chapterIds: string[] }; out: void }
  'downloads.deleteRead': { in: void; out: number }

  'import.resolve': { in: { text: string }; out: ImportCandidate[] }
  'import.chapterNumbers': { in: { id: string; language: string }; out: string[] }
  'import.commit': { in: { items: ImportRequest[] }; out: ImportOutcome[] }
  'webmarks.list': { in: void; out: WebBookmark[] }
  'webmarks.save': { in: { url: string; title: string; note: string }; out: WebBookmark[] }
  'webmarks.remove': { in: { id: number }; out: WebBookmark[] }

  'local.pick': { in: { kind: 'files' | 'folder' }; out: string[] }
  'local.scan': { in: { paths: string[] }; out: LocalCandidate[] }
  'local.commit': { in: { items: LocalImportRequest[] }; out: ImportOutcome[] }
  'local.folders': { in: void; out: WatchedFolder[] }
  'local.addFolder': { in: { path: string }; out: WatchedFolder[] }
  'local.removeFolder': { in: { id: number }; out: WatchedFolder[] }
  'local.toggleFolder': { in: { id: number; enabled: boolean }; out: WatchedFolder[] }
  'local.rescan': { in: void; out: { added: number; missing: number } }

  'sources.list': { in: void; out: SourceInfo[] }
  'sources.update': {
    in: { id: string; enabled?: boolean; preferred?: boolean; languages?: string[]; name?: string }
    out: SourceInfo[]
  }
  'sources.reorder': { in: { ids: string[] }; out: SourceInfo[] }
  'sources.test': { in: { id: string }; out: SourceStatus }
  'sources.saveOpds': {
    in: { id: string | null; name: string; url: string; username: string; password: string | null; key: string | null }
    out: { sources: SourceInfo[]; status: SourceStatus }
  }
  /** Removes a source someone has added. Its series stay in the library. */
  'sources.remove': { in: { id: string }; out: SourceInfo[] }
  /** Finds out how a website works. Takes its address, one on it, or a source file as text or address. */
  'sources.look': { in: { text: string }; out: SourceDraft }
  'sources.pickFile': { in: void; out: SourceDraft | null }
  /** Tries a source out again that has been added already. */
  'sources.review': { in: { id: string }; out: SourceDraft }
  /** Uses another list of chapters or other pictures than Kuro thought of first. */
  'sources.choose': { in: { token: string; kind: 'chapters' | 'pictures'; index: number }; out: SourceDraft }
  /** `keep` leaves what was found before as it is, for going back to it. */
  'sources.stopLooking': { in: { keep: boolean }; out: void }
  'sources.add': { in: { token: string; name: string }; out: { id: string; sources: SourceInfo[]; mangaId: string | null } }
  'sources.export': { in: { id: string }; out: AppliedResult }
  'opds.browse': { in: { sourceId: string; url: string | null; search: string | null }; out: OpdsFeed }
  'opds.open': { in: { sourceId: string; feedUrl: string; entryId: string | null }; out: { mangaId: string } }

  'stats.report': { in: { year: number | null }; out: StatsReport }

  'notifications.list': { in: void; out: AppNotification[] }
  'notifications.markRead': { in: { ids: number[] | null }; out: void }
  'notifications.clear': { in: void; out: void }

  'integrations.status': { in: void; out: IntegrationsStatus }
  'integrations.connect': { in: { tracker: TrackerId; clientSecret: string | null }; out: AppliedResult }
  'integrations.cancel': { in: void; out: void }
  'integrations.disconnect': { in: { tracker: TrackerId }; out: void }
  'integrations.importList': { in: { tracker: TrackerId }; out: TrackerImportReport }
  'integrations.syncAll': { in: { tracker: TrackerId }; out: { synced: number; failed: number } }
  'integrations.testDiscord': { in: void; out: AppliedResult }

  'storage.report': { in: void; out: StorageReport }
  'storage.clearCache': { in: void; out: number }
  'backup.list': { in: void; out: BackupInfo[] }
  'backup.create': { in: { chooseLocation: boolean }; out: AppliedResult }
  'backup.restore': { in: { file: string | null }; out: AppliedResult }
  'backup.delete': { in: { file: string }; out: BackupInfo[] }
  'export.library': { in: void; out: AppliedResult }
  'import.library': { in: void; out: AppliedResult }
  'export.history': { in: void; out: AppliedResult }
  'export.collections': { in: { id: number | null }; out: AppliedResult }

  'updates.state': { in: void; out: UpdateState }
  'updates.check': { in: void; out: UpdateState }
  'updates.install': { in: void; out: void }
}

export type IpcChannel = keyof IpcContract
export type IpcInput<C extends IpcChannel> = IpcContract[C]['in']
export type IpcOutput<C extends IpcChannel> = IpcContract[C]['out']

/** Parts of the data that can change behind the interface's back. */
export type DataTopic =
  | 'library'
  | 'manga'
  | 'chapters'
  | 'history'
  | 'downloads'
  | 'collections'
  | 'bookmarks'
  | 'notifications'
  | 'sources'
  | 'stats'
  | 'integrations'
  | 'folders'
  | 'profile'

export interface IpcEvents {
  'data:changed': { topics: DataTopic[]; mangaIds?: string[] }
  'settings:changed': Settings
  'downloads:progress': DownloadProgress[]
  'notification:new': AppNotification
  'task:progress': TaskProgress
  /** Pages of a chapter found so far, on websites where each one has to be looked up. */
  'reader:finding': { chapterId: string; pages: number }
  'window:state': { fullscreen: boolean; maximized: boolean; focused: boolean }
  'site:state': SiteState
  /** One of Kuro's shortcuts, pressed while the website had the keyboard. */
  'site:key': KeyPress
  /** Someone is using the website. */
  'site:activity': null
  /** The computer locked, slept or woke; reading time must not count while away. */
  'system:away': { away: boolean }
  'app:command': { command: 'import' | 'settings' | 'continue' | 'downloads' } | { command: 'open'; mangaId: string }
  'updates:state': UpdateState
  'app:beforeQuit': null
}

export type IpcEvent = keyof IpcEvents

/** Failures cross the bridge as data, because thrown errors lose their type on the way. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: { message: string; code: ErrorCode } }

export type ErrorCode =
  | 'offline'
  | 'rate-limited'
  | 'not-found'
  | 'blocked'
  | 'unavailable'
  | 'unauthorised'
  | 'invalid'
  | 'cancelled'
  | 'unknown'

/** Runtime list used by the preload script. The type below fails to compile if one is missing. */
export const IPC_CHANNELS = [
  'app.bootstrap',
  'app.saveSession',
  'app.openExternal',
  'app.openFolder',
  'app.openLicences',
  'app.relaunch',
  'app.readClipboard',
  'app.writeClipboard',
  'app.pickImage',
  'app.pickFolder',
  'app.saveIcon',
  'window.setTitleBar',
  'window.setFullscreen',
  'window.setReading',
  'site.open',
  'site.place',
  'site.keyboard',
  'site.reload',
  'site.close',
  'site.clear',
  'settings.update',
  'settings.reset',
  'settings.export',
  'settings.import',
  'themes.save',
  'themes.delete',
  'themes.export',
  'themes.import',
  'profile.update',
  'home.library',
  'home.featured',
  'shelf.get',
  'discover.tags',
  'discover.search',
  'discover.hidden',
  'discover.random',
  'library.list',
  'library.setStatus',
  'library.setFavourite',
  'library.add',
  'library.remove',
  'library.setTags',
  'library.checkUpdates',
  'manga.get',
  'manga.refresh',
  'manga.chapters',
  'manga.related',
  'manga.setRating',
  'manga.setNotes',
  'manga.setLanguages',
  'manga.setNotify',
  'manga.setReader',
  'manga.edit',
  'manga.pickCover',
  'manga.resetCover',
  'manga.setCurrentChapter',
  'chapters.setRead',
  'chapters.setReadUpTo',
  'chapters.setBookmarked',
  'collections.list',
  'collections.create',
  'collections.update',
  'collections.delete',
  'collections.reorder',
  'collections.setMembers',
  'reader.open',
  'reader.progress',
  'reader.tick',
  'reader.retryPages',
  'reader.close',
  'bookmarks.list',
  'bookmarks.toggle',
  'bookmarks.setNote',
  'bookmarks.remove',
  'history.list',
  'history.remove',
  'history.clear',
  'downloads.overview',
  'downloads.add',
  'downloads.pause',
  'downloads.resume',
  'downloads.cancel',
  'downloads.retry',
  'downloads.delete',
  'downloads.deleteRead',
  'import.resolve',
  'import.chapterNumbers',
  'import.commit',
  'webmarks.list',
  'webmarks.save',
  'webmarks.remove',
  'local.pick',
  'local.scan',
  'local.commit',
  'local.folders',
  'local.addFolder',
  'local.removeFolder',
  'local.toggleFolder',
  'local.rescan',
  'sources.list',
  'sources.update',
  'sources.reorder',
  'sources.test',
  'sources.saveOpds',
  'sources.remove',
  'sources.look',
  'sources.pickFile',
  'sources.review',
  'sources.choose',
  'sources.stopLooking',
  'sources.add',
  'sources.export',
  'opds.browse',
  'opds.open',
  'stats.report',
  'notifications.list',
  'notifications.markRead',
  'notifications.clear',
  'integrations.status',
  'integrations.connect',
  'integrations.cancel',
  'integrations.disconnect',
  'integrations.importList',
  'integrations.syncAll',
  'integrations.testDiscord',
  'storage.report',
  'storage.clearCache',
  'backup.list',
  'backup.create',
  'backup.restore',
  'backup.delete',
  'export.library',
  'import.library',
  'export.history',
  'export.collections',
  'updates.state',
  'updates.check',
  'updates.install'
] as const satisfies readonly IpcChannel[]

export const IPC_EVENTS = [
  'data:changed',
  'settings:changed',
  'downloads:progress',
  'notification:new',
  'task:progress',
  'reader:finding',
  'window:state',
  'site:state',
  'site:key',
  'site:activity',
  'system:away',
  'app:command',
  'updates:state',
  'app:beforeQuit'
] as const satisfies readonly IpcEvent[]

type Missing = Exclude<IpcChannel, (typeof IPC_CHANNELS)[number]> | Exclude<IpcEvent, (typeof IPC_EVENTS)[number]>
export const IPC_LIST_IS_COMPLETE: [Missing] extends [never] ? true : Missing = true

/** Names of the two Electron channels everything travels over. */
export const INVOKE_CHANNEL = 'kuro:invoke'
export const EVENT_CHANNEL = 'kuro:event'

/** What the preload script exposes as `window.kuro`. */
export interface KuroBridge {
  invoke<C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcResult<IpcOutput<C>>>
  on<E extends IpcEvent>(event: E, listener: (payload: IpcEvents[E]) => void): () => void
  /** Resolves dropped files to disk paths. */
  pathsForFiles(files: File[]): string[]
}
