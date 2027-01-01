/** ComicInfo.xml, the metadata file most comic tools put inside their archives. */

import { xmlReader } from '../net/xml'

export interface ComicInfo {
  series: string | null
  title: string | null
  number: string | null
  volume: string | null
  summary: string
  writers: string[]
  artists: string[]
  genres: string[]
  year: number | null
  language: string | null
  direction: 'rtl' | 'ltr' | null
}

const read = xmlReader({ ignoreAttributes: true, parseTagValue: false, trimValues: true })

export function parseComicInfo(xml: string): ComicInfo | null {
  let root: Record<string, unknown>
  try {
    const document = read(xml) as Record<string, unknown>
    if (typeof document.ComicInfo !== 'object' || document.ComicInfo === null) return null
    root = document.ComicInfo as Record<string, unknown>
  } catch {
    return null
  }
  const text = (name: string): string | null => {
    const value = root[name]
    return typeof value === 'string' && value.trim() ? value.trim() : null
  }
  const names = (...fields: string[]): string[] => [
    ...new Set(
      fields
        .flatMap((field) => (text(field) ?? '').split(','))
        .map((name) => name.trim())
        .filter(Boolean)
    )
  ]
  const year = Number(text('Year'))
  const manga = text('Manga')?.toLowerCase()
  return {
    series: text('Series'),
    title: text('Title'),
    number: text('Number'),
    volume: text('Volume'),
    summary: text('Summary') ?? '',
    writers: names('Writer'),
    artists: names('Penciller', 'Inker', 'CoverArtist'),
    genres: names('Genre', 'Tags').slice(0, 30),
    year: Number.isInteger(year) && year > 1800 && year < 2200 ? year : null,
    language: /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i.exec(text('LanguageISO') ?? '')?.[0]?.toLowerCase() ?? null,
    direction: manga === 'yesandrighttoleft' ? 'rtl' : manga === 'no' ? 'ltr' : null
  }
}
