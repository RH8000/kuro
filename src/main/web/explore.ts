/**
 * Finds out how an unknown website works by looking around on it, the way a person would: open the
 * link, find the list of chapters, open one, see which pictures are its pages. Every guess is tried
 * out on the website itself before it becomes part of a source.
 */

import { AppError } from '@shared/errors'
import { isTall } from '@shared/page-layout'
import { imageSize } from '../net/images'
import { addressKey, AddressPattern, fillSeries, hostKey, idOf } from './address'
import { bundlePages, chapterPart } from './bundles'
import type { Web } from './client'
import type { WebReply } from './document'
import { inReadingOrder, numberInAddress, soundsLikeChapter, withoutSite, type PictureGroup } from './finders'
import { SOURCE_FILE_KIND, sourceIdFor, type FixedTitle, type ListPlaces, type SourceFile } from './format'
import type { LinkKind, Survey } from './survey'
import type { Visitor } from './visitor'

const MAX_VISITS = 26
/** Why a website can't be read: there is nothing on its pages without a browser. */
export const SCRIPTED = 'scripted'
const REMEMBERED = 10 * 60_000
/** Anything smaller in both directions is decoration. */
const MIN_PAGE_SIZE = 320
/** Strips are more fun in one go than one at a time. */
const STRIPS_TOGETHER = 25
/** Larger strips are often cut into a few pictures. */
const MAX_PIECES = 4

interface Visit {
  /** Where the page really is. */
  address: string
  reply: WebReply
  survey: Survey
}

/** A page with a list of chapters on it. */
interface Found {
  series: Visit
  kind: LinkKind
  /** It is the archive of a website about a single comic. */
  isArchive: boolean
}

/** What was found, together with what else it could have been. */
export interface Exploration {
  file: SourceFile
  /** The page these lists are on, and what they are. */
  chapterLists: { address: string; choices: LinkKind[]; chosen: number }
  pictures: { choices: PictureGroup[]; chosen: number }
}

/** What opening a few chapters has shown. */
interface FoundPages {
  /** Where the chapters are, which isn't always where they were looked for first. */
  found: Found
  pages: SourceFile['pages']
  together?: number | 'name'
  starts?: string
  pictures: PictureGroup[]
  chosen: number
}

const isOwn = (kind: LinkKind): boolean => /\{(?:series|id)\}/.test(kind.pattern)

/** A single link proves little unless it is called a chapter. */
const chapterKinds = ({ survey }: Visit): LinkKind[] =>
  survey.kinds.filter((kind) => kind.chapterScore > (kind.addresses.length > 1 ? 2 : isOwn(kind) ? 4 : Infinity)).toSorted((a, b) => b.chapterScore - a.chapterScore)

/** Links with covers next to them may look like both. */
const isMoreLikeChapters = (kind: LinkKind): boolean => isOwn(kind) || kind.chapterScore >= kind.seriesScore

const seriesKinds = ({ survey }: Visit): LinkKind[] =>
  survey.kinds.filter((kind) => kind.seriesScore >= 2.5 && kind.addresses.length >= 3).toSorted((a, b) => b.seriesScore - a.seriesScore)

/** Comics that were made for the web are read the way their language is. Elsewhere, manga in translation is likelier. */
const madeForWebIn = (language: string | undefined): string | undefined => (language && !['ja', 'ar', 'he', 'fa'].includes(language) ? language : undefined)

/** Whether a website says that its comic is a manga, as in “Read Low Tide Manga Online”. */
const isAboutManga = ({ address, survey: { title, documentTitle, siteName } }: Visit): boolean =>
  /\bmanga\b/i.test(`${title} ${documentTitle} ${siteName ?? ''}`) || new URL(address).hostname.includes('manga')

const isFrontPage = (address: string): boolean => /^\/(?:(?:index|home|main)\.?\w*|[a-z]{2}(?:-[a-z]{2})?)?\/?$/i.test(new URL(address).pathname) && !new URL(address).search

export class Explorer {
  constructor(
    private readonly visitor: Visitor,
    private readonly web: Web,
    private readonly report: (label: string) => void,
    private readonly signal?: AbortSignal
  ) {}

  /** `isSeries` says that a page is known to be about one series, which sets its own chapters apart. */
  private async visit(address: string, isSeries = true): Promise<Visit> {
    if (this.visitor.requests >= MAX_VISITS) throw new AppError('invalid', 'Kuro looked at many pages of that website without finding its way around.')
    const reply = await this.visitor.page(address, REMEMBERED, this.signal)
    const site = new URL('/', reply.url).href
    const survey = await this.web.survey(reply, site, isSeries && !isFrontPage(reply.url) ? reply.url : null)
    this.signal?.throwIfAborted()
    return { address: reply.url, reply, survey }
  }

  async explore(address: string): Promise<Exploration> {
    this.report('Opening the page')
    const first = await this.visit(address)
    assertSuitable(first)
    this.report('Looking for chapters')
    const found = await this.findChapters(first)
    if (!found) throw new AppError('not-found', nothingFound(first))
    return this.complete(first, found)
  }

  // ─── Finding a list of chapters ───────────────────────────────────────────

  private async findChapters(first: Visit): Promise<Found | null> {
    const isFront = isFrontPage(first.address)
    const [own] = chapterKinds(first).filter(isOwn)
    // The pages of a chapter can look like chapters of their own, but nobody calls them that.
    if (own && own.chapterScore >= 5) return { series: first, kind: own, isArchive: false }
    if (!isFront && looksLikeChapter(first)) {
      const found = await this.findListOf(first)
      if (found) return found
    }
    if (own) return { series: first, kind: own, isArchive: false }

    const [chapters] = chapterKinds(first)
    const [list] = seriesKinds(first)
    // A page that looks like the entries of such a list is one of them, and only mentions the others.
    const isEntry = !isFront && seriesKinds(first).some((kind) => holds(kind, first, first.address))
    if (list && !(isEntry && chapters)) {
      const found = await this.openSome(first, list)
      if (found) return found
    }
    if (chapters && !isShortened(first, chapters)) return { series: first, kind: chapters, isArchive: isFront || /archive/i.test(first.address) }

    // Neither series nor chapters here, or only the latest of them. Something should lead to the rest.
    for (const guide of first.survey.guides.slice(0, 5)) {
      const page = await this.tryVisit(guide.address, false)
      if (!page) continue
      const [everything] = chapterKinds(page)
      if (everything && (guide.to === 'archive' || !seriesKinds(page).length) && everything.addresses.length >= (chapters?.addresses.length ?? 0)) {
        return { series: page, kind: everything, isArchive: true }
      }
      const [all] = seriesKinds(page)
      const found = all && (await this.openSome(page, all))
      if (found) return found
    }
    if (chapters) return { series: first, kind: chapters, isArchive: isFront }
    return isFront ? null : this.findListOf(first)
  }

  /** The page that lists the chapter someone has opened. */
  private async findListOf(chapter: Visit): Promise<Found | null> {
    const { parents, guides } = chapter.survey
    const archives = guides.filter(({ to }) => to === 'archive').map(({ address }) => address)
    let likely: Found | null = null
    for (const address of new Set([...parents.slice(0, 3), ...archives.slice(0, 2), new URL('/', chapter.address).href])) {
      const isParent = parents.includes(address)
      const page = await this.tryVisit(address, isParent)
      const kind = page && chapterKinds(page).find((candidate) => isMoreLikeChapters(candidate) && holds(candidate, page, chapter.address))
      if (!page || !kind) continue
      // The latest chapters of a website with many series.
      if (!isParent && seriesKinds(page).some((list) => !holds(list, page, chapter.address))) continue
      const found = { series: page, kind, isArchive: !isParent || isFrontPage(page.address) }
      if (kind.addresses.some((listed) => addressKey(listed) === addressKey(chapter.address))) return found
      likely ??= found
    }
    return likely
  }

  private async tryVisit(address: string, isSeries = true): Promise<Visit | null> {
    try {
      return await this.visit(address, isSeries)
    } catch (error) {
      if (error instanceof AppError && ['not-found', 'blocked', 'unavailable'].includes(error.code) && this.visitor.requests < MAX_VISITS) return null
      throw error
    }
  }

  /** Opens a few entries of what may be a list of series, until one turns out to have chapters. */
  private async openSome(page: Visit, list: LinkKind): Promise<Found | null> {
    const shown = list.samples.filter(({ cover }) => cover !== null)
    const samples = (shown.length ? shown : list.samples).slice(0, 3)
    for (const { address } of samples) {
      const series = await this.tryVisit(address)
      const kinds = series ? chapterKinds(series) : []
      // Links that were on the list already are the latest chapters of everything.
      const kind = kinds.find(isOwn) ?? kinds.find((candidate) => !page.survey.kinds.some((other) => other.pattern === candidate.pattern && overlap(other.addresses, candidate.addresses) > 0.5))
      if (series && kind) return { series, kind, isArchive: false }
    }
    return null
  }

  // ─── Putting a source together ────────────────────────────────────────────

  /** Works out everything else from a list of chapters. */
  private async complete(first: Visit, likely: Found): Promise<Exploration> {
    const site = new URL('/', likely.series.address).href
    this.report('Opening a chapter')
    const { found, pages, together, starts, pictures, chosen } = await this.findPages(site, likely)
    const { series, kind } = found
    /** The website is the comic, instead of having it among others. */
    const isWhole = found.isArchive || starts !== undefined || isFrontPage(series.address)

    this.report('Looking for other series')
    const list = isWhole ? null : await this.findList(first, series, kind)
    const searches = [...new Set([...first.survey.searches, ...series.survey.searches, ...(/\/wp-content\//.test(series.reply.text) ? ['/?s={query}'] : [])])]
    const address = list?.pattern ?? generalise(series.address)
    const search = isWhole || !(list || isOwn(kind)) ? undefined : await this.findSearch(site, address, series, searches)
    const isSingle = !list && !search

    const language = series.survey.language ?? first.survey.language ?? undefined
    const front = (isWhole || !series.survey.siteName) && series.address !== site ? ((await this.tryVisit(site, false)) ?? series) : series
    const name = nameOfSite(front.survey, site)
    const file: SourceFile = {
      kind: SOURCE_FILE_KIND,
      version: 1,
      id: sourceIdFor(site),
      name,
      site,
      language,
      example: series.address,
      ...(isSingle ? {} : { browse: list?.places, search, series: { address } }),
      chapters: {
        // Without other series there is nothing a pattern has to be adapted to.
        address: isSingle ? relative(fillSeries(kind.pattern, series.address), site) : kind.pattern,
        within: kind.within ?? undefined,
        together,
        starts
      },
      pages
    }
    if (isSingle) {
      const facts = await (isWhole ? this.describeWebsite(front, name) : this.describeSeries(series))
      file.titles = [{ ...facts, address: series.address, cover: facts.cover ?? (await this.firstPicture(file, series)) ?? pictures[chosen]?.pictures[0] }]
    }
    // Coming out one strip at a time gives it away.
    if (together || (isSingle && ![first, series, front].some(isAboutManga))) file.originalLanguage = madeForWebIn(language)
    if (list && kind.within) await this.checkPart(file, series, list.addresses)
    const lists = [kind, ...series.survey.kinds.filter((other) => other !== kind && other.addresses.length > 1 && other.chapterScore > -2).toSorted((a, b) => b.chapterScore - a.chapterScore)].slice(0, 6)
    return { file: tidy(file), chapterLists: { address: series.address, choices: lists, chosen: 0 }, pictures: { choices: pictures, chosen } }
  }

  /** The part of the page that holds the chapters of one series may be called something else on another. */
  private async checkPart(file: SourceFile, series: Visit, addresses: string[]): Promise<void> {
    const address = addresses.find((other) => addressKey(other) !== addressKey(series.address))
    const other = address && (await this.tryVisit(address))
    if (!other) return
    const { chapters } = await this.web.chapters(other.reply, file, { address: other.address, title: '' })
    if (chapters.length === 0) file.chapters = { ...file.chapters, within: undefined }
  }

  /** The same website with another list of chapters or another group of pictures. */
  async change(before: Exploration, choice: { chapters: number } | { pictures: number }): Promise<Exploration> {
    if ('pictures' in choice) {
      const group = before.pictures.choices[choice.pictures]
      if (!group) throw new AppError('not-found', 'That choice is gone. Look at the website again.')
      const file = tidy({ ...before.file, pages: { ...before.file.pages, items: group.selector ?? undefined } })
      return { ...before, file, pictures: { ...before.pictures, chosen: choice.pictures } }
    }
    const kind = before.chapterLists.choices[choice.chapters]
    if (!kind) throw new AppError('not-found', 'That choice is gone. Look at the website again.')
    this.report('Opening a chapter')
    const { file } = before
    const start = { series: await this.visit(before.chapterLists.address), kind, isArchive: file.titles !== undefined }
    // Whoever chooses a list wants that one, not a better one from somewhere else.
    const { together, starts, pages, pictures, chosen } = await this.findPages(file.site, start, false)
    const shape = file.titles ? relative(fillSeries(kind.pattern, start.series.address), file.site) : kind.pattern
    return {
      file: tidy({ ...file, originalLanguage: together ? madeForWebIn(file.language) : file.titles && file.originalLanguage, chapters: { address: shape, within: kind.within ?? undefined, together, starts }, pages }),
      chapterLists: { ...before.chapterLists, chosen: choice.chapters },
      pictures: { choices: pictures, chosen }
    }
  }

  /** Opens two chapters to see which pictures are pages, and how many of them a web page has. */
  private async findPages(site: string, found: Found, mayMove = true): Promise<FoundPages> {
    const { series, kind, isArchive } = found
    const { addresses } = kind
    const samples = [...new Set([addresses[Math.floor(addresses.length / 2)]!, addresses.at(-1)!, addresses[0]!])]
    const opened: Visit[] = []
    let best: { visit: Visit; index: number; tall: boolean } | null = null
    for (const [index, address] of samples.entries()) {
      const visit = await this.tryVisit(address)
      if (visit) opened.push(visit)
      // It takes two to see which pictures they share.
      if (opened.length < 2 && index < samples.length - 1) continue
      const decoration = decorationOf(series, opened)
      for (const candidate of opened) {
        const measured = await this.measure(candidate, decoration)
        if (measured) best = { visit: candidate, ...measured }
        if (best) break
      }
      if (best) break
    }
    const nothing = () =>
      new AppError(
        'not-found',
        mayMove
          ? `Kuro found chapters on ${hostKey(new URL(site))}, but no pages in them. The website may only show them after signing in or with a script, or each chapter may be another list of links.`
          : NO_PAGES_THERE
      )
    if (!best) throw nothing()
    const second = opened.find((other) => other !== best.visit) ?? null

    const { visit, index } = best
    const choices = usableGroups(visit)
    const group = choices[index]!
    const listed = new Set(addresses.map(addressKey))
    const { next } = visit.survey
    const goesOn = next !== null && !listed.has(addressKey(next)) && addressKey(next) !== addressKey(visit.address)
    // A strip in several pieces can still be a part of something longer, if a page of its kind follows that is on no list.
    const most = goesOn && holds(kind, series, next) ? MAX_PIECES : 2
    const alone = group.pictures.length <= most
    // A place is only written down when it holds on another page too. Kuro's own eye is better at exceptions.
    let items: string | undefined
    if (group.selector && (alone || index > 0)) {
      const others = second ? await this.web.pages(second.reply, { ...blank(site), pages: { items: group.selector } }, second.address) : null
      if (!others || others.pictures.length > 0) items = group.selector
    }
    const pages: SourceFile['pages'] = items ? { items } : undefined
    const result: FoundPages = { found, pages, pictures: choices, chosen: index }
    if (!alone || (second && (second.survey.groups[0]?.pictures.length ?? 0) > most)) return result

    // One picture to a web page. Either that is all there is to a chapter, or it goes on elsewhere.
    const draft = { ...blank(site), chapters: { address: kind.pattern, within: kind.within ?? undefined }, pages }
    const parts = await this.web.pages(visit.reply, { ...draft, series: { address: generalise(series.address) } }, visit.address)
    if (parts.parts.length > 1) return result
    const spoken = kind.samples.filter(({ name, address }) => soundsLikeChapter(name) || numberInAddress(address) !== null).length * 2 > kind.samples.length
    if (kind.starts) return { ...result, starts: kind.starts }
    const after = goesOn ? await this.tryVisit(next) : null
    const turned = after ? (await this.web.pages(after.reply, draft, after.address)).pictures : []
    // What stays when the page is turned is not a page, but the picture above a list.
    if (parts.pictures.some((picture) => turned.includes(picture))) throw nothing()
    if (turned.length > 0) {
      // Perhaps another page lists every single one.
      const fuller = isArchive && mayMove ? await this.findFuller(series, kind) : null
      const better = fuller && (await this.findPages(site, fuller, false).catch(unlessNotFound))
      return better ?? { ...result, pages: { ...pages, continues: true } }
    }
    if (best.tall || (spoken && !isArchive) || addresses.length < 12) return result
    const { chapters } = await this.web.chapters(series.reply, draft, { address: series.address, title: '' })
    const names = new Set(chapters.map(({ name }) => chapterPart(name).toLowerCase()))
    const isGrouped = names.size > 1 && names.size * 3 <= chapters.length && !names.has('')
    return { ...result, together: isGrouped ? 'name' : STRIPS_TOGETHER }
  }

  /** A list that names every web page and says where the chapters begin. */
  private async findFuller(series: Visit, kind: LinkKind): Promise<Found | null> {
    for (const guide of series.survey.guides.filter(({ to }) => to === 'archive').slice(0, 2)) {
      const page = await this.tryVisit(guide.address, false)
      const fuller = page && chapterKinds(page).find((other) => other.addresses.length > kind.addresses.length * 2)
      if (page && fuller) return { series: page, kind: fuller, isArchive: true }
    }
    return null
  }

  /** The first group of pictures that are large enough to be pages. */
  private async measure(visit: Visit, decoration: Set<string>): Promise<{ index: number; tall: boolean } | null> {
    const { address } = visit
    // Some websites change their banner at random, but not what is next to it.
    const groups = [...usableGroups(visit).entries()].filter(([, { isMenu, pictures }]) => !isMenu && pictures.filter((picture) => decoration.has(picture)).length * 2 < pictures.length)
    for (const [index, group] of groups.slice(0, 4)) {
      // The first one is often a title or a notice.
      const picture = group.pictures[Math.min(1, group.pictures.length - 1)]!
      const image = await this.visitor.picture(picture, address, this.signal).catch((error: unknown) => {
        if (this.signal?.aborted) throw error
        return null
      })
      const size = image && imageSize(image.bytes)
      if (size && (size.width >= MIN_PAGE_SIZE || size.height >= MIN_PAGE_SIZE) && size.width * size.height >= MIN_PAGE_SIZE * 200) return { index, tall: isTall(size) }
    }
    return null
  }

  // ─── Other series ─────────────────────────────────────────────────────────

  /** The best list of the website's series that this one is on. */
  private async findList(first: Visit, series: Visit, chapters: LinkKind): Promise<{ places: ListPlaces; pattern: string; addresses: string[] } | null> {
    const site = new URL('/', series.address).href
    const above = new URL('..', series.address.replace(/\/?(?:\?.*)?$/, '')).href
    const guides = [...series.survey.guides, ...first.survey.guides].filter(({ to }) => to === 'series').map(({ address }) => address)
    const candidates = [...new Set([...(first === series ? [] : [first.address]), ...guides, above, site])].filter((address) => addressKey(address) !== addressKey(series.address))
    let best: { places: ListPlaces; pattern: string; addresses: string[]; worth: number } | null = null
    for (const address of candidates.slice(0, 5)) {
      const page = address === first.address ? first : await this.tryVisit(address, false)
      if (!page) continue
      const kind = page.survey.kinds
        .filter((candidate) => !isMoreLikeChapters(candidate) && candidate.addresses.length > 2 && candidate.seriesScore > 0)
        .filter(({ pattern }) => {
          const fits = new AddressPattern(pattern, site)
          return fits.match(series.address) !== null && fits.match(chapters.addresses[0]!) === null
        })
        .toSorted((a, b) => b.addresses.length - a.addresses.length)[0]
      if (!kind) continue
      const { listPages, next } = page.survey
      const listed = await this.web.list(page.reply, { ...blank(site), series: { address: kind.pattern } }, { url: page.address, within: kind.within ?? undefined })
      const addresses = listed.entries.map((entry) => entry.address)
      const worth = Math.min(addresses.length, 60) + (listPages || next ? 100 : 0)
      if (addresses.length < 3 || (best && best.worth >= worth)) continue
      best = { places: await this.placesFor(page, kind, listPages), pattern: kind.pattern, addresses, worth }
      if (worth >= 112) break
    }
    return best
  }

  /** Counts through the pages of a list when its addresses are numbered and the first one is, too. */
  private async placesFor(page: Visit, kind: LinkKind, listPages: string | null): Promise<ListPlaces> {
    const site = new URL('/', page.address).href
    const plain: ListPlaces = { url: relative(page.address, site), within: kind.within ?? undefined }
    if (!listPages) return page.survey.next ? { ...plain, next: 'a[rel~="next"], a.next, .next a, a.nextpostslink' } : plain
    const places = { ...plain, url: listPages }
    const start = await this.tryVisit(new URL(listPages.replaceAll('{page}', '1'), site).href, false)
    const list = start && (await this.web.list(start.reply, { ...blank(site), series: { address: kind.pattern } }, places))
    const known = new Set(kind.addresses.map(addressKey))
    return list?.entries.some(({ address }) => known.has(addressKey(address))) ? places : { ...plain, next: 'a[rel~="next"], a.next, .next a, a.nextpostslink' }
  }

  /** Searches for the series that is known already. Only a search that finds it is any use. */
  private async findSearch(site: string, pattern: string, series: Visit, searches: string[]): Promise<ListPlaces | undefined> {
    const words = withoutSite(series.survey.title, series.survey.siteName).replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim().split(/\s+/)
    const query = words.slice(0, 3).join(' ')
    if (query.length < 2) return undefined
    this.report('Trying the search')
    for (const url of searches.slice(0, 3)) {
      const page = await this.tryVisit(new URL(url.replaceAll('{query}', () => encodeURIComponent(query)), site).href, false)
      if (!page) continue
      const { entries } = await this.web.list(page.reply, { ...blank(site), series: { address: pattern } }, { url })
      if (!entries.some(({ address }) => addressKey(address) === addressKey(series.address))) continue
      // Some websites answer every search with the same list. A word nobody uses tells them apart.
      const nothing = await this.tryVisit(new URL(url.replaceAll('{query}', 'zqxjkvw'), site).href, false)
      const others = nothing ? (await this.web.list(nothing.reply, { ...blank(site), series: { address: pattern } }, { url })).entries : []
      if (!others.some(({ address }) => addressKey(address) === addressKey(series.address))) return { url }
    }
    return undefined
  }

  private async describeSeries({ reply, address }: Visit): Promise<Omit<FixedTitle, 'address'>> {
    const { title, cover, description, authors } = await this.web.series(reply, blank(address))
    return {
      title: title.slice(0, 300) || hostKey(new URL(address)),
      cover: cover ?? undefined,
      description: description.slice(0, 5000) || undefined,
      authors: authors.length ? authors : undefined
    }
  }

  /** A website that is a comic says who made it in a sentence, and has no cover to show. */
  private async describeWebsite({ reply, address, survey }: Visit, name: string): Promise<Omit<FixedTitle, 'address'>> {
    const { description } = await this.web.series(reply, blank(address))
    const maker = MAKER.exec(`${survey.documentTitle}. ${description}`)?.[1]
    // Some only talk about the strip of the day.
    const isDated = description.length < 80 && /\b(?:19|20)\d\d\b/.test(description)
    return { title: name, description: isDated ? undefined : description.slice(0, 5000) || undefined, authors: maker ? [maker] : undefined }
  }

  /** Comics tend to begin with their cover. */
  private async firstPicture(file: SourceFile, series: Visit): Promise<string | undefined> {
    const { chapters, starts } = await this.web.chapters(series.reply, file, { address: series.address, title: '' })
    const places = file.chapters ?? {}
    const [first] = bundlePages(inReadingOrder(chapters), places.starts ? places : { ...places, together: 1 }, starts, file.site)
    const page = first?.pages[0] ? await this.tryVisit(first.pages[0]) : null
    return page ? (await this.web.pages(page.reply, file, page.address)).pictures[0] : undefined
  }
}

const NO_PAGES_THERE = 'Kuro found no pages to read behind those links, so nothing has changed.'

/** Banners and the like, which are on a list and on every chapter that was opened from it. */
function decorationOf(series: Visit, opened: Visit[]): Set<string> {
  if (opened.length < 2) return new Set()
  const others = opened.map(({ survey }) => new Set(survey.pictures))
  return new Set(series.survey.pictures.filter((picture) => others.every((shown) => shown.has(picture))))
}

function unlessNotFound(error: unknown): null {
  if (error instanceof AppError && error.code === 'not-found') return null
  throw error
}

const MAKER = /\bby\s+((?:\p{Lu}(?:\.|[\p{L}'’-]+)\s+){1,2}\p{Lu}[\p{L}'’-]+)/u

// ─── Judging ────────────────────────────────────────────────────────────────

function assertSuitable({ survey, address }: Visit): void {
  const host = hostKey(new URL(address))
  if (survey.adult) throw new AppError('blocked', `${host} is a website for adults, so Kuro doesn’t add it.`)
  if (survey.challenge) throw new AppError('blocked', `${host} asks visitors to prove that they are people, so Kuro can’t read from it. You can still open it in your browser.`)
  if (survey.scripted) throw new AppError('unavailable', `${host} puts its pages together with a script, so there is nothing on them for Kuro to read.`, { cause: SCRIPTED })
}

const nothingFound = ({ address }: Visit): string => {
  const host = hostKey(new URL(address))
  return isFrontPage(address)
    ? `Kuro found no chapters on ${host}. Paste the address of a series there instead: the page that lists its chapters.`
    : `Kuro found no chapters at that address. Paste the address of the page on ${host} that lists them.`
}

/** Whether a page shows a chapter rather than a list of them. */
function looksLikeChapter(visit: Visit): boolean {
  const { survey, address } = visit
  const [group] = survey.groups
  if (!group || group.score < 1) return false
  return (
    numberInAddress(address) !== null ||
    soundsLikeChapter(survey.title) ||
    (group.pictures.length >= 4 && group.score >= 5) ||
    // It is one of the chapters it links to.
    chapterKinds(visit).some((kind) => !isOwn(kind) && holds(kind, visit, address))
  )
}

/** Pictures someone could choose. Those without a place of their own are only of use when Kuro finds them by itself. */
const usableGroups = ({ survey }: Visit): PictureGroup[] => survey.groups.filter(({ selector, score }, index) => index === 0 || (selector !== null && score > -2)).slice(0, 6)

/** Whether a list of chapters names a certain one. */
const holds = (kind: LinkKind, series: Visit, chapter: string): boolean =>
  new AddressPattern(kind.pattern, new URL('/', series.address).href, series.address).match(chapter) !== null

const overlap = (all: string[], some: string[]): number => {
  const known = new Set(all)
  return some.length ? some.filter((address) => known.has(address)).length / some.length : 0
}

/** Front pages often only have the latest few chapters, and a link to all of them. */
const isShortened = ({ survey, address }: Visit, chapters: LinkKind): boolean =>
  isFrontPage(address) && chapters.addresses.length < 30 && survey.guides.some(({ to }) => to === 'archive')

/** Turns the address of one series into what all of them look like. */
function generalise(address: string): string {
  const url = new URL(address)
  const id = idOf(address)
  const [name] = [...url.searchParams].at(-1) ?? []
  if (name) {
    url.searchParams.set(name, '0kuro0')
    return (url.pathname + url.search).replace('0kuro0', '*')
  }
  const segments = url.pathname.split('/')
  const at = segments.findLastIndex(Boolean)
  if (at < 0) return '/*'
  segments[at] = segments[at]!.replace(id, '*')
  return segments.map((part, index) => (index < at && /^\d+$/.test(part) ? '{number}' : part)).join('/')
}

function relative(address: string, site: string): string {
  const url = URL.parse(address)
  return url && url.host === new URL(site).host ? address.slice(url.origin.length) || '/' : address
}

const letters = (text: string): string => text.toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '')

/** The words of a title that the address is made of, such as “Freefall” in “Freefall 4472” on freefall.example.com. */
function wordsInHost(title: string, host: string): string | null {
  const words = title.split(/\s+/)
  let best = ''
  for (const from of words.keys()) {
    for (let to = from + 1; to <= words.length; to++) {
      const run = words.slice(from, to).join(' ')
      if (!host.includes(letters(run))) break
      if (letters(run).length > letters(best).length) best = run
    }
  }
  return letters(best).length * 2 >= host.length ? best.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}!?.]+$/gu, '') : null
}

/** What a website is called, judging by the title of its front page and its address. */
export function nameOfSite({ siteName, documentTitle }: Pick<Survey, 'siteName' | 'documentTitle'>, site: string): string {
  const host = hostKey(new URL(site))
  const own = letters(host.split('.').slice(0, -1).join('')) || letters(host)
  const parts = documentTitle.split(/\s+[|–—»«·•~-]+(?:\s+|$)|\s*::\s*|:\s+/).map((part) => part.trim()).filter(Boolean)
  const exact = [siteName ?? '', ...parts].find((part) => letters(part) === own)
  const close = parts.find((part) => letters(part).length > 2 && (own.includes(letters(part)) || letters(part).includes(own)))
  const usual = parts.find((part) => part.length <= 40 && !/^(?:home|homepage|archives?|welcome)$/i.test(part))
  return (exact ?? (siteName || (close ?? wordsInHost(documentTitle, own) ?? usual ?? host))).slice(0, 80)
}

const blank = (site: string): SourceFile => ({ kind: SOURCE_FILE_KIND, version: 1, id: 'trial', name: 'Trial', site: new URL('/', site).href })

/** Leaves out what is empty, so that exported files only say what matters. */
const tidy = (file: SourceFile): SourceFile => JSON.parse(JSON.stringify(file, (_, value: unknown) => (isEmpty(value) ? undefined : value))) as SourceFile

const isEmpty = (value: unknown): boolean => value === null || value === '' || (typeof value === 'object' && Object.values(value).every((entry) => entry === undefined || isEmpty(entry)))
