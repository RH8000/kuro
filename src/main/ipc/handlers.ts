/** Connects each request in the contract to the service that answers it. */

import type { IpcChannel, IpcInput, IpcOutput, SessionState, SiteInsets } from '@shared/ipc'
import { AppError, toAppError } from '@shared/errors'
import { assetUrl, LOCAL_SOURCE, splitId } from '@shared/ids'
import { bookmarkTitle } from '@shared/websites'
import type { UpdateState } from '@shared/types'
import type { Kernel } from '../kernel'
import { ImageService } from '../services/images'
import { SettingsService } from '../services/settings'
import { OpdsSource } from '../sources/opds'

export interface FileFilter {
  name: string
  extensions: string[]
}

/** The parts of the app that need Electron, passed in so the handlers themselves don't. */
export interface Shell {
  version: string
  isPortable: boolean
  isDevelopment: boolean
  isOnline(): boolean
  openExternal(url: string): Promise<void>
  openFolder(path: string): Promise<void>
  openLicences(): Promise<void>
  relaunch(): void
  readClipboard(): Promise<string>
  writeClipboard(text: string): Promise<void>
  pickFiles(options: { title: string; filters?: FileFilter[]; folder?: boolean; multiple?: boolean; current?: string }): Promise<string[]>
  saveFile(options: { title: string; name: string; filters: FileFilter[] }): Promise<string | null>
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  copyIcon(path: string): Promise<void>
  setTitleBar(color: string, symbolColor: string): void
  setFullscreen(fullscreen: boolean): void
  setReading(reading: boolean): void
  /** The website of a publisher, on top of the interface. */
  site: {
    /** `keys` are the combinations that belong to Kuro even while someone is using the website. */
    open(address: string, keys: string[]): void
    place(insets: SiteInsets | null): void
    give(keyboard: 'site' | 'kuro'): void
    reload(): void
    close(): void
    clear(): Promise<void>
  }
  /** The interface has written down where it was, so the window may close. */
  sessionSaved(): void
  updates: {
    state(): UpdateState
    check(): Promise<UpdateState>
    install(): void
  }
}

export type Handlers = { [C in IpcChannel]: (input: IpcInput<C>) => IpcOutput<C> | Promise<IpcOutput<C>> }

const PICTURES: FileFilter[] = [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif'] }]
const JSON_FILES: FileFilter[] = [{ name: 'JSON', extensions: ['json'] }]
const today = () => new Date().toISOString().slice(0, 10)

/** Runs a job whose outcome is shown as a message rather than thrown. */
async function outcome(work: () => Promise<string | null>): Promise<{ ok: boolean; message: string | null }> {
  try {
    return { ok: true, message: await work() }
  } catch (error) {
    const failure = toAppError(error)
    return { ok: false, message: failure.code === 'cancelled' ? null : failure.message }
  }
}

export function createHandlers(kernel: Kernel, shell: Shell): Handlers {
  const { db, events, settings, catalogue, images, reader, downloads, local, sources, sourceMaker, trackers, backups } = kernel

  const save = (options: Parameters<Shell['saveFile']>[0], write: (file: string) => Promise<string>) =>
    outcome(async () => {
      const file = await shell.saveFile(options)
      return file ? write(file) : null
    })
  const libraryChanged = (mangaIds: string[]) => events.changed(['library', 'manga'], mangaIds)
  const chaptersChanged = async (mangaIds: string[]) => {
    await db.manga.recount(mangaIds)
    events.changed(['chapters', 'library', 'manga'], mangaIds)
  }

  return {
    // ─── App ──────────────────────────────────────────────────────────────────
    'app.bootstrap': async () => ({
      version: shell.version,
      settings: settings.current,
      themes: settings.themes,
      profile: settings.profile,
      sources: await sources.list(),
      session: (await db.system.read('session')) as SessionState | null,
      isPortable: shell.isPortable,
      isDevelopment: shell.isDevelopment,
      unreadNotifications: await db.system.unreadNotifications(),
      online: shell.isOnline()
    }),
    'app.saveSession': async ({ closing, ...session }) => {
      if (JSON.stringify(session).length > 20_000) throw new AppError('invalid', 'That session is too large to store.')
      await db.system.write('session', session)
      // A background checkpoint can still be in flight when the window starts closing.
      if (closing) shell.sessionSaved()
    },
    'app.openExternal': ({ url }) =>
      outcome(async () => {
        let target: URL
        try {
          target = new URL(url)
        } catch {
          throw new AppError('invalid', 'That is not a valid address.')
        }
        // Only web pages: other schemes could start programs.
        if (target.protocol !== 'https:' && target.protocol !== 'http:') {
          throw new AppError('invalid', 'Kuro only opens web addresses.')
        }
        await shell.openExternal(target.toString())
        return null
      }),
    'app.openFolder': ({ folder }) =>
      shell.openFolder(
        { data: kernel.paths.data, downloads: downloads.directory, library: local.directory, backups: backups.directory }[folder]
      ),
    'app.openLicences': () => shell.openLicences(),
    'app.relaunch': () => shell.relaunch(),
    'app.readClipboard': () => shell.readClipboard(),
    'app.writeClipboard': ({ text }) => shell.writeClipboard(text),
    'app.pickImage': async ({ purpose }) => {
      const [file] = await shell.pickFiles({ title: 'Choose a picture', filters: PICTURES })
      if (!file) return null
      return assetUrl(await images.importAsset(file, purpose))
    },
    'app.pickFolder': async ({ title, current }) =>
      (await shell.pickFiles({ title, folder: true, current: current ?? undefined }))[0] ?? null,
    'app.saveIcon': () =>
      save({ title: 'Save Kuro’s icon', name: 'kuro.png', filters: [{ name: 'PNG picture', extensions: ['png'] }] }, async (file) => {
        await shell.copyIcon(file)
        return 'Icon saved.'
      }),
    'window.setTitleBar': ({ color, symbolColor }) => shell.setTitleBar(color, symbolColor),
    'window.setFullscreen': ({ fullscreen }) => shell.setFullscreen(fullscreen),
    'window.setReading': ({ reading }) => shell.setReading(reading),
    'site.open': ({ url }) => shell.site.open(url, Object.values(settings.current.shortcuts).flat()),
    'site.place': ({ insets }) => shell.site.place(insets),
    'site.keyboard': ({ to }) => shell.site.give(to),
    'site.reload': () => shell.site.reload(),
    'site.close': () => shell.site.close(),
    'site.clear': () => shell.site.clear(),

    // ─── Settings, themes and profile ─────────────────────────────────────────
    'settings.update': (patch) => settings.update(patch),
    'settings.reset': ({ section }) => settings.reset(section),
    'settings.export': () =>
      save({ title: 'Export settings', name: `kuro-settings-${today()}.json`, filters: JSON_FILES }, async (file) => {
        await shell.writeText(file, settings.exportFile())
        return 'Settings exported.'
      }),
    'settings.import': () =>
      outcome(async () => {
        const [file] = await shell.pickFiles({ title: 'Import settings', filters: JSON_FILES })
        if (!file) return null
        await settings.importFile(await shell.readText(file))
        return 'Settings imported.'
      }),
    'themes.save': (theme) => settings.saveTheme(theme),
    'themes.delete': ({ id }) => settings.deleteTheme(id),
    'themes.export': ({ theme }) =>
      save(
        { title: 'Export theme', name: `${theme.name.replace(/[^\w -]/g, '').trim() || 'theme'}.json`, filters: JSON_FILES },
        async (file) => {
          await shell.writeText(file, SettingsService.themeFile(theme))
          return 'Theme exported.'
        }
      ),
    'themes.import': async () => {
      const [file] = await shell.pickFiles({ title: 'Import a theme', filters: JSON_FILES })
      if (!file) return { themes: settings.themes, imported: null, message: null }
      try {
        const imported = await settings.importTheme(await shell.readText(file))
        return { themes: settings.themes, imported, message: null }
      } catch (error) {
        return { themes: settings.themes, imported: null, message: toAppError(error).message }
      }
    },
    'profile.update': async (patch) => {
      const before = settings.profile
      const after = await settings.updateProfile(patch)
      for (const kind of ['avatar', 'banner'] as const) {
        if (before[kind] !== after[kind]) await images.keepOnly(kind, ImageService.assetNameOf(after[kind]))
      }
      return after
    },

    // ─── Home and Discover ────────────────────────────────────────────────────
    'home.library': () => db.manga.home(20),
    'home.featured': ({ refresh }) => kernel.discovery.featured(refresh),
    'shelf.get': ({ id, refresh }) => kernel.discovery.shelf(id, refresh),
    'discover.tags': ({ sourceId }) => catalogue.tags(sourceId),
    'discover.search': (query) => catalogue.search(query),
    'discover.hidden': (query) => catalogue.hidden(query),
    'discover.random': () => catalogue.random(),

    // ─── Library ──────────────────────────────────────────────────────────────
    'library.list': () => db.manga.library(),
    'library.setStatus': async ({ ids, status }) => {
      await db.manga.setStatus(ids, status)
      libraryChanged(ids)
      for (const id of ids) trackers.queue(id)
    },
    'library.setFavourite': async ({ ids, favourite }) => {
      for (const id of ids) await ensureStored(id)
      await db.manga.setFavourite(ids, favourite)
      libraryChanged(ids)
    },
    'library.add': async ({ id, status }) => {
      await ensureStored(id)
      await db.manga.add(id, status)
      libraryChanged([id])
      void images.cover(id, 'medium').catch(() => undefined)
      trackers.queue(id)
    },
    'library.remove': async ({ ids, deleteDownloads }) => {
      if (deleteDownloads) await downloads.remove(await db.downloads.ofManga(ids))
      const online = ids.filter((id) => splitId(id).sourceId !== LOCAL_SOURCE)
      await db.manga.remove(online)
      await images.forgetCovers(online)
      await local.forget(ids, deleteDownloads)
      events.changed(['library', 'manga', 'collections', 'history', 'bookmarks'], ids)
    },
    'library.setTags': async ({ ids, add, remove }) => {
      await db.manga.updateCustomTags(ids, add, remove)
      libraryChanged(ids)
    },
    'library.checkUpdates': ({ ids }) => kernel.updates.check(ids),

    // ─── One series ───────────────────────────────────────────────────────────
    'manga.get': ({ id }) => catalogue.open(id),
    'manga.refresh': ({ id }) => catalogue.refresh(id),
    'manga.chapters': ({ id }) => catalogue.chapters(id),
    'manga.related': ({ id }) => catalogue.related(id),
    'manga.setRating': async ({ id, rating }) => {
      await db.manga.setRating(id, rating)
      events.changed(['library', 'manga', 'stats'], [id])
      trackers.queue(id)
    },
    'manga.setNotes': async ({ id, notes }) => {
      await db.manga.setNotes(id, notes)
      libraryChanged([id])
    },
    'manga.setLanguages': ({ id, languages }) => catalogue.setLanguages(id, languages),
    'manga.setNotify': async ({ id, notify }) => {
      await db.manga.setNotify(id, notify)
      events.changed(['manga'], [id])
    },
    'manga.setReader': async ({ id, settings: overrides }) => {
      await db.manga.setReader(id, overrides)
      events.changed(['manga'], [id])
    },
    'manga.edit': async ({ id, edit }) => {
      await db.manga.setEdits(id, edit)
      events.changed(['library', 'manga', 'history', 'stats'], [id])
    },
    'manga.pickCover': async ({ id }) => {
      const [file] = await shell.pickFiles({ title: 'Choose a cover', filters: PICTURES })
      if (!file) return false
      const previous = await db.manga.setCustomCover(id, await images.importAsset(file, 'cover'))
      await images.deleteAsset(previous)
      events.changed(['library', 'manga', 'collections', 'history'], [id])
      return true
    },
    'manga.resetCover': async ({ id }) => {
      if (splitId(id).sourceId === LOCAL_SOURCE) throw new AppError('invalid', 'Local series keep the cover you choose.')
      await images.deleteAsset(await db.manga.setCustomCover(id, null))
      events.changed(['library', 'manga', 'collections', 'history'], [id])
    },
    'manga.setCurrentChapter': async ({ id, number }) => {
      const changed = await db.chapters.setReadBelow(id, number)
      await chaptersChanged([id])
      trackers.queue(id)
      return changed
    },

    // ─── Chapters ─────────────────────────────────────────────────────────────
    'chapters.setRead': async ({ ids, read }) => {
      const mangaIds = await db.chapters.setRead(ids, read)
      await chaptersChanged(mangaIds)
      if (read) for (const id of mangaIds) trackers.queue(id)
    },
    'chapters.setReadUpTo': async ({ mangaId, chapterId }) => {
      const details = await db.manga.details(mangaId)
      const changed = await db.chapters.setReadUpTo(mangaId, chapterId, details?.volumeOrder ?? false)
      await chaptersChanged([mangaId])
      trackers.queue(mangaId)
      return changed
    },
    'chapters.setBookmarked': async ({ ids, bookmarked }) => {
      events.changed(['chapters', 'bookmarks'], await db.chapters.setBookmarked(ids, bookmarked))
    },

    // ─── Collections ──────────────────────────────────────────────────────────
    'collections.list': () => db.collections.list(),
    'collections.create': async ({ name, description, color }) => {
      const created = await db.collections.create(name, description, color)
      events.changed(['collections'])
      return created
    },
    'collections.update': async ({ id, name, description, color }) => {
      await db.collections.update(id, name, description, color)
      events.changed(['collections'])
    },
    'collections.delete': async ({ id }) => {
      await db.collections.delete(id)
      events.changed(['collections', 'library', 'manga'])
    },
    'collections.reorder': async ({ ids }) => {
      await db.collections.reorder(ids)
      events.changed(['collections'])
    },
    'collections.setMembers': async ({ id, add, remove }) => {
      for (const mangaId of add) await ensureStored(mangaId)
      await db.collections.setMembers(id, add, remove)
      events.changed(['collections', 'library', 'manga'], [...add, ...remove])
    },

    // ─── Reader ───────────────────────────────────────────────────────────────
    'reader.open': ({ chapterId, ahead }) => reader.open(chapterId, ahead),
    'reader.progress': (update) => reader.progress(update),
    'reader.tick': (tick) => reader.tick(tick),
    'reader.retryPages': ({ chapterId, pages }) => reader.retryPages(chapterId, pages),
    'reader.close': ({ chapterId }) => reader.close(chapterId),

    // ─── Bookmarks and history ────────────────────────────────────────────────
    'bookmarks.list': ({ mangaId }) => db.activity.bookmarks(mangaId),
    'bookmarks.toggle': async ({ chapterId, page }) => {
      const pages = await db.activity.toggleBookmark(chapterId, page)
      events.changed(['bookmarks', 'chapters'], await db.chapters.mangaIdsOf([chapterId]))
      return pages
    },
    'bookmarks.setNote': async ({ id, note }) => {
      await db.activity.setBookmarkNote(id, note)
      events.changed(['bookmarks'])
    },
    'bookmarks.remove': async ({ ids }) => {
      await db.activity.removeBookmarks(ids)
      events.changed(['bookmarks', 'chapters'])
    },
    'history.list': ({ offset, limit, text }) => db.activity.history(offset, limit, text),
    'history.remove': async ({ chapterIds }) => {
      await db.activity.removeHistory(chapterIds)
      events.changed(['history'])
    },
    'history.clear': async () => {
      await db.activity.clearHistory()
      events.changed(['history', 'library', 'manga'])
    },

    // ─── Downloads ────────────────────────────────────────────────────────────
    'downloads.overview': () => downloads.overview(),
    'downloads.add': ({ chapterIds }) => downloads.add(chapterIds),
    'downloads.pause': ({ chapterIds }) => downloads.pause(chapterIds),
    'downloads.resume': ({ chapterIds }) => downloads.resume(chapterIds),
    'downloads.cancel': ({ chapterIds }) => downloads.remove(chapterIds),
    'downloads.retry': ({ chapterIds }) => downloads.retry(chapterIds),
    'downloads.delete': async ({ chapterIds }) => {
      await downloads.remove(chapterIds)
      reader.dropHandles()
    },
    'downloads.deleteRead': async () => {
      const count = await downloads.removeRead()
      reader.dropHandles()
      return count
    },

    // ─── Importing ────────────────────────────────────────────────────────────
    'import.resolve': ({ text }) => kernel.importing.resolve(text),
    'import.chapterNumbers': ({ id, language }) => kernel.importing.chapterNumbers(id, language),
    'import.commit': async ({ items }) => {
      const outcomes = await kernel.importing.commit(items)
      for (const { mangaId } of outcomes) if (mangaId) trackers.queue(mangaId)
      return outcomes
    },
    'webmarks.list': () => db.system.webmarks(),
    'webmarks.save': async ({ url, title, note }) => {
      const address = URL.parse(url)
      if (!address || !['http:', 'https:'].includes(address.protocol) || address.username || address.password) {
        throw new AppError('invalid', 'Choose a web address without embedded credentials.')
      }
      await db.system.saveWebmark(url, title.trim() || bookmarkTitle(url), note)
      return db.system.webmarks()
    },
    'webmarks.remove': async ({ id }) => {
      await db.system.removeWebmark(id)
      return db.system.webmarks()
    },

    'local.pick': ({ kind }) =>
      shell.pickFiles(
        kind === 'folder'
          ? { title: 'Choose a folder of comics', folder: true, multiple: true }
          : {
              title: 'Choose comics to import',
              multiple: true,
              filters: [
                { name: 'Comics', extensions: ['cbz', 'cbr', 'zip', 'rar', 'pdf', 'jpg', 'jpeg', 'png', 'webp', 'avif'] }
              ]
            }
      ),
    'local.scan': ({ paths }) => local.scan(paths),
    'local.commit': ({ items }) => local.commit(items),
    'local.folders': () => local.folders(),
    'local.addFolder': ({ path }) => local.addFolder(path),
    'local.removeFolder': ({ id }) => local.removeFolder(id),
    'local.toggleFolder': ({ id, enabled }) => local.toggleFolder(id, enabled),
    'local.rescan': () => local.rescan(),

    // ─── Sources ──────────────────────────────────────────────────────────────
    'sources.list': () => sources.list(),
    'sources.update': ({ id, ...patch }) => sources.update(id, patch),
    'sources.reorder': ({ ids }) => sources.reorder(ids),
    'sources.test': ({ id }) => sources.test(id),
    'sources.saveOpds': (input) => sources.saveOpds(input),
    'sources.remove': ({ id }) => sources.remove(id),
    'sources.look': ({ text }) => sourceMaker.look(text),
    'sources.pickFile': async () => {
      const [file] = await shell.pickFiles({ title: 'Choose a source file', filters: JSON_FILES })
      return file ? sourceMaker.read(await shell.readText(file)) : null
    },
    'sources.review': ({ id }) => sourceMaker.review(id),
    'sources.choose': ({ token, kind, index }) => sourceMaker.choose(token, kind, index),
    'sources.stopLooking': ({ keep }) => (keep ? sourceMaker.stop() : sourceMaker.cancel()),
    'sources.add': ({ token, name }) => sourceMaker.add(token, name),
    'sources.export': ({ id }) => {
      const { name, content } = sourceMaker.export(id)
      return save({ title: 'Export source', name, filters: JSON_FILES }, async (file) => {
        await shell.writeText(file, content)
        return 'Source exported.'
      })
    },
    'opds.browse': async ({ sourceId, url, search }) => {
      const feed = await sources.opds(sourceId).browse(url, search)
      const mangaId = `${sourceId}:${OpdsSource.key(feed.url, null)}`
      return { ...feed, mangaId: (await db.manga.card(mangaId))?.inLibrary ? mangaId : null }
    },
    'opds.open': async ({ sourceId, feedUrl, entryId }) => {
      const { id } = await catalogue.fetch(sourceId, OpdsSource.key(feedUrl, entryId))
      return { mangaId: id }
    },

    // ─── Statistics and notifications ─────────────────────────────────────────
    'stats.report': ({ year }) => db.activity.report(year, settings.profile.goals),
    'notifications.list': () => db.system.notifications(),
    'notifications.markRead': async ({ ids }) => {
      await db.system.markNotificationsRead(ids)
      events.changed(['notifications'])
    },
    'notifications.clear': async () => {
      await db.system.clearNotifications()
      events.changed(['notifications'])
    },

    // ─── Integrations ─────────────────────────────────────────────────────────
    'integrations.status': async () => ({
      trackers: await trackers.status(),
      discord: kernel.discord.status(),
      secureStorage: await kernel.credentials.available()
    }),
    'integrations.connect': ({ tracker, clientSecret }) =>
      outcome(async () => {
        await trackers.connect(tracker, clientSecret)
        return 'Connected.'
      }),
    'integrations.cancel': () => trackers.cancelConnect(),
    'integrations.disconnect': ({ tracker }) => trackers.disconnect(tracker),
    'integrations.importList': ({ tracker }) => trackers.importList(tracker),
    'integrations.syncAll': ({ tracker }) => trackers.syncAll(tracker),
    'integrations.testDiscord': () => kernel.discord.test(),

    // ─── Storage, backups and exports ─────────────────────────────────────────
    'storage.report': () => kernel.storage.report(),
    'storage.clearCache': () => kernel.storage.clearCache(),
    'backup.list': () => backups.list(),
    'backup.create': ({ chooseLocation }) =>
      outcome(async () => {
        let target: string | undefined
        if (chooseLocation) {
          const file = await shell.saveFile({
            title: 'Save a backup',
            name: `kuro-backup-${today()}.kurobackup`,
            filters: [{ name: 'Kuro backup', extensions: ['kurobackup'] }]
          })
          if (!file) return null
          target = file
        }
        await backups.create('', target)
        return 'Backup created.'
      }),
    'backup.restore': async ({ file }) => {
      const result = await outcome(async () => {
        const [chosen] = file
          ? [file]
          : await shell.pickFiles({ title: 'Restore a backup', filters: [{ name: 'Kuro backup', extensions: ['kurobackup'] }] })
        if (!chosen) return null
        await backups.stageRestore(chosen)
        return 'Backup checked. Kuro is restarting to finish restoring it.'
      })
      if (result.ok && result.message) setTimeout(() => shell.relaunch(), 900)
      return result
    },
    'backup.delete': ({ file }) => backups.delete(file),
    'export.library': () =>
      save({ title: 'Export library', name: `kuro-library-${today()}.json`, filters: JSON_FILES }, (file) => backups.exportLibrary(file)),
    'import.library': () =>
      outcome(async () => {
        const [file] = await shell.pickFiles({ title: 'Import a library', filters: JSON_FILES })
        return file ? backups.importLibrary(file) : null
      }),
    'export.history': () =>
      save(
        {
          title: 'Export history',
          name: `kuro-history-${today()}.csv`,
          filters: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }, ...JSON_FILES]
        },
        (file) => backups.exportHistory(file)
      ),
    'export.collections': ({ id }) =>
      save({ title: 'Export collections', name: `kuro-collections-${today()}.json`, filters: JSON_FILES }, (file) =>
        backups.exportCollections(file, id)
      ),

    // ─── App updates ──────────────────────────────────────────────────────────
    'updates.state': () => shell.updates.state(),
    'updates.check': () => shell.updates.check(),
    'updates.install': () => shell.updates.install()
  }

  /** Series found through search are only known to the source until something happens to them. */
  async function ensureStored(id: string): Promise<void> {
    if (await db.manga.row(id)) return
    await catalogue.open(id)
  }
}
