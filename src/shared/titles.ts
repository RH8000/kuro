/** Chooses which of a series' many titles to show, and recognises the ones people search for. */

import type { TitlePreference } from './settings'
import type { LocalizedTitle } from './types'

/**
 * `titles` lists the source's main title first, followed by the alternatives, each tagged with a
 * language code. Romanised titles use the `-ro` suffix, as in `ja-ro`.
 */
export function chooseTitle(
  titles: readonly LocalizedTitle[],
  preference: TitlePreference,
  originalLanguage: string | null
): string {
  const main = titles[0]?.title ?? 'Untitled'
  const find = (test: (lang: string) => boolean) => titles.find((entry) => test(entry.lang))?.title
  const original = originalLanguage ?? 'ja'
  switch (preference) {
    case 'english':
      return find((lang) => lang === 'en') ?? find((lang) => lang === `${original}-ro`) ?? main
    case 'romanised':
      return find((lang) => lang === `${original}-ro`) ?? main
    case 'original':
      return find((lang) => lang === original) ?? main
  }
}

/** Only the letters and digits of a title, because nobody searches with the right spaces and punctuation. */
export const plainTitle = (title: string): string => title.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Every way to begin with a word of a name, written as one word: "onepiece" and "piece". */
export function beginnings(name: string): string[] {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return words.map((_, index) => plainTitle(words.slice(index).join('')))
}

/** What readers call famous series, next to a title that sources know. */
const SHORT_TITLES = new Map([
  ['aot', 'Attack on Titan'],
  ['bnha', 'Boku no Hero Academia'],
  ['csm', 'Chainsaw Man'],
  ['dbz', 'Dragon Ball'],
  ['fma', 'Fullmetal Alchemist'],
  ['haikyuu', 'Haikyu!!'],
  ['hxh', 'Hunter x Hunter'],
  ['jjba', 'JoJo\'s Bizarre Adventure'],
  ['jjk', 'Jujutsu Kaisen'],
  ['kny', 'Kimetsu no Yaiba'],
  ['mha', 'My Hero Academia'],
  ['opm', 'One Punch-Man'],
  ['rezero', 'Re:Zero'],
  ['snk', 'Shingeki no Kyojin'],
  ['spyfamily', 'Spy x Family'],
  ['sxf', 'Spy x Family'],
  ['tpn', 'The Promised Neverland']
])

/** Famous series that people write as one word, which sources don't take for the title. */
const RUN_TOGETHER = new Map(
  [
    'A Silent Voice', 'Apothecary Diaries', 'Attack on Titan', 'Black Butler', 'Black Clover', 'Blue Lock', 'Blue Period', 'Bungo Stray Dogs', 'Chainsaw Man',
    'Classroom of the Elite', 'Death Note', 'Delicious in Dungeon', 'Demon Slayer', 'Detective Conan', 'Dragon Ball', 'Dragon Ball Super', 'Dr. STONE',
    'Eminence in Shadow', 'Fairy Tail', 'Fire Force', 'Fruits Basket', 'Fullmetal Alchemist', 'Grand Blue', 'Hajime no Ippo', 'Hell’s Paradise', 'Hunter x Hunter',
    'Initial D', 'Jujutsu Kaisen', 'Komi Can’t Communicate', 'Mob Psycho 100', 'Mushoku Tensei', 'My Hero Academia', 'Omniscient Reader', 'One Piece', 'One Punch-Man',
    'Oshi no Ko', 'Ranma 1/2', 'Rent a Girlfriend', 'Sailor Moon', 'Seven Deadly Sins', 'Shangri-La Frontier', 'Skip and Loafer', 'Slam Dunk', 'Solo Leveling',
    'Soul Eater', 'Spirit Circle', 'Spy x Family', 'The Beginning After the End', 'Tokyo Ghoul', 'Tokyo Revengers', 'To Your Eternity', 'Tower of God', 'Vinland Saga',
    'Wind Breaker', 'Witch Hat Atelier', 'Yona of the Dawn', 'Your Lie in April'
  ].map((title) => [plainTitle(title), title])
)

const bare = (title: string) => plainTitle(title.replace(/^the\s/i, ''))
const FAMOUS = new Set([...SHORT_TITLES.values(), ...RUN_TOGETHER.values(), 'Akira', 'Berserk', 'Monster', 'NANA', 'Pluto'].map(bare))

/** Whether a title is one that everybody has heard of, as far as the lists above go. */
export const isFamous = (title: string): boolean => FAMOUS.has(bare(title))

/** The whole title for a short one: "jjk" and "onepiece" find nothing on most websites. */
export function wholeTitle(text: string): string {
  const wanted = text.trim()
  const plain = plainTitle(wanted)
  return SHORT_TITLES.get(plain) ?? (/\s/.test(wanted) ? wanted : (RUN_TOGETHER.get(plain) ?? wanted))
}

/** The title in the language the series was first published in, if the source knows it. */
export function originalTitleOf(titles: readonly LocalizedTitle[], originalLanguage: string | null): string | null {
  if (!originalLanguage) return null
  return titles.find((entry) => entry.lang === originalLanguage)?.title ?? null
}
