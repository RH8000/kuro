/** Things that can be done to a series, shared by cards, menus, shortcuts and the details page. */

import { canOpen, chapterName } from '@shared/chapters'
import { STATUS_LABELS } from '@shared/library-query'
import { plural } from '@shared/format'
import { publisherOf } from '@shared/publishers'
import type { Chapter, LibraryItem, LibraryStatus, MangaCard, MangaDetails, SourceInfo } from '@shared/types'
import { call } from './api'
import { confirm } from './dialogs'
import { skippedChapters } from './labels'
import { navigation } from './navigation'
import { isWeb } from './platform'
import { queryClient } from './query'
import { currentSettings, updateSettings } from './settings'
import { attempt, toast } from './toast'

type Known = Pick<MangaCard, 'id' | 'title'>

export async function addToLibrary(manga: Known, status: LibraryStatus | null = currentSettings().library.addStatus): Promise<boolean> {
  const done = await attempt(call('library.add', { id: manga.id, status }).then(() => true))
  if (done) toast.success(status ? `Added to ${STATUS_LABELS[status]}` : 'Added to your library', { body: manga.title })
  return done ?? false
}

export async function setStatus(ids: string[], status: LibraryStatus | null): Promise<void> {
  await attempt(call('library.setStatus', { ids, status }))
}

export async function toggleFavourite(manga: Pick<MangaCard, 'id' | 'title' | 'favourite'>): Promise<boolean> {
  const favourite = !manga.favourite
  // The heart answers immediately; the library list follows when the change has been saved.
  queryClient.setQueryData<LibraryItem[]>(['library'], (items) =>
    items?.map((item) => (item.id === manga.id ? { ...item, favourite } : item))
  )
  const done = await attempt(call('library.setFavourite', { ids: [manga.id], favourite }).then(() => true))
  if (!done) void queryClient.invalidateQueries({ queryKey: ['library'] })
  return done ?? false
}

export async function rateManga(manga: MangaDetails, rating: number | null): Promise<void> {
  queryClient.setQueryData<MangaDetails>(['manga', manga.id], { ...manga, personalRating: rating })
  const saved = await attempt(call('manga.setRating', { id: manga.id, rating }).then(() => true))
  if (!saved) void queryClient.invalidateQueries({ queryKey: ['manga', manga.id] })
}

export async function removeFromLibrary(items: Known[]): Promise<boolean> {
  const one = items.length === 1 ? items[0] : null
  const library = queryClient.getQueryData<LibraryItem[]>(['library']) ?? []
  const ids = new Set(items.map((item) => item.id))
  const downloads = library.filter((item) => ids.has(item.id)).reduce((sum, item) => sum + item.downloadedCount, 0)
  const answer = await confirm({
    title: one ? 'Remove from library?' : `Remove ${plural(items.length, 'series', 'series')}?`,
    body: one
      ? `“${one.title}” leaves your library, along with its collections and tags. Reading statistics stay.`
      : 'They leave your library, along with their collections and tags. Reading statistics stay.',
    confirmLabel: 'Remove',
    danger: true,
    option: downloads ? { label: `Also delete ${plural(downloads, 'downloaded chapter')}`, initial: true } : undefined
  })
  if (!answer) return false
  const done = await attempt(call('library.remove', { ids: [...ids], deleteDownloads: answer.option }).then(() => true))
  if (done) toast.info(one ? 'Removed from your library' : `${plural(items.length, 'series', 'series')} removed`)
  return done ?? false
}

type Continuing = Pick<MangaCard, 'id' | 'continueChapterId' | 'continueLabel' | 'continueGap'>

/** Opens the chapter that comes next, looking it up first when the card doesn't know it. */
export async function startReading(card: Continuing): Promise<void> {
  const { id } = card
  const look = () => attempt(call('manga.get', { id }))
  let series: Continuing | undefined = card.continueChapterId ? card : await look()
  let chapterId = series?.continueChapterId
  if (!chapterId) {
    // Online series only learn their chapters when the list is asked for.
    const chapters = await attempt(call('manga.chapters', { id }))
    if (!chapters) return
    series = await look()
    chapterId = series?.continueChapterId ?? chapters.find(canOpen)?.id
    if (!chapterId) {
      // Its own page says why.
      toast.info(chapters.length ? 'None of these chapters can be read in Kuro at the moment' : 'There is nothing to read here yet')
      return navigation.openManga(id)
    }
  }
  // Someone who reads One Piece from the start must not land a thousand chapters later by accident.
  if (series?.continueGap && !(await confirm({ title: `Go on with ${series.continueLabel}?`, body: skippedChapters(series.continueGap), confirmLabel: 'Open it' }))) return
  navigation.read(chapterId)
}

/** The chapter that was last opened in a tab of its own. */
let elsewhere: string | null = null

/** Opens a chapter on the website of its publisher. Only works in answer to a click or key, or the browser blocks it. */
export function openElsewhere({ id, externalUrl }: Pick<Chapter, 'id' | 'externalUrl'>): void {
  elsewhere = id
  void openWebsite(externalUrl)
}

export const wasOpenedElsewhere = (id: string): boolean => elsewhere === id

/**
 * Opens a chapter in the reader. On the website, a publisher's page can't be shown inside another one, so it
 * gets a tab of its own, and the reader says where somebody is for when they come back.
 */
export function openChapter({ id, access, externalUrl }: Pick<Chapter, 'id' | 'access' | 'externalUrl'>): void {
  if (isWeb && access === 'site') openElsewhere({ id, externalUrl })
  navigation.read(id)
}

/** Says why a chapter doesn't open, where a click on it can't do anything else. */
export function sayUnavailable(chapter: Pick<Chapter, 'number' | 'volume' | 'title'>): void {
  toast.info(`${chapterName(chapter)} can’t be read at the moment`, { body: 'It is listed, but no source Kuro may use has its pages. Kuro looks again from time to time.' })
}

/** Where the comics of a source are: a list of them, or the one it is about. */
export function openSource({ id, onlySeries }: Pick<SourceInfo, 'id' | 'onlySeries'>): void {
  if (onlySeries) navigation.openManga(onlySeries)
  else navigation.go({ page: 'source', sourceId: id, text: '' })
}

/** Asks for a folder and keeps it in sync from then on. Resolves to whether there is a new one. */
export async function watchFolder(onScan?: (scanning: boolean) => void): Promise<boolean> {
  const path = await attempt(call('app.pickFolder', { title: 'Choose a folder to keep in sync', current: null }))
  if (!path) return false
  onScan?.(true)
  const list = await attempt(call('local.addFolder', { path }))
  onScan?.(false)
  if (!list) return false
  queryClient.setQueryData(['folders'], list)
  toast.success('Folder added', { body: 'New files in it appear in your library by themselves.' })
  return true
}

/** Changes the content filter from where it is in the way. */
export async function showTeenTitles(): Promise<void> {
  await updateSettings({ sources: { contentFilter: 'teen' } })
  if (currentSettings().sources.contentFilter !== 'teen') return
  toast.success('Titles rated Teen are shown now', {
    body: 'The filter is in Settings → Sources.',
    action: { label: 'Undo', run: () => void updateSettings({ sources: { contentFilter: 'safe' } }) }
  })
}

/** Opens a publisher's website inside the app, and any other in the browser. */
export function visitWebsite(url: string): void {
  if (!isWeb && publisherOf(url)) navigation.go({ page: 'site', url })
  else void openWebsite(url)
}

/** Opens an address in the browser. */
export async function openWebsite(url: string | null): Promise<void> {
  if (!url) return
  const result = await attempt(call('app.openExternal', { url }))
  if (result && !result.ok && result.message) toast.error(new Error(result.message))
}

export async function copyText(text: string, what = 'Link'): Promise<void> {
  const done = await attempt(call('app.writeClipboard', { text }).then(() => true))
  if (done) toast.success(`${what} copied`)
}

export async function checkForUpdates(ids: string[] | null): Promise<void> {
  const result = await attempt(call('library.checkUpdates', { ids }))
  if (!result) return
  if (result.checked === 0) toast.info('Nothing to check', { body: 'Only series from online sources can have new chapters.' })
  else if (result.chapters + result.grown === 0) toast.info('Everything is up to date', { body: `${plural(result.checked, 'series', 'series')} checked.` })
  else {
    const grown = `New pages in ${plural(result.grown, 'chapter')}`
    toast.success(result.chapters ? plural(result.chapters, 'new chapter') : grown, {
      body: [`${plural(result.checked, 'series', 'series')} checked.`, result.chapters > 0 && result.grown > 0 && `${grown} too.`].filter(Boolean).join(' ')
    })
  }
}

export async function download(chapterIds: string[]): Promise<void> {
  if (chapterIds.length === 0) return
  const result = await attempt(call('downloads.add', { chapterIds }))
  if (!result) return
  const action = { label: 'View downloads', run: () => navigation.go({ page: 'downloads' }) }
  if (result.added) toast.success(`${plural(result.added, 'chapter')} added to downloads`, { body: result.message ?? undefined, action })
  else toast.info('Nothing to download', { body: result.message ?? 'These chapters are already saved.' })
}
