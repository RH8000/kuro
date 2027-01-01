/**
 * Titles turn up in lists before anybody has looked whether their chapters can be read. On the website, this
 * asks for the ones that somebody gets to see, several at a time, and writes the answers into the lists.
 */

import { useEffect, type RefObject } from 'react'
import type { Coverage, MangaCard } from '@shared/types'
import { queryClient } from './query'

/** As many as the server takes at once. */
const MOST = 60
/** Waits for the rest of a screen, so that it becomes one request. */
const PAUSE = 180
/** Some titles take longer than the server waits. They are asked for again when they are still on screen after that. */
const AGAIN = 60_000
/** What lists of titles are called in the cache. */
const LISTS = new Set(['shelf', 'discover', 'featured', 'related', 'library', 'home', 'comics'])

const names = new WeakMap<Element, string>()
const askedAt = new Map<string, number>()
const waiting = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined

const observer = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      const id = names.get(target)
      if (!id) continue
      if (isIntersecting && Date.now() - (askedAt.get(id) ?? 0) > AGAIN) waiting.add(id)
      // Whoever scrolls past doesn't want to know.
      else waiting.delete(id)
    }
    clearTimeout(timer)
    if (waiting.size) timer = setTimeout(() => void askNow(), PAUSE)
  },
  { rootMargin: '120px' }
)

async function askNow(): Promise<void> {
  if (!__WEB__) return
  const ids = [...waiting].slice(0, MOST)
  for (const id of ids) {
    waiting.delete(id)
    askedAt.set(id, Date.now())
  }
  if (waiting.size) timer = setTimeout(() => void askNow(), PAUSE)
  try {
    const { ask } = await import('@web/requests')
    const answers = await ask('catalogue.availability', { ids })
    const found = new Map(Object.entries(answers).filter((entry): entry is [string, Coverage] => entry[1] !== null))
    if (found.size) queryClient.setQueriesData({ predicate: ({ queryKey }) => LISTS.has(String(queryKey[0])) }, (data: unknown) => withAnswers(data, found))
  } catch {
    // It is only a hint. The page of the title has a look of its own.
  }
}

/** Puts answers wherever a title is still without one. Whatever doesn't change stays the same object, so that only those titles are drawn again. */
export function withAnswers<T>(data: T, found: ReadonlyMap<string, Coverage>): T {
  if (Array.isArray(data)) {
    const next = data.map((entry: unknown) => withAnswers(entry, found))
    return next.some((entry, index) => entry !== data[index]) ? (next as T) : data
  }
  if (typeof data !== 'object' || data === null) return data
  if ('availability' in data && 'id' in data) {
    const answer = data.availability === null ? found.get(String(data.id)) : undefined
    return answer ? { ...data, availability: answer.state, totalCount: answer.readable, missingCount: answer.missing } : data
  }
  const entries = Object.entries(data)
  const next = entries.map(([key, value]): [string, unknown] => [key, withAnswers(value, found)])
  return next.some(([, value], index) => value !== entries[index]![1]) ? (Object.fromEntries(next) as T) : data
}

/** Has a look at a title once its cover comes into view, if nobody has before. */
export function useLook(box: RefObject<HTMLElement | null>, { id, availability }: Pick<MangaCard, 'id' | 'availability'>): void {
  useEffect(() => {
    if (!__WEB__ || availability !== null) return
    const element = box.current
    if (!element) return
    names.set(element, id)
    observer.observe(element)
    return () => {
      observer.unobserve(element)
      waiting.delete(id)
    }
  }, [box, id, availability])
}
