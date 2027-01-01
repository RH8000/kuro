/** Remembers how far someone got, and measures how long they really read. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { ReadingSession } from '@shared/reading-session'
import type { ProgressUpdate, ReaderPayload } from '@shared/types'
import { call, listen } from '@/lib/api'
import { rememberPage } from '@/lib/navigation'
import { currentSettings } from '@/lib/settings'
import { useWindow } from '@/lib/window'
import type { Pages } from './pages'
import type { Beginning, PlaceReport } from './stage'

/** Time is reported this often, so little is lost if the computer loses power. */
const TICK_MS = 10_000
/** Scrolling changes the place many times a second; saving it once in a while is enough. */
const SAVE_MS = 800
/** Signs that someone is there. */
const ACTIVITY = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const
/** How long the end of the last page has to be in view before the chapter counts as read. */
const SETTLE_MS = 600

/** One sitting: from opening the reader until leaving it, across chapters. */
export function useSitting(): ReadingSession {
  const [session] = useState(
    () =>
      new ReadingSession({
        id: crypto.randomUUID(),
        idleAfter: () => currentSettings().advanced.idleMinutes * 60_000,
        now: () => performance.now(),
        send: (tick) => void call('reader.tick', tick).catch(() => undefined)
      })
  )

  useEffect(() => {
    let awake = false
    const check = () => {
      session.report()
      const reading = session.isRunning()
      if (reading === awake) return
      awake = reading
      // Lets the screen stay on while someone reads, and only then.
      void call('window.setReading', { reading }).catch(() => undefined)
    }
    const timer = setInterval(check, TICK_MS)
    const first = setTimeout(check, 1500)
    const onActivity = (event: Event) => {
      // The browser reports a resting pointer as moving when the page changes underneath it.
      if (event instanceof PointerEvent && event.type === 'pointermove' && !event.movementX && !event.movementY) return
      session.activity()
    }
    for (const type of ACTIVITY) window.addEventListener(type, onActivity, { capture: true, passive: true })
    // What happens on the website of a publisher is only heard of from the main process.
    const unlisten = listen('site:activity', () => session.activity())
    return () => {
      unlisten()
      for (const type of ACTIVITY) window.removeEventListener(type, onActivity, { capture: true })
      clearInterval(timer)
      clearTimeout(first)
      session.report()
      if (awake) void call('window.setReading', { reading: false }).catch(() => undefined)
      void call('reader.close', { chapterId: null }).catch(() => undefined)
    }
  }, [session])

  return session
}

/** The parts of the current place that are worth drawing again for. */
export interface Shown {
  from: number
  to: number
  ended: boolean
}

interface Tracking {
  shown: Shown
  onReport: (report: PlaceReport) => void
  /** Saves the place now instead of in a moment. */
  save: () => Promise<void>
  /** Somebody goes on after the last page, so the chapter is done if that page has been seen. */
  pass: () => void
  /** The exact place, for laying the pages out: at first, and again when they are shown in a different way. */
  place: () => Beginning
}

export function useTracking({ chapter, pages }: ReaderPayload, session: ReadingSession, start: Beginning, { decoded, revision }: Pages, leaving: boolean): Tracking {
  const [shown, setShown] = useState<Shown>({ from: start.page, to: start.page, ended: false })
  const state = useRef({
    place: start,
    waiting: null as ProgressUpdate | null,
    saving: undefined as ReturnType<typeof setTimeout> | undefined,
    settling: undefined as ReturnType<typeof setTimeout> | undefined,
    finished: false,
    view: null as PlaceReport | null,
    // Looking back at the last page of the chapter before is not the same as finishing it.
    canFinish: !start.fromEnd
  })

  const save = useCallback(async () => {
    const { current } = state
    clearTimeout(current.saving)
    current.saving = undefined
    const update = current.waiting
    current.waiting = null
    if (update) await call('reader.progress', update).catch(() => undefined)
  }, [])

  const note = useCallback(() => {
    const { current } = state
    current.waiting = {
      chapterId: chapter.id,
      page: current.place.page,
      offset: Math.round(current.place.offset * 10_000) / 10_000,
      pageCount: pages.length,
      finished: current.finished
    }
  }, [chapter.id, pages.length])

  const finish = useCallback(() => {
    const { current } = state
    if (current.finished || !decoded(pages.length - 1)) return
    current.finished = true
    session.finishChapter()
    note()
    void save()
  }, [decoded, pages.length, note, save, session])

  const pass = useCallback(() => {
    if (state.current.view?.complete) finish()
  }, [finish])

  // A reserved rectangle, a spinner and an error message are not readable pages. Recheck
  // the current view when an image arrives even if its size was known from a previous visit.
  const measure = useCallback(() => {
    const { current } = state
    const view = current.view
    if (!view) return
    const { focused, away } = useWindow.getState()
    const present = focused && !away && !leaving
    const visible = present && !view.ended ? view.visible.filter(decoded) : []
    session.setPresent(visible.length > 0)
    session.showPages(visible)
    if (!present || !view.complete || !decoded(pages.length - 1) || current.finished) {
      clearTimeout(current.settling)
      current.settling = undefined
    } else if (view.ended) finish()
    else if (current.canFinish) current.settling ??= setTimeout(finish, SETTLE_MS)
  }, [decoded, leaving, pages.length, finish, session])

  const onReport = useCallback((view: PlaceReport) => {
    const { current } = state
    const { place, from, to, complete, ended } = view
    current.view = view
    current.place = { ...place, fromEnd: false }
    if (!complete || ended) current.canFinish = true
    rememberPage(chapter.id, place.page)
    note()
    current.saving ??= setTimeout(() => void save(), SAVE_MS)
    measure()
    setShown((before) => (before.from === from && before.to === to && before.ended === ended ? before : { from, to, ended }))
  }, [chapter.id, measure, note, save])

  // Time only counts while the reader is what someone is looking at.
  const focused = useWindow((window) => window.focused)
  const away = useWindow((window) => window.away)
  useEffect(() => {
    measure()
    if (!focused || away || leaving) void save()
  }, [focused, away, leaving, revision, measure, save])

  useEffect(() => {
    const { current } = state
    return () => {
      clearTimeout(current.settling)
      session.setPresent(false)
      // Two pages side by side, or a few short slices, end before the top one is the last. Left there, the chapter
      // is over, which is what decides whether it starts again the next time.
      if (current.view?.complete && current.finished) {
        const last = pages.length - 1
        current.waiting = { chapterId: chapter.id, page: last, offset: 0, pageCount: pages.length, finished: current.finished }
      }
      void save()
    }
  }, [session, save, chapter.id, pages.length])

  return { shown, onReport, save, pass, place: useCallback(() => state.current.place, []) }
}
