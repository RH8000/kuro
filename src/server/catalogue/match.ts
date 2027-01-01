/**
 * Decides whether two sources are talking about the same edition of the same work.
 *
 * Joining two different works is worse than listing one of them twice: someone would open one and read
 * the other. So a shared name is never enough by itself, and anything that speaks against it wins.
 */

import { plainTitle } from '@shared/titles'
import type { SourceManga } from '@shared/types'

/** What sets an edition apart from the original. Two of different kinds are never the same one. */
export type EditionKind = string
export const ORIGINAL: EditionKind = 'original'

/** What editions are called in brackets after their name, or in a tag. The first one that fits counts. */
const KINDS: [kind: EditionKind, words: RegExp][] = [
  ['fan-colored', /\bfan[\s-]*colou?r(?:ed|ing|s)?\b|\bcolou?red by fans\b/i],
  ['official-colored', /\bofficial(?:ly)?[\s-]*(?:digital[\s-]*)?colou?r(?:ed|s)?\b|\bdigital(?:ly)?[\s-]*colou?red\b/i],
  ['colored', /\b(?:full[\s-]*)?colou?red\b|\bcolou?r(?:ed)? (?:edition|version|comics?)\b|\bin colou?r\b/i],
  ['doujinshi', /\bdoujin(?:shi)?\b|\bfan[\s-]*(?:comic|made|book)\b/i],
  ['novel', /\b(?:light[\s-]*|web[\s-]*)?novel\b/i],
  ['pilot', /\bpilot\b/i],
  ['oneshot', /\bone[\s-]*shots?\b/i],
  ['webcomic', /\bweb[\s-]*comics?\b|\bwebtoon\b/i],
  ['remake', /\bre(?:make|boot|drawn)\b|\bnew edition\b/i],
  ['anthology', /\banthology\b/i],
  ['spin-off', /\bspin[\s-]*off\b|\bside stor(?:y|ies)\b|\bgaiden\b/i],
  ['parody', /\bparody\b/i],
  ['raw', /\braws?\b/i]
]

/** Tags that say the same. Of the others, such as "Full Color", sources make too much use. */
const KIND_TAGS = new Map<string, EditionKind>([
  ['fan colored', 'fan-colored'],
  ['official colored', 'official-colored'],
  ['doujinshi', 'doujinshi'],
  ['doujin', 'doujinshi']
])

const BRACKETS = /[([{【〔（［]([^()[\]{}【】〔〕（）［］]*)[)\]}】〕）］]/g
/** "Season 2", "Part 3", "Vol. 4", and the year something was made, which all tell two things of one name apart. */
const NUMBERED = /^(?:season|part|book|vol(?:ume)?\.?|s)\s*\d{1,3}$|^(?:19|20)\d\d$/i

/** What a name says about its edition, and the name without that. */
function splitName(name: string): { kinds: EditionKind[]; bare: string } {
  const kinds: EditionKind[] = []
  const bare = name.replace(BRACKETS, (whole, inside: string) => {
    const text = inside.trim()
    const kind = NUMBERED.test(text) ? plainTitle(text) : KINDS.find(([, words]) => words.test(text))?.[0]
    if (!kind) return whole
    kinds.push(kind)
    return ' '
  })
  // Without brackets, only what comes after a dash can be told from the name itself.
  const end = /\s[-–—~:]\s*([^-–—~:]{4,40})$/.exec(bare)
  const kind = end && KINDS.slice(0, 3).find(([, words]) => words.test(end[1]!))?.[0]
  if (!kind) return { kinds, bare: bare.trim() || name }
  return { kinds: [...kinds, kind], bare: bare.slice(0, end.index).trim() }
}

type Described = Pick<SourceManga, 'title' | 'altTitles' | 'tags'>

export function kindOf({ title, altTitles, tags }: Described): EditionKind {
  for (const { name } of tags) {
    const kind = KIND_TAGS.get(name.toLowerCase())
    if (kind) return kind
  }
  // The name on the card can be a translation that leaves it out.
  const main = altTitles[0]?.title ?? title
  const kinds = new Set([...splitName(title).kinds, ...splitName(main).kinds])
  return kinds.size ? [...kinds].toSorted().join('+') : ORIGINAL
}

export interface Name {
  /** Letters and digits only. */
  plain: string
  /** The same without what only says which edition it is. */
  bare: string
  lang: string
}

/** Everything a title goes by. Sources list the same name in several languages and ways of writing. */
export function namesOf({ title, altTitles }: Pick<SourceManga, 'title' | 'altTitles'>): Name[] {
  const names = new Map<string, Name>()
  for (const entry of [{ lang: altTitles[0]?.lang ?? 'en', title }, ...altTitles]) {
    const plain = plainTitle(entry.title)
    if (plain && !names.has(plain)) names.set(plain, { plain, bare: plainTitle(splitName(entry.title).bare) || plain, lang: entry.lang })
  }
  return [...names.values()]
}

// ─── People ─────────────────────────────────────────────────────────────────

/** The parts of a name in any order: "Oda Eiichirou" is "Eiichiro ODA". */
function personKey(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((part) => part.replace(/ou|oo|oh(?=[^aeiou]|$)/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ii/g, 'i'))
    .toSorted()
}

const isLatin = (name: string): boolean => /^[\p{Script=Latin}\p{N}\p{P}\p{Z}\p{S}\p{M}]+$/u.test(name)

function isSamePerson(a: string[], b: string[]): boolean {
  if (a.join(' ') === b.join(' ')) return true
  // "Akutami" for Akutami Gege, or a name written together.
  if (a.join('') === b.join('')) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.join('').length >= 5 && short.every((part) => long.includes(part))
}

type Made = Pick<SourceManga, 'authors' | 'artists'>

/** Whether two works have someone in common. Null where that can't be told, such as with names in different scripts. */
export function sharePeople(a: Made, b: Made): boolean | null {
  const [ours, theirs] = [a, b].map(({ authors, artists }) => [...new Set([...authors, ...artists])].filter((name) => name.trim()))
  if (!ours!.length || !theirs!.length) return null
  for (const one of ours!) for (const other of theirs!) if (isSamePerson(personKey(one), personKey(other))) return true
  const canCompare = ours!.some((one) => theirs!.some((other) => isLatin(one) === isLatin(other)))
  return canCompare ? false : null
}

// ─── Comparing ──────────────────────────────────────────────────────────────

/** An edition in the catalogue that goes by one of the names of a new title. */
export interface Candidate {
  id: string
  kind: EditionKind
  details: SourceManga
  /** The names both have, without what says which edition they are. */
  shared: string[]
  /** Another website calls both the same, such as AniList by its number. */
  linked: boolean
}

export interface Match {
  id: string
  because: 'link' | 'people' | 'name'
}

/** Written with other letters than these, such as Japanese ones, a few of which already say a lot. */
export const isDense = (plain: string): boolean => /[^\p{Script=Latin}\p{N}]/u.test(plain)

/** Names that stand for one work only. Short ones, such as "Monster", have been used many times. */
const isDistinctive = (bare: string): boolean => bare.length >= (isDense(bare) ? 5 : 10)

/** What two descriptions of the same work can't disagree about. */
function isContradiction(a: SourceManga, b: SourceManga): boolean {
  if (sharePeople(a, b) === false) return true
  if (a.originalLanguage && b.originalLanguage && base(a.originalLanguage) !== base(b.originalLanguage)) return true
  // The year of a translation or of the first volume can be one off.
  return a.year !== null && b.year !== null && Math.abs(a.year - b.year) > 1
}

const base = (language: string): string => language.toLowerCase().split('-')[0]!

/** Finds the edition a new title belongs to, or null when it is one of its own. */
export function findMatch(title: SourceManga, candidates: readonly Candidate[]): Match | null {
  const kind = kindOf(title)
  const possible = candidates.filter((candidate) => candidate.kind === kind)
  // Coloured and other fan-made editions carry the numbers of the original, so those only count within one kind.
  const linked = possible.filter((candidate) => candidate.linked && sharePeople(title, candidate.details) !== false)
  if (linked.length === 1) return { id: linked[0]!.id, because: 'link' }

  const named = possible.filter((candidate) => candidate.shared.length > 0 && !isContradiction(title, candidate.details))
  const byPeople = named.filter((candidate) => sharePeople(title, candidate.details))
  if (byPeople.length === 1) return { id: byPeople[0]!.id, because: 'people' }
  if (byPeople.length > 1) return null
  // Without anything else to go by, there must be nobody else by that name.
  const [only] = named
  return named.length === 1 && possible.filter(({ shared }) => shared.length > 0).length === 1 && only!.shared.some(isDistinctive) ? { id: only!.id, because: 'name' } : null
}
