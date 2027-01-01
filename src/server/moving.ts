/**
 * Brings a library over from the app, or from another website like this one. The same title has another name
 * here, and so has each of its chapters, so every series is looked up in the catalogue, and what somebody
 * has read is found again by number, language and translator.
 */

import { log } from '@main/core/log'
import type { ExportedChapter, ExportedManga, LibraryExport } from '@main/db/repos/portable'
import type { Kernel } from '@main/kernel'
import { Semaphore } from '@main/net/limiter'
import { groupKey } from '@shared/chapters'
import { AppError, toAppError } from '@shared/errors'
import { plural } from '@shared/format'
import { KURO_SOURCE, LOCAL_SOURCE, splitId } from '@shared/ids'
import type { Chapter } from '@shared/types'
import { placeRef } from './catalogue/refs'

/** Far more than anybody reads. Each series costs its source a few requests. */
const MOST = 5000
/** How many series are looked up at once, for everybody together. People who read come first. */
const slots = new Semaphore(3)

export interface Moved {
  /** How many series came over. */
  series: number
  /** Titles of series that aren't in the catalogue. */
  unknown: string[]
  /** Titles the content filter keeps out. */
  filtered: string[]
  /** Titles whose source didn't answer, so they can be tried again. */
  failed: string[]
  /** Series made of somebody's own files. */
  local: number
  /** How many chapters somebody has read that nobody lists here. */
  lostChapters: number
}

type Entry = Pick<Chapter, 'id' | 'number' | 'volume' | 'title' | 'language' | 'groups' | 'pageCount' | 'uploadedAt'>

const sameGroups = (a: readonly string[], b: readonly string[]): boolean => {
  const names = (groups: readonly string[]) => groups.map((group) => group.trim().toLowerCase()).toSorted().join('\n')
  return names(a) === names(b)
}

/**
 * Finds a chapter of another library in the list here. Pages are only counted alike in the same translation,
 * so without that, only the chapter itself can be told and not the place in it.
 */
export function findChapter(wanted: Entry, listed: readonly Entry[], volumeOrder: boolean): { chapter: Entry; samePages: boolean } | null {
  const exact = listed.find(({ id }) => id === wanted.id)
  if (exact) return { chapter: exact, samePages: true }
  const inLanguage = listed.filter(({ language }) => language === wanted.language)
  const versions =
    wanted.number !== null
      ? inLanguage.filter((chapter) => chapter.number !== null && groupKey(chapter, volumeOrder) === groupKey(wanted, volumeOrder))
      : inLanguage.filter(({ number, volume, title }) => number === null && volume === wanted.volume && title === wanted.title)
  if (versions.length === 0) return null
  const samePeople = versions.filter(({ groups }) => sameGroups(groups, wanted.groups))
  const chapter = samePeople.find(({ uploadedAt }) => uploadedAt === wanted.uploadedAt) ?? samePeople[0] ?? versions.find(({ pageCount }) => pageCount !== null && pageCount === wanted.pageCount) ?? versions[0]!
  return { chapter, samePages: samePeople.includes(chapter) || (chapter.pageCount !== null && chapter.pageCount === wanted.pageCount) }
}

const hasPlace = ({ read, page, bookmarked, bookmarkedPages }: ExportedChapter): boolean => read || page > 0 || bookmarked || bookmarkedPages.length > 0

/** The name a series of another library goes by here. */
const keyHere = (id: string): string => {
  const { sourceId, key } = splitId(id)
  return sourceId === KURO_SOURCE ? key : placeRef(sourceId, key)
}

async function moveSeries({ catalogue, db }: Kernel, entry: ExportedManga): Promise<{ id: string; lost: number }> {
  const { id, manga } = await catalogue.fetch(KURO_SOURCE, keyHere(entry.id))
  const isNew = (await db.manga.row(id))?.in_library !== 1
  const languages = entry.library.languages.filter((language) => manga.availableLanguages.includes(language))
  if (isNew && languages.length) {
    await catalogue.syncChapters(id, languages)
    await db.manga.setLanguages(id, languages)
  } else await catalogue.syncChapters(id)

  const details = (await db.manga.details(id))!
  const listed = await db.chapters.list(id, details.selectedLanguages, details.volumeOrder)
  const chapters = new Map<string, ExportedChapter>()
  let lost = 0
  for (const chapter of entry.chapters.filter(hasPlace)) {
    const found = findChapter(chapter, listed, details.volumeOrder)
    if (!found) {
      if (chapter.read) lost += 1
      continue
    }
    const known = chapters.get(found.chapter.id)
    chapters.set(found.chapter.id, {
      ...chapter,
      id: found.chapter.id,
      file: null,
      read: chapter.read || (known?.read ?? false),
      bookmarked: chapter.bookmarked || (known?.bookmarked ?? false),
      page: Math.max(found.samePages ? chapter.page : 0, known?.page ?? 0),
      bookmarkedPages: [...new Set([...(found.samePages ? chapter.bookmarkedPages : []), ...(known?.bookmarkedPages ?? [])])]
    })
  }
  await db.portable.importLibrary({
    kind: 'kuro-library',
    version: 1,
    exportedAt: 0,
    manga: [{ ...entry, id, library: { ...entry.library, localPath: null }, chapters: [...chapters.values()] }],
    collections: []
  })
  return { id, lost }
}

/** Brings over everything that can be, one series after the other, and says how far it is. */
export async function moveLibrary(kernel: Kernel, data: LibraryExport): Promise<Moved> {
  const { db, events } = kernel
  const moved: Moved = { series: 0, unknown: [], filtered: [], failed: [], local: 0, lostChapters: 0 }
  const entries = data.manga.filter(({ id }) => splitId(id).sourceId !== LOCAL_SOURCE)
  moved.local = data.manga.length - entries.length
  if (entries.length > MOST) throw new AppError('invalid', `That is more than the ${MOST.toLocaleString('en')} series Kuro can bring over at once.`)
  const names = new Map<string, string>()
  const fresh: string[] = []
  let done = 0
  const report = (label: string, finished = false) => events.emit('task:progress', { task: 'import', done, total: entries.length, label, finished })
  const tell = () => {
    if (fresh.length) events.changed(['library', 'manga', 'chapters', 'bookmarks'], fresh.splice(0))
  }

  report('')
  const attempt = async (entry: ExportedManga): Promise<boolean> => {
    try {
      const { id, lost } = await slots.run(() => moveSeries(kernel, entry))
      names.set(entry.id, id)
      fresh.push(id)
      moved.series += 1
      moved.lostChapters += lost
      return true
    } catch (error) {
      const { code } = toAppError(error)
      if (code === 'blocked') moved.filtered.push(entry.manga.title)
      else if (code === 'not-found') moved.unknown.push(entry.manga.title)
      else {
        log.warn('moving', 'a series could not be brought over', error)
        return false
      }
      return true
    }
  }
  const again: ExportedManga[] = []
  const queue = entries.values()
  await Promise.all(
    [0, 1].map(async () => {
      for (const entry of queue) {
        report(entry.manga.title)
        if (!(await attempt(entry))) again.push(entry)
        done += 1
        if (fresh.length >= 10) tell()
      }
    })
  )
  // A source that was busy for a moment often isn't any more.
  for (const entry of again) if (!(await attempt(entry))) moved.failed.push(entry.manga.title)

  const collections = data.collections.map((collection) => ({ ...collection, manga: collection.manga.flatMap((manga) => (names.has(manga.id) ? [{ ...manga, id: names.get(manga.id)! }] : [])) }))
  await db.portable.importLibrary({ kind: 'kuro-library', version: 1, exportedAt: 0, manga: [], collections })
  tell()
  events.changed(['library', 'collections'])
  report('', true)
  return moved
}

const some = (titles: readonly string[]): string => (titles.length > 5 ? `${titles.slice(0, 5).join(', ')} and ${titles.length - 5} more` : titles.join(', '))

/** What became of it, for the person whose library it is. */
export function describeMove({ series, unknown, filtered, failed, local, lostChapters }: Moved): string {
  return [
    `${plural(series, 'series', 'series')} brought over.`,
    unknown.length > 0 && `Not in the catalogue here: ${some(unknown)}.`,
    filtered.length > 0 && `Left out by your content filter: ${some(filtered)}.`,
    failed.length > 0 && `Their source didn’t answer, so import the file again later: ${some(failed)}.`,
    local > 0 && `${plural(local, 'series', 'series')} from files of your own can’t come along.`,
    lostChapters > 0 && `${plural(lostChapters, 'chapter')} you have read ${lostChapters === 1 ? 'isn’t' : 'aren’t'} listed here.`
  ]
    .filter(Boolean)
    .join(' ')
}