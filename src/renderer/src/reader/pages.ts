/** The pages of the open chapter: where they are, how large they are, and which ones failed. */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { isReadable } from '@shared/chapters'
import { pageUrl } from '@shared/ids'
import type { PageSize } from '@shared/spreads'
import type { Chapter, ReaderPayload } from '@shared/types'
import { call } from '@/lib/api'
import { attempt } from '@/lib/toast'
import { useWindow } from '@/lib/window'

export interface Pages {
  urls: readonly string[]
  sizes: readonly (PageSize | null)[]
  failed: readonly number[]
  /** Changes when the set of decoded pages changes, including a retry at a known size. */
  revision: number
  decoded: (index: number) => boolean
  /** Whether a page can be shown without waiting for a download. */
  isHere: (index: number) => boolean
  onSize: (index: number, size: PageSize) => void
  onFailed: (index: number) => void
  retry: (indexes: readonly number[]) => Promise<void>
}

export function usePages({ chapter, pages, origin }: ReaderPayload): Pages {
  const [urls, setUrls] = useState<readonly string[]>(() => pages.map((page) => page.url))
  const [sizes, setSizes] = useState<readonly (PageSize | null)[]>(() => pages.map(({ width, height }) => (width && height ? { width, height } : null)))
  const [failed, setFailed] = useState<readonly number[]>([])
  const arrived = useRef(new Set<number>())
  const [revision, setRevision] = useState(0)
  const decoded = useCallback((index: number) => arrived.current.has(index), [])

  const onSize = useCallback((index: number, size: PageSize) => {
    if (!arrived.current.has(index)) {
      arrived.current.add(index)
      setRevision((value) => value + 1)
      setFailed((current) => (current.includes(index) ? current.filter((page) => page !== index) : current))
    }
    setSizes((current) => {
      const known = current[index]
      return known?.width === size.width && known.height === size.height ? current : current.with(index, size)
    })
  }, [])

  const onFailed = useCallback((index: number) => {
    if (arrived.current.delete(index)) setRevision((value) => value + 1)
    setFailed((current) => (current.includes(index) ? current : [...current, index]))
  }, [])

  const retry = useCallback(
    async (indexes: readonly number[]) => {
      const fresh = await attempt(call('reader.retryPages', { chapterId: chapter.id, pages: [...indexes] }))
      if (!fresh) return
      const byPage = new Map(indexes.map((index, position) => [index, fresh[position]!]))
      for (const index of indexes) arrived.current.delete(index)
      setRevision((value) => value + 1)
      setFailed((current) => current.filter((index) => !byPage.has(index)))
      setUrls((current) => current.map((url, index) => byPage.get(index) ?? url))
    },
    [chapter.id]
  )

  // Coming back online is reason enough to try again without being asked.
  const online = useWindow((state) => state.online)
  const waiting = useRef(failed)
  useEffect(() => {
    waiting.current = failed
  })
  useEffect(() => {
    if (online && waiting.current.length > 0) void retry(waiting.current)
  }, [online, retry])

  const isHere = useCallback((index: number) => origin !== 'online' || arrived.current.has(index), [origin])

  return { urls, sizes, failed, revision, decoded, isHere, onSize, onFailed, retry }
}

/** Fetches the beginning of the next chapter while the last pages of this one are being read. */
export function useNextChapter(next: Chapter | null, remaining: number, preload: number): void {
  const id = next && isReadable(next) && remaining < Math.min(4, preload) ? next.id : undefined
  const count = Math.min(3, preload, next?.pageCount ?? 1)
  useEffect(() => {
    if (!id) return
    const images = Array.from({ length: count }, (_, index) => {
      const image = new Image()
      image.src = pageUrl(id, index)
      return image
    })
    return () => {
      for (const image of images) if (!image.complete) image.src = ''
    }
  }, [id, count])
}

export interface Viewport {
  /** Null until it has been measured. */
  size: PageSize | null
  pixelRatio: number
}

export function useViewport(area: RefObject<HTMLElement | null>): Viewport {
  const [viewport, setViewport] = useState<Viewport>({ size: null, pixelRatio: window.devicePixelRatio })
  useLayoutEffect(() => {
    const element = area.current!
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      const pixelRatio = window.devicePixelRatio
      // A minimised window has no size, and nothing should be laid out for that.
      if (width < 1 || height < 1) return
      setViewport((before) =>
        before.size?.width === width && before.size.height === height && before.pixelRatio === pixelRatio ? before : { size: { width, height }, pixelRatio }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [area])
  return viewport
}
