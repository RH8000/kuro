import {
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  CircleDashed,
  CircleSlash,
  CloudOff,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Heart,
  ImageOff,
  ImageUp,
  PencilLine,
  Play,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Undo2
} from 'lucide-react'
import { useState } from 'react'
import { canOpen, groupChapters, isReadable, pickVersion } from '@shared/chapters'
import { languageName, plural } from '@shared/format'
import { sizedCover } from '@shared/ids'
import { hasStarted, PUBLICATION_LABELS, STATUS_LABELS } from '@shared/library-query'
import type { Chapter, MangaDetails } from '@shared/types'
import { Cover } from '@/components/Cover'
import { statusItems } from '@/components/mangaMenu'
import { addToLibrary, copyText, download, openWebsite, rateManga, removeFromLibrary, setStatus, startReading, toggleFavourite } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm, openDialog } from '@/lib/dialogs'
import { DEMOGRAPHIC_LABELS } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { isTouch, isWeb } from '@/lib/platform'
import { queryClient, useSourceNames } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { ProgressBar } from '@/ui/Feedback'
import { openMenu, type MenuItem } from '@/ui/Menu'
import { Rating } from '@/ui/Rating'

export function Header({ manga, chapters }: { manga: MangaDetails; chapters: Chapter[] | undefined }) {
  const nameOf = useSourceNames()
  const [refreshing, setRefreshing] = useState(false)
  const started = hasStarted(manga)
  const finished = manga.totalCount > 0 && manga.unreadCount === 0
  const nothingToRead = manga.availability === 'metadata' || (chapters !== undefined && !chapters.some(canOpen))
  const romanised = manga.altTitles.find((entry) => entry.lang.endsWith('-ro'))?.title
  const facts = [
    manga.status === 'unknown' ? null : PUBLICATION_LABELS[manga.status],
    manga.year,
    manga.demographic && DEMOGRAPHIC_LABELS[manga.demographic],
    // A website that is one single comic goes by its name.
    !isWeb && nameOf(manga.sourceId)
  ].filter((fact): fact is string | number => !!fact && fact !== manga.title)
  const credits = creditLines(manga)

  const refresh = async () => {
    setRefreshing(true)
    const after = await attempt(call('manga.refresh', { id: manga.id }))
    setRefreshing(false)
    if (!after) return
    queryClient.setQueryData(['manga', manga.id], after)
    void queryClient.invalidateQueries({ queryKey: ['chapters', manga.id] })
    const added = after.totalCount - manga.totalCount
    if (added > 0) toast.success(plural(added, 'new chapter'), { body: manga.title })
    else if (after.unreadCount > manga.unreadCount) toast.success('New pages to read', { body: manga.title })
    else toast.info('Chapters are up to date')
  }

  return (
    <header className="relative">
      {/* Fades out on its own, so it also sits well on the person's background picture and next to the scrollbar. */}
      <div aria-hidden className="absolute inset-0 overflow-hidden mask-[linear-gradient(to_bottom,black_55%,transparent),linear-gradient(to_left,transparent,black_10rem)] mask-intersect">
        {manga.cover && <img src={sizedCover(manga.cover, 'medium')} alt="" className="absolute -inset-x-10 -top-1/3 w-[calc(100%+5rem)] max-w-none scale-110 opacity-45 blur-3xl saturate-125" />}
        <div className="absolute inset-0 bg-linear-to-b from-bg/45 to-bg/85" />
        <div className="absolute inset-0 bg-linear-to-r from-bg/40 to-transparent" />
      </div>

      {/* On phones, only the title stands next to the cover, and everything below gets the whole width. */}
      <div className="relative mx-auto flex max-w-440 items-end gap-9 px-gutter pt-[calc(var(--k-topbar)+2.5rem)] max-sm:grid max-sm:grid-cols-[7.5rem_minmax(0,1fr)] max-sm:gap-x-4 max-sm:gap-y-0 max-sm:pt-[calc(var(--k-topbar)+0.75rem)]">
        <button
          type="button"
          aria-label="Choose a different cover"
          title={isTouch() ? undefined : 'Right-click for cover options'}
          onClick={() => void pickCover(manga)}
          onContextMenu={(event) => openMenu(event, () => coverItems(manga))}
          className="group relative w-[clamp(9rem,26cqi,14.5rem)] shrink-0 overflow-hidden rounded-card shadow-cover ring-1 ring-ink/10 max-sm:w-full"
        >
          <Cover src={manga.cover} title={manga.title} size="full" eager className="aspect-2/3" />
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-black/70 py-2 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 touch:hidden">
            <ImageUp size={14} /> Change cover
          </span>
        </button>

        <div className="min-w-0 max-w-full flex-1 pb-1 wrap-anywhere max-sm:contents">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted max-sm:text-xs">
              {facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </p>
            <h1 className={cn('selectable mt-2 text-[clamp(1.75rem,4.5cqi,2.375rem)] leading-[1.1] font-semibold tracking-[-0.022em] text-balance max-sm:mt-1.5', manga.title.length > 48 ? 'max-sm:text-lg max-sm:leading-tight' : 'max-sm:text-[1.375rem]')}>{manga.title}</h1>
            {romanised && romanised !== manga.title && <p className="selectable mt-2 text-[0.9375rem] text-muted max-sm:mt-1.5 max-sm:line-clamp-2 max-sm:text-[0.8125rem]">{romanised}</p>}
            {credits.map((line) => (
              <p key={line.role} className="mt-2 text-sm text-muted max-sm:mt-1.5 max-sm:text-[0.8125rem]">
                {line.role} <span className="selectable font-medium text-ink">{line.names}</span>
              </p>
            ))}
          </div>

          <div className="max-sm:col-span-2">
            <div className="mt-4 flex flex-wrap items-center gap-x-7 gap-y-3">
              {manga.rating !== null && (
                <span className="flex items-center gap-1.5 text-sm tabular-nums" title={isWeb ? 'What readers give it on average' : `Average rating on ${nameOf(manga.sourceId)}`}>
                  <Star size={17} className="fill-accent-soft text-accent-soft" />
                  <span className="font-semibold">{manga.rating.toFixed(2)}</span>
                  {!isWeb && <span className="text-muted">on {nameOf(manga.sourceId)}</span>}
                </span>
              )}
              <Rating value={manga.personalRating} onChange={(rating) => void rateManga(manga, rating)} size={18} />
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2 max-sm:mt-5">
              <Button variant="primary" size="lg" icon={nothingToRead ? CircleSlash : Play} disabled={nothingToRead} className="max-w-full max-sm:flex-1" onClick={() => void startReading(manga)}>
                <span className="truncate">{nothingToRead ? 'Not readable' : finished ? 'Read again' : started ? `Continue ${manga.continueLabel ?? ''}` : 'Start reading'}</span>
              </Button>
              {manga.inLibrary ? (
                <Button
                  variant="glass"
                  size="lg"
                  icon={Check}
                  className="max-sm:flex-1"
                  onClick={(event) => openMenu(event, () => statusItems(manga.libraryStatus, (status) => void setStatus([manga.id], status)), manga.title)}
                >
                  {manga.libraryStatus ? STATUS_LABELS[manga.libraryStatus] : 'In library'}
                </Button>
              ) : (
                <Button variant="glass" size="lg" icon={Plus} className="max-sm:flex-1" onClick={() => void addToLibrary(manga)}>
                  Add to library
                </Button>
              )}
              {/* The rest gets a line of its own on phones. */}
              <span aria-hidden className="hidden basis-full max-sm:block" />
              <IconButton
                variant="glass"
                size="lg"
                icon={Heart}
                label={manga.favourite ? 'Remove favourite' : 'Add to favourites'}
                active={manga.favourite}
                iconClassName={manga.favourite ? 'fill-current' : undefined}
                onClick={() => {
                  queryClient.setQueryData<MangaDetails>(['manga', manga.id], { ...manga, favourite: !manga.favourite })
                  void toggleFavourite(manga)
                }}
              />
              {manga.canDownload && (
                <IconButton variant="glass" size="lg" icon={Download} label="Download" onClick={(event) => openMenu(event, () => downloadItems(manga, chapters ?? []))} />
              )}
              {!manga.isLocal && (
                <IconButton
                  variant="glass"
                  size="lg"
                  icon={RefreshCw}
                  label="Update chapters"
                  disabled={refreshing}
                  iconClassName={cn(refreshing && 'animate-spin')}
                  onClick={() => void refresh()}
                />
              )}
              {manga.url && <IconButton variant="glass" size="lg" icon={ExternalLink} label="Open original source" onClick={() => void openWebsite(manga.url)} />}
              <IconButton variant="glass" size="lg" icon={PencilLine} label="Edit metadata" onClick={() => openDialog({ kind: 'edit', mangaId: manga.id })} />
              <IconButton variant="glass" size="lg" icon={Ellipsis} label="More options" onClick={(event) => openMenu(event, () => moreItems(manga))} />
            </div>

            <AvailabilityNote manga={manga} source={isWeb ? null : nameOf(manga.sourceId)} />

            {started && manga.totalCount > 0 && (
              <div className="mt-5 flex max-w-md items-center gap-3 text-[0.8125rem] text-muted tabular-nums">
                <ProgressBar value={manga.readCount / manga.totalCount} label="Chapters read" className="flex-1" tone={finished ? 'success' : 'accent'} />
                {manga.readCount} of {plural(manga.totalCount, 'chapter')} read
              </div>
            )}
          </div>
        </div>

        {/* The title as it would stand on the spine of the book. */}
        {manga.originalTitle && manga.originalTitle !== manga.title && (
          <p
            lang={manga.originalLanguage ?? 'ja'}
            className="selectable hidden max-h-84 shrink-0 vertical-text overflow-hidden border-r border-ink/16 pr-3.5 text-[1.0625rem] leading-snug tracking-[0.18em] text-ink/62 min-[1160px]:block"
          >
            {manga.originalTitle}
          </p>
        )}
      </div>
    </header>
  )
}

/** Says how much of a series can be read, unless that is all of it. */
function AvailabilityNote({ manga, source }: { manga: MangaDetails; /** Null where several are put together. */ source: string | null }) {
  const { availability, totalCount, missingCount, selectedLanguages } = manga
  if (availability === null || availability === 'available') return null
  const languages = selectedLanguages.map(languageName).join(' or ')
  const [Icon, title, text] = {
    metadata: [
      CircleSlash,
      'No chapter can be read at the moment',
      missingCount > 0
        ? `There ${missingCount === 1 ? 'is one chapter' : `are about ${missingCount.toLocaleString('en')} chapters`}${languages && ` in ${languages}`}, but no source Kuro may use has the pages. Kuro looks again from time to time.`
        : `${source ?? 'The catalogue'} knows the series but has no chapters${languages && ` in ${languages}`}.`
    ] as const,
    down: [CloudOff, source ? `${source} doesn’t answer at the moment` : 'None of its sources answers at the moment', 'Chapters may not open until that is over. Kuro keeps trying.'] as const,
    partial: [
      CircleDashed,
      `${totalCount.toLocaleString('en')} of ${plural(totalCount + missingCount, 'chapter')} can be read`,
      `The other ${missingCount === 1 ? 'one is' : `${missingCount.toLocaleString('en')} are`} not free, or on no source Kuro may use.`
    ] as const
  }[availability]
  return (
    <p role="status" className="mt-5 flex max-w-2xl gap-2.5 text-[0.8125rem] leading-relaxed text-muted">
      <Icon size={16} className={cn('mt-0.5 shrink-0', availability === 'partial' ? 'text-faint' : 'text-warning')} />
      <span>
        <span className="font-medium text-ink">{title}.</span> {text}
      </span>
    </p>
  )
}

function creditLines({ authors, artists }: MangaDetails): { role: string; names: string }[] {
  const [story, art] = [authors.join(', '), artists.join(', ')]
  if (!story && !art) return []
  if (!art || story === art) return [{ role: 'Story and art by', names: story || art }]
  return [story && { role: 'Story by', names: story }, { role: 'Art by', names: art }].filter((line) => line !== '')
}

async function pickCover(manga: MangaDetails): Promise<void> {
  const changed = await attempt(call('manga.pickCover', { id: manga.id }))
  if (changed) toast.success('Cover changed')
}

const coverItems = (manga: MangaDetails): MenuItem[] => [
  { label: 'Choose a cover…', icon: ImageUp, onSelect: () => void pickCover(manga) },
  ...(manga.hasCustomCover && !manga.isLocal
    ? [{ label: 'Use the original cover', icon: ImageOff, onSelect: () => void attempt(call('manga.resetCover', { id: manga.id })) }]
    : [])
]

/** One version of every chapter, in reading order. */
export function downloadable(chapters: Chapter[], manga: MangaDetails): Chapter[] {
  return groupChapters(chapters.filter(isReadable), manga.volumeOrder)
    .map((group) => pickVersion(group.versions))
    .filter((chapter): chapter is Chapter => chapter !== null)
}

function downloadItems(manga: MangaDetails, chapters: Chapter[]): MenuItem[] {
  const all = downloadable(chapters, manga)
  const missing = all.filter((chapter) => chapter.download === null || chapter.download === 'failed')
  const unread = missing.filter((chapter) => !chapter.read)
  const ids = (list: Chapter[]) => list.map((chapter) => chapter.id)
  const saved = chapters.filter((chapter) => chapter.download !== null)
  return [
    { label: 'Next 5 unread', icon: Download, disabled: unread.length === 0, onSelect: () => void download(ids(unread.slice(0, 5))) },
    { label: 'Next 20 unread', disabled: unread.length <= 5, onSelect: () => void download(ids(unread.slice(0, 20))) },
    { label: 'All unread', hint: String(unread.length), disabled: unread.length === 0, onSelect: () => void download(ids(unread)) },
    { label: 'Everything', hint: String(missing.length), disabled: missing.length === 0, onSelect: () => void download(ids(missing)) },
    { type: 'separator' },
    {
      label: 'Delete downloads…',
      icon: Trash2,
      danger: true,
      disabled: saved.length === 0,
      onSelect: () => void deleteDownloads(ids(saved))
    }
  ]
}

async function deleteDownloads(chapterIds: string[]): Promise<void> {
  const answer = await confirm({
    title: `Delete ${plural(chapterIds.length, 'downloaded chapter')}?`,
    body: 'The files are removed from this computer. Your reading progress stays.',
    confirmLabel: 'Delete',
    danger: true
  })
  if (answer) await attempt(call('downloads.delete', { chapterIds }))
}

function moreItems(manga: MangaDetails): MenuItem[] {
  const items: MenuItem[] = [
    { label: 'Set current chapter…', icon: CheckCheck, onSelect: () => openDialog({ kind: 'currentChapter', mangaId: manga.id }) },
    { label: 'Tags…', icon: Plus, onSelect: () => openDialog({ kind: 'tags', ids: [manga.id] }) }
  ]
  if (!manga.isLocal && manga.inLibrary) {
    items.push({
      label: manga.notifyUpdates ? 'Mute new chapters' : 'Announce new chapters',
      icon: manga.notifyUpdates ? BellOff : BellRing,
      onSelect: () => void attempt(call('manga.setNotify', { id: manga.id, notify: !manga.notifyUpdates }))
    })
  }
  items.push({ type: 'separator' }, ...coverItems(manga))
  if (manga.hasMetadataEdits && !manga.isLocal) {
    items.push({ label: 'Undo metadata edits', icon: Undo2, onSelect: () => void attempt(call('manga.edit', { id: manga.id, edit: null })) })
  }
  if (manga.url) items.push({ label: 'Copy link', icon: Copy, onSelect: () => void copyText(manga.url!) })
  if (manga.inLibrary) {
    items.push(
      { type: 'separator' },
      {
        label: 'Remove from library…',
        icon: Trash2,
        danger: true,
        onSelect: () =>
          void removeFromLibrary([manga]).then((removed) => {
            // A local series is gone for good; an online one can still be looked at.
            if (removed && manga.isLocal) navigation.leave('manga')
          })
      }
    )
  }
  return items
}
