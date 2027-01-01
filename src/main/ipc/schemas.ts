/** What each request from the interface is allowed to look like. Anything else is refused. */

import { z } from 'zod'
import type { IpcChannel, IpcInput } from '@shared/ipc'
import { PUBLISHERS, type PublisherId } from '@shared/publishers'
import { SETTINGS_SECTIONS } from '@shared/settings'
import { readerOverridesSchema } from '@shared/settings-schema'
import { metadataEditSchema } from '../services/portable-schema'
import { profileSchema, themeSchema } from '../services/settings'

const none = z.undefined().or(z.null()).transform(() => undefined)
const id = z.string().min(1).max(2000)
const ids = z.array(id).max(20_000)
const text = (max: number) => z.string().max(max)
const language = z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i)
const languages = z.array(language).max(80)
const status = z.enum(['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'])
const shelf = z.enum(['official', 'trending', 'popularWeek', 'latest', 'newReleases', 'completed', 'recommended', 'becauseYouRead'])
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
/** Title bar colours may be see-through, so the page can show behind the window buttons. */
const barColor = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
const path = z.string().min(1).max(4000)
const tracker = z.enum(['anilist', 'myanimelist'])
const rowId = z.number().int().positive()
const page = z.number().int().min(0).max(100_000)
const inset = z.number().min(0).max(20_000)
const publisher = z.enum(PUBLISHERS.map(({ id }) => id) as [PublisherId, ...PublisherId[]])
const query = z.object({
  sourceId: id.optional(),
  text: text(300).optional(),
  includedTags: z.array(text(100)).max(40),
  excludedTags: z.array(text(100)).max(40),
  tagMode: z.enum(['AND', 'OR']),
  status: z.array(z.enum(['ongoing', 'completed', 'hiatus', 'cancelled', 'unknown'])).max(5),
  demographics: z.array(z.enum(['shounen', 'shoujo', 'seinen', 'josei'])).max(4),
  year: z.number().int().min(1900).max(2100).nullable(),
  originalLanguages: languages,
  onlyReadable: z.boolean(),
  publisher: publisher.nullish(),
  sort: z.enum(['relevance', 'popular', 'rating', 'latest', 'newest', 'title', 'year']),
  offset: z.number().int().min(0).max(9900),
  limit: z.number().int().min(1).max(100)
})
const collection = { name: z.string().trim().min(1).max(80), description: text(500), color }

export const schemas: { [C in IpcChannel]: z.ZodType<IpcInput<C>> } = {
  'app.bootstrap': none,
  'app.saveSession': z.object({ route: z.unknown(), closing: z.boolean().optional() }) as z.ZodType<{ route: unknown; closing?: boolean }>,
  'app.openExternal': z.object({ url: text(4000) }),
  'app.openFolder': z.object({ folder: z.enum(['data', 'downloads', 'library', 'backups']) }),
  'app.openLicences': none,
  'app.relaunch': none,
  'app.readClipboard': none,
  'app.writeClipboard': z.object({ text: text(20_000) }),
  'app.pickImage': z.object({ purpose: z.enum(['avatar', 'banner', 'artwork']) }),
  'app.pickFolder': z.object({ title: text(120), current: text(4000).nullable() }),
  'app.saveIcon': none,
  'window.setTitleBar': z.object({ color: barColor, symbolColor: barColor }),
  'window.setFullscreen': z.object({ fullscreen: z.boolean() }),
  'window.setReading': z.object({ reading: z.boolean() }),

  'site.open': z.object({ url: text(4000) }),
  'site.place': z.object({ insets: z.object({ top: inset, right: inset, bottom: inset, left: inset }).nullable() }),
  'site.keyboard': z.object({ to: z.enum(['site', 'kuro']) }),
  'site.reload': none,
  'site.close': none,
  'site.clear': none,

  // Settings are repaired rather than refused, so the shape is only checked loosely here.
  'settings.update': z.partialRecord(z.enum(SETTINGS_SECTIONS), z.record(z.string(), z.unknown())) as unknown as z.ZodType<
    IpcInput<'settings.update'>
  >,
  'settings.reset': z.object({ section: z.enum(SETTINGS_SECTIONS).nullable() }),
  'settings.export': none,
  'settings.import': none,
  'themes.save': themeSchema,
  'themes.delete': z.object({ id: text(80) }),
  'themes.export': z.object({ theme: themeSchema }),
  'themes.import': none,
  // A profile can have no name yet, but nobody can take theirs away again.
  'profile.update': profileSchema.omit({ createdAt: true }).extend({ username: profileSchema.shape.username.min(1) }).partial(),

  'home.library': none,
  'home.featured': z.object({ refresh: z.boolean() }),
  'shelf.get': z.object({ id: shelf, refresh: z.boolean() }),

  'discover.tags': z.object({ sourceId: id.nullable() }),
  'discover.search': query,
  'discover.hidden': query,
  'discover.random': none,

  'library.list': none,
  'library.setStatus': z.object({ ids, status: status.nullable() }),
  'library.setFavourite': z.object({ ids, favourite: z.boolean() }),
  'library.add': z.object({ id, status: status.nullable() }),
  'library.remove': z.object({ ids, deleteDownloads: z.boolean() }),
  'library.setTags': z.object({ ids, add: z.array(z.string().trim().min(1).max(40)).max(50), remove: z.array(text(40)).max(50) }),
  'library.checkUpdates': z.object({ ids: ids.nullable() }),

  'manga.get': z.object({ id }),
  'manga.refresh': z.object({ id }),
  'manga.chapters': z.object({ id }),
  'manga.related': z.object({ id }),
  'manga.setRating': z.object({ id, rating: z.number().min(0.5).max(10).nullable() }),
  'manga.setNotes': z.object({ id, notes: text(50_000) }),
  'manga.setLanguages': z.object({ id, languages }),
  'manga.setNotify': z.object({ id, notify: z.boolean() }),
  'manga.setReader': z.object({ id, settings: readerOverridesSchema.nullable() }),
  'manga.edit': z.object({ id, edit: metadataEditSchema.nullable() }),
  'manga.pickCover': z.object({ id }),
  'manga.resetCover': z.object({ id }),
  'manga.setCurrentChapter': z.object({ id, number: text(40) }),

  'chapters.setRead': z.object({ ids, read: z.boolean() }),
  'chapters.setReadUpTo': z.object({ mangaId: id, chapterId: id }),
  'chapters.setBookmarked': z.object({ ids, bookmarked: z.boolean() }),

  'collections.list': none,
  'collections.create': z.object(collection),
  'collections.update': z.object({ id: rowId, ...collection }),
  'collections.delete': z.object({ id: rowId }),
  'collections.reorder': z.object({ ids: z.array(rowId).max(5000) }),
  'collections.setMembers': z.object({ id: rowId, add: ids, remove: ids }),

  'reader.open': z.object({ chapterId: id, ahead: z.boolean().optional() }),
  'reader.progress': z.object({
    chapterId: id,
    page,
    offset: z.number().min(0).max(1),
    pageCount: page,
    finished: z.boolean()
  }),
  'reader.tick': z.object({
    sessionId: text(80),
    chapterId: id,
    activeMs: z.number().int().min(0).max(600_000),
    pages: page,
    finishedChapter: z.boolean()
  }),
  'reader.retryPages': z.object({ chapterId: id, pages: z.array(page).min(1).max(5000) }),
  'reader.close': z.object({ chapterId: id.nullable() }),

  'bookmarks.list': z.object({ mangaId: id.nullable() }),
  'bookmarks.toggle': z.object({ chapterId: id, page }),
  'bookmarks.setNote': z.object({ id: rowId, note: text(2000) }),
  'bookmarks.remove': z.object({ ids: z.array(rowId).max(20_000) }),

  'history.list': z.object({ offset: page, limit: z.number().int().min(1).max(200), text: text(200) }),
  'history.remove': z.object({ chapterIds: ids }),
  'history.clear': none,

  'downloads.overview': none,
  'downloads.add': z.object({ chapterIds: ids }),
  'downloads.pause': z.object({ chapterIds: ids.nullable() }),
  'downloads.resume': z.object({ chapterIds: ids.nullable() }),
  'downloads.cancel': z.object({ chapterIds: ids }),
  'downloads.retry': z.object({ chapterIds: ids.nullable() }),
  'downloads.delete': z.object({ chapterIds: ids }),
  'downloads.deleteRead': none,

  'import.resolve': z.object({ text: text(100_000) }),
  'import.chapterNumbers': z.object({ id, language }),
  'import.commit': z.object({
    items: z
      .array(
        z.object({
          id,
          status: status.nullable(),
          collectionIds: z.array(rowId).max(200),
          favourite: z.boolean(),
          languages,
          currentChapter: text(40).nullable(),
          edits: metadataEditSchema.nullable()
        })
      )
      .max(200)
  }),
  'webmarks.list': none,
  'webmarks.save': z.object({ url: text(4000), title: text(300), note: text(2000) }),
  'webmarks.remove': z.object({ id: rowId }),

  'local.pick': z.object({ kind: z.enum(['files', 'folder']) }),
  'local.scan': z.object({ paths: z.array(path).max(20_000) }),
  'local.commit': z.object({
    items: z
      .array(
        z.object({
          token: text(80),
          title: text(300),
          status: status.nullable(),
          collectionIds: z.array(rowId).max(200),
          mergeInto: id.nullable(),
          copyFiles: z.boolean()
        })
      )
      .max(20_000)
  }),
  'local.folders': none,
  'local.addFolder': z.object({ path }),
  'local.removeFolder': z.object({ id: rowId }),
  'local.toggleFolder': z.object({ id: rowId, enabled: z.boolean() }),
  'local.rescan': none,

  'sources.list': none,
  'sources.update': z.object({
    id,
    enabled: z.boolean().optional(),
    preferred: z.boolean().optional(),
    languages: languages.optional(),
    name: text(80).optional()
  }),
  'sources.reorder': z.object({ ids: z.array(id).max(200) }),
  'sources.test': z.object({ id }),
  'sources.saveOpds': z.object({
    id: id.nullable(),
    name: text(80),
    url: z.string().min(1).max(2000),
    username: text(200),
    password: text(500).nullable(),
    key: text(500).nullable()
  }),
  'sources.remove': z.object({ id }),
  // Longer than a source file may be, so that Kuro can say that this is what's wrong with it.
  'sources.look': z.object({ text: z.string().min(1).max(300_000) }),
  'sources.pickFile': none,
  'sources.review': z.object({ id }),
  'sources.choose': z.object({ token: text(80), kind: z.enum(['chapters', 'pictures']), index: z.number().int().min(0).max(50) }),
  'sources.stopLooking': z.object({ keep: z.boolean() }),
  'sources.add': z.object({ token: text(80), name: text(80) }),
  'sources.export': z.object({ id }),
  'opds.browse': z.object({ sourceId: id, url: text(4000).nullable(), search: text(200).nullable() }),
  'opds.open': z.object({ sourceId: id, feedUrl: text(4000), entryId: text(2000).nullable() }),

  'stats.report': z.object({ year: z.number().int().min(1970).max(3000).nullable() }),

  'notifications.list': none,
  'notifications.markRead': z.object({ ids: z.array(rowId).max(1000).nullable() }),
  'notifications.clear': none,

  'integrations.status': none,
  'integrations.connect': z.object({ tracker, clientSecret: text(200).nullable() }),
  'integrations.cancel': none,
  'integrations.disconnect': z.object({ tracker }),
  'integrations.importList': z.object({ tracker }),
  'integrations.syncAll': z.object({ tracker }),
  'integrations.testDiscord': none,

  'storage.report': none,
  'storage.clearCache': none,
  'backup.list': none,
  'backup.create': z.object({ chooseLocation: z.boolean() }),
  'backup.restore': z.object({ file: path.nullable() }),
  'backup.delete': z.object({ file: path }),
  'export.library': none,
  'import.library': none,
  'export.history': none,
  'export.collections': z.object({ id: rowId.nullable() }),

  'updates.state': none,
  'updates.check': none,
  'updates.install': none
}
