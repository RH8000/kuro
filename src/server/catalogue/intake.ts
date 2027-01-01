/**
 * Turns what the sources say into one catalogue: finds the edition each of their titles belongs to,
 * describes it in the words of all of them, and works out how much of it can be read.
 */

import { createHash } from 'node:crypto'
import { setImmediate as breathe } from 'node:timers/promises'
import { checkTitle } from '@shared/content-filter'
import { KURO_SOURCE } from '@shared/ids'
import type { SourceManga } from '@shared/types'
import { findMatch, kindOf, namesOf, type Match } from './match'
import { coverageByLanguage, mergeChapters, mergeDetails, type MergedChapter, type Part } from './merge'
import { coverRef, editionIdFor } from './refs'
import type { ChapterList, Listing, Store } from './store'

const MAX_LISTS = 300
const MAX_MERGED = 200

/** A title somebody with a say in it wants to be left out. */
export interface HiddenTitle {
  sourceId: string
  key: string
  title: string
  reason: string
  at: number
}

/** Its chapters have been listed, and one of them has been opened where that is possible. */
export const isSettled = (listing: Listing): boolean => listing.chapterHash !== null && (listing.proof !== null || listing.proveAt === null)

/** Whether the chapters in a language have been looked at, or there is nothing to look at. */
export const hasLanguage = ({ languages, details, chapterHash }: Listing, language: string): boolean =>
  (chapterHash !== null && (languages === null || languages.includes(language))) || !details.availableLanguages.includes(language)

export class Intake {
  /** Lists of chapters that were unpacked a moment ago. */
  private readonly lists = new Map<string, { hash: string | null; list: ChapterList }>()
  private readonly merged = new Map<string, { signature: string; chapters: MergedChapter[] }>()
  private hidden: Set<string> | null = null

  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now
  ) {}

  // ─── Titles ───────────────────────────────────────────────────────────────

  /**
   * Takes in what a source says about a title and returns the edition it belongs to. That is null for
   * titles Kuro never shows, and for those of which only a name in a list is known so far: a name is
   * not enough to tell whether two things are the same.
   */
  take(manga: SourceManga, full: boolean): string | null {
    const verdict = checkTitle(manga, 'teen')
    if (verdict === 'adult' || verdict === 'restricted' || this.isHidden(manga.sourceId, manga.key)) {
      this.forget(manga.sourceId, manga.key)
      return null
    }
    const { changed } = this.store.describe(manga, full)
    const listing = this.store.listing(manga.sourceId, manga.key)!
    if (listing.describedAt === null) return null
    if (listing.editionId !== null && !changed) return listing.editionId
    return this.settle(listing)
  }

  /** Takes in a whole list, and lets others have their turn in between. */
  async takeAll(items: readonly SourceManga[], full: boolean): Promise<void> {
    for (let start = 0; start < items.length; start += 10) {
      this.store.sql.transaction(() => items.slice(start, start + 10).forEach((manga) => this.take(manga, full)))
      await breathe()
    }
  }

  /** Finds the place of a title in the catalogue. */
  private settle(listing: Listing): string {
    const { sourceId, key, details, editionId } = listing
    const isAlone = editionId !== null && this.store.listingsOf(editionId).length <= 1
    // A title that shares an edition stays there. One that is alone may turn out to be known by another name.
    const match = editionId === null || isAlone ? this.match(details) : null
    if (match && match.id !== editionId) {
      this.store.patchListing(sourceId, key, { editionId: match.id })
      if (editionId !== null) {
        this.store.addAlias(editionId, match.id)
        this.store.removeEdition(editionId)
      }
      this.rebuild(match.id)
      this.reckon(match.id)
      return match.id
    }
    const id = editionId ?? editionIdFor(sourceId, key)
    const isNew = editionId === null && !this.store.edition(id)
    // A listing can only point at an edition that is there.
    if (isNew) this.store.saveEdition(id, kindOf(details), this.describe(id, [listing]), details.createdAt ?? this.now())
    if (editionId === null) this.store.patchListing(sourceId, key, { editionId: id })
    if (!isNew) this.rebuild(id)
    return id
  }

  private match(title: SourceManga): Match | null {
    const own = new Set(namesOf(title).map((name) => name.bare))
    return findMatch(
      title,
      this.store.candidates(title).map(({ edition, linked }) => ({
        id: edition.id,
        kind: edition.kind,
        details: edition.details,
        linked,
        shared: [...new Set(namesOf(edition.details).map((name) => name.bare))].filter((bare) => own.has(bare))
      }))
    )
  }

  private describe(editionId: string, listings: readonly Listing[]): SourceManga {
    const details = mergeDetails(editionId, KURO_SOURCE, listings.map((listing) => listing.details))
    const withCover = listings.find((listing) => listing.details.coverUrl)
    return { ...details, coverUrl: withCover ? coverRef(withCover.sourceId, withCover.key, withCover.details.coverUrl!) : null }
  }

  /** Puts the description of an edition together again, or drops it when no source has it any more. */
  rebuild(editionId: string): void {
    const listings = this.store.listingsOf(editionId)
    const [main] = listings
    if (!main) {
      this.store.removeEdition(editionId)
      return
    }
    const created = listings.map((listing) => listing.details.createdAt).filter((at): at is number => typeof at === 'number')
    this.store.saveEdition(editionId, kindOf(main.details), this.describe(editionId, listings), created.length ? Math.min(...created) : (this.store.edition(editionId)?.createdAt ?? this.now()))
  }

  /** A source doesn't have a title any more. */
  forget(sourceId: string, key: string): void {
    const listing = this.store.listing(sourceId, key)
    if (!listing) return
    this.store.removeListing(sourceId, key)
    if (listing.editionId) this.refresh(listing.editionId)
  }

  /** Takes a source and everything it had out of the catalogue. */
  drop(sourceId: string, entirely: boolean): void {
    const touched = entirely ? this.store.removeSource(sourceId) : this.store.removeTitles(sourceId)
    for (const id of touched) this.refresh(id)
  }

  refresh(editionId: string): void {
    this.rebuild(editionId)
    this.reckon(editionId)
  }

  // ─── Titles nobody may see ────────────────────────────────────────────────

  hiddenTitles(): HiddenTitle[] {
    return this.store.fact<HiddenTitle[]>('hidden') ?? []
  }

  private isHidden(sourceId: string, key: string): boolean {
    this.hidden ??= new Set(this.hiddenTitles().map((title) => `${title.sourceId}/${title.key}`))
    return this.hidden.has(`${sourceId}/${key}`)
  }

  /** Takes an edition out of the catalogue for good, whichever sources have it. */
  hide(editionId: string, reason: string): void {
    const edition = this.store.edition(editionId)
    if (!edition) return
    const own = this.store.listingsOf(edition.id).map(({ sourceId, key }): HiddenTitle => ({ sourceId, key, title: edition.details.title, reason, at: this.now() }))
    this.store.saveFact('hidden', [...this.hiddenTitles(), ...own])
    this.hidden = null
    for (const { sourceId, key } of own) this.store.removeListing(sourceId, key)
    this.store.removeEdition(edition.id)
  }

  /** Lets sources list a title again. It comes back the next time one of them does. */
  show(sourceId: string, key: string): void {
    this.store.saveFact('hidden', this.hiddenTitles().filter((title) => title.sourceId !== sourceId || title.key !== key))
    this.hidden = null
  }

  // ─── Chapters ─────────────────────────────────────────────────────────────

  private listOf({ sourceId, key, chapterHash }: Listing): ChapterList {
    const name = `${sourceId}/${key}`
    const known = this.lists.get(name)
    this.lists.delete(name)
    const entry = known?.hash === chapterHash ? known : { hash: chapterHash, list: this.store.chapters(sourceId, key) ?? { chapters: [], growing: [] } }
    this.lists.set(name, entry)
    while (this.lists.size > MAX_LISTS) this.lists.delete(this.lists.keys().next().value!)
    return entry.list
  }

  private partOf(listing: Listing): Part {
    const { chapters, growing } = this.listOf(listing)
    // When none of the chapters that were tried opens, the others are not to be trusted either.
    const broken = listing.proof === 'failed' ? new Set(chapters.filter(({ externalUrl }) => externalUrl === null).map(({ key }) => key)) : this.store.broken(listing.sourceId, listing.key)
    return { sourceId: listing.sourceId, key: listing.key, chapters, broken, growing: new Set(growing) }
  }

  /** One list out of what several sources have. */
  merge(editionId: string, listings: readonly Listing[], volumeOrder: boolean): MergedChapter[] {
    const parts = listings.map((listing) => this.partOf(listing))
    const signature = listings.map((listing, index) => `${listing.sourceId}/${listing.key}/${listing.chapterHash}/${listing.proof}/${[...parts[index]!.broken].length}`).join('|') + volumeOrder
    const known = this.merged.get(editionId)
    this.merged.delete(editionId)
    const entry = known?.signature === signature ? known : { signature, chapters: mergeChapters(editionId, parts, volumeOrder) }
    this.merged.set(editionId, entry)
    while (this.merged.size > MAX_MERGED) this.merged.delete(this.merged.keys().next().value!)
    return entry.chapters
  }

  /** Works out how much of an edition can be read, going by what has been looked at and tried out. */
  reckon(editionId: string): void {
    const edition = this.store.edition(editionId)
    if (!edition) return
    const listings = this.store.listingsOf(edition.id)
    const settled = listings.filter(isSettled)
    if (settled.length === 0) {
      if (edition.unchecked !== '*') this.store.clearCoverage(edition.id)
      return
    }
    const { volumeOrder, status, availableLanguages } = edition.details
    const chapters = this.merge(edition.id, settled, volumeOrder)
    const revision = createHash('sha1')
      .update(JSON.stringify(chapters.map(({ key, title, pageCount, externalUrl, unavailable, uploadedAt }) => [key, title, pageCount, externalUrl, unavailable ?? false, uploadedAt])))
      .digest('hex')
      .slice(0, 12)
    const unchecked = availableLanguages.filter((language) => listings.some((listing) => !(isSettled(listing) && hasLanguage(listing, language)) && listing.details.availableLanguages.includes(language)))
    this.store.saveCoverage(edition.id, coverageByLanguage(chapters, status, volumeOrder), unchecked, revision)
  }
}
