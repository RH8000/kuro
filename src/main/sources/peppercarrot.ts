/**
 * David Revoy's open webcomics: the episodes of Pepper&Carrot (CC BY 4.0) and the short strips of
 * MiniFantasyTheater (CC BY-SA 4.0). The website documents how apps can fetch them:
 * https://www.peppercarrot.com/en/documentation/130_API.html
 */

import { HTTP_USER_AGENT } from '@shared/app-info'
import { AppError } from '@shared/errors'
import { PEPPERCARROT_SOURCE } from '@shared/ids'
import type { ImageQuality } from '@shared/settings'
import type { Capability, DiscoverQuery, SourceChapter, SourceManga } from '@shared/types'
import { HttpClient } from '../net/http'
import { Semaphore } from '../net/limiter'
import { Remembered, searchCollection } from './collection'
import type { ImageData, MangaPage, OpenChapter, SourceAdapter, SourceContext, UrlMatch } from './types'

const EPISODES = 'pepper-and-carrot'
const STRIPS = 'mini-fantasy-theater'
/** A strip is a single page, so ten of them make a chapter. */
const STRIPS_PER_CHAPTER = 10

interface Episode {
  name: string
  total_pages: number
  translated_languages: string[]
  pages: Record<string, string>
}

/** Pepper&Carrot uses its own two-letter codes; these are the ones that differ from Kuro's. */
const TO_KURO: Record<string, string> = { cn: 'zh', kr: 'ko', mx: 'es-la', pt: 'pt-br', no: 'nb', ph: 'tl' }
const FROM_KURO = Object.fromEntries(Object.entries(TO_KURO).map(([theirs, ours]) => [ours, theirs]))

const CREDITS: Record<string, string> = {
  [EPISODES]: 'Pepper&Carrot by David Revoy, licensed under CC BY 4.0.',
  [STRIPS]: 'MiniFantasyTheater by David Revoy, licensed under CC BY-SA 4.0.'
}

export class PepperCarrotSource implements SourceAdapter {
  readonly id = PEPPERCARROT_SOURCE
  readonly type = 'peppercarrot' as const
  readonly name = 'Pepper&Carrot'
  readonly description = 'Two free, open-licensed fantasy webcomics by David Revoy, in many languages.'
  readonly homepage = 'https://www.peppercarrot.com'
  readonly attribution = 'Pepper&Carrot (CC BY 4.0) and MiniFantasyTheater (CC BY-SA 4.0) by David Revoy.'
  readonly capabilities: Capability[] = [
    'search',
    'metadata',
    'covers',
    'chapters',
    'pages',
    'languages',
    'url',
    'downloads'
  ]
  readonly languages = [
    'en', 'fr', 'de', 'es', 'es-la', 'it', 'pt-br', 'pl', 'nl', 'ru', 'uk', 'ja', 'zh', 'ko', 'id', 'vi', 'tr',
    'ca', 'cs', 'da', 'el', 'eo', 'fa', 'fi', 'he', 'hi', 'hu', 'la', 'lt', 'nb', 'ro', 'sk', 'sl', 'sv', 'tl'
  ]

  private readonly base: string
  private readonly client: HttpClient
  private readonly slots = new Semaphore(4)

  constructor(context: SourceContext, base = 'https://www.peppercarrot.com/0_sources') {
    this.base = base
    this.client = new HttpClient({
      name: 'Pepper&Carrot',
      fetch: context.fetch,
      userAgent: HTTP_USER_AGENT,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000
    })
  }

  async check(signal?: AbortSignal): Promise<void> {
    await this.client.json(`${this.base}/episodes.json`, { signal, retries: 0 })
  }

  matchUrl(url: URL): UrlMatch | null {
    if (!/(?:^|\.)peppercarrot\.com$/i.test(url.hostname)) return null
    const strip = /^\/([a-z]{2})\/miniFantasyTheater\/(\d{3,4})(?:\.html)?$/i.exec(url.pathname)
    if (strip) return { kind: 'chapter', key: `strips-${stripChapter(Number(strip[2]))}/${strip[1]!.toLowerCase()}` }
    if (/miniFantasyTheater/i.test(url.pathname)) return { kind: 'manga', key: STRIPS }
    const episode = /^\/([a-z]{2})\/webcomic\/(ep\d+_[\w-]+?)(?:__\w+)?(?:\.html)?$/i.exec(url.pathname)
    if (episode) return { kind: 'chapter', key: `${episode[2]}/${episode[1]!.toLowerCase()}` }
    return { kind: 'manga', key: EPISODES }
  }

  async mangaOfChapter(chapterKey: string): Promise<string> {
    return chapterKey.startsWith('strips-') ? STRIPS : EPISODES
  }

  credit(key: string): string | null {
    return CREDITS[key] ?? null
  }

  async getManga(key: string): Promise<SourceManga> {
    if (key === EPISODES) {
      const episodes = await this.episodes.latest()
      const languages = new Set(episodes.flatMap((episode) => episode.translated_languages))
      return { ...this.describeEpisodes(), availableLanguages: this.known(languages), latestKey: episodes.at(-1)?.name ?? null }
    }
    if (key === STRIPS) {
      const strips = await this.strips.latest()
      return { ...this.describeStrips(), availableLanguages: this.known(strips.keys()), latestKey: latestStrip(strips) }
    }
    throw new AppError('not-found', 'Pepper&Carrot has no other series.')
  }

  private known(codes: Iterable<string>): string[] {
    return [...codes].map((code) => TO_KURO[code] ?? code).filter((code) => this.languages.includes(code))
  }

  private describeEpisodes(): SourceManga {
    return {
      sourceId: this.id,
      key: EPISODES,
      title: 'Pepper & Carrot',
      altTitles: [
        { lang: 'en', title: 'Pepper & Carrot' },
        { lang: 'fr', title: 'Pepper & Carrot' }
      ],
      originalTitle: null,
      description:
        'Pepper, a young witch, lives with her cat Carrot in a fantasy universe of potions, magic and creatures. ' +
        'An open-source webcomic, free to read, share and remix, supported directly by its readers.',
      authors: ['David Revoy'],
      artists: ['David Revoy'],
      year: 2014,
      status: 'ongoing',
      demographic: null,
      contentRating: 'safe',
      originalLanguage: 'fr',
      availableLanguages: this.languages,
      tags: [
        { id: 'comedy', name: 'Comedy', group: 'genre' },
        { id: 'fantasy', name: 'Fantasy', group: 'genre' },
        { id: 'adventure', name: 'Adventure', group: 'genre' },
        { id: 'magic', name: 'Magic', group: 'theme' },
        { id: 'web-comic', name: 'Web Comic', group: 'format' },
        { id: 'full-color', name: 'Full Color', group: 'format' }
      ],
      // The one without lettering, which the shape of a cover would cut off.
      coverUrl: `${this.base}/ep01_Potion-of-Flight/low-res/gfx-only/gfx_Pepper-and-Carrot_by-David-Revoy_E01.jpg`,
      url: 'https://www.peppercarrot.com/en/webcomics/peppercarrot.html',
      externalIds: {},
      rating: null,
      follows: null,
      latestKey: null,
      volumeOrder: false,
      longStrip: false
    }
  }

  private describeStrips(): SourceManga {
    return {
      ...this.describeEpisodes(),
      key: STRIPS,
      title: 'MiniFantasyTheater',
      altTitles: [{ lang: 'en', title: 'Mini Fantasy Theater' }],
      description:
        'Four-panel jokes set in a fantasy world of witches, dragons and adventurers who made poor choices. ' +
        'Each strip stands on its own, and new ones appear every few weeks.',
      year: 2024,
      originalLanguage: 'en',
      tags: [
        { id: 'comedy', name: 'Comedy', group: 'genre' },
        { id: 'fantasy', name: 'Fantasy', group: 'genre' },
        { id: 'magic', name: 'Magic', group: 'theme' },
        { id: '4-koma', name: '4-Koma', group: 'format' },
        { id: 'web-comic', name: 'Web Comic', group: 'format' },
        { id: 'full-color', name: 'Full Color', group: 'format' }
      ],
      coverUrl: `${this.base}/miniFantasyTheater/low-res/en_003_miniFantasyTheater.jpg`,
      url: 'https://www.peppercarrot.com/en/webcomics/miniFantasyTheater.html'
    }
  }

  async getChapters(key: string, languages: string[]): Promise<SourceChapter[]> {
    if (key === STRIPS) {
      const strips = await this.strips.get()
      return (languages.length ? languages : this.known(strips.keys())).flatMap((language) => {
        const code = FROM_KURO[language] ?? language
        return [...Map.groupBy(strips.get(code) ?? [], stripChapter)].map(([chapter, numbers]) => ({
          key: `strips-${chapter}/${code}`,
          number: String(chapter),
          volume: null,
          title: numbers.length > 1 ? `Strips ${numbers[0]}–${numbers.at(-1)}` : `Strip ${numbers[0]}`,
          language,
          groups: ['David Revoy'],
          pageCount: numbers.length,
          externalUrl: null,
          uploadedAt: null
        }))
      })
    }
    if (key !== EPISODES) return []
    const episodes = await this.episodes.get()
    const wanted = languages.length ? languages : this.known(new Set(episodes.flatMap((episode) => episode.translated_languages)))
    return wanted.flatMap((language) => {
      const code = FROM_KURO[language] ?? language
      return episodes
        .filter((episode) => episode.translated_languages.includes(code))
        .map((episode) => ({
          key: `${episode.name}/${code}`,
          number: String(Number(/^ep(\d+)/.exec(episode.name)?.[1] ?? 0)),
          volume: null,
          title: episode.name.replace(/^ep\d+_/, '').replaceAll('-', ' '),
          language,
          groups: ['David Revoy'],
          pageCount: pageFiles(episode).length,
          externalUrl: null,
          uploadedAt: null
        }))
    })
  }

  grows(chapterKey: string): boolean {
    return chapterKey.startsWith('strips-')
  }

  async openChapter(key: string, quality: ImageQuality): Promise<OpenChapter> {
    const [name = '', code = ''] = key.split('/')
    const size = quality === 'saver' ? 'low-res' : 'hi-res'
    const strip = /^strips-(\d+)$/.exec(name)
    let files: string[] = []
    if (strip) {
      const numbers = ((await this.strips.get()).get(code) ?? []).filter((number) => stripChapter(number) === Number(strip[1]))
      files = numbers.map((number) => `miniFantasyTheater/${size}/${code}_${String(number).padStart(3, '0')}_miniFantasyTheater.jpg`)
    } else {
      const episode = (await this.episodes.get()).find((entry) => entry.name === name)
      if (episode && code) files = pageFiles(episode).map((file) => `${episode.name}/${size}/${code}_${file}`)
    }
    if (files.length === 0) throw new AppError('not-found', 'That episode is no longer listed.')
    return {
      pageCount: files.length,
      page: async (index, signal) => {
        if (!files[index]) throw new AppError('not-found', 'That page does not exist.')
        return this.fetchImage(`${this.base}/${files[index]}`, signal)
      }
    }
  }

  getImage(url: string, _size: 'small' | 'medium' | 'full', signal?: AbortSignal): Promise<ImageData> {
    return this.fetchImage(url, signal)
  }

  ownsImage(url: string): boolean {
    return url.startsWith(`${this.base}/`)
  }

  async search(query: DiscoverQuery): Promise<MangaPage> {
    return searchCollection([this.describeEpisodes(), this.describeStrips()], query)
  }

  async latestKeys(keys: string[]): Promise<Map<string, string | null>> {
    const latest = new Map<string, string | null>()
    if (keys.includes(EPISODES)) latest.set(EPISODES, (await this.episodes.latest()).at(-1)?.name ?? null)
    if (keys.includes(STRIPS)) latest.set(STRIPS, latestStrip(await this.strips.latest()))
    return latest
  }

  private async fetchImage(url: string, signal?: AbortSignal): Promise<ImageData> {
    const { bytes, contentType } = await this.slots.run(() => this.client.bytes(url, { signal }))
    return { bytes, contentType }
  }

  private readonly episodes = new Remembered(async () => {
    const episodes = await this.client.json<Episode[]>(`${this.base}/episodes-v1.json`)
    // Directory names become part of addresses, so anything unexpected is ignored.
    const valid = episodes.filter((episode) => /^ep\d+_[\w-]+$/.test(episode.name) && episode.pages?.['1'])
    if (valid.length === 0) throw new AppError('unavailable', 'Pepper&Carrot sent an empty episode list.')
    return valid
  })

  /** The strips have no index of their own, so the list of files says which exist in which language. */
  private readonly strips = new Remembered(async () => {
    const { text } = await this.client.text(`${this.base}/miniFantasyTheater/low-res/`)
    const strips = new Map<string, number[]>()
    for (const [, code, number] of text.matchAll(/href="([a-z]{2})_(\d{3,4})_miniFantasyTheater\.jpg"/g)) {
      strips.set(code!, [...(strips.get(code!) ?? []), Number(number)])
    }
    if (!strips.has('en')) throw new AppError('unavailable', 'The list of MiniFantasyTheater strips is not available right now.')
    for (const numbers of strips.values()) numbers.sort((a, b) => a - b)
    return strips
  })
}

const stripChapter = (number: number): number => Math.floor((number - 1) / STRIPS_PER_CHAPTER) + 1

const latestStrip = (strips: Map<string, number[]>): string => String(Math.max(...strips.get('en')!))

/** Title card, numbered pages, then the credits. */
function pageFiles(episode: Episode): string[] {
  const numbered = Object.keys(episode.pages)
    .filter((name) => /^\d+$/.test(name))
    .sort((a, b) => Number(a) - Number(b))
  return ['title', ...numbered, 'credits']
    .map((name) => episode.pages[name])
    .filter((file): file is string => typeof file === 'string' && /^[\w.-]+$/.test(file))
}
