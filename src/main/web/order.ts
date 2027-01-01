/**
 * Kuro sorts chapters by their number, and takes two with the same number for versions of one
 * another. A website may number only some of its chapters, start again with every book or slip in
 * an extra. This changes whatever would mix up its order or hide one chapter behind another.
 */

import type { ChapterName } from './finders'

export interface Listed extends ChapterName {
  /** What the website calls it, number and all. */
  name: string
}

/** Takes chapters in the order of the website, the first one first. */
export function settleNumbers<T extends Listed>(chapters: T[]): T[] {
  const numbered = chapters.filter(({ number }) => number !== null)
  if (numbered.length === 0 && (chapters.every(({ volume }) => volume === null) || isInVolumes(chapters))) return chapters
  // Numbers that few of them have, or that come up again and again, are no more than a part of the name.
  if (numbered.length * 2 < chapters.length || startsAgain(numbered)) {
    return chapters.map((chapter) => ({ ...chapter, number: null, volume: null, title: chapter.name || (chapter.title ?? (chapter.number && `Chapter ${chapter.number}`)) }))
  }

  /** What comes before the first number is a prologue, which is where Kuro puts it, too. */
  const first = chapters.indexOf(numbered[0]!)
  /** Every number, with the chapters that follow it and have none. */
  const groups = new Map<number, T[]>()
  let current: T[] = []
  for (const chapter of chapters.slice(first)) {
    if (chapter.number !== null) {
      current = groups.get(Number(chapter.number)) ?? []
      groups.set(Number(chapter.number), current)
    }
    current.push(chapter)
  }
  const numbers = [...groups.keys()].toSorted((a, b) => a - b)
  return [
    ...chapters.slice(0, first),
    ...numbers.flatMap((number, index) => {
      const [main, ...others] = groups.get(number)!
      const versions = others.filter((other) => other.number !== null && isSame(main!, other))
      const extras = others.filter((other) => !versions.includes(other))
      return [main!, ...versions, ...extras.map((extra, at) => ({ ...extra, number: between(number, numbers[index + 1], at, extras.length) }))]
    })
  ]
}

const isSame = (a: Listed, b: Listed): boolean => a.name !== '' && a.name.toLowerCase() === b.name.toLowerCase()

/** Volumes put chapters in order as well, but only if every one of them says which it is in. */
const isInVolumes = (chapters: Listed[]): boolean =>
  chapters.every(({ volume }, index) => volume !== null && (index === 0 || Number(volume) >= Number(chapters[index - 1]!.volume)))

/** Whether other chapters have the same numbers as earlier ones, as in comics that count from one in every book. */
function startsAgain(numbered: Listed[]): boolean {
  const seen = new Map<number, Listed>()
  let highest = -Infinity
  let again = 0
  for (const chapter of numbered) {
    const number = Number(chapter.number)
    const before = seen.get(number)
    if (before && number < highest && !isSame(before, chapter)) again += 1
    seen.set(number, chapter)
    highest = Math.max(highest, number)
  }
  return again > 0 && again >= numbered.length * 0.05
}

/** A number for something between two chapters, such as 12.5. After 12 and before 14, it can only be 13. */
function between(from: number, to = Infinity, index: number, count: number): string {
  if (Number.isInteger(from) && to - from - 1 === count) return String(from + index + 1)
  const room = Math.min(to, Math.floor(from) + 1) - from
  const step = room === 1 && count > 1 && count < 10 ? 0.1 : room / (count + 1)
  return String(Number((from + step * (index + 1)).toFixed(3)))
}
