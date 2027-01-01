/** How pages are shown: the usual settings, with whatever was chosen for this series laid over them. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { modeFor } from '@shared/page-layout'
import { SERIES_READER_KEYS, type ReaderSettings, type Settings } from '@shared/settings'
import type { ReaderPayload } from '@shared/types'
import { call } from '@/lib/api'
import { adjustSettings, useSection } from '@/lib/settings'
import { attempt } from '@/lib/toast'

/** Whether a change is kept for this series or becomes the new usual. */
export type Scope = 'series' | 'everything'

export interface ReaderOptions {
  values: Settings['reader']
  scope: Scope
  setScope: (scope: Scope) => void
  /** This series differs from the usual settings. */
  customised: boolean
  change: (patch: Partial<ReaderSettings>) => void
  /** Goes back to the usual settings. */
  reset: () => void
  /** Saves anything still waiting. */
  flush: () => void
}

type Overrides = Partial<ReaderSettings>
type Manga = ReaderPayload['manga']

export const ZOOM = { min: 0.25, max: 5 }
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]

export const nextZoom = (zoom: number, direction: 1 | -1): number =>
  (direction > 0 ? ZOOM_STEPS.find((step) => step > zoom + 0.01) : ZOOM_STEPS.findLast((step) => step < zoom - 0.01)) ?? zoom

export function useReaderOptions(manga: Manga | null): ReaderOptions {
  const usual = useSection('reader')
  const [scope, setScope] = useState<Scope>('series')
  const [stored, setStored] = useState<{ id: string; overrides: Overrides } | null>(null)
  const id = manga?.id ?? null
  const overrides = useMemo(() => (stored && stored.id === id ? stored.overrides : (manga?.readerSettings ?? {})), [stored, id, manga])

  const values = useMemo(() => ({ ...usual, mode: modeFor(usual.mode, manga), ...overrides }), [usual, manga, overrides])

  const waiting = useRef<{ id: string; overrides: Overrides } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const next = waiting.current
    waiting.current = null
    if (!next) return
    const empty = Object.keys(next.overrides).length === 0
    void attempt(call('manga.setReader', { id: next.id, settings: empty ? null : next.overrides }))
  }, [])
  useEffect(() => flush, [flush])

  const save = useCallback(
    (next: Overrides) => {
      if (!id) return
      setStored({ id, overrides: next })
      waiting.current = { id, overrides: next }
      clearTimeout(timer.current)
      // Sliders change many times a second.
      timer.current = setTimeout(flush, 300)
    },
    [id, flush]
  )

  const change = useCallback(
    (patch: Overrides) => {
      if (scope === 'series') {
        save({ ...overrides, ...patch })
        return
      }
      adjustSettings({ reader: patch })
      // The series follows the usual settings again for whatever was just decided for everything.
      const rest: Overrides = { ...overrides }
      for (const key of SERIES_READER_KEYS) if (key in patch) delete rest[key]
      // Where this series would not follow by itself, the choice was still meant for it as well.
      if (patch.mode && modeFor(patch.mode, manga) !== patch.mode) rest.mode = patch.mode
      if (JSON.stringify(rest) !== JSON.stringify(overrides)) save(rest)
    },
    [scope, overrides, manga, save]
  )

  const reset = useCallback(() => save({}), [save])

  return useMemo(
    () => ({ values, scope, setScope, customised: Object.keys(overrides).length > 0, change, reset, flush }),
    [values, scope, overrides, change, reset, flush]
  )
}
