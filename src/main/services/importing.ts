/** Adding series by pasting the address of their page. */

import { chapterName, groupChapters } from '@shared/chapters'
import { AppError, isAbort, toAppError } from '@shared/errors'
import { remoteImageUrl, splitId } from '@shared/ids'
import { publisherOf } from '@shared/publishers'
import { websiteFor } from '@shared/websites'
import type { ImportCandidate, ImportOutcome, ImportRequest } from '@shared/types'
import type { EventHub } from '../core/events'
import { log } from '../core/log'
import type { DbClient } from '../db/database'
import { Semaphore } from '../net/limiter'
import type { SourceRegistry } from '../sources/registry'
import type { CatalogueService } from './catalogue'
import type { ImageService } from './images'

const MAX_ADDRESSES = 50

/** Finds web addresses in pasted text, however they are separated. */
export function findAddresses(text: string): string[] {
  const found = new Set<string>()
  for (const token of text.split(/[\s,<>"'|]+/)) {
    const trimmed = token.replace(/[).;\]]+$/, '')
    if (/^https?:\/\/[^/]+/i.test(trimmed)) found.add(trimmed)
    else if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S+$/i.test(trimmed) || (/^[\w.-]+\/?$/.test(trimmed) && websiteFor(`https://${trimmed}`))) found.add(`https://${trimmed}`)
  }
  return [...found]
}

export class ImportService {
  constructor(
    private readonly db: DbClient,
    private readonly sources: SourceRegistry,
    private readonly catalogue: CatalogueService,
    private readonly images: ImageService,
    private readonly events: EventHub
  ) {}

  async resolve(text: string): Promise<ImportCandidate[]> {
    const addresses = findAddresses(text)
    if (addresses.length === 0) {
      throw new AppError('invalid', 'Paste the full address of a manga page, for example https://mangadex.org/title/…')
    }
    const chosen = addresses.slice(0, MAX_ADDRESSES)
    const slots = new Semaphore(3)
    let done = 0
    const report = (label: string, finished = false) =>
      this.events.emit('task:progress', { task: 'import', done, total: chosen.length, label, finished })
    report('')
    const candidates = await Promise.all(
      chosen.map((address) =>
        slots.run(async () => {
          const candidate = await this.resolveOne(address)
          done += 1
          report(candidate.manga?.title ?? address)
          return candidate
        })
      )
    )
    report('', true)
    // The same series pasted twice, or as a title and a chapter link, only needs one entry.
    const seen = new Set<string>()
    return candidates.filter((candidate) => {
      const id = candidate.manga?.id
      if (!id) return true
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
  }

  private async resolveOne(address: string): Promise<ImportCandidate> {
    const candidate: ImportCandidate = {
      input: address,
      state: 'error',
      addable: false,
      message: null,
      manga: null,
      sourceName: null,
      duplicates: [],
      chapterKey: null,
      suggestedLanguage: null
    }
    try {
      const found = this.sources.match(address)
      if (!found) {
        const site = websiteFor(address)
        const { isShared } = this.sources
        const isPublisher = publisherOf(address) !== null
        if (site && (isPublisher || !isShared)) {
          return {
            ...candidate,
            state: 'website',
            sourceName: site.name,
            message: isPublisher
              ? `${site.name} opens ${isShared ? 'in a tab of its own' : 'inside Kuro'}. If you find the series in Search and read it from there, Kuro remembers where you are.`
              : `${site.name} opens in your browser. Save this link in Sources, with a note of where you are.`
          }
        }
        const owner = this.sources.owner(address)
        const host = new URL(address).hostname.replace(/^www\./, '')
        return {
          ...candidate,
          state: 'unsupported',
          // One's own source may have been built from too little, or the website has more than one comic.
          addable: !isShared && (!owner || owner.type === 'web'),
          sourceName: owner?.name ?? host,
          message: owner
            ? `That isn’t the address of a series on ${owner.name}. Open the series there and copy its address.`
            : isShared
              ? `${host} isn’t one of the sources Kuro reads from here. The series may still be there: look for its title in Search.`
              : `Kuro doesn’t know ${host} yet. Add it as a source to read it here, or save the link and open it in your browser.`
        }
      }
      const { adapter, match } = found
      candidate.sourceName = this.sources.name(adapter.id)
      let { key } = match
      if (match.kind === 'chapter') {
        if (!adapter.mangaOfChapter) throw new AppError('invalid', 'Paste the address of the manga’s main page instead.')
        key = await adapter.mangaOfChapter(match.key)
        candidate.chapterKey = match.key
      }
      const { id, manga } = await this.catalogue.fetch(adapter.id, key)
      const titles = [manga.title, ...manga.altTitles.map((entry) => entry.title)]
      return {
        ...candidate,
        state: 'ready',
        manga: { ...manga, id, cover: manga.coverUrl ? remoteImageUrl(adapter.id, manga.coverUrl) : null },
        duplicates: await this.db.manga.duplicates(id, titles),
        suggestedLanguage: this.catalogue.chooseLanguages(manga)[0] ?? manga.availableLanguages[0] ?? null
      }
    } catch (error) {
      if (isAbort(error)) throw error
      return { ...candidate, message: toAppError(error).message }
    }
  }

  /** Chapter numbers to choose from when importing a series that is already half read. */
  async chapterNumbers(id: string, language: string): Promise<string[]> {
    await this.catalogue.syncChapters(id, [language])
    const details = await this.db.manga.details(id)
    const chapters = await this.db.chapters.list(id, [language], details?.volumeOrder)
    return groupChapters(chapters, details?.volumeOrder)
      .map((group) => group.number)
      .filter((number): number is string => number !== null)
  }

  async commit(items: ImportRequest[]): Promise<ImportOutcome[]> {
    const outcomes: ImportOutcome[] = []
    for (const [index, item] of items.entries()) {
      const report = (finished: boolean, label: string) =>
        this.events.emit('task:progress', { task: 'import', done: index + (finished ? 1 : 0), total: items.length, label, finished: false })
      const title = (await this.db.manga.card(item.id))?.title ?? 'Manga'
      report(false, title)
      try {
        outcomes.push(await this.commitOne(item))
      } catch (error) {
        log.warn('import', 'could not add a series', error)
        outcomes.push({
          input: item.id,
          ok: false,
          mangaId: null,
          title,
          chapterId: null,
          message: toAppError(error).message
        })
      }
      report(true, title)
    }
    this.events.emit('task:progress', { task: 'import', done: items.length, total: items.length, label: '', finished: true })
    this.events.changed(['library', 'manga', 'chapters', 'collections'], outcomes.flatMap((outcome) => outcome.mangaId ?? []))
    return outcomes
  }

  private async commitOne(item: ImportRequest): Promise<ImportOutcome> {
    const { sourceId, key } = splitId(item.id)
    if (!(await this.db.manga.row(item.id))) await this.catalogue.fetch(sourceId, key)
    let warning: string | null = null
    try {
      await this.catalogue.syncChapters(item.id, item.languages)
    } catch (error) {
      // The series is still worth keeping; its chapters can be fetched again from its page.
      warning = `Added, but the chapter list could not be loaded. ${toAppError(error).message}`
    }
    if (item.languages.length) await this.db.manga.setLanguages(item.id, item.languages)
    await this.db.manga.add(item.id, item.status)
    if (item.favourite) await this.db.manga.setFavourite([item.id], true)
    if (item.edits) await this.db.manga.setEdits(item.id, item.edits)
    for (const collection of item.collectionIds) await this.db.collections.setMembers(collection, [item.id], [])
    if (item.currentChapter) await this.db.chapters.setReadBelow(item.id, item.currentChapter)
    await this.db.manga.recount([item.id])
    // Fetch the cover now so it is there when the connection isn't.
    void this.images.cover(item.id, 'medium').catch(() => undefined)

    const details = (await this.db.manga.details(item.id))!
    const chapters = await this.db.chapters.list(item.id, details.selectedLanguages, details.volumeOrder)
    const next = chapters.find((chapter) => chapter.id === details.continueChapterId)
    if (!warning && chapters.length > 0 && !next && details.readCount === 0) {
      warning = 'Added, but none of its chapters in this language can be read in Kuro at the moment.'
    }
    return {
      input: item.id,
      ok: true,
      mangaId: item.id,
      title: details.title,
      chapterId: next?.id ?? null,
      message: warning ?? (next ? `Ready at ${chapterName(next)}.` : null)
    }
  }
}
