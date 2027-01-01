/**
 * What the website asks its server for. Most requests are the ones of the desktop app, answered by the
 * same code. Added to them are accounts, the shared catalogue, and the pages for whoever runs the place.
 */

import type { ErrorCode, IpcChannel, IpcContract, IpcEvents, IpcResult } from './ipc'
import type { Coverage } from './types'

/** Requests that make sense on a website as well. The others are about somebody's own computer. */
export const SHARED_CHANNELS = [
  'app.bootstrap',
  'app.pickImage',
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
  'import.resolve',
  'import.chapterNumbers',
  'import.commit',
  'webmarks.list',
  'webmarks.save',
  'webmarks.remove',
  'sources.list',
  'stats.report',
  'notifications.list',
  'notifications.markRead',
  'notifications.clear',
  'export.library',
  'import.library',
  'export.history',
  'export.collections'
] as const satisfies readonly IpcChannel[]

export type SharedChannel = (typeof SHARED_CHANNELS)[number]

/** Events that reach a page while it is open. */
export const WEB_EVENTS = ['data:changed', 'settings:changed', 'notification:new', 'task:progress'] as const satisfies readonly (keyof IpcEvents)[]
export type WebEvent = (typeof WEB_EVENTS)[number]

// ─── Accounts ───────────────────────────────────────────────────────────────

export interface Account {
  id: string
  /** Null for a guest. Only the browser it was made in can open that library. */
  name: string | null
  role: 'reader' | 'admin'
  createdAt: number
}

/** All a page has to know before anybody has signed in. */
export interface Hello {
  version: string
  /** Changes with every version of the website, so that a page that has been open for long can tell. */
  build: string
  /** Who may come in: everyone, or only people with an invitation. */
  access: 'open' | 'invite'
  account: Account | null
  /** Who runs this website, and how to reach them. */
  operator: string | null
  contact: string | null
  /** Nobody runs this website yet. Whoever has the code its server has written down can. */
  needsAdmin: boolean
}

export interface SignedInDevice {
  id: string
  /** Such as “Edge on Windows”. */
  device: string
  createdAt: number
  seenAt: number
  isCurrent: boolean
}

// ─── Catalogue ──────────────────────────────────────────────────────────────

/** A source as everyone may know it. */
export interface PublicSource {
  id: string
  name: string
  url: string
  description: string
  /** The credit its terms ask for. */
  attribution: string | null
  /** Why its comics may be shown here. */
  permission: string | null
  state: 'ready' | 'down' | 'waiting'
  titles: number
  readable: number
}

export interface CatalogueOverview {
  sources: PublicSource[]
  titles: number
  readable: number
  chapters: number
}

/** Who has a title, and who has which of its chapters. */
export interface TitleOffers {
  sources: { id: string; name: string; url: string | null; isOut: boolean }[]
  /** For each chapter that somebody has, their places in the list above, best one first. */
  chapters: Record<string, number[]>
}

// ─── Running it ─────────────────────────────────────────────────────────────

export type SourceState =
  /** Waiting to be looked at for the first time. */
  | 'pending'
  | 'active'
  /** It answers, but Kuro can't make sense of it any more. */
  | 'failing'
  /** Kuro can't find its way around by itself. */
  | 'needs-adapter'
  /** Kuro doesn't read from it, whatever it looks like. */
  | 'rejected'
  /** Switched off in the list. */
  | 'disabled'

export interface SourceProblem {
  code: ErrorCode
  message: string
  firstAt: number
  lastAt: number
  count: number
}

export interface AdminSource {
  id: string
  name: string
  url: string
  /** What reads it: `built-in` code, a source `file` from the list, or what Kuro has `found` out by itself. Null if nothing does. */
  adapter: 'built-in' | 'file' | 'found' | null
  state: SourceState
  /** Why it is in that state, if there is something to say. */
  reason: string | null
  permission: string | null
  /** It doesn't answer, so it is left alone until then. */
  isOut: boolean
  outUntil: number | null
  failuresInARow: number
  addedAt: number
  examinedAt: number | null
  /** When Kuro has another look at how it works. */
  examineAt: number | null
  succeededAt: number | null
  titles: { known: number; checked: number; /** The source has more than that. */ cut: boolean; readAt: number | null }
  chapters: { listed: number; /** In titles of which a chapter has been opened. */ validated: number; opened: number }
  /** In the last 24 hours. */
  traffic: { requests: number; failures: number; averageMs: number | null }
  problems: SourceProblem[]
}

export interface RegistryProblem {
  /** Which entry it is, counted from one. */
  entry: number
  url: string | null
  message: string
}

/** What is known about the list of sources itself. */
export interface RegistryStatus {
  url: string
  /** When it was read for the last time, and when it was different from before. */
  checkedAt: number | null
  changedAt: number | null
  error: string | null
  problems: RegistryProblem[]
  /** GitHub tells this server about changes, so that it doesn't have to wait for the next look. */
  hasWebhook: boolean
  minutes: number
}

export interface AdminOverview {
  version: string
  startedAt: number
  registry: RegistryStatus
  sources: AdminSource[]
  titles: { editions: number; checked: number; readable: number; chapters: number }
  people: { accounts: number; guests: number; seenToday: number; openLibraries: number }
  cache: { bytes: number; limitBytes: number }
  memoryBytes: number
}

export interface Person {
  id: string
  name: string
  role: Account['role']
  createdAt: number
  seenAt: number
}

export interface Invite {
  code: string
  note: string
  createdAt: number
  expiresAt: number
  usedBy: string | null
  usedAt: number | null
}

/** A title somebody with a say in it wants to be left out. */
export interface HiddenTitle {
  sourceId: string
  key: string
  title: string
  reason: string
  at: number
}

// ─── Requests ───────────────────────────────────────────────────────────────

export interface WebContract {
  'web.hello': { in: void; out: Hello }

  /** Opens a library for somebody who hasn't said who they are. */
  'account.start': { in: { invite: string | null }; out: Hello }
  /** Gives a guest's library a name and a password, so it can be opened from anywhere. */
  'account.claim': { in: { name: string; password: string }; out: { account: Account; recovery: string } }
  /** `bring` puts what the guest in this browser has into the library of the account. */
  'account.signIn': { in: { name: string; password: string; bring: boolean }; out: { account: Account; message: string | null } }
  'account.recover': { in: { name: string; recovery: string; password: string }; out: { account: Account; recovery: string } }
  'account.rename': { in: { name: string; password: string }; out: Account }
  /** Signs every other device out. */
  'account.changePassword': { in: { password: string; next: string }; out: void }
  /** Makes a new code for when the password is lost. The old one stops working. */
  'account.newRecovery': { in: { password: string }; out: { recovery: string } }
  'account.signOut': { in: void; out: void }
  'account.devices': { in: void; out: SignedInDevice[] }
  /** Null signs out all devices but this one. */
  'account.endDevice': { in: { id: string | null }; out: SignedInDevice[] }
  /** Deletes the account with its library. Guests have no password. */
  'account.delete': { in: { password: string | null }; out: void }
  'account.becomeAdmin': { in: { code: string }; out: Account }

  'catalogue.overview': { in: void; out: CatalogueOverview }
  /** How much of some titles can be read, after having a look at those nobody has looked at yet. */
  'catalogue.availability': { in: { ids: string[] }; out: Record<string, Coverage | null> }
  'catalogue.offers': { in: { id: string }; out: TitleOffers }

  'admin.overview': { in: void; out: AdminOverview }
  /** Reads the list of sources now. */
  'admin.checkRegistry': { in: void; out: RegistryStatus }
  /** Has another look at how a source works, and answers when that is done. */
  'admin.examine': { in: { id: string }; out: AdminSource }
  'admin.people': { in: { text: string; offset: number }; out: { items: Person[]; total: number } }
  'admin.setRole': { in: { id: string; role: Account['role'] }; out: void }
  'admin.deletePerson': { in: { id: string }; out: void }
  'admin.invites': { in: void; out: Invite[] }
  'admin.invite': { in: { note: string; days: number }; out: Invite[] }
  'admin.withdrawInvite': { in: { code: string }; out: Invite[] }
  'admin.hidden': { in: void; out: HiddenTitle[] }
  'admin.hide': { in: { id: string; reason: string }; out: HiddenTitle[] }
  'admin.show': { in: { sourceId: string; key: string }; out: HiddenTitle[] }
}

export type WebChannel = keyof WebContract

/** Everything a page can ask for. */
export type WebApi = Pick<IpcContract, SharedChannel> & WebContract
export type ApiChannel = keyof WebApi
export type ApiInput<C extends ApiChannel> = WebApi[C]['in']
export type ApiOutput<C extends ApiChannel> = WebApi[C]['out']

/** Requests can come with files the browser has sent before, by the names the server gave them. */
export interface ApiRequest {
  input?: unknown
  files?: string[]
}

/** An answer can come with a file, which the browser then fetches by itself. */
export type ApiResult<T> = IpcResult<T> & { download?: { token: string; name: string } }

/** Largest file somebody can send, such as an exported library. */
export const MAX_UPLOAD_MB = 50

export const API_PATH = '/api/call/'
export const FILES_PATH = '/api/files'
export const EVENTS_PATH = '/api/events'
export const IMAGES_PATH = '/img'
