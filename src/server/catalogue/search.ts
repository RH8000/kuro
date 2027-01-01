/** Puts the titles that somebody most likely means by a text first. */

import { beginnings, isFamous, plainTitle } from '@shared/titles'
import type { SourceManga } from '@shared/types'
import type { EditionKind } from './match'

export interface Ranked {
  id: string
  kind: EditionKind
  details: SourceManga
  follows: number
}

/** Somebody made these out of a work of somebody else, whose name they also go by. */
const FAN_MADE = /^(?:fan-colored|doujinshi)/

/**
 * How likely it is that a text means a title. The same steps as in `MangaDexSource.rank`:
 *
 * 6. That very title, of a famous series or the most followed one.
 * 5. A famous series with the text in the title on its card.
 * 4. The same with another of its titles.
 * 3. That very title, but there are others by that name or ones that more people know.
 * 2. The text is at the start of a word in the title on the card, 1. or of one in another title.
 * 0. It is somewhere in a name.
 */
function fitOf({ kind, details }: Ranked, wanted: string, isFirst: boolean, languages: readonly string[]): number {
  const isThat = (name: string) => plainTitle(name) === wanted
  const has = (name: string) => beginnings(name).some((part) => part.startsWith(wanted))
  // In languages someone doesn't read, a word can turn up anywhere.
  const isRead = (lang: string) => lang === 'en' || lang.endsWith('-ro') || lang === details.originalLanguage || languages.includes(lang)
  const others = FAN_MADE.test(kind) ? [] : details.altTitles.filter(({ lang }) => isRead(lang)).map(({ title }) => title)
  const names = [details.title, ...others]
  const famous = !FAN_MADE.test(kind) && names.some(isFamous)
  if (names.some(isThat) && (famous || isFirst)) return 6
  if (famous && has(details.title)) return 5
  if (famous && others.some(has)) return 4
  if (names.some(isThat)) return 3
  return has(details.title) ? 2 : others.some(has) ? 1 : 0
}

/** \`titles\` in the order somebody should see them, each with how well it fits. */
export function rankTitles<T extends Ranked>(titles: readonly T[], text: string, languages: readonly string[]): { title: T; fit: number }[] {
  const wanted = plainTitle(text)
  const followed = titles.toSorted((a, b) => b.follows - a.follows)
  return followed.map((title, index) => ({ title, fit: wanted ? fitOf(title, wanted, index === 0, languages) : 0 })).toSorted((a, b) => b.fit - a.fit)
}
