import { useInfiniteQuery } from '@tanstack/react-query'
import { BookOpen, BookX, ChevronRight, Folder, FolderOpen, LibraryBig, Plug } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { plural } from '@shared/format'
import type { OpdsEntry } from '@shared/types'
import { Cover } from '@/components/Cover'
import { Page } from '@/components/Page'
import { call } from '@/lib/api'
import { navigation } from '@/lib/navigation'
import { useMore, useSources } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { useScroller } from '@/shell/scroller'
import { Button } from '@/ui/Button'
import { Drops, Loading } from '@/ui/Drops'
import { EmptyState, ErrorState, RestMissing } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'

interface OpdsProps {
  sourceId: string
  url: string | null
  search: string | null
}

/** Walks through a catalogue: folders lead further in, books open like any other series. */
export default function Opds({ sourceId, url, search }: OpdsProps) {
  const { data: sources = [] } = useSources()
  const source = sources.find((entry) => entry.id === sourceId)
  const [text, setText] = useState(search ?? '')
  const [opening, setOpening] = useState<string | null>(null)
  const scroller = useScroller()
  const end = useRef<HTMLDivElement>(null)

  const list = useInfiniteQuery({
    queryKey: ['opds', sourceId, url, search],
    queryFn: ({ pageParam }) => call('opds.browse', { sourceId, url: pageParam ?? url, search: pageParam ? null : search }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
    staleTime: 60_000
  })
  const { data, error, isPending, isFetchingNextPage, refetch } = list
  const { onEnd, retry } = useMore(list)
  const feed = data?.pages[0]
  const entries = useMemo(() => data?.pages.flatMap((page) => page.entries.map((entry) => ({ entry, feedUrl: page.url }))) ?? [], [data])
  const folders = entries.filter(({ entry }) => entry.feed && !entry.readable)
  const books = entries.filter(({ entry }) => entry.readable)
  const others = entries.length - folders.length - books.length

  useEffect(() => {
    if (!end.current || !onEnd) return
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && onEnd(), { root: scroller, rootMargin: '500px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [scroller, onEnd, data])

  const open = async (feedUrl: string, entryId: string | null) => {
    setOpening(entryId ?? 'all')
    const result = await attempt(call('opds.open', { sourceId, feedUrl, entryId }))
    setOpening(null)
    if (result) navigation.openManga(result.mangaId)
  }

  if (sources.length > 0 && !source) {
    return (
      <EmptyState icon={Plug} title="This catalogue has been removed" className="pt-48" actions={<Button onClick={() => navigation.replace({ page: 'sources' })}>Open Sources</Button>} />
    )
  }

  return (
    <Page
      title={search ? `“${search}”` : url ? feed?.title || 'Catalogue' : (source?.name ?? 'Catalogue')}
      ja="カタログ"
      description={url || search ? `In ${source?.name ?? 'your catalogue'}` : source?.description}
      actions={
        <>
          {feed?.isSeries && !search && (
            <Button variant="primary" icon={LibraryBig} busy={opening === 'all'} onClick={() => (feed.mangaId ? navigation.openManga(feed.mangaId) : void open(feed.url, null))}>
              {feed.mangaId ? 'Open series' : 'Open as one series'}
            </Button>
          )}
          {(feed?.searchable || search) && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                if (text.trim()) navigation.go({ page: 'opds', sourceId, url: null, search: text.trim() })
              }}
            >
              <SearchInput value={text} onChange={setText} placeholder="Search this catalogue" aria-label="Search this catalogue" className="w-64" />
              <button type="submit" hidden />
            </form>
          )}
        </>
      }
    >
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Loading />
      ) : entries.length === 0 ? (
        <EmptyState icon={FolderOpen} title={search ? 'Nothing found' : 'This part of the catalogue is empty'} ja="何もありません" />
      ) : (
        <div className="flex flex-col gap-9">
          {folders.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-2.5">
              {folders.map(({ entry }) => (
                <li key={entry.id + entry.feed}>
                  <button
                    type="button"
                    onClick={() => navigation.go({ page: 'opds', sourceId, url: entry.feed, search: null })}
                    className="flex h-full w-full items-center gap-4 rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-line-strong hover:bg-card"
                  >
                    {entry.cover ? (
                      <Cover src={entry.cover} title="" size="small" className="h-14 w-10 shrink-0 rounded-md" />
                    ) : (
                      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent/12 text-accent-text">
                        <Folder size={18} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{entry.title}</span>
                      {entry.summary && <span className="mt-0.5 block truncate text-xs text-faint">{entry.summary}</span>}
                    </span>
                    <ChevronRight size={17} className="shrink-0 text-faint" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {books.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(var(--k-cover),1fr))] gap-x-4.5 gap-y-6">
              {books.map(({ entry, feedUrl }) => (
                <li key={feedUrl + entry.id}>
                  <Book entry={entry} busy={opening === entry.id} onOpen={() => void open(feedUrl, entry.id)} />
                </li>
              ))}
            </ul>
          )}
          {others > 0 && (
            <p className="flex items-center gap-2.5 text-[0.8125rem] text-faint">
              <BookX size={16} className="shrink-0" />
              {plural(others, 'book')} here can’t be opened in Kuro, which reads comics and PDF files but not formats such as EPUB.
            </p>
          )}
          <div ref={end} />
          {isFetchingNextPage && <Loading className="py-6" />}
          <RestMissing onRetry={retry} />
        </div>
      )}
    </Page>
  )
}

function Book({ entry, busy, onOpen }: { entry: OpdsEntry; busy: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} disabled={busy} className="group w-full text-left">
      <span className="relative block aspect-2/3 overflow-hidden rounded-card shadow-cover ring-1 ring-ink/6 transition-transform duration-200 ease-swift group-hover:-translate-y-1">
        <Cover src={entry.cover} title={entry.title} className="size-full" />
        <span className="absolute inset-0 grid place-items-center bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 group-disabled:opacity-100">
          {busy ? <Drops size={26} /> : <BookOpen size={24} />}
        </span>
      </span>
      <span className="mt-2.5 line-clamp-2 block text-[0.8125rem] leading-snug font-medium">{entry.title}</span>
      <span className="mt-0.5 block truncate text-xs text-faint">{[entry.authors[0], entry.format, entry.pageCount && `${entry.pageCount} pages`].filter(Boolean).join(' · ')}</span>
    </button>
  )
}
