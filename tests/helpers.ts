import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { accessOf } from '@shared/publishers'
import type { Chapter, SourceChapter, SourceManga } from '@shared/types'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Runs after the current test, last registered first. */
export function onCleanup(cleanup: () => void | Promise<void>): void {
  cleanups.push(cleanup)
}

export function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'kuro-test-'))
  onCleanup(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return directory
}

export function sourceManga(overrides: Partial<SourceManga> = {}): SourceManga {
  return {
    sourceId: 'mangadex',
    key: 'series-1',
    title: 'Example Series',
    altTitles: [
      { lang: 'en', title: 'Example Series' },
      { lang: 'ja', title: '例のシリーズ' }
    ],
    originalTitle: '例のシリーズ',
    description: 'A series used by the tests.',
    authors: ['A. Author'],
    artists: ['A. Artist'],
    year: 2021,
    status: 'ongoing',
    demographic: 'shounen',
    contentRating: 'safe',
    originalLanguage: 'ja',
    availableLanguages: ['en', 'fr'],
    tags: [
      { id: 't-romance', name: 'Romance', group: 'genre' },
      { id: 't-comedy', name: 'Comedy', group: 'genre' },
      { id: 't-school', name: 'School Life', group: 'theme' }
    ],
    coverUrl: 'https://example.test/cover.jpg',
    url: 'https://example.test/title/series-1',
    externalIds: { anilist: 101, mal: 202 },
    rating: 8.4,
    follows: 1200,
    latestKey: null,
    volumeOrder: false,
    longStrip: false,
    ...overrides
  }
}

export function sourceChapter(number: string | null, overrides: Partial<SourceChapter> = {}): SourceChapter {
  return {
    key: `ch-${number ?? 'none'}`,
    number,
    volume: null,
    title: null,
    language: 'en',
    groups: ['Group A'],
    pageCount: 20,
    externalUrl: null,
    uploadedAt: 1_700_000_000_000 + (Number(number) || 0) * 86_400_000,
    ...overrides
  }
}

export function chapter(number: string | null, overrides: Partial<Chapter> = {}): Chapter {
  return {
    id: `mangadex:ch-${number ?? 'none'}`,
    mangaId: 'mangadex:series-1',
    number,
    volume: null,
    title: null,
    language: 'en',
    groups: ['Group A'],
    pageCount: 20,
    externalUrl: null,
    access: accessOf(overrides.externalUrl ?? null, false),
    uploadedAt: 1_700_000_000_000,
    position: 0,
    read: false,
    readAt: null,
    page: 0,
    offset: 0,
    bookmarked: false,
    pageBookmarks: 0,
    download: null,
    isLocal: false,
    ...overrides
  }
}
