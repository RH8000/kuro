/**
 * The reader's controls. They are around the page and never on it: beside it in a wide window, above and
 * below it in a narrow one. Where a page needs all of the room, ChapterView makes some for them.
 */

import { ArrowLeft, Bookmark, ChevronDown, Ellipsis, EyeOff, Focus, List, Maximize, Minimize, SkipBack, SkipForward, SlidersHorizontal, StepBack, StepForward, WifiOff, type LucideIcon } from 'lucide-react'
import { Slider } from 'radix-ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { chapterName } from '@shared/chapters'
import type { Placement } from '@shared/reader-frame'
import type { ReaderMode } from '@shared/settings'
import type { Chapter, ReaderPayload } from '@shared/types'
import { cn } from '@/lib/cn'
import { canFillScreen } from '@/lib/platform'
import { READER_MODES } from '@/lib/reader-options'
import { useSection } from '@/lib/settings'
import { useShortcutLabel } from '@/lib/shortcuts'
import { BESIDE_WINDOW_BUTTONS, toggleFullscreen, useWindow } from '@/lib/window'
import { IconButton, type IconButtonProps } from '@/ui/Button'
import { openMenu, type MenuItem } from '@/ui/Menu'
import { Popover } from '@/ui/Popover'
import { Tooltip } from '@/ui/Tooltip'
import type { Immersion } from './immersion'
import type { Shown } from './tracking'

export type PanelName = 'chapters' | 'settings'

/** How wide the panels are that open beside the page, in pixels. */
export const PANEL_WIDTH: Record<PanelName, number> = { chapters: 368, settings: 384 }

export interface HudProps {
  payload: ReaderPayload
  placement: Placement
  visible: boolean
  /** The page has to make room first. */
  late: boolean
  onHover: (over: boolean) => void
  /** Free room on each side of the page, and above and below it. */
  margin: { x: number; y: number }
  /** Too little room for anything that can also be found in the menu. */
  small: boolean

  mode: ReaderMode
  onMode: (mode: ReaderMode) => void
  immersion: Immersion
  bookmarked: boolean
  onBookmark: () => void
  onLeave: () => void
  onSeries: () => void
  menu: () => MenuItem[]
  panel: PanelName | null
  onPanel: (panel: PanelName | null) => void
  chapters: ReactNode
  settings: ReactNode

  shown: Shown
  count: number
  bookmarks: readonly number[]
  previous: Chapter | null
  next: Chapter | null
  onChapter: (chapter: Chapter) => void
  onSeek: (page: number) => void
  /** Address of a page that can be previewed at once, or null. */
  preview: (page: number) => string | null
}

const range = ({ from, to }: Shown): string => (from === to ? `${from + 1}` : `${from + 1}–${to + 1}`)

const PILL = 'flex items-center gap-0.5 rounded-2xl border border-line-strong bg-surface p-1 text-ink'
const fade = ({ visible, late }: Pick<HudProps, 'visible' | 'late'>) => cn('transition-[opacity,translate]', visible ? 'duration-200' : 'duration-120', visible && late && 'delay-140')
/** Large enough for a finger. */
const Tool = (props: IconButtonProps) => <IconButton {...props} className={cn('touch:size-11', props.className)} />

export const Hud = (props: HudProps) => (props.placement === 'sides' ? <Sides {...props} /> : <Ends {...props} />)

// ─── Beside the page ────────────────────────────────────────────────────────

function Sides(props: HudProps) {
  const { payload, visible, onHover, margin, small, onLeave, inverted, shown, count } = { ...props, inverted: props.mode === 'rtl' }
  const hover = { onPointerEnter: () => onHover(true), onPointerLeave: () => onHover(false) }
  const exit = useShortcutLabel('exit')
  /** The name of the chapter only fits where a page leaves a good deal of room. */
  const named = margin.x >= 190
  return (
    <>
      <header
        data-hud
        inert={!visible}
        className={cn(
          'absolute top-0 left-0 z-30 flex h-(--k-topbar) items-center gap-2.5 pt-[env(safe-area-inset-top)] pl-[calc(0.25rem+env(safe-area-inset-left))]',
          fade(props),
          // The window must not be dragged by something nobody can see.
          visible ? 'drag' : 'pointer-events-none -translate-x-3 opacity-0'
        )}
        style={{ width: named ? margin.x - 12 : undefined }}
      >
        <div {...hover} className={PILL}>
          <Tool icon={ArrowLeft} label="Leave the reader" shortcut={exit} tooltipSide="right" onClick={onLeave} />
        </div>
        {named && <Name payload={payload} onSeries={props.onSeries} />}
      </header>

      <div
        inert={!visible}
        className={cn('pointer-events-none absolute inset-y-0 left-0 z-30 flex items-center pl-[calc(0.25rem+env(safe-area-inset-left))]', fade(props), !visible && '-translate-x-3 opacity-0', small && 'pt-12')}
      >
        <div data-hud {...hover} role="toolbar" aria-label="Reader" aria-orientation="vertical" className={cn(PILL, 'flex-col', visible && 'pointer-events-auto')}>
          <Tools {...props} side="right" />
          <Signs payload={payload} side="right" />
        </div>
      </div>

      <div inert={!visible} className={cn('pointer-events-none absolute inset-y-0 right-0 z-30 flex items-center pr-[calc(0.25rem+env(safe-area-inset-right))]', fade(props), !visible && 'translate-x-3 opacity-0')}>
        <nav data-hud {...hover} aria-label="Pages" className={cn(PILL, 'flex-col', small ? 'h-[min(18rem,calc(100dvh-1.5rem))]' : 'h-[min(30rem,calc(100dvh-9rem))]', visible && 'pointer-events-auto')}>
          <Step chapter={props.previous} forward={false} icon={SkipBack} turned side="left" onChapter={props.onChapter} />
          <span className="py-0.5 text-center text-xs font-medium tabular-nums">{range(shown)}</span>
          <PageSlider {...props} page={shown.from} inverted={inverted} vertical room={margin.x - 76} />
          <span className="py-0.5 text-center text-xs text-muted tabular-nums">{count}</span>
          <Step chapter={props.next} forward icon={SkipForward} turned side="left" onChapter={props.onChapter} />
        </nav>
      </div>
    </>
  )
}

/** What is being read, on the free space beside the page, whatever colour that has. */
function Name({ payload: { manga, chapter }, onSeries }: Pick<HudProps, 'payload' | 'onSeries'>) {
  const named = chapter.number !== null || chapter.volume !== null
  return (
    <div className="flex min-w-0 flex-col items-start">
      <button type="button" onClick={onSeries} className="no-drag max-w-full truncate rounded text-xs opacity-55 transition-opacity hover:opacity-100">
        {manga.title}
      </button>
      <p className="max-w-full truncate text-sm font-medium opacity-90">
        {chapterName(chapter)}
        {named && chapter.title && <span className="font-normal opacity-60"> · {chapter.title}</span>}
      </p>
    </div>
  )
}

// ─── Above and below the page ───────────────────────────────────────────────

function Ends(props: HudProps) {
  const { payload, visible, onHover, onLeave, onSeries, panel, onPanel, mode, shown, count } = props
  const { manga, chapter } = payload
  const inverted = mode === 'rtl'
  const exit = useShortcutLabel('exit')
  const named = chapter.number !== null || chapter.volume !== null
  const hover = { onPointerEnter: () => onHover(true), onPointerLeave: () => onHover(false) }
  return (
    <>
      <header
        data-hud
        inert={!visible}
        {...hover}
        className={cn(
          'absolute inset-x-0 top-0 z-30 flex h-(--k-topbar) items-center gap-0.5 border-b border-line bg-surface pt-[env(safe-area-inset-top)] pl-2 text-ink',
          fade(props),
          visible ? 'drag' : 'pointer-events-none -translate-y-3 opacity-0'
        )}
        style={{ paddingRight: BESIDE_WINDOW_BUTTONS }}
      >
        <Tool icon={ArrowLeft} label="Leave the reader" shortcut={exit} onClick={onLeave} />
        <div className="ml-1 flex min-w-0 flex-1 flex-col items-start">
          <button type="button" onClick={onSeries} className="no-drag max-w-full truncate rounded text-xs text-muted transition-colors hover:text-ink">
            {manga.title}
          </button>
          <Popover
            open={panel === 'chapters'}
            onOpenChange={(open) => onPanel(open ? 'chapters' : null)}
            title="Chapters"
            align="start"
            gap={18}
            forgetFocus
            className="h-128 w-92"
            trigger={
              <button type="button" className="no-drag group flex max-w-full items-center gap-1 rounded text-sm font-medium">
                <span className="truncate">
                  {chapterName(chapter)}
                  {named && chapter.title && <span className="font-normal text-muted"> · {chapter.title}</span>}
                </span>
                <ChevronDown size={15} className="shrink-0 text-faint transition-colors group-hover:text-ink" />
              </button>
            }
          >
            {props.chapters}
          </Popover>
        </div>
        <Signs payload={payload} />
        <Tools {...props} withoutChapters />
      </header>

      <nav
        data-hud
        aria-label="Pages"
        inert={!visible}
        {...hover}
        className={cn(
          'absolute inset-x-0 bottom-0 z-30 flex h-(--k-hudbar) items-center gap-1 border-t border-line bg-surface px-2 pb-[env(safe-area-inset-bottom)] text-ink',
          fade(props),
          inverted && 'flex-row-reverse',
          !visible && 'pointer-events-none translate-y-3 opacity-0'
        )}
      >
        <Step chapter={props.previous} forward={false} icon={inverted ? StepForward : StepBack} onChapter={props.onChapter} />
        <span className="min-w-9 text-center text-[0.8125rem] font-medium tabular-nums">{range(shown)}</span>
        <PageSlider {...props} page={shown.from} inverted={inverted} room={props.margin.y - 76} />
        <span className="min-w-9 text-center text-[0.8125rem] text-muted tabular-nums">{count}</span>
        <Step chapter={props.next} forward icon={inverted ? StepBack : StepForward} onChapter={props.onChapter} />
      </nav>
    </>
  )
}

// ─── Their parts ────────────────────────────────────────────────────────────

type Side = 'left' | 'right' | undefined

function Tools({ mode, onMode, immersion, bookmarked, onBookmark, menu, panel, onPanel, chapters, settings, small, side, withoutChapters }: HudProps & { side?: Side; withoutChapters?: boolean }) {
  const fullscreen = useWindow((state) => state.fullscreen)
  const keys = { bookmark: useShortcutLabel('bookmark'), fullscreen: useShortcutLabel('fullscreen'), immersion: useShortcutLabel('immersion') }
  const reading = READER_MODES.find((option) => option.value === mode)!
  const open = (name: PanelName) => ({ open: panel === name, onOpenChange: (next: boolean) => onPanel(next ? name : null), side, gap: side ? 14 : 18, forgetFocus: true })
  return (
    <>
      {!withoutChapters && (
        <Popover {...open('chapters')} title="Chapters" align="center" className="h-128 w-92" trigger={<Tool icon={List} label="Chapters" tooltipSide={side} active={panel === 'chapters'} />}>
          {chapters}
        </Popover>
      )}
      {!small && (
        <Tool icon={reading.icon} label={`Reading direction: ${reading.label}`} tooltipSide={side} aria-haspopup="menu" onClick={(event) => openMenu(event, () => directions(mode, onMode))} />
      )}
      <Popover {...open('settings')} title="Reader settings" align={side ? 'center' : 'end'} className="w-96" trigger={<Tool icon={SlidersHorizontal} label="Reader settings" tooltipSide={side} active={panel === 'settings'} />}>
        {settings}
      </Popover>
      {!small && (
        <Tool icon={Bookmark} label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'} shortcut={keys.bookmark} tooltipSide={side} active={bookmarked} iconClassName={bookmarked ? 'fill-current' : undefined} onClick={onBookmark} />
      )}
      <Tool icon={Focus} label={immersion.on ? 'Leave Immersion Mode' : 'Immersion Mode'} shortcut={keys.immersion} tooltipSide={side} active={immersion.on} onClick={immersion.toggle} />
      {!small && canFillScreen() && (
        <Tool icon={fullscreen ? Minimize : Maximize} label={fullscreen ? 'Leave fullscreen' : 'Fullscreen'} shortcut={keys.fullscreen} tooltipSide={side} onClick={toggleFullscreen} />
      )}
      <Tool icon={Ellipsis} label="More" tooltipSide={side} onClick={(event) => openMenu(event, menu)} />
    </>
  )
}

export const directions = (mode: ReaderMode, onMode: (mode: ReaderMode) => void): MenuItem[] =>
  READER_MODES.map(({ value, label, hint, icon }) => ({ label, hint: value === mode ? undefined : hint, icon, checked: value === mode, onSelect: () => onMode(value) }))

/** Things worth knowing that can't be clicked. */
function Signs({ payload, side }: { payload: ReaderPayload; side?: Side }) {
  const online = useWindow((state) => state.online)
  const { privateMode } = useSection('privacy')
  const sign = (label: string, Icon: LucideIcon, className: string) => (
    <Tooltip label={label} side={side}>
      <span role="img" aria-label={label} className={cn('no-drag grid size-9 shrink-0 place-items-center', className)}>
        <Icon size={17} />
      </span>
    </Tooltip>
  )
  return (
    <>
      {!online && payload.origin === 'online' && sign('You’re offline. Pages that have already been loaded can still be read.', WifiOff, 'text-warning')}
      {privateMode && sign('Private reading is on: nothing you read is recorded.', EyeOff, 'text-muted')}
    </>
  )
}

interface StepProps {
  chapter: Chapter | null
  forward: boolean
  icon: LucideIcon
  /** Points up and down instead of to the sides. */
  turned?: boolean
  side?: Side
  onChapter: (chapter: Chapter) => void
}

function Step({ chapter, forward, icon, turned, side, onChapter }: StepProps) {
  const key = useShortcutLabel(forward ? 'nextChapter' : 'previousChapter')
  return (
    <Tool
      icon={icon}
      iconClassName={turned ? 'rotate-90' : undefined}
      label={chapter ? chapterName(chapter) : forward ? 'No next chapter' : 'No earlier chapter'}
      shortcut={chapter ? key : undefined}
      tooltipSide={side ?? 'top'}
      disabled={!chapter}
      onClick={() => chapter && onChapter(chapter)}
    />
  )
}

interface PageSliderProps extends Pick<HudProps, 'count' | 'bookmarks' | 'onSeek' | 'preview'> {
  page: number
  /** Reading from right to left, so further along means further to the left. */
  inverted: boolean
  /** From top to bottom, whichever way the pages run. */
  vertical?: boolean
  /** Pixels between the slider and the page, which is all a preview may use. */
  room: number
}

/** Moves through the chapter. The page only turns when the handle is let go, with a look at where it will land. */
function PageSlider({ page, count, inverted, bookmarks, onSeek, preview, vertical, room }: PageSliderProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const dragging = useRef(false)
  const last = Math.max(1, count - 1)
  const place = (index: number) => ({ [vertical ? 'top' : 'left']: `${(inverted && !vertical ? 1 - index / last : index / last) * 100}%` })
  const pointed = draft ?? hover

  const letGo = () => {
    dragging.current = false
    setDraft(null)
  }

  return (
    <Slider.Root
      min={0}
      max={last}
      value={[draft ?? page]}
      orientation={vertical ? 'vertical' : 'horizontal'}
      // Radix counts from the bottom up, and a chapter begins at the top.
      inverted={vertical || inverted}
      disabled={count < 2}
      onPointerDown={() => {
        dragging.current = true
      }}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        const along = vertical ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width
        const share = Math.min(1, Math.max(0, along))
        setHover(Math.round((inverted && !vertical ? 1 - share : share) * last))
      }}
      onPointerLeave={() => setHover(null)}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      // Keys on the handle report a change and a decision at once, and only the decision counts.
      onValueChange={([next]) => dragging.current && setDraft(next!)}
      onValueCommit={([next]) => {
        onSeek(next!)
        // The arrow keys should turn pages again after the mouse was used here.
        if (hover !== null && document.activeElement instanceof HTMLElement) document.activeElement.blur()
      }}
      className={cn('group relative flex touch-none items-center', vertical ? 'min-h-0 w-9 flex-1 flex-col justify-center' : 'h-11 min-w-0 flex-1')}
    >
      <Slider.Track className={cn('relative flex-1 rounded-full bg-ink/16', vertical ? 'w-1 transition-[width] group-hover:w-1.5' : 'h-1 transition-[height] group-hover:h-1.5')}>
        <Slider.Range className={cn('absolute rounded-full bg-accent', vertical ? 'w-full' : 'h-full')} />
        {bookmarks.map((index) => (
          <span key={index} className={cn('absolute size-1 rounded-full bg-accent-soft', vertical ? '-left-2 -translate-y-1/2' : '-top-1.5 -translate-x-1/2')} style={place(index)} />
        ))}
      </Slider.Track>
      <Slider.Thumb
        aria-label="Page"
        aria-valuetext={`Page ${(draft ?? page) + 1} of ${count}`}
        className="block size-3.5 rounded-full bg-ink shadow-md transition-transform group-hover:scale-120 focus-visible:scale-120"
      />
      {pointed !== null && count > 1 && <Preview index={pointed} place={place(pointed)} url={preview(pointed)} bookmarked={bookmarks.includes(pointed)} vertical={vertical} room={room} />}
    </Slider.Root>
  )
}

interface PreviewProps {
  index: number
  place: Record<string, string>
  url: string | null
  bookmarked: boolean
  vertical: boolean | undefined
  room: number
}

function Preview({ index, place, url, bookmarked, vertical, room }: PreviewProps) {
  // Sweeping across the bar should not load every page it passes.
  const [settled, setSettled] = useState<number | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(index), 80)
    return () => clearTimeout(timer)
  }, [index])
  // Not even this may lie on the page.
  const most = Math.min(176, room - (vertical ? 44 : 32))
  if (room < 26) return null
  return (
    <div
      className={cn('pointer-events-none absolute flex items-center gap-1.5', vertical ? 'right-full mr-3 -translate-y-1/2 flex-row-reverse' : 'bottom-full mb-3 -translate-x-1/2 flex-col')}
      style={place}
    >
      {url && settled === index && most >= 60 && (
        <img src={url} alt="" className="max-w-none animate-fade-in rounded-lg border border-line-strong bg-raised object-contain shadow-pop" style={{ maxWidth: most, maxHeight: vertical ? 220 : most }} />
      )}
      <span className={cn('rounded-md border border-line-strong bg-raised px-2 py-0.5 text-xs font-medium tabular-nums', bookmarked ? 'text-accent-text' : 'text-ink')}>{index + 1}</span>
    </div>
  )
}

// ─── While they are hidden ──────────────────────────────────────────────────

interface QuietProgressProps {
  shown: Shown
  count: number
  margin: { x: number; y: number }
  inverted: boolean
  showNumber: boolean
  showBar: boolean
}

/** The page number and how far along it is, in whatever room the page leaves. Without any, there is neither. */
export function QuietProgress({ shown, count, margin, inverted, showNumber, showBar }: QuietProgressProps) {
  if (shown.ended) return null
  const below = margin.y >= 26
  if (!below && margin.x < 12) return null
  const share = (shown.to + 1) / Math.max(1, count)
  return (
    <div aria-hidden data-hud className="pointer-events-none">
      {showNumber && (below || margin.x >= 84) && (
        <span
          className={cn(
            'absolute z-10 text-[0.6875rem] leading-4 font-medium tabular-nums opacity-50',
            below ? 'bottom-[max(0.375rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2' : 'right-[max(0.75rem,env(safe-area-inset-right))] bottom-2.5'
          )}
        >
          {range(shown)} / {count}
        </span>
      )}
      {showBar && (
        <span
          className={cn('absolute z-10 bg-accent transition-transform duration-200', below ? 'inset-x-0 bottom-0 h-0.5' : 'inset-y-0 right-0 w-0.5 origin-top', below && (inverted ? 'origin-right' : 'origin-left'))}
          style={{ transform: below ? `scaleX(${share})` : `scaleY(${share})` }}
        />
      )}
    </div>
  )
}
