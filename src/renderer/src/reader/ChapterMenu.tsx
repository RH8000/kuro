import { useVirtualizer } from '@tanstack/react-virtual'
import { Bookmark, Check, CircleSlash, ExternalLink, FileDown, Lock } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { canOpen, chapterName, groupChapters, isClosed, isGone, isOfficial, pickVersion, searchChapters } from '@shared/chapters'
import { formatRelative, plural } from '@shared/format'
import type { Chapter, ReaderPayload } from '@shared/types'
import { openWebsite, sayUnavailable } from '@/lib/actions'
import { cn } from '@/lib/cn'
import { SearchInput } from '@/ui/Field'

interface ChapterMenuProps {
  payload: ReaderPayload
  /** Page being read, to come out at the same place in another translation. */
  page: number
  onOpen: (chapterId: string, at?: number) => void
}

interface Row {
  key: string
  chapter: Chapter
  current: boolean
  read: boolean
  /** Another translation of the chapter being read. */
  version: boolean
}

const HEIGHT = 46

export function ChapterMenu({ payload, page, onOpen }: ChapterMenuProps) {
  const { chapter: open, chapters, manga } = payload
  const [text, setText] = useState('')
  const list = useRef<HTMLDivElement>(null)

  const groups = useMemo(() => groupChapters(chapters, manga.volumeOrder), [chapters, manga.volumeOrder])
  const closed = useMemo(() => groups.filter(isClosed).length, [groups])
  const rows = useMemo(() => {
    const isCurrent = ({ id }: Chapter) => id === open.id
    // A thousand chapters that can't be read would lie between the ones that can. Looking for one still finds it.
    const shown = text.trim() ? searchChapters(groups, text) : groups.filter((group) => !isClosed(group) || group.versions.some(isCurrent))
    return shown.flatMap(({ key, versions }): Row[] => {
      const current = versions.some(isCurrent)
      const read = versions.some((chapter) => chapter.read)
      const main = current ? open : (pickVersion(versions, open.groups) ?? versions[0]!)
      const others = current ? versions.filter((chapter) => chapter.id !== open.id && canOpen(chapter)) : []
      return [{ key, chapter: main, current, read, version: false }, ...others.map((chapter) => ({ key: chapter.id, chapter, current: false, read, version: true }))]
    })
  }, [groups, text, open])

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => HEIGHT,
    getItemKey: (index) => rows[index]!.key,
    overscan: 6
  })

  const here = useRef(rows.findIndex((row) => row.current))
  useLayoutEffect(() => {
    if (here.current >= 0) virtual.scrollToIndex(here.current, { align: 'center' })
  }, [virtual])

  const choose = ({ chapter, version }: Row) => {
    if (isGone({ versions: [chapter] })) sayUnavailable(chapter)
    else if (chapter.access === 'browser') void openWebsite(chapter.externalUrl)
    else onOpen(chapter.id, version && !isOfficial(chapter) ? page : undefined)
  }

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line p-3">
        <SearchInput
          autoFocus
          value={text}
          onChange={setText}
          placeholder="Find a chapter"
          aria-label="Find a chapter"
          className="flex-1"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && text.trim() && rows[0]) choose(rows[0])
          }}
        />
        <span title={closed ? `${plural(closed, 'more chapter')} can’t be read at the moment` : undefined} className="pr-1 text-xs text-faint tabular-nums">
          {closed ? `${(groups.length - closed).toLocaleString('en')} readable` : plural(groups.length, 'chapter')}
        </span>
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {rows.length === 0 && <p className="py-10 text-center text-sm text-muted">No chapter matches that.</p>}
        <div role="list" className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((item) => {
            const row = rows[item.index]!
            return (
              <div key={item.key} role="listitem" className="absolute inset-x-0 top-0" style={{ height: item.size, transform: `translateY(${item.start}px)` }}>
                <ChapterRow row={row} onChoose={() => choose(row)} />
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

function ChapterRow({ row: { chapter, current, read, version }, onChoose }: { row: Row; onChoose: () => void }) {
  const away = !canOpen(chapter)
  const named = chapter.number !== null || chapter.volume !== null
  const details = [chapter.groups.join(' & '), chapter.uploadedAt && !chapter.isLocal && formatRelative(chapter.uploadedAt), chapter.pageCount && plural(chapter.pageCount, 'page')]
    .filter(Boolean)
    .join(' · ')
  return (
    <button
      type="button"
      aria-current={current || undefined}
      onClick={onChoose}
      className={cn('flex size-full items-center gap-3 rounded-lg px-2.5 text-left transition-colors hover:bg-ink/7', current && 'bg-accent/14 hover:bg-accent/18', version && 'pl-9')}
    >
      {!version && <span className={cn('h-3 w-[5px] shrink-0 -skew-y-12 rounded-full', current ? 'bg-accent-soft' : read || away ? 'bg-ink/12' : 'bg-accent')} />}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-[0.8125rem]', (read || away) && !current ? 'text-muted' : 'text-ink')}>
          {version ? (
            chapter.groups.join(' & ') || 'Another version'
          ) : (
            <>
              <span className="font-medium tabular-nums">{chapterName(chapter)}</span>
              {named && chapter.title && <span className="text-muted"> · {chapter.title}</span>}
            </>
          )}
        </span>
        <span className="block truncate text-xs text-faint">{version ? (isOfficial(chapter) ? 'Read it on this website instead' : 'Read this version instead') : details || (current ? 'Reading now' : ' ')}</span>
      </span>
      {(chapter.bookmarked || chapter.pageBookmarks > 0) && <Bookmark size={14} className="shrink-0 fill-accent-soft text-accent-soft" />}
      {chapter.download === 'completed' && <FileDown size={15} className="shrink-0 text-success" />}
      {isGone({ versions: [chapter] }) ? (
        <CircleSlash size={14} aria-label="Can’t be read at the moment" className="shrink-0 text-faint" />
      ) : chapter.access === 'closed' ? (
        <Lock size={14} aria-label="Not free at the moment" className="shrink-0 text-faint" />
      ) : chapter.access === 'browser' ? (
        <ExternalLink size={14} aria-label="On another website" className="shrink-0 text-faint" />
      ) : (
        read && !version && <Check size={15} className="shrink-0 text-faint" />
      )}
    </button>
  )
}
