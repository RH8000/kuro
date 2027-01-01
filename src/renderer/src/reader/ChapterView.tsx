import { BookmarkCheck, BookmarkMinus, BookmarkPlus, BookOpen, Download, ExternalLink, Heart, HeartOff, Info, Maximize, Minimize, Plus, RotateCw, ZoomIn } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { chapterName, findNeighbours, isReadable } from '@shared/chapters'
import { plural } from '@shared/format'
import { bestRoom, NO_INSETS, placementFor, pointUnder, type Insets } from '@shared/reader-frame'
import type { ReadingSession } from '@shared/reading-session'
import type { ReaderSettings } from '@shared/settings'
import { resolveLayout, type PageSize } from '@shared/spreads'
import { readableOn } from '@shared/themes'
import type { Chapter, ReaderPayload } from '@shared/types'
import { addToLibrary, download, openWebsite, toggleFavourite } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { navigation } from '@/lib/navigation'
import { canFillScreen, isTouch, useCompact } from '@/lib/platform'
import { isStrip, READER_MODES } from '@/lib/reader-options'
import { motionIsReduced, useSection } from '@/lib/settings'
import { useShortcutLabel, useShortcuts } from '@/lib/shortcuts'
import { attempt } from '@/lib/toast'
import { toggleFullscreen, useWindow } from '@/lib/window'
import { Button } from '@/ui/Button'
import { openMenu, useMenuOpen, type MenuItem } from '@/ui/Menu'
import { useNextChapter } from './ahead'
import { ChapterMenu } from './ChapterMenu'
import { EndScreen } from './EndScreen'
import { directions, Hud, PANEL_WIDTH, QuietProgress, type PanelName } from './Hud'
import type { Immersion } from './immersion'
import { useGestures, type Controls } from './input'
import { Notice, NOTICE_HEIGHT, Said, type NoticeText, type Say, type Spot } from './Notice'
import { nextZoom, ZOOM, type ReaderOptions } from './options'
import { Paged } from './Paged'
import { usePages, useViewport } from './pages'
import { PROBE, useHudSize } from './room'
import { SettingsPanel } from './SettingsPanel'
import type { Beginning, Point, StageHandle, StageProps } from './stage'
import { Strip } from './Strip'
import { useTracking } from './tracking'

interface ChapterViewProps {
  payload: ReaderPayload
  start: Beginning
  session: ReadingSession
  options: ReaderOptions
  controls: Controls
  immersion: Immersion
  notice: NoticeText | null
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
/** From this much free space beside a page, messages fit there. */
const CORNER = 210
/** A panel beside the page may push it aside, and make it smaller down to this. Then it lies on top after all. */
const LEAST_SCALE = 0.72
/** Below this height, the less important controls are only in the menu. */
const LOW = 520

function filterOf({ brightness, contrast, grayscale }: ReaderSettings): string | undefined {
  const parts = [brightness !== 100 && `brightness(${brightness}%)`, contrast !== 100 && `contrast(${contrast}%)`, grayscale && 'grayscale(1)'].filter(Boolean)
  return parts.length ? parts.join(' ') : undefined
}

/** One open chapter: its pages, the controls around them, and everything that can be done with either. */
export function ChapterView({ payload, start, session, options, controls, immersion, notice, say, leaving, onOpen, onLeave, saverRef }: ChapterViewProps) {
  const { chapter, manga, origin } = payload
  const { values, change } = options
  const { mode, background } = values
  const count = payload.pages.length
  const strip = isStrip(mode)
  const rightToLeft = mode === 'rtl'
  const { reducedMotion } = useSection('appearance')

  const frame = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const stage = useRef<StageHandle>(null)
  const { size: whole } = useViewport(frame)
  const { size: viewport, pixelRatio } = useViewport(area)
  const pages = usePages(payload)
  const { shown, onReport, save, pass, place } = useTracking(payload, session, start, pages, leaving)
  const neighbours = useMemo(() => findNeighbours(payload.chapters, chapter, manga.volumeOrder), [payload.chapters, chapter, manga.volumeOrder])
  const { previous, next } = neighbours
  // Reading a saved copy should not start an online chapter in the background.
  const nextAvailable = origin !== 'download' || next?.download === 'completed'
  useNextChapter(nextAvailable && neighbours.gap === 0 ? next : null, count - 1 - shown.to, values.preloadPages)

  useEffect(() => {
    saverRef.current = save
  }, [saverRef, save])

  // ─── The controls and the room they take ──────────────────────────────────

  const [panel, setPanel] = useState<PanelName | null>(null)
  const menuOpen = useMenuOpen()
  const { hold, show, settle, visible } = controls
  useEffect(() => hold('panel', panel !== null || menuOpen), [hold, panel, menuOpen])
  useEffect(() => () => hold('panel', false), [hold])
  const onHover = (over: boolean) => hold('pointer', over)
  useEffect(() => {
    // Neither controls that have gone nor a panel that closed under the pointer can tell that it has left.
    if (!visible || (panel === null && !menuOpen)) hold('pointer', false)
  }, [hold, visible, panel, menuOpen])
  const interfaceKey = useShortcutLabel('toggleInterface')
  const toggleImmersion = () => {
    immersion.toggle()
    if (immersion.on) return
    if (visible) controls.toggle()
    say(isTouch() ? 'Tap the middle of the page for the controls' : `Move to an edge${interfaceKey ? ` or press ${interfaceKey}` : ''} for the controls`, { ms: 2800 })
  }

  const [art, setArt] = useState<PageSize | null>(null)
  const onArt = useCallback((size: PageSize) => setArt((before) => (before?.width === size.width && before.height === size.height ? before : size)), [])
  const compact = useCompact()
  const placement = whole ? placementFor(whole) : 'ends'
  const { insets, captions } = useHudSize(probe, placement, whole)
  /** Controls that never hide have a place of their own, so the pages are laid out beside them. */
  const taken = values.autoHide ? NO_INSETS : insets
  const margin = whole && art ? { x: (whole.width - art.width) / 2, y: (whole.height - art.height) / 2 } : { x: 0, y: 0 }

  const trouble = pages.failed.length > (shown.ended ? 0 : 1)
  const above = visible && placement === 'ends' ? insets.bottom : 0
  const spotFor = (needed: boolean): Spot | null => {
    if (immersion.on && !needed) return null
    if (margin.x >= CORNER) return 'corner'
    return needed || margin.y >= NOTICE_HEIGHT + above ? 'below' : null
  }
  const spot = spotFor(notice ? notice.needed : trouble)

  const shift = useMemo(() => {
    if (!viewport || !art) return null
    const needs: Insets = visible ? { ...insets } : { ...NO_INSETS }
    if ((notice || trouble) && spot === 'below') needs.bottom += NOTICE_HEIGHT
    // The window's own buttons can be avoided from the side or from below.
    const ways = visible && placement === 'sides' && captions.width > 0 ? [{ ...needs, right: Math.max(needs.right, captions.width) }, { ...needs, top: captions.height }] : [needs]
    const free = (way: Insets): Insets => ({
      top: Math.max(0, way.top - taken.top),
      right: Math.max(0, way.right - taken.right),
      bottom: Math.max(0, way.bottom - taken.bottom),
      left: Math.max(0, way.left - taken.left)
    })
    const room = bestRoom(art, viewport, ways.map(free))
    if (!panel || placement !== 'sides' || compact) return room
    const aside = bestRoom(art, viewport, ways.map((way) => free({ ...way, left: way.left + PANEL_WIDTH[panel] + 24 })))
    return aside.scale >= LEAST_SCALE ? aside : room
  }, [viewport, art, visible, insets, notice, trouble, spot, placement, captions, taken, panel, compact])
  /** The page has to give way for the controls, and then it goes first. When they leave, it comes back last. */
  const crowded = viewport !== null && art !== null && values.autoHide && bestRoom(art, viewport, [insets]).scale < 1
  // A chapter that opens together with its controls is drawn beside them from the start.
  const [isMovable, setMovable] = useState(false)
  const isLaidOut = shift !== null
  useEffect(() => {
    if (!isLaidOut) return
    const timer = setTimeout(() => setMovable(true), 60)
    return () => clearTimeout(timer)
  }, [isLaidOut])

  // ─── Moving ───────────────────────────────────────────────────────────────

  const endedAt = useRef(0)
  const edgeAt = useRef(-Infinity)
  const lastTurn = useRef(0)
  const held = useRef(false)
  useEffect(() => {
    if (shown.ended) endedAt.current = performance.now()
  }, [shown.ended])

  /** In Immersion Mode, one chapter simply follows the other, unless there is something to say in between. */
  const seamless = immersion.on && next !== null && isReadable(next) && neighbours.gap === 0

  const open = (target: Chapter, at?: number) => {
    setPanel(null)
    onOpen(target.id, at)
  }

  const onEdge = (direction: 1 | -1) => {
    // Holding a key down stops at either end of the chapter.
    if (held.current || leaving) return
    const now = performance.now()
    if (direction > 0) {
      if (seamless) pass()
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
      say(`Once more for ${chapterName(previous)}`, { ms: AGAIN_MS })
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
    settle()
  }

  const zoom = useRef(values.zoom)
  useEffect(() => {
    zoom.current = values.zoom
  }, [values.zoom])
  const zoomTo = (wanted: number, point?: Point) => {
    const target = Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, wanted)) * 1000) / 1000
    say(`${Math.round(target * 100)}%`, { icon: ZoomIn, quiet: true })
    if (target === zoom.current || !viewport) return
    stage.current?.hold(point && shift ? pointUnder(point, viewport, shift) : { x: viewport.width / 2, y: viewport.height / 2 })
    zoom.current = target
    change({ zoom: target })
  }

  /** How much closer two fingers brought this page. Meant for a look at a detail, so the next page is as large as ever. */
  const [lens, setLens] = useState(1)
  const closer = useRef(1)
  const look = (wanted: number) => {
    closer.current = wanted
    setLens(wanted)
  }
  const onPinch = (factor: number, point: Point) => {
    const wanted = Math.min(Math.max(1, ZOOM.max / values.zoom), Math.max(1, closer.current * factor))
    if (wanted === closer.current || !viewport || !shift) return
    stage.current?.hold(pointUnder(point, viewport, shift))
    look(wanted)
  }
  const onTurned = () => {
    if (closer.current !== 1) look(1)
    settle()
  }

  // ─── Bookmarks and the series ─────────────────────────────────────────────

  const [bookmarks, setBookmarks] = useState(payload.bookmarks)
  const marked = bookmarks.find((page) => page >= shown.from && page <= shown.to)
  const toggleBookmark = async (page: number) => {
    const result = await attempt(call('bookmarks.toggle', { chapterId: chapter.id, page }))
    if (!result) return
    setBookmarks(result)
    if (result.includes(page)) say(`Page ${page + 1} bookmarked`, { icon: BookmarkCheck })
    else say('Bookmark removed', { icon: BookmarkMinus })
  }

  const [series, setSeries] = useState({ inLibrary: manga.inLibrary, favourite: manga.favourite })
  const favourite = async () => {
    if (!(await toggleFavourite({ ...manga, favourite: series.favourite }))) return
    setSeries({ ...series, favourite: !series.favourite })
    say(series.favourite ? 'No longer a favourite' : 'Added to favourites', { icon: series.favourite ? HeartOff : Heart })
  }
  const add = async () => {
    if (await addToLibrary(manga)) setSeries({ ...series, inLibrary: true })
  }
  const toSeries = () => navigation.exchange({ page: 'manga', id: manga.id })
  const toLibrary = () => navigation.exchange({ page: 'library' })

  const paired = !strip && mode !== 'vertical' && viewport !== null && resolveLayout(values.layout, viewport) === 'double'
  const bookmarkKey = useShortcutLabel('bookmark')
  const fullscreen = useWindow((state) => state.fullscreen)
  const small = compact || (whole !== null && whole.height < LOW)
  const onMode = (value: typeof mode) => {
    change({ mode: value })
    say(READER_MODES.find((option) => option.value === value)!.label, { quiet: true })
  }
  const menu = (page = shown.from): MenuItem[] => [
    bookmarks.includes(page)
      ? { label: 'Remove bookmark', icon: BookmarkMinus, hint: bookmarkKey, onSelect: () => void toggleBookmark(page) }
      : { label: `Bookmark page ${page + 1}`, icon: BookmarkPlus, hint: bookmarkKey, onSelect: () => void toggleBookmark(page) },
    { label: `Load page ${page + 1} again`, icon: RotateCw, onSelect: () => void pages.retry([page]) },
    ...(paired ? [{ label: 'Pair pages the other way', icon: BookOpen, onSelect: () => change({ coverAlone: !values.coverAlone }) }] : []),
    { type: 'separator' },
    ...(small
      ? [
          { type: 'submenu' as const, label: 'Reading direction', icon: READER_MODES.find((option) => option.value === mode)!.icon, items: directions(mode, onMode) },
          ...(canFillScreen() ? [{ label: fullscreen ? 'Leave fullscreen' : 'Fullscreen', icon: fullscreen ? Minimize : Maximize, onSelect: toggleFullscreen }] : []),
          { type: 'separator' as const }
        ]
      : []),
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
      immersion: toggleImmersion,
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
      else {
        stage.current?.step(values.invertClicks ? towards(side === 'left' ? 'right' : 'left') : towards(side))
        settle()
      }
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
    onPinch,
    onScroll: settle,
    onWheel: !strip && values.wheelTurnsPages && !leaving ? (direction) => stage.current?.turn(direction) : undefined,
    canScroll: (direction) => stage.current?.canScroll(direction) ?? false
  })

  // ─── Drawing ──────────────────────────────────────────────────────────────


  const Stage = strip ? Strip : Paged
  const stageProps: Omit<StageProps, 'viewport'> = {
    ref: stage,
    urls: pages.urls,
    sizes: pages.sizes,
    options: lens === 1 ? values : { ...values, zoom: values.zoom * lens },
    animation: values.turnAnimation,
    seamless,
    pixelRatio,
    // Changing between turning and scrolling goes on at the same page.
    begin: place,
    smooth: values.smoothScroll && !motionIsReduced(reducedMotion),
    preload: values.preloadPages,
    filter: filterOf(values),
    endScreen: seamless ? (
      <Seam name={chapterName(next)} active={shown.ended && !leaving} onNext={() => open(next)} />
    ) : (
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
    onArt,
    onTurned,
    onEdge,
    onSize: pages.onSize,
    onFailed: pages.onFailed,
    onRetry: (index) => void pages.retry([index])
  }

  return (
    <div
      ref={frame}
      data-immersion={immersion.on || undefined}
      className="absolute inset-0 overflow-hidden"
      style={{ background, color: readableOn(background), cursor: values.autoHide && values.hideCursor && !visible && controls.resting ? 'none' : undefined }}
      onPointerMove={({ movementX, movementY, clientX, clientY, pointerType }) => {
        // A finger near the edge is turning a page, not looking for a button.
        if (whole && pointerType !== 'touch' && (movementX || movementY)) controls.onPointerMove({ x: clientX, y: clientY }, whole)
      }}
    >
      <div ref={probe} aria-hidden style={PROBE} />
      <div
        ref={area}
        className="absolute overflow-hidden data-dragging:cursor-grabbing"
        style={{ ...taken, touchAction: strip ? 'pan-x pan-y' : 'none' }}
        onContextMenu={(event) => {
          const page = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page]')?.dataset.page : undefined
          openMenu(event, () => menu(page === undefined ? undefined : Number(page)))
        }}
      >
        {viewport && (
          // Drawing everything smaller for a moment keeps its layout, so nothing jumps and no place is lost.
          <div className={cn('absolute inset-0', isMovable && 'transition-transform duration-180 ease-swift', crowded && !visible && 'delay-100')} style={{ transform: shift ? `translate(${shift.x}px, ${shift.y}px) scale(${shift.scale})` : undefined }}>
            <Stage key={strip ? 'strip' : 'paged'} {...stageProps} viewport={viewport} />
          </div>
        )}
      </div>

      {!visible && !immersion.on && <QuietProgress shown={shown} count={count} margin={margin} inverted={rightToLeft} showNumber={values.showPageNumber} showBar={values.showProgressBar} />}

      <Notice notice={notice} spot={spot} width={margin.x - 32} above={above} />
      {trouble && !notice && spot && (
        <Said spot={spot} width={margin.x - 32} above={above}>
          <div role="alert" data-hud className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line-strong bg-raised py-1.5 pr-1.5 pl-3.5 text-[0.8125rem] text-ink">
            {plural(pages.failed.length, 'page')} didn’t load
            <Button
              size="sm"
              icon={RotateCw}
              onClick={() => {
                if (shown.ended) stage.current?.goTo(pages.failed[0]!)
                void pages.retry(pages.failed)
              }}
            >
              Try again
            </Button>
          </div>
        </Said>
      )}

      <Hud
        payload={payload}
        placement={placement}
        visible={visible}
        late={crowded && isMovable}
        onHover={onHover}
        margin={margin}
        small={small}
        mode={mode}
        onMode={onMode}
        immersion={{ ...immersion, toggle: toggleImmersion }}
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
        settings={<SettingsPanel options={options} immersion={immersion.on} onZoom={zoomTo} />}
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

/** Between two chapters that follow each other without a pause. */
function Seam({ name, active, onNext }: { name: string; active: boolean; onNext: () => void }) {
  const go = useRef(onNext)
  useEffect(() => {
    go.current = onNext
  })
  useEffect(() => {
    if (active) go.current()
  }, [active])
  return <p className="grid size-full place-items-center text-sm opacity-45">{name}</p>
}
