import { useInfiniteQuery, keepPreviousData } from '@tanstack/react-query'
import { Bookmark, BookOpen, Check, EyeOff, FileDown, History as HistoryIcon, PencilLine, SearchX, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { dayKey, formatRelative, parseDay, plural } from '@shared/format'
import type { HistoryEntry, PageBookmark } from '@shared/types'
import { Cover } from '@/components/Cover'
import { Page } from '@/components/Page'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm } from '@/lib/dialogs'
import { navigation, usePageState } from '@/lib/navigation'
import { isTouch } from '@/lib/platform'
import { useBookmarks, useMore } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { attempt, report } from '@/lib/toast'
import { useScroller } from '@/shell/scroller'
import { Button, IconButton } from '@/ui/Button'
import { Segmented } from '@/ui/Controls'
import { Loading } from '@/ui/Drops'
import { EmptyState, ErrorState, ProgressBar, RestMissing, Skeleton } from '@/ui/Feedback'
import { SearchInput, TextInput } from '@/ui/Field'
import { openMenu } from '@/ui/Menu'

const PAGE = 60

export default function History() {
  const [tab, setTab] = usePageState<'history' | 'bookmarks'>('tab', 'history')
  return (
    <Page
      title="History"
      ja="履歴"
      actions={
        <Segmented
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'history', label: 'Chapters', icon: HistoryIcon },
            { value: 'bookmarks', label: 'Bookmarks', icon: Bookmark }
          ]}
        />
      }
    >
      {tab === 'history' ? <Chapters /> : <Bookmarks />}
    </Page>
  )
}

function useHistory(text: string) {
  return useInfiniteQuery({
    queryKey: ['history', text],
    queryFn: ({ pageParam }) => call('history.list', { offset: pageParam, limit: PAGE, text }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return last.items.length > 0 && loaded < last.total ? loaded : undefined
    },
    placeholderData: keepPreviousData
  })
}

function dayTitle(key: string): string {
  const today = dayKey(Date.now())
  if (key === today) return 'Today'
  const date = parseDay(key)
  const days = Math.round((parseDay(today).getTime() - date.getTime()) / 86_400_000)
  if (days === 1) return 'Yesterday'
  if (days < 7) return new Intl.DateTimeFormat('en', { weekday: 'long' }).format(date)
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) }).format(date)
}

function Chapters() {
  const [text, setText] = usePageState('text', '')
  const [applied, setApplied] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setApplied(text.trim()), 220)
    return () => clearTimeout(timer)
  }, [text])
  const list = useHistory(applied)
  const { data, error, isPending, isFetchingNextPage, refetch } = list
  const { onEnd, retry } = useMore(list)
  const { privateMode, saveHistory } = useSection('privacy')
  const scroller = useScroller()
  const end = useRef<HTMLDivElement>(null)

  const days = useMemo(() => {
    const groups = new Map<string, HistoryEntry[]>()
    for (const entry of data?.pages.flatMap((page) => page.items) ?? []) {
      const key = dayKey(entry.readAt)
      groups.set(key, [...(groups.get(key) ?? []), entry])
    }
    return [...groups]
  }, [data])

  useEffect(() => {
    if (!end.current || !onEnd) return
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && onEnd(), { root: scroller, rootMargin: '600px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [scroller, onEnd, data])

  const clear = async () => {
    const answer = await confirm({
      title: 'Clear your reading history?',
      body: 'The list is emptied. Read marks, bookmarks and statistics stay.',
      confirmLabel: 'Clear history',
      danger: true
    })
    if (answer) await attempt(call('history.clear'))
  }

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  return (
    <>
      {(privateMode || !saveHistory) && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
          <EyeOff size={17} className="shrink-0 text-accent-text" />
          <span className="flex-1">{privateMode ? 'Private reading is on, so nothing new appears here.' : 'Saving history is switched off, so nothing new appears here.'}</span>
          <Button size="sm" onClick={() => void updateSettings({ privacy: privateMode ? { privateMode: false } : { saveHistory: true } })}>
            Turn {privateMode ? 'it off' : 'it on'}
          </Button>
        </div>
      )}
      {(days.length > 0 || applied !== '') && (
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <SearchInput value={text} onChange={setText} placeholder="Find a title or chapter" aria-label="Search history" className="mr-auto w-72 max-sm:w-full" />
          <Button variant="ghost" icon={FileDown} onClick={() => void report(call('export.history'))}>
            Export
          </Button>
          <Button variant="ghost" icon={Trash2} onClick={() => void clear()}>
            Clear
          </Button>
        </div>
      )}
      {isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 7 }, (_, index) => (
            <Skeleton key={index} className="h-19 rounded-xl" />
          ))}
        </div>
      ) : days.length === 0 ? (
        applied ? (
          <EmptyState icon={SearchX} title="No match in your history" ja="見つかりません" />
        ) : (
          <EmptyState icon={HistoryIcon} title="Nothing read yet" ja="履歴はまだありません" actions={<Button icon={BookOpen} onClick={() => navigation.go({ page: 'library' })}>Open your library</Button>}>
            Every chapter you open is listed here, so you can pick it up again.
          </EmptyState>
        )
      ) : (
        <div className="flex max-w-5xl flex-col gap-9">
          {days.map(([key, entries]) => (
            <section key={key}>
              <h2 className="mb-2 flex items-baseline gap-2.5 text-[0.9375rem] font-semibold">
                {dayTitle(key)}
                <span className="text-xs font-normal text-faint">{plural(entries.length, 'chapter')}</span>
              </h2>
              <ul className="-mx-3">
                {entries.map((entry) => (
                  <HistoryRow key={entry.chapterId} entry={entry} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div ref={end} />
      {isFetchingNextPage && <Loading className="py-8" />}
      <RestMissing onRetry={retry} />
    </>
  )
}

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

function HistoryRow({ entry }: { entry: HistoryEntry }) {
  const { finished, page, pageCount, available } = entry
  const open = () => (available ? navigation.read(entry.chapterId) : navigation.openManga(entry.mangaId))
  return (
    <li
      onContextMenu={(event) =>
        openMenu(event, () => [
          { label: finished ? 'Read again' : 'Continue', icon: BookOpen, disabled: !available, onSelect: open },
          { label: 'Open series', icon: HistoryIcon, onSelect: () => navigation.openManga(entry.mangaId) },
          { type: 'separator' },
          { label: 'Remove from history', icon: Trash2, danger: true, onSelect: () => void attempt(call('history.remove', { chapterIds: [entry.chapterId] })) }
        ], entry.mangaTitle)
      }
      className="group relative flex items-center gap-4 rounded-xl px-3 py-2 transition-colors hover:bg-ink/5 @max-[38rem]/shell:gap-2"
    >
      <button type="button" aria-label={`${finished ? 'Read again' : 'Continue'}: ${entry.mangaTitle}, ${entry.chapterLabel}`} onClick={open} className="absolute inset-0 rounded-xl -outline-offset-2" />
      <span className="pointer-events-none relative w-11 shrink-0 text-xs text-faint tabular-nums">{clock.format(entry.readAt)}</span>
      <button type="button" aria-label={`Open ${entry.mangaTitle}`} onClick={() => navigation.openManga(entry.mangaId)} className="relative shrink-0 rounded-md">
        <Cover src={entry.cover} title="" size="small" className="h-15 w-10 rounded-md" />
      </button>
      <div className="pointer-events-none relative min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{entry.mangaTitle}</p>
        <p className="mt-0.5 truncate text-[0.8125rem] text-muted">
          {[entry.chapterLabel, entry.chapterTitle !== entry.chapterLabel && entry.chapterTitle].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="pointer-events-none relative w-40 shrink-0 @max-[38rem]/shell:w-19">
        {finished ? (
          <span className="flex items-center justify-end gap-1.5 text-xs text-faint">
            <Check size={14} className="text-success" /> Finished
          </span>
        ) : (
          <>
            {/* On the website of a publisher, only the website knows the page. */}
            <p className="mb-1.5 text-right text-xs text-muted tabular-nums">{pageCount ? `Page ${page + 1} of ${pageCount}` : 'Started'}</p>
            {pageCount && <ProgressBar value={(page + 1) / pageCount} label="Progress in this chapter" />}
          </>
        )}
      </div>
      <IconButton
        icon={X}
        label="Remove from history"
        size="sm"
        onClick={() => void attempt(call('history.remove', { chapterIds: [entry.chapterId] }))}
        className="relative opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:hidden"
      />
    </li>
  )
}

function Bookmarks() {
  const { data: bookmarks, error, refetch } = useBookmarks(null)
  const groups = useMemo(() => {
    const byManga = new Map<string, PageBookmark[]>()
    for (const bookmark of bookmarks ?? []) byManga.set(bookmark.mangaId, [...(byManga.get(bookmark.mangaId) ?? []), bookmark])
    return [...byManga.values()]
  }, [bookmarks])

  if (error && !bookmarks) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!bookmarks) return <Loading />
  if (groups.length === 0) {
    return (
      <EmptyState icon={Bookmark} title="No bookmarked pages" ja="しおりはまだありません">
        While reading, {isTouch() ? 'use the bookmark button' : 'press B or the bookmark button'} to mark a page you want to find again.
      </EmptyState>
    )
  }
  return (
    <div className="flex max-w-5xl flex-col gap-8">
      {groups.map((group) => (
        <section key={group[0]!.mangaId} className="flex gap-5">
          <button type="button" aria-label={`Open ${group[0]!.mangaTitle}`} onClick={() => navigation.openManga(group[0]!.mangaId)} className="shrink-0 self-start rounded-lg">
            <Cover src={group[0]!.cover} title={group[0]!.mangaTitle} className="aspect-2/3 w-18 rounded-lg" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="mb-1.5 truncate text-[0.9375rem] font-semibold">{group[0]!.mangaTitle}</h2>
            <ul className="-mx-3">
              {group.map((bookmark) => (
                <BookmarkRow key={bookmark.id} bookmark={bookmark} />
              ))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  )
}

function BookmarkRow({ bookmark }: { bookmark: PageBookmark }) {
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(bookmark.note)
  const save = () => {
    setEditing(false)
    if (note.trim() !== bookmark.note) void attempt(call('bookmarks.setNote', { id: bookmark.id, note: note.trim() }))
  }
  return (
    <li className="group relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-1.5 transition-colors hover:bg-ink/5">
      {!editing && (
        <button
          type="button"
          aria-label={`Open ${bookmark.chapterLabel}, page ${bookmark.page + 1}`}
          onClick={() => navigation.go({ page: 'reader', chapterId: bookmark.chapterId, at: bookmark.page })}
          className="absolute inset-0 rounded-xl -outline-offset-2"
        />
      )}
      <Bookmark size={15} className="pointer-events-none relative shrink-0 fill-accent-soft text-accent-soft" />
      <span className="pointer-events-none relative shrink-0 text-sm tabular-nums">
        {bookmark.chapterLabel}, page {bookmark.page + 1}
      </span>
      {editing ? (
        <TextInput
          autoFocus
          aria-label="Note"
          value={note}
          maxLength={500}
          placeholder="What made you mark this?"
          onChange={(event) => setNote(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save()
            if (event.key === 'Escape') {
              setNote(bookmark.note)
              setEditing(false)
            }
          }}
          className="relative h-8"
        />
      ) : (
        <span className={cn('pointer-events-none relative min-w-0 flex-1 truncate text-[0.8125rem]', bookmark.note ? 'text-muted' : 'text-faint')}>
          {bookmark.note || formatRelative(bookmark.createdAt)}
        </span>
      )}
      <span className="relative flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100">
        <IconButton icon={PencilLine} label="Write a note" size="sm" onClick={() => setEditing(true)} />
        <IconButton icon={Trash2} label="Remove bookmark" size="sm" onClick={() => void attempt(call('bookmarks.remove', { ids: [bookmark.id] }))} />
      </span>
    </li>
  )
}
