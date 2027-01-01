/**
 * Rules for ordering, grouping and naming chapters. Online sources often carry several
 * translations of the same chapter, so most of the app works with groups of versions.
 */

import type { Chapter } from './types'

type ChapterLike = Pick<Chapter, 'id' | 'number' | 'volume' | 'title' | 'groups' | 'access' | 'uploadedAt' | 'position'>

export interface ChapterGroup<T extends ChapterLike = Chapter> {
  key: string
  number: string | null
  volume: string | null
  versions: T[]
}

export function numeric(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number.parseFloat(value.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

/** Versions of the same chapter share a key. Chapters without any number never merge. */
export function groupKey(chapter: Pick<ChapterLike, 'id' | 'number' | 'volume'>, volumeOrder = false): string {
  const number = numeric(chapter.number)
  if (number !== null) return volumeOrder ? `${chapter.volume ?? ''}/${number}` : `c${number}`
  const volume = numeric(chapter.volume)
  return volume !== null ? `v${volume}#${chapter.id}` : `#${chapter.id}`
}

/** Reading order, earliest first. */
export function compareChapters(a: ChapterLike, b: ChapterLike, volumeOrder = false): number {
  const [an, bn] = [numeric(a.number), numeric(b.number)]
  const [av, bv] = [numeric(a.volume), numeric(b.volume)]
  if (volumeOrder || (an === null && bn === null)) {
    const byVolume = compareNullable(av, bv, volumeOrder ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)
    if (byVolume !== 0) return byVolume
  }
  // Unnumbered chapters are usually one-shots or prologues, so they come first.
  const byNumber = compareNullable(an, bn, Number.NEGATIVE_INFINITY)
  if (byNumber !== 0) return byNumber
  if (a.position !== b.position) return a.position - b.position
  return (a.uploadedAt ?? 0) - (b.uploadedAt ?? 0)
}

function compareNullable(a: number | null, b: number | null, missing: number): number {
  const [x, y] = [a ?? missing, b ?? missing]
  return x === y ? 0 : x < y ? -1 : 1
}

export function groupChapters<T extends ChapterLike>(chapters: readonly T[], volumeOrder = false): ChapterGroup<T>[] {
  const groups = new Map<string, ChapterGroup<T>>()
  for (const chapter of [...chapters].sort((a, b) => compareChapters(a, b, volumeOrder))) {
    const key = groupKey(chapter, volumeOrder)
    const group = groups.get(key)
    if (group) {
      group.versions.push(chapter)
      group.volume ??= chapter.volume
    } else {
      groups.set(key, { key, number: chapter.number, volume: chapter.volume, versions: [chapter] })
    }
  }
  return [...groups.values()]
}

/** Finds chapters by number, title or group. The exact number comes first, or "2" would hide behind 20 to 29. */
export function searchChapters<T extends ChapterLike>(groups: readonly ChapterGroup<T>[], text: string): ChapterGroup<T>[] {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return [...groups]
  const number = wanted.replace(/^(?:ch(?:apter)?\.?|vol(?:ume)?\.?)\s*/, '')
  const [exact, others]: ChapterGroup<T>[][] = [[], []]
  for (const group of groups) {
    const own = group.number === null ? null : tidyNumber(group.number)
    if (own === number) exact!.push(group)
    else if (
      (number && own?.startsWith(number)) ||
      group.versions.some((chapter) => chapter.title?.toLowerCase().includes(wanted) || chapter.groups.some((name) => name.toLowerCase().includes(wanted)))
    ) {
      others!.push(group)
    }
  }
  return [...exact!, ...others!]
}

/** Kuro has the pages of a chapter, so it can be downloaded and shown in Kuro's own reader. */
export const isReadable = ({ access }: Pick<Chapter, 'access'>): boolean => access === 'pages'

/** A chapter can be read inside Kuro at the moment: in its own reader, or on the publisher's website. */
export const canOpen = ({ access }: Pick<Chapter, 'access'>): boolean => access === 'pages' || access === 'site'

/** A chapter belongs to a publisher whose website Kuro shows, whether or not it is free there now. */
export const isOfficial = ({ access }: Pick<Chapter, 'access'>): boolean => access === 'site' || access === 'closed'

/** Its publisher doesn't give a chapter away at the moment, and nobody else has it. */
export const isClosed = ({ versions }: { versions: readonly Pick<Chapter, 'access'>[] }): boolean => versions.every(({ access }) => access === 'closed')

/**
 * Chooses which version of a chapter to open: one that is already downloaded, then one from the
 * same scanlation group or publisher as the chapter being read, then one for Kuro's own reader,
 * then the most recent upload.
 */
export function pickVersion<T extends ChapterLike & { download?: Chapter['download'] }>(
  versions: readonly T[],
  preferredGroups: readonly string[] = []
): T | null {
  const open = versions.filter(canOpen)
  if (open.length === 0) return null
  const score = (chapter: T): number =>
    (chapter.download === 'completed' ? 4 : 0) +
    (chapter.groups.some((group) => preferredGroups.includes(group)) ? 2 : 0) +
    (isReadable(chapter) ? 1 : 0)
  return open.reduce((best, chapter) => {
    const difference = score(chapter) - score(best)
    if (difference !== 0) return difference > 0 ? chapter : best
    // Of two websites that give the same chapter away, the source lists the better one first.
    return isReadable(chapter) && (chapter.uploadedAt ?? 0) > (best.uploadedAt ?? 0) ? chapter : best
  })
}

export interface Neighbours {
  previous: Chapter | null
  next: Chapter | null
  /** Set when the following chapter exists but can't be read here: it is on another website, or not free. */
  nextExternal: Chapter | null
  /** Number of whole chapters missing between this one and the next. */
  gap: number
}

/** How many whole chapters are missing between two, going by their numbers. */
function missingBetween(from: string | null, to: string | null): number {
  const [a, b] = [numeric(from), numeric(to)]
  return a !== null && b !== null ? Math.max(0, Math.ceil(b) - Math.floor(a) - 1) : 0
}

export function findNeighbours(chapters: readonly Chapter[], current: Chapter, volumeOrder = false): Neighbours {
  const groups = groupChapters(
    chapters.filter((chapter) => chapter.language === current.language),
    volumeOrder
  )
  const index = groups.findIndex((group) => group.versions.some((chapter) => chapter.id === current.id))
  const none: Neighbours = { previous: null, next: null, nextExternal: null, gap: 0 }
  if (index < 0) return none

  let previous: Chapter | null = null
  for (let i = index - 1; i >= 0 && !previous; i--) previous = pickVersion(groups[i]!.versions, current.groups)

  let next: Chapter | null = null
  let nextExternal: Chapter | null = null
  for (let i = index + 1; i < groups.length && !next; i++) {
    next = pickVersion(groups[i]!.versions, current.groups)
    if (!next) nextExternal ??= groups[i]!.versions[0] ?? null
  }
  return { previous, next, nextExternal, gap: volumeOrder ? 0 : missingBetween(current.number, next?.number ?? null) }
}

export interface ProgressSummary {
  total: number
  read: number
  unread: number
  continueWith: Chapter | null
  /** Chapters that going on with it would leave out, because their publisher doesn't give them away. */
  skipped: number
}

/**
 * Counts by chapter rather than by upload, so extra translations don't inflate the totals. A chapter
 * that was read while its publisher gave it away goes on counting after it has been closed.
 */
export function summariseProgress(chapters: readonly Chapter[], volumeOrder = false): ProgressSummary {
  const groups = groupChapters(chapters.filter((chapter) => canOpen(chapter) || (chapter.access === 'closed' && chapter.read)), volumeOrder)
  const isRead = (group: ChapterGroup) => group.versions.some((chapter) => chapter.read)
  const read = groups.filter(isRead).length

  // A chapter left halfway wins, unless something else has been finished since.
  const lastFinishedAt = Math.max(0, ...chapters.filter((chapter) => chapter.read).map((chapter) => chapter.readAt ?? 0))
  const started = groups
    .filter((group) => !isRead(group))
    .flatMap((group) => group.versions)
    .filter((chapter) => (chapter.page > 0 || chapter.offset > 0) && (chapter.readAt ?? 0) >= lastFinishedAt)
    .sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0))[0]

  let continueWith: Chapter | null = started ?? null
  let skipped = 0
  if (!continueWith && groups.length > 0) {
    const lastRead = groups.findLastIndex(isRead)
    const upcoming = groups.slice(lastRead + 1).find((group) => !isRead(group)) ?? groups.find((group) => !isRead(group))
    const preferred = lastRead >= 0 ? (groups[lastRead]!.versions.find((chapter) => chapter.read)?.groups ?? []) : []
    if (upcoming) continueWith = pickVersion(upcoming.versions, preferred)
    if (upcoming && lastRead >= 0) skipped = closedBetween(chapters, groups[lastRead]!, upcoming, volumeOrder)
  }
  return { total: groups.length, read, unread: groups.length - read, continueWith, skipped }
}

/** Sources may not list every chapter that is closed, so the numbers on both sides count as well. */
function closedBetween(chapters: readonly Chapter[], from: ChapterGroup, to: ChapterGroup, volumeOrder: boolean): number {
  if (!chapters.some(({ access }) => access === 'closed')) return 0
  const groups = groupChapters(chapters, volumeOrder)
  const at = ({ key }: ChapterGroup) => groups.findIndex((group) => group.key === key)
  const closed = groups.slice(at(from) + 1, at(to)).filter(isClosed).length
  return closed === 0 || volumeOrder ? closed : Math.max(closed, missingBetween(from.number, to.number))
}

/** Compact name such as `Ch. 12.5`, `Vol. 3` or the title of a one-shot. */
export function chapterLabel(chapter: Pick<ChapterLike, 'number' | 'volume' | 'title'>): string {
  if (chapter.number !== null) return `Ch. ${tidyNumber(chapter.number)}`
  if (chapter.volume !== null) return `Vol. ${tidyNumber(chapter.volume)}`
  return chapter.title?.trim() || 'Oneshot'
}

/** Full name such as `Chapter 12.5`. */
export function chapterName(chapter: Pick<ChapterLike, 'number' | 'volume' | 'title'>): string {
  if (chapter.number !== null) return `Chapter ${tidyNumber(chapter.number)}`
  if (chapter.volume !== null) return `Volume ${tidyNumber(chapter.volume)}`
  return chapter.title?.trim() || 'Oneshot'
}

export function tidyNumber(value: string): string {
  const parsed = numeric(value)
  return parsed !== null && /^\s*\d+(?:[.,]\d+)?\s*$/.test(value) ? String(parsed) : value.trim()
}
