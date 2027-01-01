import { ArrowRight, Check, ChevronLeft, ChevronRight, List, Plus, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { canOpen, chapterName, findNeighbours, groupChapters, groupKey } from '@shared/chapters'
import { chapterPage, publisherOf, showsChapter } from '@shared/publishers'
import type { ReadingSession } from '@shared/reading-session'
import type { Chapter, ReaderPayload } from '@shared/types'
import { addToLibrary, toggleFavourite } from '@/lib/actions'
import { call } from '@/lib/api'
import { skippedChapters } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { useSection } from '@/lib/settings'
import { useShortcutLabel, useShortcuts } from '@/lib/shortcuts'
import { attempt, toast } from '@/lib/toast'
import { useWindow } from '@/lib/window'
import { giveKeyboard, useSite } from '@/site/site'
import { backToSite, SiteFrame, SiteNote } from '@/site/SiteFrame'
import { Button, IconButton } from '@/ui/Button'
import { ChapterMenu } from './ChapterMenu'

interface OfficialProps {
  payload: ReaderPayload
  session: ReadingSession
  /** Something else has to be seen: a chapter that opens in Kuro's own reader, or why one didn't. */
  hidden: boolean
  onOpen: (chapterId: string, at?: number) => void
  onLeave: () => void
}

/** Stored as the place in a chapter that has been opened. How far someone got only the website knows. */
const OPENED = 0.0001
/** Going on to the next chapter counts as having read this one, unless it was only passed on the way. */
const READ_AFTER_MS = 20_000
/** A page that takes longer than this to say what it is called has no chapter to show. */
const PATIENCE_MS = 6000

/** State that starts afresh with every chapter, while the website stays where it is. */
function usePerChapter<T>(chapterId: string, initial: T): [T, (value: T) => void] {
  const [stored, setStored] = useState({ chapterId, value: initial })
  const set = useCallback((value: T) => setStored({ chapterId, value }), [chapterId])
  return [stored.chapterId === chapterId ? stored.value : initial, set]
}

const save = (chapterId: string, finished: boolean) =>
  call('reader.progress', { chapterId, page: 0, offset: finished ? 0 : OPENED, pageCount: 0, finished }).catch(() => undefined)

/** A chapter on its publisher's website, which stays in place from one chapter to the next. */
export function Official({ payload, session, hidden, onOpen, onLeave }: OfficialProps) {
  const { chapter, chapters, manga } = payload
  const { id } = chapter
  const address = chapter.externalUrl!
  const publisher = publisherOf(address)!
  const name = chapterName(chapter)
  const site = useSite(address, hidden)
  const { state, covered } = site
  const { privateMode } = useSection('privacy')
  const keys = { next: useShortcutLabel('nextChapter', true), previous: useShortcutLabel('previousChapter', true), search: useShortcutLabel('search', true) }

  const { previous, next, nextExternal, gap } = useMemo(() => findNeighbours(chapters, chapter, manga.volumeOrder), [chapters, chapter, manga.volumeOrder])
  const versions = useMemo(
    () => groupChapters(chapters, manga.volumeOrder).find((group) => group.versions.some((version) => version.id === id))?.versions ?? [chapter],
    [chapters, manga.volumeOrder, chapter, id]
  )

  // ─── What the website shows ───────────────────────────────────────────────

  const wanted = chapterPage(address)
  const shown = state && chapterPage(state.address)
  const here = shown === wanted
  /** The chapter can be read, going by what the page is called. */
  const open = here && state?.failure === null && showsChapter(state.address, state.title)
  const [opened, setOpened] = usePerChapter(id, false)
  const [waited, setWaited] = usePerChapter(id, false)

  useEffect(() => {
    if (!open || opened) return
    setOpened(true)
    void save(id, false)
  }, [open, opened, setOpened, id])

  const silent = here && !open && state !== null && state.ready && !state.loading && state.failure === null
  useEffect(() => {
    if (!silent || opened) return
    const timer = setTimeout(() => setWaited(true), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [silent, opened, setWaited])

  // Time only counts while the chapter is what someone is looking at.
  const focused = useWindow((window) => window.focused)
  const away = useWindow((window) => window.away)
  const present = open && focused && !away && !covered
  useEffect(() => session.setPresent(present), [session, present])
  useEffect(() => () => session.setPresent(false), [session])

  // ─── Reading on ───────────────────────────────────────────────────────────

  const [read, setRead] = usePerChapter(id, chapter.read)
  const [skipping, setSkipping] = usePerChapter(id, false)
  const [panel, setPanel] = useState(false)

  const finish = () => {
    session.finishChapter()
    setRead(true)
    return save(id, true)
  }

  /** Whoever wants to go on is done with this one, unless it was only passed on the way. */
  const done = () => {
    // Someone who had started it before may only have had the last pages left.
    if (opened && (chapter.offset > 0 || session.summary().chapter.ms >= READ_AFTER_MS)) void finish()
  }

  const goTo = (target: Chapter, at?: number) => {
    if (next && groupKey(target, manga.volumeOrder) === groupKey(next, manga.volumeOrder)) done()
    onOpen(target.id, at)
  }

  const goOn = () => {
    if (next && (gap === 0 || skipping)) return goTo(next)
    done()
    // Someone who reads One Piece from the start must not land a thousand chapters later by accident.
    if (next) setSkipping(true)
    else toast.info(nextExternal ? `${chapterName(nextExternal)} can’t be read at the moment` : 'There is nothing after this yet')
  }
  const goBack = () => {
    if (previous) goTo(previous)
    else toast.info('This is the first chapter')
  }

  // The website has links of its own to other chapters. Kuro follows, as long as it knows the chapter.
  const arrived = useRef<string | null>(null)
  const elsewhere = shown !== null && !here ? (chapters.find((other) => chapterPage(other.externalUrl) === shown) ?? null) : null
  const follow = useRef(goTo)
  useEffect(() => {
    follow.current = goTo
  })
  useEffect(() => {
    if (here) arrived.current = wanted
    else if (elsewhere && arrived.current === wanted) {
      arrived.current = null
      follow.current(elsewhere)
    }
  }, [here, elsewhere, wanted])

  const toggleRead = async () => {
    if (read) {
      setRead(false)
      await attempt(call('chapters.setRead', { ids: versions.map((version) => version.id), read: false }))
    } else if (privateMode) {
      // Nothing is recorded by itself, but this has been asked for.
      setRead(true)
      await attempt(call('chapters.setRead', { ids: [id], read: true }))
    } else await finish()
  }

  // ─── The series ───────────────────────────────────────────────────────────

  const [series, setSeries] = useState({ inLibrary: manga.inLibrary, favourite: manga.favourite })
  const add = async () => {
    if (await addToLibrary(manga)) setSeries({ ...series, inLibrary: true })
  }
  const favourite = async () => {
    if (!(await toggleFavourite({ ...manga, favourite: series.favourite }))) return
    setSeries({ ...series, favourite: !series.favourite })
    toast.success(series.favourite ? 'No longer a favourite' : 'Added to favourites')
  }

  const showPanel = (visible: boolean) => {
    setPanel(visible)
    giveKeyboard(visible ? 'kuro' : 'site')
  }
  useShortcuts(
    {
      nextChapter: goOn,
      previousChapter: goBack,
      search: () => showPanel(true),
      favourite: () => void favourite(),
      ...(panel ? { exit: () => showPanel(false) } : {})
    },
    !hidden
  )

  // ─── Drawing ──────────────────────────────────────────────────────────────

  const lost = state !== null && state.ready && !state.loading && !here && !elsewhere
  const closed = !opened && (chapter.access === 'closed' || waited)
  const other = versions.find((version) => version.id !== id && canOpen(version))
  const named = chapter.number !== null || chapter.volume !== null

  const note = skipping && next ? (
    <SiteNote
      onDismiss={() => setSkipping(false)}
      actions={
        <Button size="sm" variant="primary" icon={ArrowRight} onClick={() => goTo(next)}>
          Go to {chapterName(next)}
        </Button>
      }
    >
      {skippedChapters(gap)}
    </SiteNote>
  ) : lost ? (
    <SiteNote
      actions={
        <Button size="sm" icon={Undo2} onClick={() => void attempt(call('site.open', { url: address }))}>
          Back to {name}
        </Button>
      }
    >
      This is another page of {publisher.name}.
    </SiteNote>
  ) : closed ? (
    <SiteNote
      actions={
        other ? (
          <Button size="sm" variant="primary" icon={ArrowRight} onClick={() => goTo(other)}>
            Read it on {other.groups[0] ?? 'another website'}
          </Button>
        ) : (
          <Button size="sm" icon={List} onClick={() => showPanel(true)}>
            See the chapters
          </Button>
        )
      }
    >
      {chapter.access === 'closed' ? '' : 'If no pages appear, '}
      {name} isn’t free on {publisher.name} at the moment.
    </SiteNote>
  ) : null

  return (
    <SiteFrame
      site={site}
      publisher={publisher}
      address={address}
      leaveLabel="Leave the reader"
      onLeave={onLeave}
      note={note}
      heading={
        <>
          <p className="flex min-w-0 gap-1 text-xs text-muted">
            <button type="button" onClick={() => navigation.exchange({ page: 'manga', id: manga.id })} className="no-drag min-w-0 truncate rounded transition-colors hover:text-ink">
              {manga.title}
            </button>
            <span className="shrink-0 text-faint">on {publisher.name}</span>
          </p>
          <p className="truncate text-sm font-medium">
            {name}
            {named && chapter.title && <span className="font-normal text-muted"> · {chapter.title}</span>}
          </p>
        </>
      }
      panel={
        panel && (
          <aside
            aria-label="Chapters"
            className="flex w-92 shrink-0 flex-col border-r border-line bg-surface"
            onKeyDown={(event) => {
              if (event.key === 'Escape') showPanel(false)
            }}
          >
            <ChapterMenu
              payload={payload}
              page={0}
              onOpen={(chapterId) => {
                const target = chapters.find((candidate) => candidate.id === chapterId)
                showPanel(false)
                if (target && target.id !== id) goTo(target)
              }}
            />
          </aside>
        )
      }
    >
      <IconButton
        plainTooltip
        icon={ChevronLeft}
        label={previous ? `Back to ${chapterName(previous)}` : 'This is the first chapter'}
        shortcut={previous ? keys.previous : undefined}
        disabled={!previous}
        onClick={goBack}
      />
      <IconButton plainTooltip icon={List} label="Chapters" shortcut={keys.search} active={panel} onClick={() => showPanel(!panel)} />
      <IconButton
        plainTooltip
        icon={ChevronRight}
        label={next ? `On to ${chapterName(next)}` : nextExternal ? `${chapterName(nextExternal)} can’t be read at the moment` : 'There is nothing after this yet'}
        shortcut={next ? keys.next : undefined}
        disabled={!next}
        onClick={goOn}
      />
      <Button
        size="sm"
        variant={read ? 'ghost' : 'secondary'}
        icon={Check}
        aria-pressed={read}
        title={read ? 'Mark as unread' : 'Kuro does this by itself when you go on to the next chapter'}
        onClick={(event) => {
          void toggleRead()
          backToSite(event)
        }}
        className="mx-1"
      >
        {read ? 'Read' : 'Mark as read'}
      </Button>
      {!series.inLibrary && <IconButton plainTooltip icon={Plus} label="Add to library" onClick={() => void add()} />}
    </SiteFrame>
  )
}
