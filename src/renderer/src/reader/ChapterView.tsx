import { BookmarkCheck, BookmarkMinus, BookmarkPlus, BookOpen, Download, ExternalLink, Heart, HeartOff, Info, Plus, RotateCw, ZoomIn } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { chapterName, findNeighbours } from '@shared/chapters'
import { plural } from '@shared/format'

import type { ReadingSession } from '@shared/reading-session'
import type { ReaderSettings } from '@shared/settings'
import { resolveLayout } from '@shared/spreads'
import { readableOn } from '@shared/themes'
import type { Chapter, ReaderPayload } from '@shared/types'
import { addToLibrary, download, openWebsite, toggleFavourite } from '@/lib/actions'
import { call } from '@/lib/api'
import { navigation } from '@/lib/navigation'
import { isStrip, READER_MODES } from '@/lib/reader-options'
import { motionIsReduced, useSection } from '@/lib/settings'
import { useShortcutLabel, useShortcuts } from '@/lib/shortcuts'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { openMenu, useMenuOpen, type MenuItem } from '@/ui/Menu'
import { BottomBar, QuietProgress } from './BottomBar'
import { ChapterMenu } from './ChapterMenu'
import { EndScreen } from './EndScreen'
import { useGestures, type Controls } from './input'
import type { Say } from './Notice'
import { nextZoom, ZOOM, type ReaderOptions } from './options'
import { Paged } from './Paged'
import { useNextChapter, usePages, useViewport } from './pages'
import { SettingsPanel } from './SettingsPanel'
import type { Beginning, Point, StageHandle, StageProps } from './stage'
import { Strip } from './Strip'
import { TopBar, type PanelName } from './TopBar'
import { useTracking } from './tracking'

interface ChapterViewProps {
  payload: ReaderPayload
  start: Beginning
  session: ReadingSession
  options: ReaderOptions
  controls: Controls
  say: Say
  /** Another chapter is on its way, so this one no longer answers. */
  leaving: boolean
  onOpen: (chapterId: string, at?: number) => void
  onLeave: () => void
  /** Lets the reader save the place when the app is closed. */
  saverRef: RefObject<() => Promise<void>>
}

/** Pages turned while a key is held, so slowly that each can still be recognised. */
const HELD_MS = 140
/** How long the closing screen, or the first page, stays before the next press may leave the chapter. */
const PAUSE_MS = 450
const AGAIN_MS = 2600

function filterOf({ brightness, contrast, grayscale }: ReaderSettings): string | undefined {
  const parts = [brightness !== 100 && `brightness(${brightness}%)`, contrast !== 100 && `contrast(${contrast}%)`, grayscale && 'grayscale(1)'].filter(Boolean)
  return parts.length ? parts.join(' ') : undefined
}

/** One open chapter: its pages, the controls around them, and everything that can be done with either. */
export function ChapterView({ payload, start, session, options, controls, say, leaving, onOpen, onLeave, saverRef }: ChapterViewProps) {
  const { chapter, manga, origin } = payload
  const { values, change } = options
  const { mode, background } = values
  const count = payload.pages.length
  const strip = isStrip(mode)
  const rightToLeft = mode === 'rtl'
  const { reducedMotion } = useSection('appearance')

  const area = useRef<HTMLDivElement>(null)
  const stage = useRef<StageHandle>(null)
  const { size: viewport, pixelRatio } = useViewport(area)
  const pages = usePages(payload)
  const { shown, onReport, save, place } = useTracking(payload, session, start, pages, leaving)
  const neighbours = useMemo(() => findNeighbours(payload.chapters, chapter, manga.volumeOrder), [payload.chapters, chapter, manga.volumeOrder])
  const { previous, next } = neighbours
  // Reading a saved copy should not start an online chapter in the background.
  const nextAvailable = origin !== 'download' || next?.download === 'completed'
  useNextChapter(nextAvailable && neighbours.gap === 0 ? next : null, count - 1 - shown.to, values.preloadPages)

  useEffect(() => {
    saverRef.current = save
  }, [saverRef, save])

  // ─── Panels and bars ──────────────────────────────────────────────────────

  const [panel, setPanel] = useState<PanelName | null>(null)
  const menuOpen = useMenuOpen()
  const { hold, show } = controls
  useEffect(() => hold('panel', panel !== null || menuOpen), [hold, panel, menuOpen])
  useEffect(() => () => hold('panel', false), [hold])
  const onHover = (over: boolean) => hold('pointer', over)
  /** Controls that never hide get their own space instead of covering the page. */
  const framed = !values.autoHide && controls.visible

  // ─── Moving ───────────────────────────────────────────────────────────────

  const endedAt = useRef(0)
  const edgeAt = useRef(-Infinity)
  const lastTurn = useRef(0)
  const held = useRef(false)
  useEffect(() => {
    if (shown.ended) endedAt.current = performance.now()
  }, [shown.ended])

  const open = (target: Chapter, at?: number) => {
    setPanel(null)
    onOpen(target.id, at)
  }

  const onEdge = (direction: 1 | -1) => {
    // Holding a key down stops at either end of the chapter.
    if (held.current || leaving) return
    const now = performance.now()
    if (direction > 0) {
      if (now - endedAt.current < PAUSE_MS) return
      if (next) open(next)
      else say('There is nothing after this yet')
      return
    }
    if (!previous) {
      say('This is the first chapter')
      return
    }
    const since = now - edgeAt.current
    if (since > AGAIN_MS) {
      edgeAt.current = now
      say(`Once more for ${chapterName(previous)}`, undefined, AGAIN_MS)
    } else if (since > PAUSE_MS) open(previous, -1)
  }

  const towards = (side: 'left' | 'right'): 1 | -1 => ((side === 'left') === rightToLeft ? 1 : -1)
  // The slices of a webtoon are cut anywhere, so there a screenful means more than a page.
  const leaf = (direction: 1 | -1) => (mode === 'webtoon' ? stage.current?.step(direction) : stage.current?.turn(direction))
  const paced = (event: KeyboardEvent, move: () => void) => {
    const now = performance.now()
    if (event.repeat && now - lastTurn.current < HELD_MS) return
    lastTurn.current = now
    held.current = event.repeat
    move()
    held.current = false
  }

  const zoom = useRef(values.zoom)
  useEffect(() => {
    zoom.current = values.zoom
  }, [values.zoom])
  const zoomTo = (wanted: number, point?: Point) => {
    const target = Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, wanted)) * 1000) / 1000
    say(`${Math.round(target * 100)}%`, ZoomIn)
    if (target === zoom.current || !viewport) return
    stage.current?.hold(point ?? { x: viewport.width / 2, y: viewport.height / 2 })
    zoom.current = target
    change({ zoom: target })
  }

  // ─── Bookmarks and the series ─────────────────────────────────────────────

  const [bookmarks, setBookmarks] = useState(payload.bookmarks)
  const marked = bookmarks.find((page) => page >= shown.from && page <= shown.to)
  const toggleBookmark = async (page: number) => {
    const result = await attempt(call('bookmarks.toggle', { chapterId: chapter.id, page }))
    if (!result) return
    setBookmarks(result)
    if (result.includes(page)) say(`Page ${page + 1} bookmarked`, BookmarkCheck)
    else say('Bookmark removed', BookmarkMinus)
  }

  const [series, setSeries] = useState({ inLibrary: manga.inLibrary, favourite: manga.favourite })
  const favourite = async () => {
    if (!(await toggleFavourite({ ...manga, favourite: series.favourite }))) return
    setSeries({ ...series, favourite: !series.favourite })
    say(series.favourite ? 'No longer a favourite' : 'Added to favourites', series.favourite ? HeartOff : Heart)
  }
  const add = async () => {
    if (await addToLibrary(manga)) setSeries({ ...series, inLibrary: true })
  }
  const toSeries = () => navigation.exchange({ page: 'manga', id: manga.id })
  const toLibrary = () => navigation.exchange({ page: 'library' })

  const paired = !strip && mode !== 'vertical' && viewport !== null && resolveLayout(values.layout, viewport) === 'double'
  const bookmarkKey = useShortcutLabel('bookmark')
  const menu = (page = shown.from): MenuItem[] => [
    bookmarks.includes(page)
      ? { label: 'Remove bookmark', icon: BookmarkMinus, hint: bookmarkKey, onSelect: () => void toggleBookmark(page) }
      : { label: `Bookmark page ${page + 1}`, icon: BookmarkPlus, hint: bookmarkKey, onSelect: () => void toggleBookmark(page) },
    { label: `Load page ${page + 1} again`, icon: RotateCw, onSelect: () => void pages.retry([page]) },
    ...(paired ? [{ label: 'Pair pages the other way', icon: BookOpen, onSelect: () => change({ coverAlone: !values.coverAlone }) }] : []),
    { type: 'separator' },
    ...(series.inLibrary ? [] : [{ label: 'Add to library', icon: Plus, onSelect: () => void add() }]),
    { label: series.favourite ? 'Remove from favourites' : 'Add to favourites', icon: series.favourite ? HeartOff : Heart, onSelect: () => void favourite() },
    ...(origin === 'online' && manga.canDownload ? [{ label: 'Download this chapter', icon: Download, onSelect: () => void download([chapter.id]) }] : []),
    { type: 'separator' },
    { label: 'About this series', icon: Info, onSelect: toSeries },
    ...(manga.url ? [{ label: 'Open the original page', icon: ExternalLink, onSelect: () => void openWebsite(manga.url) }] : [])
  ]

  // ─── Keys, mouse and touch ────────────────────────────────────────────────

  useShortcuts(
    {
      pageLeft: (event) => paced(event, () => leaf(towards('left'))),
      pageRight: (event) => paced(event, () => leaf(towards('right'))),
      nextPage: (event) => paced(event, () => stage.current?.step(1)),
      previousPage: (event) => paced(event, () => stage.current?.step(-1)),
      scrollUp: (event) => stage.current?.scroll(-1, event.repeat),
      scrollDown: (event) => stage.current?.scroll(1, event.repeat),
      firstPage: () => stage.current?.goTo(0),
      lastPage: () => stage.current?.goTo(count - 1),
      // Without a next chapter, the closing screen explains why.
      nextChapter: () => (next ? open(next) : stage.current?.goTo(count)),
      previousChapter: () => (previous ? open(previous) : say('This is the first chapter')),
      bookmark: () => void toggleBookmark(marked ?? shown.from),
      zoomIn: () => zoomTo(nextZoom(zoom.current, 1)),
      zoomOut: () => zoomTo(nextZoom(zoom.current, -1)),
      zoomReset: () => zoomTo(1),
      toggleInterface: controls.toggle,
      favourite: () => void favourite(),
      search: () => {
        show()
        setPanel('chapters')
      }
    },
    !leaving
  )

  useGestures(area, {
    onTap: ({ x }, { width }) => {
      if (leaving) return
      const side = x < width / 3 ? 'left' : x > (width * 2) / 3 ? 'right' : null
      if (!side || !values.clickTurnsPages) controls.toggle()
      else stage.current?.step(values.invertClicks ? towards(side === 'left' ? 'right' : 'left') : towards(side))
    },
    onPan: (dx, dy) => stage.current?.pan(dx, dy) ?? false,
    onSwipe: (dx, dy) => {
      const sideways = Math.abs(dx) > Math.abs(dy)
      if (mode === 'vertical' ? !sideways : sideways) {
        // The page follows the finger, so what appears is on the other side.
        stage.current?.turn(sideways ? towards(dx < 0 ? 'right' : 'left') : dy < 0 ? 1 : -1)
      }
    },
    onZoom: (factor, point) => zoomTo(zoom.current * factor, point),
    onWheel: !strip && values.wheelTurnsPages && !leaving ? (direction) => stage.current?.turn(direction) : undefined,
    canScroll: (direction) => stage.current?.canScroll(direction) ?? false
  })

  // ─── Drawing ──────────────────────────────────────────────────────────────


  const Stage = strip ? Strip : Paged
  const stageProps: Omit<StageProps, 'viewport'> = {
    ref: stage,
    urls: pages.urls,
    sizes: pages.sizes,
    options: values,
    pixelRatio,
    // Changing between turning and scrolling goes on at the same page.
    begin: place,
    smooth: values.smoothScroll && !motionIsReduced(reducedMotion),
    preload: values.preloadPages,
    filter: filterOf(values),
    endScreen: (
      <EndScreen
        payload={payload}
        neighbours={neighbours}
        session={session}
        active={shown.ended && !leaving}
        complete={pages.decoded(count - 1)}
        onNext={open}
        onSeries={toSeries}
        onLibrary={toLibrary}
      />
    ),
    onReport,
    onEdge,
    onSize: pages.onSize,
    onFailed: pages.onFailed,
    onRetry: (index) => void pages.retry([index])
  }

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{ background, color: readableOn(background), cursor: values.autoHide && values.hideCursor && !controls.visible && controls.resting ? 'none' : undefined }}
      onPointerMove={(event) => {
        if (event.movementX || event.movementY) controls.onPointerMove(event, event.currentTarget.clientHeight)
      }}
    >
      <div
        ref={area}
        className="absolute inset-x-0 overflow-hidden data-dragging:cursor-grabbing"
        style={{ top: framed ? 'var(--k-topbar)' : 0, bottom: framed ? '5.25rem' : 0, touchAction: strip ? 'pan-y' : 'none' }}
        onContextMenu={(event) => {
          const page = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page]')?.dataset.page : undefined
          openMenu(event, () => menu(page === undefined ? undefined : Number(page)))
        }}
      >
        {viewport && <Stage key={strip ? 'strip' : 'paged'} {...stageProps} viewport={viewport} />}
      </div>

      {!controls.visible && <QuietProgress shown={shown} count={count} inverted={rightToLeft} showNumber={values.showPageNumber} showBar={values.showProgressBar} />}

      {pages.failed.length > (shown.ended ? 0 : 1) && (
        <div className="absolute inset-x-0 top-18 z-20 flex justify-center">
          <div role="alert" className="flex items-center gap-3 rounded-full border border-line-strong py-1.5 pr-1.5 pl-4 text-sm text-ink shadow-pop frosted">
            {plural(pages.failed.length, 'page')} didn’t load
            <Button size="sm" icon={RotateCw} onClick={() => {
              if (shown.ended) stage.current?.goTo(pages.failed[0]!)
              void pages.retry(pages.failed)
            }} className="rounded-full">
              Try again
            </Button>
          </div>
        </div>
      )}

      <TopBar
        payload={payload}
        visible={controls.visible}
        onHover={onHover}
        mode={mode}
        onMode={(value) => {
          change({ mode: value })
          say(READER_MODES.find((option) => option.value === value)!.label)
        }}
        bookmarked={marked !== undefined}
        onBookmark={() => void toggleBookmark(marked ?? shown.from)}
        onLeave={onLeave}
        onSeries={toSeries}
        menu={menu}
        panel={panel}
        onPanel={setPanel}
        chapters={
          <ChapterMenu
            payload={payload}
            page={shown.from}
            onOpen={(id, at) => {
              setPanel(null)
              if (id !== chapter.id) onOpen(id, at)
            }}
          />
        }
        settings={<SettingsPanel options={options} onZoom={zoomTo} />}
      />
      <BottomBar
        visible={controls.visible}
        onHover={onHover}
        inverted={rightToLeft}
        shown={shown}
        count={count}
        bookmarks={bookmarks}
        previous={previous}
        next={next}
        onChapter={(target) => open(target)}
        onSeek={(page) => stage.current?.goTo(page)}
        preview={(page) => (pages.isHere(page) ? pages.urls[page]! : null)}
      />
    </div>
  )
}
