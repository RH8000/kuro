import { ArrowRight, CircleCheck, ExternalLink, Info, LibraryBig, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { chapterName, isReadable, type Neighbours } from '@shared/chapters'
import { publisherOf } from '@shared/publishers'
import { formatDuration, plural } from '@shared/format'
import type { ReadingSession, SessionSummary } from '@shared/reading-session'
import type { Chapter, ReaderPayload } from '@shared/types'
import { Cover } from '@/components/Cover'
import { addToLibrary, openWebsite, rateManga } from '@/lib/actions'
import { isWeb } from '@/lib/platform'
import { useManga } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { useWindow } from '@/lib/window'
import { Button } from '@/ui/Button'
import { Ja } from '@/ui/Dialog'
import { Rating } from '@/ui/Rating'

interface EndScreenProps {
  payload: ReaderPayload
  neighbours: Neighbours
  session: ReadingSession
  /** In view, and not just waiting below the last page. */
  active: boolean
  complete: boolean
  onNext: (chapter: Chapter) => void
  onSeries: () => void
  onLibrary: () => void
}

/** What follows the last page: how it went, and where to go from here. */
export function EndScreen({ payload, neighbours, session, active, complete, onNext, onSeries, onLibrary }: EndScreenProps) {
  const { chapter, manga, credit } = payload
  const { next, nextExternal, gap } = neighbours
  const { autoNextChapter, autoNextDelay } = useSection('reader')
  const focused = useWindow((state) => state.focused)
  const away = useWindow((state) => state.away)
  const [summary, setSummary] = useState<{ chapter: SessionSummary; sitting: SessionSummary } | null>(null)
  useEffect(() => {
    if (active) setSummary(session.summary())
  }, [active, complete, session])

  // Going on by itself would hide that something is missing, or lead to a website nobody asked for.
  const goesOn = autoNextChapter && next !== null && isReadable(next) && gap === 0
  const left = useCountdown(autoNextDelay, active && complete && focused && !away && goesOn, () => next && onNext(next))

  return (
    <div data-scrolls className="absolute inset-0 overflow-y-auto no-scrollbar">
      <div className="grid min-h-full place-items-center px-6 py-18">
        <div className="w-full max-w-md">
          <div data-panel className="rounded-3xl border border-line bg-surface p-6 text-ink shadow-pop">
            <p className="flex items-center gap-2 text-[0.8125rem] text-muted">
              {complete ? <><CircleCheck size={16} className="text-success" /> Chapter completed <Ja>読了</Ja></> : 'End of chapter'}
            </p>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight">{chapterName(chapter)}</h2>
            <p className="truncate text-sm text-muted">{manga.title}</p>

            <dl className="mt-5 grid grid-cols-4 rounded-xl bg-bg/50 py-3 text-center">
              <Figure label="Time" value={summary && formatDuration(summary.chapter.ms)} />
              <Figure label="Pages" value={summary && String(summary.chapter.pages)} />
              <Figure label="This sitting" value={summary && formatDuration(summary.sitting.ms)} divided />
              <Figure label={summary?.sitting.chapters === 1 ? 'Chapter' : 'Chapters'} value={summary && String(summary.sitting.chapters)} />
            </dl>

            {next ? (
              <UpNext chapter={next} payload={payload} gap={gap} active={active} left={left} seconds={autoNextDelay} onOpen={() => onNext(next)} />
            ) : (
              <NothingNext payload={payload} external={nextExternal} active={active} />
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="ghost" icon={Info} onClick={onSeries}>
                Return to manga
              </Button>
              <Button variant="ghost" icon={LibraryBig} onClick={onLibrary}>
                Return to library
              </Button>
            </div>
          </div>
          {credit && <p className="mt-4 text-center text-xs opacity-55">{credit}</p>}
        </div>
      </div>
    </div>
  )
}

const Figure = ({ label, value, divided }: { label: string; value: string | null; divided?: boolean }) => (
  <div className={divided ? 'border-l border-line' : undefined}>
    <dd className="text-[0.9375rem] font-semibold tabular-nums">{value ?? '–'}</dd>
    <dt className="mt-0.5 text-xs text-faint">{label}</dt>
  </div>
)

interface UpNextProps {
  chapter: Chapter
  payload: ReaderPayload
  gap: number
  active: boolean
  /** Seconds until it opens by itself. */
  left: number | null
  seconds: number
  onOpen: () => void
}

function UpNext({ chapter, payload, gap, active, left, seconds, onOpen }: UpNextProps) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // Below the last page of a strip, focusing must not drag the page along.
    if (active) button.current?.focus({ preventScroll: true })
  }, [active])
  const named = chapter.number !== null || chapter.volume !== null
  const details = [chapter.groups.join(' & '), chapter.pageCount && plural(chapter.pageCount, 'page')].filter(Boolean).join(' · ')
  return (
    <>
      <div className="mt-4 flex items-center gap-3.5">
        <Cover src={payload.manga.cover} title={payload.manga.title} size="small" eager className="h-18 w-12.5 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-faint">Up next</p>
          <p className="truncate text-sm font-medium">
            {chapterName(chapter)}
            {named && chapter.title && <span className="font-normal text-muted"> · {chapter.title}</span>}
          </p>
          {details && <p className="truncate text-xs text-faint">{details}</p>}
        </div>
      </div>
      {gap > 0 && (
        <p className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
          {gap === 1 ? 'The chapter in between is' : `The ${gap} chapters in between are`} not available here.
        </p>
      )}
      <Button ref={button} variant="primary" size="lg" onClick={onOpen} className="relative mt-4 w-full overflow-hidden">
        {left !== null && <span aria-hidden className="absolute inset-0 origin-left bg-on-accent/16" style={{ animation: `fill-up ${seconds}s linear both` }} />}
        <span className="relative flex items-center gap-2">
          Next chapter {isWeb && !isReadable(chapter) ? <ExternalLink size={17} /> : <ArrowRight size={18} />}
        </span>
      </Button>
      <p aria-live="polite" className="mt-2 h-4 text-center text-xs text-faint tabular-nums">
        {left !== null && `Continues in ${left} s. Move the mouse to stay here.`}
      </p>
    </>
  )
}

function NothingNext({ payload, external, active }: { payload: ReaderPayload; external: Chapter | null; active: boolean }) {
  const { data: details } = useManga(payload.manga.id)
  const over = details?.status === 'completed' || details?.status === 'cancelled'

  if (external?.access === 'gone') {
    return (
      <Message title={`${chapterName(external)} can’t be read at the moment`} text="It is listed, but no source Kuro may use has its pages. Kuro looks again from time to time.">
        <span />
      </Message>
    )
  }
  if (external?.access === 'closed') {
    return (
      <Message
        title={`${chapterName(external)} isn’t free at the moment`}
        text={`${publisherOf(external.externalUrl)?.name ?? 'Its publisher'} only gives some chapters away, and they change over time.`}
      >
        <Button variant="primary" size="lg" icon={ExternalLink} onClick={() => void openWebsite(external.externalUrl)} className="w-full">
          Open the publisher’s website
        </Button>
      </Message>
    )
  }
  if (external) {
    return (
      <Message title={`${chapterName(external)} is on another website`} text="Its publisher only offers it there.">
        <Button variant="primary" size="lg" icon={ExternalLink} onClick={() => void openWebsite(external.externalUrl)} className="w-full">
          Open the publisher’s website
        </Button>
      </Message>
    )
  }
  if (!details) return <div className="mt-4 h-24" />
  return (
    <Message
      title={over ? 'That was the last chapter' : 'You’re up to date'}
      text={
        over
          ? `You reached the end of ${details.title}.`
          : details.isLocal
            ? 'Add more files to this series and they appear here.'
            : details.inLibrary
              ? 'New chapters show up in your library when they are published.'
              : 'Add it to your library to hear about new chapters.'
      }
    >
      {details.inLibrary ? (
        over && active && (
          <div className="flex items-center justify-between rounded-xl bg-bg/50 px-4 py-3">
            <span className="text-[0.8125rem] text-muted">Your rating</span>
            <Rating value={details.personalRating} onChange={(rating) => void rateManga(details, rating)} />
          </div>
        )
      ) : (
        <Button variant="primary" size="lg" icon={Plus} onClick={() => void addToLibrary(details)} className="w-full">
          Add to library
        </Button>
      )}
    </Message>
  )
}

const Message = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="mt-5 mb-2">
    <p className="font-medium">{title}</p>
    <p className="mt-0.5 mb-4 text-[0.8125rem] leading-relaxed text-muted">{text}</p>
    {children}
  </div>
)

/** The movement that led here is still going on for a moment, and shouldn't count as a wish to stay. */
const GRACE_MS = 700
/** Pixels the pointer has to travel, so that a nudged table doesn't stop anything. */
const DELIBERATE = 40

/** Counts down and then acts, unless someone presses a key, scrolls or moves the mouse. */
function useCountdown(seconds: number, wanted: boolean, onDone: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null)
  const [stopped, setStopped] = useState(false)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  const running = wanted && !stopped

  useEffect(() => {
    if (!running) {
      setLeft(null)
      return
    }
    if (seconds === 0) {
      done.current()
      return
    }
    const started = performance.now()
    setLeft(seconds)
    const timer = setInterval(() => {
      const rest = started + seconds * 1000 - performance.now()
      if (rest > 0) setLeft(Math.ceil(rest / 1000))
      else {
        clearInterval(timer)
        done.current()
      }
    }, 200)

    let travelled = 0
    const settled = () => performance.now() - started > GRACE_MS
    const stop = () => settled() && setStopped(true)
    const onMove = (event: PointerEvent) => {
      if (settled()) travelled += Math.hypot(event.movementX, event.movementY)
      if (travelled > DELIBERATE) stop()
    }
    window.addEventListener('pointermove', onMove)
    for (const event of ['keydown', 'wheel', 'pointerdown'] as const) window.addEventListener(event, stop)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pointermove', onMove)
      for (const event of ['keydown', 'wheel', 'pointerdown'] as const) window.removeEventListener(event, stop)
    }
  }, [running, seconds])

  return left
}
