/** Gets the next chapter ready while this one is still being read, so that going on doesn't have to wait for anything. */

import { useEffect } from 'react'
import { isReadable } from '@shared/chapters'
import type { Chapter, ReaderPayload } from '@shared/types'
import { call } from '@/lib/api'

/** After this, somebody may have read on elsewhere, so the chapter is looked at once more. */
const FRESH_MS = 10 * 60_000

let ready: { payload: ReaderPayload; at: number } | null = null

/** What is known about a chapter that was got ready, for opening it at once. */
export function takeAhead(chapterId: string): ReaderPayload | null {
  const found = ready?.payload.chapter.id === chapterId && performance.now() - ready.at < FRESH_MS ? ready.payload : null
  if (found) ready = null
  return found
}

/** Looks at the next chapter and fetches its beginning while the last pages of this one are being read. */
export function useNextChapter(next: Chapter | null, remaining: number, preload: number): void {
  const id = next && isReadable(next) && remaining < Math.min(4, preload) ? next.id : undefined
  const count = Math.min(3, preload)
  useEffect(() => {
    if (!id) return
    let wanted = true
    let images: HTMLImageElement[] = []
    call('reader.open', { chapterId: id, ahead: true }).then(
      (payload) => {
        if (!wanted) return
        ready = { payload, at: performance.now() }
        const first = payload.chapter.read ? 0 : payload.chapter.page
        images = payload.pages.slice(first, first + count).map(({ url }) => {
          const image = new Image()
          image.src = url
          return image
        })
      },
      // Whatever is wrong with it will be said when it is opened.
      () => undefined
    )
    return () => {
      wanted = false
      // Once it is opened, the same pictures are on the page itself.
      if (ready?.payload.chapter.id === id) for (const image of images) if (!image.complete) image.src = ''
    }
  }, [id, count])
}
