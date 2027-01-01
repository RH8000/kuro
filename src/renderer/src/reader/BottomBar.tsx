import { SkipBack, SkipForward } from 'lucide-react'
import { motion } from 'motion/react'
import { Slider } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { chapterName } from '@shared/chapters'
import type { Chapter } from '@shared/types'
import { cn } from '@/lib/cn'
import { useShortcutLabel } from '@/lib/shortcuts'
import { IconButton } from '@/ui/Button'
import type { Shown } from './tracking'

interface BottomBarProps {
  visible: boolean
  onHover: (over: boolean) => void
  /** Reading from right to left, so further along means further to the left. */
  inverted: boolean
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

export function BottomBar({ visible, onHover, inverted, shown, count, bookmarks, previous, next, onChapter, onSeek, preview }: BottomBarProps) {
  const keys = { next: useShortcutLabel('nextChapter'), previous: useShortcutLabel('previousChapter') }
  const step = (chapter: Chapter | null, forward: boolean) => (
    <IconButton
      icon={forward === inverted ? SkipBack : SkipForward}
      label={chapter ? chapterName(chapter) : forward ? 'No next chapter' : 'No earlier chapter'}
      shortcut={chapter ? (forward ? keys.next : keys.previous) : undefined}
      tooltipSide="top"
      disabled={!chapter}
      onClick={() => chapter && onChapter(chapter)}
    />
  )
  return (
    <motion.nav
      aria-label="Pages"
      inert={!visible}
      initial={false}
      animate={{ y: visible ? 0 : 18, opacity: visible ? 1 : 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      className={cn(
        'absolute inset-x-0 bottom-4 z-30 mx-auto flex h-13 w-[min(48rem,calc(100%-2rem))] items-center gap-1.5 rounded-2xl border border-line-strong px-2 text-ink shadow-pop frosted',
        inverted && 'flex-row-reverse',
        !visible && 'pointer-events-none'
      )}
    >
      {step(previous, false)}
      <span className="min-w-12 text-center text-[0.8125rem] font-medium tabular-nums">{range(shown)}</span>
      <PageSlider page={shown.from} count={count} inverted={inverted} bookmarks={bookmarks} onSeek={onSeek} preview={preview} />
      <span className="min-w-12 text-center text-[0.8125rem] text-muted tabular-nums">{count}</span>
      {step(next, true)}
    </motion.nav>
  )
}

interface PageSliderProps extends Pick<BottomBarProps, 'count' | 'inverted' | 'bookmarks' | 'onSeek' | 'preview'> {
  page: number
}

/** Moves through the chapter. The page only turns when the handle is let go, with a look at where it will land. */
function PageSlider({ page, count, inverted, bookmarks, onSeek, preview }: PageSliderProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const dragging = useRef(false)
  const last = Math.max(1, count - 1)
  const along = (index: number) => `${(inverted ? 1 - index / last : index / last) * 100}%`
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
      inverted={inverted}
      disabled={count < 2}
      onPointerDown={() => {
        dragging.current = true
      }}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
        setHover(Math.round((inverted ? 1 - share : share) * last))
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
      className="group relative flex h-9 min-w-0 flex-1 touch-none items-center"
    >
      <Slider.Track className="relative h-1 flex-1 rounded-full bg-ink/16 transition-[height] group-hover:h-1.5">
        <Slider.Range className="absolute h-full rounded-full bg-accent" />
        {bookmarks.map((index) => (
          <span key={index} className="absolute -top-1.5 h-1 w-1 -translate-x-1/2 rounded-full bg-accent-soft" style={{ left: along(index) }} />
        ))}
      </Slider.Track>
      <Slider.Thumb
        aria-label="Page"
        aria-valuetext={`Page ${(draft ?? page) + 1} of ${count}`}
        className="block size-3.5 rounded-full bg-ink shadow-md transition-transform group-hover:scale-120 focus-visible:scale-120"
      />
      {pointed !== null && count > 1 && <Preview index={pointed} left={along(pointed)} url={preview(pointed)} bookmarked={bookmarks.includes(pointed)} />}
    </Slider.Root>
  )
}

function Preview({ index, left, url, bookmarked }: { index: number; left: string; url: string | null; bookmarked: boolean }) {
  // Sweeping across the bar should not load every page it passes.
  const [settled, setSettled] = useState<number | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(index), 80)
    return () => clearTimeout(timer)
  }, [index])
  return (
    <div className="pointer-events-none absolute bottom-full mb-4 flex -translate-x-1/2 flex-col items-center gap-1.5" style={{ left }}>
      {url && settled === index && (
        <img src={url} alt="" className="max-h-44 max-w-44 animate-fade-in rounded-lg border border-line-strong bg-raised object-contain shadow-pop" />
      )}
      <span className={cn('rounded-md bg-raised px-2 py-0.5 text-xs font-medium tabular-nums shadow-pop', bookmarked ? 'text-accent-text' : 'text-ink')}>{index + 1}</span>
    </div>
  )
}

/** What stays in view while the controls are hidden. */
export function QuietProgress({ shown, count, inverted, showNumber, showBar }: { shown: Shown; count: number; inverted: boolean; showNumber: boolean; showBar: boolean }) {
  if (shown.ended) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
      {showNumber && (
        <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-md bg-black/55 px-1.5 py-0.5 text-[0.6875rem] leading-4 font-medium text-white/85 tabular-nums">
          {range(shown)} / {count}
        </span>
      )}
      {showBar && (
        <span
          className={cn('block h-0.75 bg-accent transition-transform duration-200', inverted ? 'origin-right' : 'origin-left')}
          style={{ transform: `scaleX(${(shown.to + 1) / Math.max(1, count)})` }}
        />
      )}
    </div>
  )
}
