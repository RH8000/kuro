/** Domain types shared by the main process, the database worker and the interface. */

import type { PublisherId } from './publishers'
import type { ReaderSettings } from './settings'

export type MangaStatus = 'ongoing' | 'completed' | 'hiatus' | 'cancelled' | 'unknown'
export type LibraryStatus = 'reading' | 'plan_to_read' | 'completed' | 'on_hold' | 'dropped'
export type ContentRating = 'safe' | 'suggestive' | 'erotica' | 'pornographic' | 'unknown'
export type Demographic = 'shounen' | 'shoujo' | 'seinen' | 'josei'
export type TagGroup = 'genre' | 'theme' | 'format' | 'content'

export interface LocalizedTitle {
  lang: string
  title: string
}

export interface Tag {
  id: string
  name: string
  group: TagGroup
}

export interface ExternalIds {
  anilist?: number
  mal?: number
}

/**
 * How much of a series can be read. Worked out from its chapters one by one, because sources go on
 * listing titles long after the last chapter of them is gone.
 */
export type Availability =
  /** Every chapter that is known of. */
  | 'available'
  /** Some of them. */
  | 'partial'
  /** Some of them could be read, but where they are doesn't answer at the moment. */
  | 'down'
  /** None. There is only a description. */
  | 'metadata'

export interface Coverage {
  state: Availability
  /** Chapters that can be read. */
  readable: number
  /** Chapters that are known of but can't be read. */
  missing: number
}

// ─── Source adapters ────────────────────────────────────────────────────────

/** A series exactly as a source describes it, before any library state is attached. */
export interface SourceManga {
  sourceId: string
  /** Identifier within the source. The global id is `${sourceId}:${key}`. */
  key: string
  title: string
  altTitles: LocalizedTitle[]
  originalTitle: string | null
  description: string
  authors: string[]
  artists: string[]
  year: number | null
  status: MangaStatus
  demographic: Demographic | null
  contentRating: ContentRating
  originalLanguage: string | null
  availableLanguages: string[]
  tags: Tag[]
  coverUrl: string | null
  url: string | null
  externalIds: ExternalIds
  rating: number | null
  follows: number | null
  /** When the source got it, if it says so. */
  createdAt?: number | null
  /** Opaque marker that changes when the source publishes something new. */
  latestKey: string | null
  /** True when chapter numbers restart with each volume. */
  volumeOrder: boolean
  /** Hint for the reader's default layout. */
  longStrip: boolean
  /** Set by sources that have looked at the chapters already. */
  coverage?: Coverage | null
}

export interface SourceChapter {
  key: string
  number: string | null
  volume: string | null
  title: string | null
  language: string
  groups: string[]
  pageCount: number | null
  /** Set when the chapter can only be read on another website. */
  externalUrl: string | null
  uploadedAt: number | null
  /** The source knows of the chapter, but doesn't have its pages. */
  unavailable?: boolean
}

/** `kuro` is the catalogue that everyone on the website shares, put together from all the others. */
export type SourceType = 'mangadex' | 'peppercarrot' | 'gaia' | 'ndl' | 'opds' | 'web' | 'local' | 'kuro'

export type Capability =
  | 'search'
  | 'metadata'
  | 'covers'
  | 'chapters'
  | 'pages'
  | 'languages'
  | 'latest'
  | 'popular'
  | 'tags'
  | 'pagination'
  | 'url'
  | 'browse'
  | 'downloads'
  /** Knows what publishers give away on their own websites. */
  | 'official'

export interface SourceStatus {
  ok: boolean
  latencyMs: number | null
  message: string
  checkedAt: number
}

export interface SourceInfo {
  id: string
  type: SourceType
  name: string
  description: string
  homepage: string | null
  attribution: string | null
  builtIn: boolean
  enabled: boolean
  preferred: boolean
  position: number
  capabilities: Capability[]
  /** Languages chosen for this source. Empty means "use the global preference". */
  languages: string[]
  availableLanguages: string[]
  /** Editable, non-secret configuration. An address holds `{key}` where the server expects its API key. */
  config: { url?: string; username?: string; hasPassword?: boolean; hasKey?: boolean }
  /** The only series of a source that is about a single comic. */
  onlySeries: string | null
  status: SourceStatus | null
}

/** Something a new source was tried out for before it is added. */
export interface SourceCheck {
  id: 'list' | 'search' | 'series' | 'chapters' | 'pages'
  ok: boolean
  /** What was found, or what went wrong. */
  detail: string
}

/** Something that could be meant instead: another list of chapters, or other pictures. */
export interface SourceChoice {
  label: string
  detail: string
  pictures: string[]
  chosen: boolean
}

/** A website or a source file that Kuro has tried out, but that has not been added yet. */
export interface SourceDraft {
  token: string
  origin: 'website' | 'file'
  name: string
  host: string
  site: string
  /** The address it was found with, or that of the file. */
  link: string | null
  description: string | null
  /** Who made the file. */
  madeBy: string | null
  language: string | null
  /** The source it would take the place of. */
  replaces: { id: string; name: string } | null
  /** The website is about a single comic. */
  single: boolean
  checks: SourceCheck[]
  /** The start of its list of series. */
  titles: { title: string; cover: string | null }[]
  /** One series, looked at the way a reader would. */
  sample: {
    title: string
    cover: string | null
    description: string
    chapters: number
    first: string | null
    last: string | null
    pages: number
    /** Small copies of the first pages of a chapter. */
    pictures: string[]
  } | null
  choices: { chapters: SourceChoice[]; pictures: SourceChoice[] }
}

// ─── Library ────────────────────────────────────────────────────────────────

/** Everything needed to draw a cover card, whether or not the series is in the library. */
export interface MangaCard {
  id: string
  sourceId: string
  title: string
  /** Address of the picture without a size, or null when there is no artwork. */
  cover: string | null
  description: string
  authors: string[]
  year: number | null
  status: MangaStatus
  contentRating: ContentRating
  demographic: Demographic | null
  tags: string[]
  rating: number | null
  follows: number | null
  url: string | null
  inLibrary: boolean
  favourite: boolean
  libraryStatus: LibraryStatus | null
  /** Null for as long as nobody has looked at the chapters. */
  availability: Availability | null
  /** Chapters that can be read. */
  totalCount: number
  /** Chapters that are known of but can't be read. */
  missingCount: number
  readCount: number
  unreadCount: number
  continueChapterId: string | null
  continueLabel: string | null
  /** 0–1 position inside the chapter that would be continued. */
  continueProgress: number
  /** Chapters that come before it but aren't free to read, which someone should know before they go on. */
  continueGap: number
  lastReadAt: number | null
  addedAt: number | null
  lastChapterAt: number | null
}

export interface LibraryItem extends MangaCard {
  /** Lower-cased alternative titles, used only for searching. */
  searchText: string
  customTags: string[]
  personalRating: number | null
  hasNotes: boolean
  languages: string[]
  downloadedCount: number
  collectionIds: number[]
}

export interface TrackerLink {
  tracker: TrackerId
  remoteId: number
  syncedAt: number | null
}

export interface MangaDetails extends LibraryItem {
  altTitles: LocalizedTitle[]
  originalTitle: string | null
  artists: string[]
  originalLanguage: string | null
  availableLanguages: string[]
  tagDetails: Tag[]
  notes: string
  /** Chapter languages shown for this series. */
  selectedLanguages: string[]
  readerSettings: Partial<ReaderSettings> | null
  externalIds: ExternalIds
  trackers: TrackerLink[]
  chaptersCheckedAt: number | null
  hasMetadataEdits: boolean
  hasCustomCover: boolean
  notifyUpdates: boolean
  longStrip: boolean
  volumeOrder: boolean
  canDownload: boolean
  isLocal: boolean
}

export interface MetadataEdit {
  title?: string
  originalTitle?: string | null
  description?: string
  authors?: string[]
  artists?: string[]
  year?: number | null
  status?: MangaStatus
  tags?: string[]
}

export interface Collection {
  id: number
  name: string
  description: string
  color: string
  position: number
  createdAt: number
  count: number
  covers: string[]
}

// ─── Chapters ───────────────────────────────────────────────────────────────

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed'

/** Where a chapter can be read. */
export type ChapterAccess =
  /** In Kuro's own reader. */
  | 'pages'
  /** For free on its publisher's website, which Kuro shows inside its window. */
  | 'site'
  /** On that website too, but not for free at the moment. */
  | 'closed'
  /** Only on a website that opens in the browser. */
  | 'browser'
  /** Nowhere. Its source lists it, but doesn't have its pages. */
  | 'gone'

export interface Chapter {
  id: string
  mangaId: string
  number: string | null
  volume: string | null
  title: string | null
  language: string
  groups: string[]
  pageCount: number | null
  externalUrl: string | null
  access: ChapterAccess
  uploadedAt: number | null
  position: number
  read: boolean
  readAt: number | null
  /** Zero-based page the reader should return to. */
  page: number
  /** Fraction of that page already scrolled past (continuous modes). */
  offset: number
  bookmarked: boolean
  pageBookmarks: number
  download: DownloadStatus | null
  isLocal: boolean
}

/** What a look for new chapters turned up. */
export interface UpdateResult {
  /** How many series were looked at. */
  checked: number
  /** New chapters. */
  chapters: number
  /** Chapters that were known already and have new pages. */
  grown: number
}

export interface PageBookmark {
  id: number
  mangaId: string
  mangaTitle: string
  cover: string | null
  chapterId: string
  chapterLabel: string
  page: number
  note: string
  createdAt: number
}

// ─── Reader ─────────────────────────────────────────────────────────────────

export interface ReaderPage {
  index: number
  url: string
  width: number | null
  height: number | null
}

export interface ReaderPayload {
  manga: {
    id: string
    title: string
    sourceId: string
    cover: string | null
    url: string | null
    inLibrary: boolean
    favourite: boolean
    originalLanguage: string | null
    longStrip: boolean
    volumeOrder: boolean
    canDownload: boolean
    readerSettings: Partial<ReaderSettings> | null
  }
  chapter: Chapter
  /** Every chapter in the language being read, for navigation and the chapter menu. */
  chapters: Chapter[]
  /** Empty for a chapter that is read on its publisher's website. */
  pages: ReaderPage[]
  bookmarks: number[]
  origin: 'online' | 'download' | 'local' | 'official'
  credit: string | null
}

export interface ProgressUpdate {
  chapterId: string
  page: number
  offset: number
  pageCount: number
  finished: boolean
}

export interface SessionTick {
  sessionId: string
  chapterId: string
  /** Active milliseconds since the previous tick. */
  activeMs: number
  /** Pages seen for the first time since the previous tick. */
  pages: number
  finishedChapter: boolean
}

// ─── History ────────────────────────────────────────────────────────────────

export interface HistoryEntry {
  chapterId: string
  mangaId: string
  mangaTitle: string
  cover: string | null
  chapterLabel: string
  chapterTitle: string | null
  readAt: number
  page: number
  pageCount: number | null
  finished: boolean
  available: boolean
}

// ─── Downloads ──────────────────────────────────────────────────────────────

export interface DownloadItem {
  chapterId: string
  mangaId: string
  mangaTitle: string
  cover: string | null
  chapterLabel: string
  status: DownloadStatus
  pagesDone: number
  pagesTotal: number
  bytes: number
  error: string | null
  addedAt: number
  finishedAt: number | null
}

export interface DownloadProgress {
  chapterId: string
  status: DownloadStatus
  pagesDone: number
  pagesTotal: number
  bytes: number
  /** Bytes per second. */
  speed: number
  /** Seconds left, when it can be estimated. */
  eta: number | null
  error: string | null
}

export interface DownloadOverview {
  items: DownloadItem[]
  paused: boolean
  directory: string
  usedBytes: number
  freeBytes: number
  totalBytes: number
}

// ─── Notifications ──────────────────────────────────────────────────────────

export type NotificationKind =
  | 'new_chapters'
  | 'manga_update'
  | 'download_complete'
  | 'download_failed'
  | 'app_update'
  | 'goal'
  | 'info'

export interface AppNotification {
  id: number
  kind: NotificationKind
  title: string
  body: string
  mangaId: string | null
  chapterId: string | null
  cover: string | null
  createdAt: number
  read: boolean
}

// ─── Statistics and profile ─────────────────────────────────────────────────

export interface DayStat {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string
  ms: number
  pages: number
  chapters: number
}

export interface MonthSummary {
  /** `YYYY-MM`. */
  month: string
  ms: number
  pages: number
  chapters: number
  activeDays: number
  topManga: { id: string; title: string; cover: string | null } | null
  topGenre: string | null
}

export type GoalKind = 'dailyMinutes' | 'weeklyChapters' | 'monthlyChapters' | 'yearlyCompleted'

export interface GoalProgress {
  kind: GoalKind
  target: number
  current: number
}

export interface StatsReport {
  totals: {
    library: number
    completed: number
    /** Chapters finished in the reader. */
    chaptersRead: number
    /** Every chapter flagged as read, including ones marked by hand or on import. */
    chaptersMarked: number
    pagesRead: number
    readingMs: number
    averageDailyMs: number
    activeDays: number
    currentStreak: number
    longestStreak: number
    averageRating: number | null
    ratedCount: number
  }
  week: DayStat[]
  month: DayStat[]
  year: DayStat[]
  yearShown: number
  years: number[]
  hours: number[]
  genres: { name: string; count: number; ms: number }[]
  statuses: { status: LibraryStatus | 'uncategorised'; count: number }[]
  topManga: { id: string; title: string; cover: string | null; ms: number; chapters: number }[]
  topAuthors: { name: string; ms: number; titles: number }[]
  goals: GoalProgress[]
  months: MonthSummary[]
}

export type Goals = Record<GoalKind, number | null>

export interface Profile {
  /** Empty until the person has made their profile. */
  username: string
  bio: string
  avatar: string | null
  banner: string | null
  favouriteGenres: string[]
  showcase: string[]
  goals: Goals
  createdAt: number
}

// ─── Discovery ──────────────────────────────────────────────────────────────

export type SortOrder = 'relevance' | 'popular' | 'rating' | 'latest' | 'newest' | 'title' | 'year'

export interface DiscoverQuery {
  sourceId?: string
  text?: string
  includedTags: string[]
  excludedTags: string[]
  tagMode: 'AND' | 'OR'
  status: MangaStatus[]
  demographics: Demographic[]
  year: number | null
  originalLanguages: string[]
  onlyReadable: boolean
  /** Only series that this publisher gives chapters of away. */
  publisher?: PublisherId | null
  sort: SortOrder
  offset: number
  limit: number
}

export interface PagedCards {
  items: MangaCard[]
  total: number
  offset: number
  limit: number
}

/** What the content filter keeps out of a list. */
export interface HiddenTitles {
  count: number
  /** The famous ones among them, and those that someone has looked for by name. */
  titles: string[]
}

export type ShelfId =
  | 'official'
  | 'trending'
  | 'popularWeek'
  | 'latest'
  | 'newReleases'
  | 'completed'
  | 'recommended'
  | 'becauseYouRead'

/** A titled row of results together with where they came from. */
export interface Shelf {
  id: ShelfId
  title: string
  subtitle: string
  sourceId: string
  sourceName: string
  items: MangaCard[]
  /** Set for "Because you read …". */
  anchor?: { id: string; title: string }
  /** Set where people would wonder what became of some titles. */
  hidden?: HiddenTitles | null
  /** True when served from the last successful fetch because the network failed. */
  stale: boolean
  fetchedAt: number
}

export interface FeaturedManga extends MangaCard {
  banner: string | null
}

export interface HomeLibrary {
  continueReading: MangaCard[]
  recentlyUpdated: MangaCard[]
  newChapters: { manga: MangaCard; chapter: Chapter; label: string }[]
  recentlyAdded: MangaCard[]
  favourites: MangaCard[]
  libraryCount: number
}

// ─── Importing ──────────────────────────────────────────────────────────────

export interface DuplicateMatch {
  id: string
  title: string
  cover: string | null
  sourceId: string
  /** `exact` is the same entry; `similar` shares a title. */
  kind: 'exact' | 'similar'
}

export interface ImportCandidate {
  input: string
  state: 'ready' | 'website' | 'unsupported' | 'error'
  /** Kuro could try to read from this website. */
  addable: boolean
  message: string | null
  manga: (SourceManga & { id: string; cover: string | null }) | null
  sourceName: string | null
  duplicates: DuplicateMatch[]
  /** Chapter the address pointed at, when it was a chapter link. */
  chapterKey: string | null
  suggestedLanguage: string | null
}

export interface ImportRequest {
  id: string
  status: LibraryStatus | null
  collectionIds: number[]
  favourite: boolean
  languages: string[]
  /** Number of the chapter the reader is on; everything before it is marked read. */
  currentChapter: string | null
  edits: MetadataEdit | null
}

export interface ImportOutcome {
  input: string
  ok: boolean
  mangaId: string | null
  title: string
  chapterId: string | null
  message: string | null
}

export type ArchiveFormat = 'zip' | 'rar' | 'pdf' | 'folder'

export interface LocalChapterCandidate {
  name: string
  number: string | null
  volume: string | null
  title: string | null
  path: string
  innerPath: string | null
  format: ArchiveFormat
  pageCount: number
  size: number
}

export interface LocalCandidate {
  token: string
  path: string
  title: string
  description: string
  authors: string[]
  artists: string[]
  year: number | null
  tags: string[]
  language: string | null
  direction: 'rtl' | 'ltr' | null
  cover: string | null
  chapters: LocalChapterCandidate[]
  duplicates: DuplicateMatch[]
  warnings: string[]
}

export interface LocalImportRequest {
  token: string
  title: string
  status: LibraryStatus | null
  collectionIds: number[]
  /** Add the chapters to an existing local series instead of creating one. */
  mergeInto: string | null
  copyFiles: boolean
}

export interface WatchedFolder {
  id: number
  path: string
  enabled: boolean
  lastScanAt: number | null
  exists: boolean
}

export interface TaskProgress {
  task: 'import' | 'local-scan' | 'local-import' | 'updates' | 'tracker-import' | 'backup' | 'source'
  done: number
  total: number
  label: string
  finished: boolean
}

/** A saved link to a website Kuro has no adapter for. */
export interface WebBookmark {
  id: number
  url: string
  title: string
  note: string
  createdAt: number
}

// ─── OPDS browsing ──────────────────────────────────────────────────────────

export interface OpdsEntry {
  id: string
  title: string
  summary: string
  authors: string[]
  cover: string | null
  /** Set when the entry opens another feed. */
  feed: string | null
  /** Set when the entry can be read or added. */
  readable: boolean
  format: string | null
  pageCount: number | null
}

export interface OpdsFeed {
  sourceId: string
  url: string
  title: string
  entries: OpdsEntry[]
  next: string | null
  searchable: boolean
  /** True when the feed holds publications and so can be added as one series. */
  isSeries: boolean
  mangaId: string | null
}

// ─── Integrations ───────────────────────────────────────────────────────────

export type TrackerId = 'anilist' | 'myanimelist'

export interface TrackerStatus {
  id: TrackerId
  configured: boolean
  connected: boolean
  username: string | null
  avatar: string | null
  expiresAt: number | null
  lastSyncAt: number | null
  lastError: string | null
  redirectUrl: string
}

export interface DiscordStatus {
  enabled: boolean
  configured: boolean
  connected: boolean
  user: string | null
  lastError: string | null
}

export interface IntegrationsStatus {
  trackers: TrackerStatus[]
  discord: DiscordStatus
  secureStorage: boolean
}

export interface TrackerImportReport {
  total: number
  imported: number
  updated: number
  unmatched: string[]
  failed: string[]
}

// ─── Storage and backups ────────────────────────────────────────────────────

export interface StorageReport {
  databaseBytes: number
  cacheBytes: number
  cacheLimitBytes: number
  coversBytes: number
  downloadsBytes: number
  localBytes: number
  freeBytes: number
  totalBytes: number
  dataDirectory: string
  downloadsDirectory: string
  libraryDirectory: string
  perManga: { id: string; title: string; cover: string | null; bytes: number; chapters: number }[]
}

export interface BackupInfo {
  file: string
  name: string
  createdAt: number
  bytes: number
  automatic: boolean
}

export interface UpdateState {
  status:
    | 'unconfigured'
    | 'idle'
    | 'checking'
    | 'current'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'error'
  version: string | null
  progress: number | null
  message: string | null
}
