/**
 * Finds out how to read a website that was added to the list of sources. Kuro looks around on it the way
 * a visitor would, or follows a source file that came with the entry. Either way a website is only taken
 * on once a chapter of it has really been opened.
 */

import type { Media } from '@main/media/client'
import { imageSize, sniffImage } from '@main/net/images'
import type { SourceContext } from '@main/sources/types'
import { WebSource } from '@main/sources/web'
import { hostKey, isSameSite } from '@main/web/address'
import { describe, refusalOf, type Refusal } from '@main/web/admission'
import type { Web } from '@main/web/client'
import { Explorer, SCRIPTED } from '@main/web/explore'
import { checkSource, parseSourceFile, type SourceFile } from '@main/web/format'
import { Visitor } from '@main/web/visitor'
import { checkRating, ratingOf } from '@shared/content-filter'
import { AppError } from '@shared/errors'
import { EVERYTHING } from '../catalogue/catalogue'
import type { RegistryEntry } from './format'

/** Whatever happens, a website is not asked for more pages than this before it is taken on. */
const MAX_VISITS = 45
const TIME_LIMIT = 5 * 60_000

export interface ExaminerOptions {
  web: Web
  media: Pick<Media, 'join'>
}

/** What speaks against a website, whatever is on it. */
export function refusalFor(url: string): string | null {
  const refusal = refusalOf(url)
  return refusal && REFUSALS[refusal.reason](refusal.name)
}

const REFUSALS: Record<Refusal['reason'], (name: string) => string> = {
  publisher: (name) => `${name} shows its chapters on its own website, and its terms don’t let anyone else show them. Kuro links to the ones it knows of.`,
  unconfirmed: (name) => `Nothing shows that the people who made the comics on ${name} agree to them being there, so Kuro doesn’t read from it.`,
  adult: (name) => `${name} is a website for adults.`
}

/** What becomes of a website that couldn't be taken on. */
export type Outcome =
  /** It doesn't answer, which may well change. */
  | 'later'
  /** It is there, but Kuro doesn't find its way around. Someone can write a source file for it. */
  | 'needs-adapter'
  /** It doesn't want programs on it, or it is nothing for Kuro. */
  | 'rejected'

export function outcomeOf(error: unknown): Outcome {
  if (!(error instanceof AppError)) return 'later'
  if (error.cause === SCRIPTED) return 'needs-adapter'
  switch (error.code) {
    case 'offline':
    case 'unavailable':
    case 'rate-limited':
    case 'cancelled':
      return 'later'
    case 'blocked':
    case 'unauthorised':
      return 'rejected'
    default:
      return 'needs-adapter'
  }
}

export class Examiner {
  constructor(private readonly options: ExaminerOptions) {}

  /** Works out a source file for an entry, and tries it out. `content` is the source file that came with it. */
  async examine(id: string, entry: RegistryEntry, content: string | null, context: SourceContext, stop: AbortSignal): Promise<{ file: SourceFile; visitor: Visitor }> {
    const signal = AbortSignal.any([stop, AbortSignal.timeout(TIME_LIMIT)])
    try {
      return await this.run(id, entry, content, context, signal)
    } catch (error) {
      if (signal.aborted && !stop.aborted) throw new AppError('unavailable', 'Kuro needed too long to look around, so it stopped.', { cause: error })
      throw error
    }
  }

  private async run(id: string, entry: RegistryEntry, content: string | null, context: SourceContext, signal: AbortSignal): Promise<{ file: SourceFile; visitor: Visitor }> {
    const visitor = new Visitor({
      name: hostKey(new URL(entry.url)),
      site: new URL('/', entry.url).href,
      fetch: context.fetch,
      timeoutMs: () => context.settings().advanced.requestTimeoutSeconds * 1000,
      requestsPerSecond: entry.requestsPerSecond
    })
    visitor.limit = MAX_VISITS
    const found = content === null ? describe((await new Explorer(visitor, this.options.web, () => undefined, signal).explore(entry.url)).file, entry.url) : this.fromFile(content, entry)
    // It may have led somewhere else.
    const refusal = refusalFor(found.site)
    if (refusal) throw new AppError('blocked', refusal)
    const file = checkSource(finish(found, id, entry))
    if (checkRating(ratingOf([], file.rating ?? null), 'teen') !== 'allowed') throw new AppError('blocked', 'It is rated for adults.')
    visitor.requests = 0
    await this.tryOut(file, context, visitor, signal)
    return { file, visitor }
  }

  private fromFile(content: string, entry: RegistryEntry): SourceFile {
    const file = parseSourceFile(content)
    if (!isSameSite(file.site, entry.url)) throw new AppError('invalid', `Its source file is about ${hostKey(new URL(file.site))} and not about ${hostKey(new URL(entry.url))}.`)
    return file
  }

  /** Does what a reader would do: looks at the list, opens a series and a chapter, and wants to see a page. */
  private async tryOut(file: SourceFile, context: SourceContext, visitor: Visitor, signal: AbortSignal): Promise<void> {
    const { web, media } = this.options
    const memory = { read: async () => null, write: async () => undefined }
    const trial = new WebSource(context, { id: 'trial', name: file.name, file, web, media, visitor, memory, glance: true })
    const isSingle = file.titles?.length === 1
    const listed = trial.capabilities.includes('browse') && !isSingle ? (await trial.search({ ...EVERYTHING, limit: 30 }, signal)).items : []
    const example = file.titles?.[0]?.address ?? file.example
    const keys = [...new Set([example && trial.matchUrl(new URL(example))?.key, ...listed.slice(0, 3).map(({ key }) => key)])].filter((key) => key !== undefined && key !== '')
    let failure: unknown = new AppError('not-found', 'Kuro found no series there.')
    for (const key of keys.slice(0, 3)) {
      try {
        await trial.getManga(key!, signal)
        const chapters = await trial.getChapters(key!, [], signal)
        if (chapters.length === 0) throw new AppError('not-found', 'Kuro found no chapters there.')
        // The middle of a series is the most typical part of it.
        const open = await trial.openChapter(chapters[Math.floor(chapters.length / 2)]!.key)
        const { bytes } = await open.page(0, signal)
        if (!sniffImage(bytes) || !imageSize(bytes)) throw new AppError('not-found', 'Kuro found chapters there, but no pages in them.')
        return
      } catch (error) {
        signal.throwIfAborted()
        failure = error
      }
    }
    throw failure
  }
}

/** What the entry says counts for more than what the website does. */
const finish = (file: SourceFile, id: string, { name, rating, language, originalLanguage, requestsPerSecond }: RegistryEntry): SourceFile => ({
  ...file,
  id: id.replace(/^web-/, ''),
  name: name ?? file.name,
  ...(rating && { rating }),
  ...(language && { language }),
  ...(originalLanguage && { originalLanguage }),
  ...(requestsPerSecond && { requestsPerSecond })
})
