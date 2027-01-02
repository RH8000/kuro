import type { UseQueryResult } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  Bookmark,
  BookmarkMinus,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleSlash,
  CloudDownload,
  Download,
  EllipsisVertical,
  ExternalLink,
  FileDown,
  Globe,
  Languages,
  ListChecks,
  Lock,
  Trash2,
  Undo2
} from 'lucide-react'
import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { canOpen, chapterName, groupChapters, isClosed, isGone, isOfficial, isReadable, pickVersion, searchChapters, tidyNumber, type ChapterGroup } from '@shared/chapters'
import { formatRelative, languageName, plural } from '@shared/format'
import { publisherOf } from '@shared/publishers'
import type { Chapter, MangaDetails } from '@shared/types'
import type { TitleOffers } from '@shared/web-api'
import { SelectionBar } from '@/components/SelectionBar'
import { download, openChapter, openWebsite, sayUnavailable } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { usePageState } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { patchChapters, useOffers } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { useListBox, useScroller } from '@/shell/scroller'
import { Button, IconButton } from '@/ui/Button'
import { Checkbox, Segmented } from '@/ui/Controls'
import { Ja } from '@/ui/Dialog'
import { ErrorState, Skeleton } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'
import { openMenu, type MenuItem } from '@/ui/Menu'
import { Popover } from '@/ui/Popover'
import { Tooltip } from '@/ui/Tooltip'

type Filter = 'free' | 'all' | 'unread' | 'downloaded' | 'bookmarked'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'free', label: 'Readable' },
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  ...(isWeb ? [] : [{ value: 'downloaded', label: 'Saved' } as const]),
  { value: 'bookmarked', label: 'Bookmarked' }
]

const ROW_HEIGHT = 58
const VERSION_HEIGHT = 46

type RowModel = { kind: 'chapter'; key: string; group: ChapterGroup; chapter: Chapter } | { kind: 'version'; key: string; chapter: Chapter; last: boolean }

const isStarted = (chapter: Chapter): boolean => !chapter.read && (chapter.page > 0 || chapter.offset > 0)

/** The upload that stands for a chapter: one already started or read, otherwise the best to open. */
function representative({ versions }: ChapterGroup, languages: string[]): Chapter {
  const touched = (among: Chapter[]) => among.find(isStarted) ?? among.find((chapter) => chapter.read)
  const known = touched(versions.filter(canOpen))
  if (known) return known
  for (const language of languages) {
    const choice = pickVersion(versions.filter((chapter) => chapter.language === language))
    if (choice) return choice
  }
  return pickVersion(versions) ?? touched(versions) ?? versions.find((chapter) => chapter.access === 'browser') ?? versions[0]!
}

const groupMatches = (group: ChapterGroup, filter: Filter): boolean => {
  switch (filter) {
    case 'free':
      return !isClosed(group)
    case 'all':
      return true
    case 'unread':
      return !group.versions.some((chapter) => chapter.read) && !isClosed(group)
    case 'downloaded':
      return group.versions.some((chapter) => chapter.download === 'completed')
    case 'bookmarked':
      return group.versions.some((chapter) => chapter.bookmarked || chapter.pageBookmarks > 0)
  }
}

export function ChapterList({ manga, query }: { manga: MangaDetails; query: UseQueryResult<Chapter[]> }) {
  const [descending, setDescending] = usePageState('chapters.descending', true)
  const [chosen, setFilter] = usePageState<Filter | null>('chapters.filter', null)
  const [text, setText] = usePageState('chapters.text', '')
  const [expanded, setExpanded] = usePageState<string[]>('chapters.expanded', [])
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  const anchor = useRef<string | null>(null)
  const { data: chapters } = query
  const { data: offers } = useOffers(manga.id, query.isFetched)

  const groups = useMemo(() => groupChapters(chapters ?? [], manga.volumeOrder), [chapters, manga.volumeOrder])
  const closed = useMemo(() => groups.filter(isClosed).length, [groups])
  const gone = useMemo(() => groups.filter(isGone).length, [groups])
  // Hundreds of chapters that can't be read would bury the ones that can.
  const usual: Filter = closed > 0 ? 'free' : 'all'
  const filter = chosen === null || (chosen === 'free' && closed === 0) ? usual : chosen
  const { selectedLanguages } = manga
  const rows = useMemo(() => {
    const shown = groups.filter((group) => groupMatches(group, filter))
    if (descending) shown.reverse()
    const open = new Set(expanded)
    return searchChapters(shown, text).flatMap((group): RowModel[] => {
      const row: RowModel = { kind: 'chapter', key: group.key, group, chapter: representative(group, selectedLanguages) }
      if (!open.has(group.key)) return [row]
      return [row, ...group.versions.map((chapter, index): RowModel => ({ kind: 'version', key: chapter.id, chapter, last: index === group.versions.length - 1 }))]
    })
  }, [groups, filter, text, descending, expanded, selectedLanguages])

  const toggle = (event: MouseEvent, chapter: Chapter) => {
    const visible = rows.filter((row) => row.kind === 'chapter').map((row) => row.chapter.id)
    setSelected((current) => {
      const next = new Set(current ?? [])
      const from = event.shiftKey && anchor.current ? visible.indexOf(anchor.current) : -1
      if (from >= 0) {
        const to = visible.indexOf(chapter.id)
        for (const id of visible.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id)
      } else if (next.has(chapter.id)) next.delete(chapter.id)
      else next.add(chapter.id)
      return next
    })
    anchor.current = chapter.id
  }

  return (
    <section>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto flex items-baseline gap-2.5 text-lg font-semibold tracking-tight">
          Chapters
          <Ja>話数</Ja>
          {groups.length > 0 && <span className="text-sm font-normal text-faint tabular-nums">{(filter === 'all' ? groups.length : groups.length - closed).toLocaleString('en')}</span>}
        </h2>
        <SearchInput value={text} onChange={setText} placeholder="Find a chapter" aria-label="Find a chapter" className="max-w-44 grow basis-36 max-sm:order-last max-sm:max-w-none max-sm:basis-full" />
        <Segmented label="Show" value={filter} onChange={setFilter} options={closed > 0 ? FILTERS : FILTERS.slice(1)} className="max-sm:order-1" />
        {!manga.isLocal && <LanguagePicker manga={manga} />}
        <IconButton
          icon={descending ? ArrowDownWideNarrow : ArrowDownNarrowWide}
          label={descending ? 'Newest first' : 'Oldest first'}
          onClick={() => setDescending(!descending)}
        />
        <IconButton icon={ListChecks} label="Select chapters" active={selected !== null} onClick={() => setSelected(selected ? null : new Set())} />
      </header>
      {filter === 'free' && !text && <Unreadable count={closed} free={gone === 0} all={closed === groups.length} onShow={() => setFilter('all')} />}

      {query.isError && !chapters ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} className="py-12" />
      ) : !chapters ? (
        <div className="flex flex-col gap-1.5">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-13 rounded-xl" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        (filter !== 'free' || text) && <NoChapters manga={manga} filtered={groups.length > 0} />
      ) : (
        <Rows
          rows={rows}
          manga={manga}
          // Only worth a word where there is more than one it could be.
          offers={offers && offers.sources.length > 1 ? offers : undefined}
          showLanguage={selectedLanguages.length > 1}
          selected={selected}
          onToggleSelect={toggle}
          expanded={expanded}
          onToggleExpand={(key) => setExpanded((open) => (open.includes(key) ? open.filter((entry) => entry !== key) : [...open, key]))}
          onStartSelection={(chapter) => {
            anchor.current = chapter.id
            setSelected(new Set([chapter.id]))
          }}
        />
      )}

      {selected && (
        <ChapterActions
          manga={manga}
          chapters={(chapters ?? []).filter((chapter) => selected.has(chapter.id))}
          onSelectAll={() => setSelected(new Set(rows.filter((row) => row.kind === 'chapter').map((row) => row.chapter.id)))}
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  )
}

/**
 * Says that there is more than the list shows: chapters that their publisher doesn't give away, in which
 * case they are only not `free`, or ones whose pages no source has.
 */
function Unreadable({ count, free, all, onShow }: { count: number; free: boolean; all: boolean; onShow: () => void }) {
  const one = count === 1
  const who = !all ? plural(count, 'more chapter') : one ? 'The only chapter' : `None of the ${count.toLocaleString('en')} listed chapters`
  const nobody = all && !one
  const how = free ? (nobody ? 'is free' : one ? 'isn’t free' : 'aren’t free') : nobody ? 'can be read' : 'can’t be read'
  const Icon = free ? Lock : CircleSlash
  return (
    <p className="mb-3 flex items-center gap-2 text-[0.8125rem] text-muted">
      <Icon size={14} className="shrink-0 text-faint" />
      {who} {how} at the moment.
      <button type="button" onClick={onShow} className="font-medium text-accent-text hover:underline">
        Show {one ? 'it' : 'them'}
      </button>
    </p>
  )
}

function NoChapters({ manga, filtered }: { manga: MangaDetails; filtered: boolean }) {
  const languages = manga.selectedLanguages.map(languageName).join(' or ')
  const hasOthers = manga.availableLanguages.some((language) => !manga.selectedLanguages.includes(language))
  return (
    <p className="rounded-xl border border-line bg-surface px-6 py-10 text-center text-sm text-muted">
      {filtered
        ? 'No chapter matches that.'
        : manga.isLocal
          ? 'The files for this series can’t be found. If you moved them, scan your folders again from Sources.'
          : `There are no chapters in ${languages || 'the languages you chose'} yet.${hasOthers ? ' Other languages may have some.' : ''}`}
    </p>
  )
}

interface RowsProps {
  rows: RowModel[]
  manga: MangaDetails
  offers: TitleOffers | undefined
  showLanguage: boolean
  selected: ReadonlySet<string> | null
  onToggleSelect: (event: MouseEvent, chapter: Chapter) => void
  expanded: string[]
  onToggleExpand: (key: string) => void
  onStartSelection: (chapter: Chapter) => void
}

/** Only the rows on screen exist, so a series with a thousand chapters scrolls like one with ten. */
function Rows({ rows, manga, offers, showLanguage, selected, onToggleSelect, expanded, onToggleExpand, onStartSelection }: RowsProps) {
  const scroller = useScroller()
  const list = useRef<HTMLDivElement>(null)
  const { margin } = useListBox(list)

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: (index) => (rows[index]!.kind === 'chapter' ? ROW_HEIGHT : VERSION_HEIGHT),
    getItemKey: (index) => rows[index]!.key,
    overscan: 8,
    scrollMargin: margin
  })

  return (
    <div ref={list} role="list" className="relative -mx-3" style={{ height: virtual.getTotalSize() }}>
      {virtual.getVirtualItems().map((item) => {
        const row = rows[item.index]!
        return (
          <div key={item.key} role="listitem" className="absolute inset-x-0 top-0" style={{ height: item.size, transform: `translateY(${item.start - margin}px)` }}>
            <ChapterRow
              row={row}
              manga={manga}
              offers={offers}
              showLanguage={showLanguage || row.kind === 'version'}
              selection={selected && row.kind === 'chapter' ? selected.has(row.chapter.id) : null}
              onToggleSelect={onToggleSelect}
              expanded={expanded.includes(row.key)}
              onToggleExpand={() => onToggleExpand(row.key)}
              onStartSelection={onStartSelection}
            />
          </div>
        )
      })}
    </div>
  )
}

interface ChapterRowProps {
  row: RowModel
  manga: MangaDetails
  /** Given where chapters come from several sources. */
  offers: TitleOffers | undefined
  showLanguage: boolean
  selection: boolean | null
  onToggleSelect: (event: MouseEvent, chapter: Chapter) => void
  expanded: boolean
  onToggleExpand: () => void
  onStartSelection: (chapter: Chapter) => void
}

function ChapterRow({ row, manga, offers, showLanguage, selection, onToggleSelect, expanded, onToggleExpand, onStartSelection }: ChapterRowProps) {
  const { chapter } = row
  const isVersion = row.kind === 'version'
  const read = isVersion ? chapter.read : row.group.versions.some((version) => version.read)
  const { access } = chapter
  const site = publisherOf(chapter.externalUrl)?.name
  const started = !read && isStarted(chapter)
  const gone = isGone({ versions: [chapter] })
  const selecting = selection !== null
  const versions = isVersion ? 1 : row.group.versions.length
  const saved = isVersion ? chapter : (row.group.versions.find((version) => version.download) ?? chapter)
  const title = chapter.title && (chapter.number !== null || chapter.volume !== null) ? chapter.title : null
  const dated = chapter.uploadedAt !== null && !manga.isLocal
  const details = [
    // Only where readers translate is there something to say about who didn't.
    chapter.groups.join(' & ') || (manga.sourceId === 'mangadex' ? 'No group' : isVersion && (chapter.title ?? chapterName(chapter))),
    offers?.chapters[chapter.id]?.map((place) => offers.sources[place]?.name).join(', '),
    showLanguage && !manga.isLocal && languageName(chapter.language),
    dated && formatRelative(chapter.uploadedAt!),
    !dated && chapter.pageCount && plural(chapter.pageCount, 'page'),
    // On its publisher's website, only the website knows the page.
    started && (isOfficial(chapter) ? 'Started' : `Page ${chapter.page + 1}${chapter.pageCount ? ` of ${chapter.pageCount}` : ''}`)
  ].filter(Boolean)

  const open = (event: MouseEvent) => {
    if (selecting) onToggleSelect(event, chapter)
    else if (gone) sayUnavailable(chapter)
    else if (access === 'browser') void openWebsite(chapter.externalUrl)
    else openChapter(chapter)
  }
  const name = chapterName(chapter)

  return (
    <div
      onContextMenu={(event) => openMenu(event, () => chapterMenu(manga, chapter, isVersion ? undefined : onStartSelection))}
      className={cn('group relative flex h-full items-center gap-3.5 rounded-xl px-3 transition-colors hover:bg-ink/5', isVersion && 'ml-9 max-sm:ml-5', selection && 'bg-accent/12 hover:bg-accent/16')}
    >
      <button type="button" onClick={open} aria-label={gone ? `${name}, can’t be read at the moment` : access === 'browser' ? `Open on the publisher’s website: ${name}` : access === 'closed' ? `${name}, not free at the moment` : `Read ${name}`} className="absolute inset-0 rounded-xl -outline-offset-2" />
      {selecting ? (
        <span className="pointer-events-none relative">
          <Checkbox checked={selection} onChange={() => undefined} label={`Select ${chapterName(chapter)}`} />
        </span>
      ) : (
        <span aria-label={read ? 'Read' : 'Unread'} className="pointer-events-none relative grid w-4.5 shrink-0 place-items-center">
          {read ? (
            <Check size={15} className="text-faint" />
          ) : (
            <span className={cn('h-3 w-[5px] -skew-y-12 rounded-full', started ? 'bg-accent/45' : 'bg-accent', !canOpen(chapter) && 'bg-ink/20')} />
          )}
        </span>
      )}

      <div className="pointer-events-none relative min-w-0 flex-1">
        <p className={cn('flex items-baseline gap-2 truncate', isVersion ? 'text-[0.8125rem]' : 'text-sm', read || gone || access === 'closed' ? 'text-muted' : 'text-ink')}>
          {!isVersion && (
            <>
              <span className="shrink-0 font-medium tabular-nums">{chapterName(chapter)}</span>
              {title && <span className="truncate text-muted">{title}</span>}
              {chapter.volume !== null && chapter.number !== null && <span className="shrink-0 text-xs text-faint">Vol. {tidyNumber(chapter.volume)}</span>}
            </>
          )}
          {isVersion && <span className="truncate">{details[0]}</span>}
        </p>
        <p className="mt-px truncate text-xs text-faint">{(isVersion ? details.slice(1) : details).join(' · ')}</p>
      </div>

      <div className="relative flex shrink-0 items-center gap-0.5">
        {(chapter.bookmarked || chapter.pageBookmarks > 0) && (
          <Tooltip label={chapter.pageBookmarks ? plural(chapter.pageBookmarks, 'bookmarked page') : 'Bookmarked'}>
            <Bookmark size={15} className="mr-1.5 fill-accent-soft text-accent-soft" />
          </Tooltip>
        )}
        {isReadable(saved) ? (
          !selecting && <DownloadState chapter={saved} canDownload={manga.canDownload} />
        ) : access === 'site' ? (
          <Tooltip label={`Opens on ${site}, ${isWeb ? 'in a tab of its own' : 'inside Kuro'}`}>
            {isWeb ? <ExternalLink size={15} className="mr-2 text-faint" /> : <Globe size={15} className="mr-2 text-faint" />}
          </Tooltip>
        ) : gone ? (
          <Tooltip label="Listed, but its pages aren’t available">
            <CircleSlash size={15} className="mr-2 text-faint" />
          </Tooltip>
        ) : access === 'closed' ? (
          <Tooltip label={`Not free on ${site} at the moment`}>
            <Lock size={15} className="mr-2 text-faint" />
          </Tooltip>
        ) : (
          <Tooltip label="Published on another website">
            <ExternalLink size={15} className="mr-2 text-faint" />
          </Tooltip>
        )}
        {versions > 1 && !selecting && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={onToggleExpand}
            className="ml-1 flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-faint transition-colors hover:bg-ink/8 hover:text-ink"
          >
            {versions} versions
            <ChevronDown size={14} className={cn('transition-transform', expanded && 'rotate-180')} />
          </button>
        )}
        {!selecting && (
          <IconButton
            icon={read ? Undo2 : Check}
            label={read ? 'Mark as unread' : 'Mark as read'}
            size="sm"
            onClick={() => void setRead(manga.id, isVersion ? [chapter] : row.group.versions, !read)}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:hidden"
          />
        )}
        {/* Without a pointer that could rest on a row, everything is behind one button. */}
        {!selecting && (
          <IconButton
            icon={EllipsisVertical}
            label="More options"
            size="sm"
            onClick={(event) => openMenu(event, () => chapterMenu(manga, chapter, isVersion ? undefined : onStartSelection))}
            className="hidden touch:inline-flex"
          />
        )}
      </div>
    </div>
  )
}

function DownloadState({ chapter, canDownload }: { chapter: Chapter; canDownload: boolean }) {
  switch (chapter.download) {
    case 'completed':
      return (
        <Tooltip label="Saved on this computer">
          <FileDown size={16} className="mx-2 text-success" />
        </Tooltip>
      )
    case 'queued':
    case 'downloading':
    case 'paused':
      return (
        <Tooltip label={{ queued: 'Waiting to download', downloading: 'Downloading', paused: 'Download paused' }[chapter.download]}>
          <CloudDownload size={16} className={cn('mx-2 text-accent-text', chapter.download === 'downloading' && 'animate-pulse')} />
        </Tooltip>
      )
    case 'failed':
      return <IconButton icon={CircleAlert} label="Download failed. Try again" size="sm" className="text-danger" onClick={() => void attempt(call('downloads.retry', { chapterIds: [chapter.id] }))} />
    default:
      return canDownload ? (
        <IconButton icon={Download} label="Download" size="sm" onClick={() => void download([chapter.id])} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
      ) : null
  }
}

async function setRead(mangaId: string, chapters: Chapter[], read: boolean): Promise<void> {
  // Marking as read touches one upload; marking as unread has to clear all of them.
  const ids = read ? [(pickVersion(chapters) ?? chapters[0]!).id] : chapters.filter((chapter) => chapter.read || isStarted(chapter)).map((chapter) => chapter.id)
  patchChapters(mangaId, new Set(ids), { read, page: 0, offset: 0 })
  await attempt(call('chapters.setRead', { ids, read }))
}

function chapterMenu(manga: MangaDetails, chapter: Chapter, onStartSelection?: (chapter: Chapter) => void): MenuItem[] {
  const read = { label: 'Read', icon: BookOpen, onSelect: () => openChapter(chapter) }
  const inBrowser = { label: 'Open in your browser', icon: ExternalLink, onSelect: () => void openWebsite(chapter.externalUrl) }
  const opening: MenuItem[] = isReadable(chapter)
    ? [read]
    : {
        pages: [read],
        // On the website, both would do the same.
        site: isWeb ? [read] : [read, inBrowser],
        closed: isWeb ? [{ ...inBrowser, label: 'Open the website' }] : [{ ...read, label: 'Open the website', icon: Globe }, inBrowser],
        browser: [{ ...inBrowser, label: 'Open on the publisher’s website' }],
        gone: [{ ...read, icon: CircleSlash, label: 'Can’t be read at the moment', disabled: true }]
      }[chapter.access]
  return [
    ...opening,
    { type: 'separator' },
    { label: chapter.read ? 'Mark as unread' : 'Mark as read', icon: chapter.read ? Undo2 : Check, onSelect: () => void setRead(manga.id, [chapter], !chapter.read) },
    { label: 'Mark everything up to here as read', icon: CheckCheck, onSelect: () => void attempt(call('chapters.setReadUpTo', { mangaId: manga.id, chapterId: chapter.id })) },
    {
      label: chapter.bookmarked ? 'Remove bookmark' : 'Bookmark chapter',
      icon: chapter.bookmarked ? BookmarkMinus : Bookmark,
      onSelect: () => {
        patchChapters(manga.id, new Set([chapter.id]), { bookmarked: !chapter.bookmarked })
        void attempt(call('chapters.setBookmarked', { ids: [chapter.id], bookmarked: !chapter.bookmarked }))
      }
    },
    ...(!isReadable(chapter) || !manga.canDownload
      ? []
      : [
          chapter.download === null || chapter.download === 'failed'
            ? { label: 'Download', icon: Download, onSelect: () => void download([chapter.id]) }
            : { label: 'Delete download', icon: Trash2, onSelect: () => void attempt(call('downloads.delete', { chapterIds: [chapter.id] })) }
        ]),
    ...(onStartSelection
      ? [{ type: 'separator' } as const, { label: 'Select', icon: ListChecks, onSelect: () => onStartSelection(chapter) }]
      : [])
  ]
}

function LanguagePicker({ manga }: { manga: MangaDetails }) {
  const { selectedLanguages: chosen, availableLanguages: available } = manga
  const sorted = [...new Set([...chosen, ...available])].sort((a, b) => languageName(a).localeCompare(languageName(b)))
  const set = (languages: string[]) => {
    if (languages.length) void attempt(call('manga.setLanguages', { id: manga.id, languages }))
  }
  return (
    <Popover
      title="Translations to list"
      className="w-64 p-2 max-sm:px-3 max-sm:pb-4"
      trigger={
        <Button variant="ghost" icon={Languages} className="max-sm:order-1">
          {chosen.length === 1 ? languageName(chosen[0]!) : plural(chosen.length, 'language')}
        </Button>
      }
    >
      <p className="px-2 pt-1 pb-2 text-xs text-faint max-sm:hidden">Translations to list</p>
      <div className="flex max-h-72 min-h-0 flex-col overflow-y-auto max-sm:max-h-none">
        {sorted.map((language) => (
          <Checkbox
            key={language}
            label={languageName(language)}
            checked={chosen.includes(language)}
            onChange={(checked) => set(checked ? [...chosen, language] : chosen.filter((entry) => entry !== language))}
            className="rounded-lg px-2 py-1.5 hover:bg-ink/6 max-sm:py-2.5"
          >
            <span className="flex-1">{languageName(language)}</span>
          </Checkbox>
        ))}
      </div>
    </Popover>
  )
}

function ChapterActions({ manga, chapters, onSelectAll, onClose }: { manga: MangaDetails; chapters: Chapter[]; onSelectAll: () => void; onClose: () => void }) {
  const ids = chapters.map((chapter) => chapter.id)
  const saved = chapters.filter((chapter) => chapter.download !== null).map((chapter) => chapter.id)
  const none = ids.length === 0
  const run = (work: Promise<unknown>) => {
    void attempt(work)
    onClose()
  }
  return (
    <SelectionBar count={ids.length} onSelectAll={onSelectAll} onClose={onClose}>
      <Button variant="ghost" size="sm" icon={Check} disabled={none} onClick={() => run(call('chapters.setRead', { ids, read: true }))}>
        Read
      </Button>
      <Button variant="ghost" size="sm" icon={Undo2} disabled={none} onClick={() => run(call('chapters.setRead', { ids, read: false }))}>
        Unread
      </Button>
      <Button variant="ghost" size="sm" icon={Bookmark} disabled={none} onClick={() => run(call('chapters.setBookmarked', { ids, bookmarked: true }))}>
        Bookmark
      </Button>
      {manga.canDownload && (
        <Button
          variant="ghost"
          size="sm"
          icon={Download}
          disabled={none}
          onClick={() => {
            void download(chapters.filter(isReadable).map((chapter) => chapter.id))
            onClose()
          }}
        >
          Download
        </Button>
      )}
      {saved.length > 0 && (
        <Button variant="danger" size="sm" icon={Trash2} onClick={() => run(call('downloads.delete', { chapterIds: saved }))}>
          Delete downloads
        </Button>
      )}
    </SelectionBar>
  )
}
