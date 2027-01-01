/**
 * Adding sources of one's own, from the address of a website or from a source file. Either way the
 * result is tried out with the same code that reads it later, so what the preview shows is real.
 */

import { chapterName } from '@shared/chapters'
import { checkRating, ratingOf, verdictMessage } from '@shared/content-filter'
import { AppError, isAbort, toAppError } from '@shared/errors'
import { plural } from '@shared/format'
import { makeId, previewUrl, remoteImageUrl, TRIAL_SOURCE } from '@shared/ids'
import { withScheme } from '@shared/opds-servers'
import { publisherOf } from '@shared/publishers'
import { SUGGESTIONS, type Suggestion } from '@shared/suggestions'
import type { DiscoverQuery, SourceCheck, SourceChoice, SourceDraft, SourceInfo } from '@shared/types'
import { websiteFor } from '@shared/websites'
import type { EventHub } from '../core/events'
import type { Media } from '../media/client'
import type { SourceRegistry } from '../sources/registry'
import type { ImageData, OpenChapter, SourceContext } from '../sources/types'
import { WebSource } from '../sources/web'
import { addressKey, AddressPattern, hostKey, tidyAddress } from '../web/address'
import type { Web } from '../web/client'
import { Explorer, type Exploration } from '../web/explore'
import { parseSourceFile, renamed, sourceIdFor, writeSourceFile, type SourceFile } from '../web/format'
import { Visitor } from '../web/visitor'

/** Names of the pictures of pages that are only kept while a source is being looked at. */
export const PREVIEW_PREFIX = 'source-'
const PREVIEW_WIDTH = 420
const PREVIEW_PAGES = 3
/** Whatever happens, a website is not asked for more pages than this before it is added. */
const MAX_VISITS = 45

export interface SourceMakerOptions {
  sources: SourceRegistry
  context: SourceContext
  web: Web
  media: Pick<Media, 'join' | 'resize'>
  events: EventHub
}

interface Draft {
  token: string
  file: SourceFile
  origin: 'website' | 'file'
  /** Where it came from: the address someone pasted, or that of the file. */
  link: string | null
  /** The series the address led to, which is most likely what someone is after. */
  wanted: string | null
  /** What else the website could have meant, unless a file has said it already. */
  exploration: Exploration | null
  visitor: Visitor
  /** A chapter could be read when it was tried out. */
  works: boolean
}

export class SourceMaker {
  private draft: Draft | null = null
  private running: AbortController | null = null
  private readonly previews = new Map<string, ImageData>()

  constructor(private readonly options: SourceMakerOptions) {}

  // ─── Looking ──────────────────────────────────────────────────────────────

  /** Takes the address of a website, a series, a chapter or a source file, or the text of such a file. */
  look(text: string): Promise<SourceDraft> {
    return this.run(async (signal) => {
      if (/^\s*[[{]/.test(text)) return this.fromFile(parseSourceFile(text), null, 'file', signal)
      const address = /^\S+$/.test(text.trim()) ? tidyAddress(withScheme(text.trim())) : null
      if (!address || !/[.:]/.test(new URL(address).hostname)) {
        throw new AppError('invalid', 'Paste the address of a website, of a series on it, or of a source file.')
      }
      this.assertAddable(address)
      this.assertPermitted(suggestionOn(address)?.rating)
      const visitor = this.visitorFor(address)
      this.report('Opening the page')
      const reply = await visitor.page(address, 60_000, signal)
      if (/^\s*[[{]/.test(reply.text)) return this.fromFile(parseSourceFile(reply.text), address, 'file', signal)
      this.assertAddable(reply.url)
      const exploration = await this.explorer(visitor, signal).explore(address)
      const file = this.withFreeId(describe(exploration.file, address))
      return this.present({ file, origin: 'website', link: address, wanted: wantedBy(reply.url, file), exploration, visitor }, signal)
    })
  }

  /** The same for a file someone has chosen. */
  read(content: string): Promise<SourceDraft> {
    return this.run((signal) => this.fromFile(parseSourceFile(content), null, 'file', signal))
  }

  /** Shows a source that is there already, for changing its name or seeing whether it still works. */
  review(id: string): Promise<SourceDraft> {
    return this.run((signal) => {
      const { file, link, origin } = this.options.sources.webEntry(id)
      return this.fromFile(file, link, origin, signal)
    })
  }

  /** The same website with another list of chapters or another group of pictures. */
  choose(token: string, kind: 'chapters' | 'pictures', index: number): Promise<SourceDraft> {
    return this.run(async (signal) => {
      const { token: _, ...draft } = this.current(token)
      if (!draft.exploration) throw new AppError('invalid', 'This source has no other choices.')
      const exploration = await this.explorer(draft.visitor, signal).change(draft.exploration, kind === 'chapters' ? { chapters: index } : { pictures: index })
      return this.present({ ...draft, file: { ...describe(exploration.file, draft.link ?? draft.file.site), id: draft.file.id }, exploration }, signal)
    })
  }

  /** Ends what is going on. What was found before that is still good. */
  stop(): void {
    this.running?.abort()
    this.running = null
  }

  /** Ends it for good, and forgets everything. */
  cancel(): void {
    this.stop()
    this.draft = null
    this.previews.clear()
    this.options.sources.trial = null
  }

  /** One look at a time: a new one ends the one before. */
  private async run(work: (signal: AbortSignal) => Promise<SourceDraft>): Promise<SourceDraft> {
    this.running?.abort()
    const controller = new AbortController()
    this.running = controller
    try {
      return await work(controller.signal)
    } catch (error) {
      if (controller.signal.aborted && !isAbort(error)) throw new AppError('cancelled', 'Cancelled.', { cause: error })
      throw error
    } finally {
      if (this.running === controller) {
        this.running = null
        this.report('', true)
      }
    }
  }

  private report(label: string, finished = false): void {
    this.options.events.emit('task:progress', { task: 'source', done: 0, total: 0, label, finished })
  }

  private explorer(visitor: Visitor, signal: AbortSignal): Explorer {
    // However much was looked at before, every new question may take a few more pages.
    visitor.requests = 0
    return new Explorer(visitor, this.options.web, (label) => this.report(label), signal)
  }

  private visitorFor(address: string, requestsPerSecond?: number): Visitor {
    const { context } = this.options
    const visitor = new Visitor({
      name: hostKey(new URL(address)),
      site: new URL('/', address).href,
      fetch: context.fetch,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
      requestsPerSecond
    })
    visitor.limit = MAX_VISITS
    return visitor
  }

  private current(token: string): Draft {
    if (this.draft?.token !== token) throw new AppError('not-found', 'That preview is out of date. Look at the website again.')
    return this.draft
  }

  // ─── What can't be added ──────────────────────────────────────────────────

  private assertAddable(address: string): void {
    const publisher = publisherOf(address)
    if (publisher) {
      throw new AppError('blocked', `${publisher.name} is part of Kuro already. Its website opens inside Kuro just as it is, and many of its series come up in Search.`)
    }
    const site = websiteFor(address)
    if (site) {
      throw new AppError(
        'blocked',
        `Kuro only reads comics that their creators or publishers put online, and it can’t tell that from ${site.name}. It stays in your browser: you can open and search it from Sources, and save links to it.`
      )
    }
    const host = hostKey(new URL(address))
    if (ADULT.test(host)) throw new AppError('blocked', `${host} is a website for adults, so Kuro doesn’t add it.`)
    const known = this.options.sources.owner(address)
    if (known && known.type !== 'web') {
      throw new AppError('invalid', `${known.name} is already part of Kuro. To add a series from it, paste its address in Add manga.`)
    }
  }

  /** Adding something that the content filter then keeps out would only be puzzling. */
  private assertPermitted(rating: SourceFile['rating']): void {
    const message = verdictMessage(checkRating(ratingOf([], rating ?? null), this.options.context.settings().sources.contentFilter))
    if (message) throw new AppError('blocked', message)
  }

  /** Two comics on one website are two sources, but the same one looked at twice is not. */
  private withFreeId(file: SourceFile): SourceFile {
    const known = this.options.sources.webEntries().find((other) => other.file.id === file.id)?.file
    const [mine, theirs] = [file.titles?.[0]?.address, known?.titles?.[0]?.address]
    return mine && theirs && addressKey(mine) !== addressKey(theirs) ? { ...file, id: sourceIdFor(mine, true) } : file
  }

  // ─── Trying it out ────────────────────────────────────────────────────────

  private fromFile(file: SourceFile, link: string | null, origin: Draft['origin'], signal: AbortSignal): Promise<SourceDraft> {
    this.assertAddable(file.site)
    if (!this.options.sources.webEntries().some((other) => other.file.id === file.id)) this.assertPermitted(file.rating)
    const wanted = file.titles?.length === 1 ? file.titles[0]!.address : null
    return this.present({ file, origin, link, wanted, exploration: null, visitor: this.visitorFor(file.site, file.requestsPerSecond) }, signal)
  }

  private async present(draft: Omit<Draft, 'token' | 'works'>, signal: AbortSignal): Promise<SourceDraft> {
    const { sources, context, web, media } = this.options
    const { file, exploration, visitor } = draft
    const memory = { read: async () => null, write: async () => undefined }
    const trial = new WebSource(context, { id: TRIAL_SOURCE, name: file.name, file, web, media, visitor, memory, glance: true })
    const token = crypto.randomUUID()
    this.report('Trying it out')
    const tried = await this.tryOut(trial, file, token, signal)
    signal.throwIfAborted()
    trial.trust(exploration?.pictures.choices.flatMap(({ pictures }) => pictures.slice(0, 2)) ?? [])
    sources.trial = trial
    this.draft = { ...draft, token, works: tried.sample !== null && tried.sample.pages > 0 }
    // Until now, someone could have gone back to the pictures from before.
    for (const name of this.previews.keys()) if (!name.includes(token)) this.previews.delete(name)
    const id = `web-${file.id}`
    const existing = sources.webEntries().find((other) => other.id === id)
    return {
      token,
      origin: draft.origin,
      name: file.name,
      host: hostKey(new URL(file.site)),
      site: file.site,
      link: draft.link,
      description: file.description ?? null,
      madeBy: file.madeBy ?? null,
      language: file.language ?? null,
      replaces: existing ? { id, name: existing.name } : null,
      single: file.titles?.length === 1,
      ...tried,
      choices: exploration ? choicesOf(exploration) : { chapters: [], pictures: [] }
    }
  }

  /** Does everything a reader would do: lists, searches, opens a series and reads the start of a chapter. */
  private async tryOut(trial: WebSource, file: SourceFile, token: string, signal: AbortSignal): Promise<Pick<SourceDraft, 'checks' | 'titles' | 'sample'>> {
    const checks: SourceCheck[] = []
    const attempt = async <T>(id: SourceCheck['id'], work: () => Promise<{ detail: string; value: T }>): Promise<T | null> => {
      try {
        const { detail, value } = await work()
        checks.push({ id, ok: true, detail })
        return value
      } catch (error) {
        signal.throwIfAborted()
        checks.push({ id, ok: false, detail: toAppError(error).message })
        return null
      }
    }

    const isSingle = file.titles?.length === 1
    const listed = trial.capabilities.includes('browse') && !isSingle
      ? await attempt('list', async () => {
          const { items, total } = await trial.search(EVERYTHING, signal)
          if (items.length === 0) throw new AppError('not-found', 'The list of series is empty.')
          return { value: items, detail: `${plural(items.length, 'series', 'series')}${total > items.length ? ' on the first page' : ''}` }
        })
      : null

    const example = file.titles?.[0]?.address ?? file.example
    const key = (example && trial.matchUrl(new URL(example))?.key) || listed?.[0]?.key
    const sample = key ? await this.trySeries(trial, key, token, attempt, signal) : null

    if (file.search) {
      await attempt('search', async () => {
        const words = (sample?.title ?? listed?.[0]?.title ?? '').replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim().split(/\s+/)
        const text = words.slice(0, 3).join(' ') || 'a'
        const { items } = await trial.search({ ...EVERYTHING, text }, signal)
        if (items.length === 0) throw new AppError('not-found', `Searching for “${text}” found nothing.`)
        return { value: true, detail: `Finds “${text}”` }
      })
    } else if (trial.capabilities.includes('search') && !file.titles) checks.push({ id: 'search', ok: true, detail: 'Kuro searches the list by itself' })
    return {
      checks: checks.toSorted((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)),
      titles: (listed ?? []).slice(0, 12).map(({ title, coverUrl }) => ({ title, cover: coverUrl ? remoteImageUrl(TRIAL_SOURCE, coverUrl) : null })),
      sample
    }
  }

  private async trySeries(
    trial: WebSource,
    key: string,
    token: string,
    attempt: <T>(id: SourceCheck['id'], work: () => Promise<{ detail: string; value: T }>) => Promise<T | null>,
    signal: AbortSignal
  ): Promise<SourceDraft['sample']> {
    const manga = await attempt('series', async () => {
      const value = await trial.getManga(key, signal)
      return { value, detail: value.title }
    })
    if (!manga) return null
    const chapters = await attempt('chapters', async () => {
      const value = await trial.getChapters(key, [], signal)
      if (value.length === 0) throw new AppError('not-found', 'The list of chapters is empty.')
      return { value, detail: `${trial.isCut ? 'More than ' : ''}${plural(value.length, 'chapter')}` }
    })
    const sample: NonNullable<SourceDraft['sample']> = {
      title: manga.title,
      cover: manga.coverUrl ? remoteImageUrl(TRIAL_SOURCE, manga.coverUrl) : null,
      description: manga.description.slice(0, 600),
      chapters: chapters?.length ?? 0,
      first: chapters?.[0] ? chapterName(chapters[0]) : null,
      last: chapters && chapters.length > 1 ? chapterName(chapters.at(-1)!) : null,
      pages: 0,
      pictures: []
    }
    if (!chapters) return sample
    await attempt('pages', async () => {
      this.report('Reading the first pages')
      // The middle of a series is the most typical part of it.
      const chosen = [...new Set([chapters[Math.floor(chapters.length / 2)]!, chapters[0]!])]
      let failure: unknown = null
      for (const chapter of chosen) {
        try {
          const open = await trial.openChapter(chapter.key)
          sample.pictures = await this.readStart(open, token, signal)
          sample.pages = open.pageCount
          return { value: true, detail: `${plural(open.pageCount, 'page')} in ${chapterName(chapter)}` }
        } catch (error) {
          signal.throwIfAborted()
          failure = error
        }
      }
      throw failure
    })
    return sample
  }

  /** Small copies of the first pages, which also proves that they are pictures. */
  private async readStart(chapter: OpenChapter, token: string, signal: AbortSignal): Promise<string[]> {
    return Promise.all(
      Array.from({ length: Math.min(chapter.pageCount, PREVIEW_PAGES) }, async (_, index) => {
        const { bytes } = await chapter.page(index, signal)
        const small = await this.options.media.resize(bytes, PREVIEW_WIDTH)
        const name = `${PREVIEW_PREFIX}${token}-${index}`
        this.previews.set(name, { bytes: small.bytes, contentType: small.type })
        return previewUrl(name)
      })
    )
  }

  preview(name: string): ImageData {
    const image = this.previews.get(name)
    if (!image) throw new AppError('not-found', 'That preview is gone.')
    return image
  }

  // ─── Keeping it ───────────────────────────────────────────────────────────

  /** Stores the source, and says which series to open next if the address was about one. */
  async add(token: string, name: string): Promise<{ id: string; sources: SourceInfo[]; mangaId: string | null }> {
    const { file, link, origin, wanted, works, visitor } = this.current(token)
    const { id, sources } = await this.options.sources.saveWeb({ file: renamed(file, name.trim() || file.name), link, origin, works, visitor })
    this.cancel()
    const key = wanted && this.options.sources.find(id)?.matchUrl(new URL(wanted))?.key
    return { id, sources, mangaId: key ? makeId(id, key) : null }
  }

  export(id: string): { name: string; content: string } {
    const { file } = this.options.sources.webEntry(id)
    return { name: `${file.id}.kuro-source.json`, content: writeSourceFile(file) }
  }
}

const suggestionOn = (address: string): Suggestion | undefined => SUGGESTIONS.find((suggestion) => hostKey(new URL(suggestion.address)) === hostKey(new URL(address)))

/** What Kuro knows about the comics it suggests itself is better than what their websites say. */
function describe(file: SourceFile, address: string): SourceFile {
  const known = suggestionOn(address)
  if (!known) return file
  const { name, by, description, rating } = known
  // Another address on the same website may be about something else, but it is meant for the same people.
  if (addressKey(known.address) !== addressKey(address)) return { ...file, rating }
  const [comic, ...others] = file.titles ?? []
  const isSingle = comic !== undefined && others.length === 0
  return { ...file, name, description, rating, ...(isSingle && { titles: [{ ...comic, title: name, authors: [by], description: comic.description ?? description }] }) }
}

/** Names that leave no doubt about what is on a website. */
const ADULT = /hentai|porn|nsfw|rule34|(?:^|[.-])xxx|xxx(?:$|[.-])|(?:^|\.)18(?:comic|manga|toon|mh)/i

const ORDER: SourceCheck['id'][] = ['list', 'search', 'series', 'chapters', 'pages']

const EVERYTHING: DiscoverQuery = {
  includedTags: [],
  excludedTags: [],
  tagMode: 'AND',
  status: [],
  demographics: [],
  year: null,
  originalLanguages: [],
  onlyReadable: false,
  sort: 'relevance',
  offset: 0,
  limit: 30
}

/** The series someone wants to see next, unless they pointed at a list or the whole website. */
function wantedBy(address: string, { titles, example, chapters, site }: SourceFile): string | null {
  if (titles) return titles[0]?.address ?? null
  if (!example) return null
  const isChapter = chapters?.address !== undefined && new AddressPattern(chapters.address, site, example).match(address) !== null
  return isChapter || addressKey(address) === addressKey(example) ? example : null
}

const choicesOf = ({ chapterLists, pictures }: Exploration): SourceDraft['choices'] => ({
  chapters: chapterLists.choices.map(
    (kind, index): SourceChoice => ({
      label: kind.samples.map(({ name }) => name).filter(Boolean).slice(0, 3).join(' · ') || kind.pattern,
      detail: plural(kind.addresses.length, 'link'),
      pictures: [],
      chosen: index === chapterLists.chosen
    })
  ),
  pictures: pictures.choices.map(
    (group, index): SourceChoice => ({
      label: plural(group.pictures.length, 'picture'),
      detail: group.selector ?? '',
      pictures: group.pictures.slice(0, 2).map((address) => remoteImageUrl(TRIAL_SOURCE, address)),
      chosen: index === pictures.chosen
    })
  )
})
