/** Text formatting shared by the interface, notifications and Discord activity. */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const power = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** power
  return `${value >= 100 || power === 0 ? Math.round(value) : value.toFixed(1)} ${units[power]}`
}

/** `3h 12m`, `12m`, `45s`. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`
}

/** `1:04:09` or `4:09`. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60]
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

export function formatRelative(timestamp: number, now = Date.now()): string {
  const seconds = Math.round((now - timestamp) / 1000)
  if (seconds < 45) return seconds < -45 ? new Date(timestamp).toLocaleDateString() : 'just now'
  const steps: [number, number, string][] = [
    [3600, 60, 'minute'],
    [86_400, 3600, 'hour'],
    [604_800, 86_400, 'day'],
    [2_629_800, 604_800, 'week'],
    [31_557_600, 2_629_800, 'month']
  ]
  for (const [limit, size, unit] of steps) {
    if (seconds < limit) {
      const value = Math.max(1, Math.round(seconds / size))
      return `${value} ${unit}${value === 1 ? '' : 's'} ago`
    }
  }
  const years = Math.max(1, Math.round(seconds / 31_557_600))
  return `${years} year${years === 1 ? '' : 's'} ago`
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en')} ${count === 1 ? one : many}`
}

/** Local calendar day as `YYYY-MM-DD`. */
export function dayKey(timestamp: number | Date): string {
  const date = typeof timestamp === 'number' ? new Date(timestamp) : timestamp
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Midnight local time for a `YYYY-MM-DD` key. */
export function parseDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, date)
}

export function shiftDay(day: string, days: number): string {
  const date = parseDay(day)
  date.setDate(date.getDate() + days)
  return dayKey(date)
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  'ja-ro': 'Japanese (Romanised)',
  ko: 'Korean',
  'ko-ro': 'Korean (Romanised)',
  zh: 'Chinese (Simplified)',
  'zh-hk': 'Chinese (Traditional)',
  'zh-ro': 'Chinese (Romanised)',
  'es-la': 'Spanish (Latin America)',
  es: 'Spanish',
  'pt-br': 'Portuguese (Brazil)',
  pt: 'Portuguese',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  ru: 'Russian',
  uk: 'Ukrainian',
  pl: 'Polish',
  tr: 'Turkish',
  ar: 'Arabic',
  id: 'Indonesian',
  vi: 'Vietnamese',
  th: 'Thai',
  tl: 'Filipino',
  und: 'Unknown language',
  cn: 'Chinese (Simplified)',
  kr: 'Korean'
}

let displayNames: Intl.DisplayNames | null = null

export function languageName(code: string): string {
  const known = LANGUAGE_NAMES[code.toLowerCase()]
  if (known) return known
  try {
    displayNames ??= new Intl.DisplayNames('en', { type: 'language', fallback: 'none' })
    return displayNames.of(code) ?? code.toUpperCase()
  } catch {
    return code.toUpperCase()
  }
}

/** Languages offered before the user has picked any titles. */
export const COMMON_LANGUAGES = [
  'en',
  'ja',
  'es',
  'es-la',
  'fr',
  'de',
  'it',
  'pt-br',
  'pt',
  'ru',
  'uk',
  'pl',
  'tr',
  'ar',
  'id',
  'vi',
  'th',
  'tl',
  'ko',
  'zh',
  'zh-hk'
]
