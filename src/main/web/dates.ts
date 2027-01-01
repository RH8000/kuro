/** Dates the way websites write them: “2 days ago”, “May 1, 2023”, “01.05.2023”. */

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const UNITS: [RegExp, number][] = [
  [/^s/i, 1000],
  [/^mi/i, MINUTE],
  [/^h/i, 60 * MINUTE],
  [/^d/i, DAY],
  [/^w/i, 7 * DAY],
  [/^mo/i, 30 * DAY],
  [/^y/i, 365 * DAY]
]

/** How the months begin in the languages comics are most often published in. */
const MONTHS: [RegExp, number][] = [
  [/^(?:jan|ene|gen)/, 1],
  [/^(?:feb|fev|fév)/, 2],
  [/^(?:mar|mär)/, 3],
  [/^(?:apr|abr|avr)/, 4],
  [/^(?:may|mai|mag|mei)/, 5],
  [/^(?:jun|juin|giu)/, 6],
  [/^(?:jul|juil|lug)/, 7],
  [/^(?:aug|ago|aoû|aou|agu)/, 8],
  [/^(?:sep|set)/, 9],
  [/^(?:oct|okt|out|ott)/, 10],
  [/^nov/, 11],
  [/^(?:dec|déc|dez|dic|des)/, 12]
]

const monthOf = (word: string): number | null => MONTHS.find(([start]) => start.test(word.toLowerCase()))?.[1] ?? null

function dayOf(year: number, month: number | null, day: number, now: number): number | null {
  if (month === null || month < 1 || month > 12 || day < 1 || day > 31) return null
  const time = Date.UTC(year < 100 ? 2000 + year : year, month - 1, day)
  // A page number or a version is not a date, and neither is anything from the future.
  return time > Date.UTC(1990, 0, 1) && time < now + 2 * DAY ? time : null
}

/** The moment a text stands for, or null when it holds anything besides a date. */
export function parseDate(text: string, now: number, language: string | null = null): number | null {
  const value = text
    .replace(/^(?:published|updated|posted|released?|uploaded|added|date|on)\b[\s:]*(?:on\b[\s:]*)?/i, '')
    .replace(/^[\s|·•()[\]-]+|[\s|·•()[\]-]+$/g, '')
  if (value.length < 4 || value.length > 45) return null

  const ago = /^(?:about |over |almost )?(\d+|an?|one)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mos?|mths?|months?|y|yrs?|years?)\.?\s*ago$/i.exec(value)
  if (ago) {
    const unit = /^m(?:th|$)/i.test(ago[2]!) ? (ago[2]!.length > 1 ? 'mo' : 'mi') : ago[2]!
    return now - (Number(ago[1]) || 1) * UNITS.find(([start]) => start.test(unit))![1]
  }
  if (/^(?:just now|today|now)$/i.test(value)) return now
  if (/^yesterday$/i.test(value)) return now - DAY

  const iso = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
  if (iso) {
    const day = dayOf(Number(iso[1]), Number(iso[2]), Number(iso[3]), now)
    if (day === null || iso[4] === undefined) return day
    const exact = iso[6] ? Date.parse(value.replace(' ', 'T')) : Number.NaN
    return Number.isNaN(exact) ? day + Number(iso[4]) * 60 * MINUTE + Number(iso[5]) * MINUTE : exact
  }

  const clock = String.raw`(?:,?\s+(?:at\s+)?\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)?`
  const weekday = String.raw`(?:\p{L}{2,9}\.?,\s*)?`
  // May 1st, 2023
  const named = new RegExp(String.raw`^${weekday}(\p{L}{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,|\s)\s*'?(\d{4}|\d{2})${clock}$`, 'iu').exec(value)
  if (named) return dayOf(Number(named[3]), monthOf(named[1]!), Number(named[2]), now)
  // 1 May 2023, 1. Mai 2023, 1 de mayo de 2023
  const dayFirst = new RegExp(String.raw`^${weekday}(\d{1,2})(?:st|nd|rd|th|\.|º)?[\s-]+(?:de\s+|of\s+)?(\p{L}{3,10})\.?,?[\s-]+(?:de\s+)?(\d{4}|\d{2})${clock}$`, 'iu').exec(value)
  if (dayFirst) return dayOf(Number(dayFirst[3]), monthOf(dayFirst[2]!), Number(dayFirst[1]), now)
  // 5/1/2023 is May in English and January nearly everywhere else.
  const numbers = new RegExp(String.raw`^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})${clock}$`, 'i').exec(value)
  if (numbers) {
    const [a, b, year] = [Number(numbers[1]), Number(numbers[3]), Number(numbers[4])]
    const monthFirst = b > 12 || (a <= 12 && numbers[2] === '/' && (language ?? 'en').startsWith('en'))
    return monthFirst ? dayOf(year, a, b, now) : dayOf(year, b, a, now)
  }
  // Without a year it is the last such day.
  const short = /^(\p{L}{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/iu.exec(value) ?? /^(\d{1,2})\.?\s+(\p{L}{3,10})\.?$/iu.exec(value)
  if (short) {
    const month = monthOf(short[1]!) ?? monthOf(short[2]!)
    const day = Number(/\d+/.exec(value)![0])
    const year = new Date(now).getUTCFullYear()
    // Only real month names: “Extra 12” and “Part 3” are not days.
    if (month === null || !/^\d*\.?\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*\d*(?:st|nd|rd|th)?$/i.test(value)) return null
    return dayOf(year, month, day, now) ?? dayOf(year - 1, month, day, now)
  }
  return null
}

/** The date in an address such as `/2024/01/29/some-page/` or `/comic?date=20240129`. */
export function dateInAddress(address: string): number | null {
  const found =
    /[/=]((?:19|20)\d\d)[/-](0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])(?=$|[/?&_-])/.exec(address) ??
    /[/=]((?:19|20)\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=$|[/?&_.-])/.exec(address)
  return found ? Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3])) : null
}
