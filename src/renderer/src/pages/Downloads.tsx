import { ChevronDown, CircleAlert, Download, FolderCog, FolderOpen, LibraryBig, Pause, Play, RotateCw, Sparkles, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatBytes, formatDuration, formatRelative, plural } from '@shared/format'
import type { DownloadItem, DownloadOverview, DownloadProgress } from '@shared/types'
import { Cover } from '@/components/Cover'
import { Page } from '@/components/Page'
import { SectionTitle } from '@/components/Row'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm } from '@/lib/dialogs'
import { navigation, usePageState } from '@/lib/navigation'
import { useDownloads, useDownloadSpeeds } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { EmptyState, ErrorState, ProgressBar, Skeleton } from '@/ui/Feedback'
import { openMenu } from '@/ui/Menu'

export default function Downloads() {
  const { data: overview, error, refetch } = useDownloads()
  const { data: speeds = {} } = useDownloadSpeeds()
  if (error && !overview) return <ErrorState error={error} onRetry={() => void refetch()} className="pt-48" />

  const items = overview?.items ?? []
  const waiting = items.filter((item) => item.status === 'downloading' || item.status === 'queued' || item.status === 'paused')
  const failed = items.filter((item) => item.status === 'failed')
  const saved = items.filter((item) => item.status === 'completed')

  return (
    <Page title="Downloads" ja="ダウンロード" description="Chapters saved on this computer, ready to read without a connection.">
      {!overview ? (
        <Skeleton className="h-28 rounded-card" />
      ) : (
        <div className="flex flex-col gap-10">
          <StorageCard overview={overview} />
          {waiting.length > 0 && <Queue items={waiting} paused={overview.paused} speeds={speeds} />}
          {failed.length > 0 && <Failed items={failed} />}
          {saved.length > 0 && <Saved items={saved} />}
          {items.length === 0 && (
            <EmptyState
              icon={Download}
              title="Nothing saved yet"
              ja="ダウンロードはまだありません"
              className="py-10"
              actions={
                <Button icon={LibraryBig} onClick={() => navigation.go({ page: 'library' })}>
                  Open your library
                </Button>
              }
            >
              Open a series and press the download button, or select several chapters at once.
            </EmptyState>
          )}
        </div>
      )}
    </Page>
  )
}

function StorageCard({ overview }: { overview: DownloadOverview }) {
  const { usedBytes, freeBytes, totalBytes, directory } = overview
  const others = Math.max(0, totalBytes - freeBytes - usedBytes)
  const share = (bytes: number) => `${totalBytes ? (bytes / totalBytes) * 100 : 0}%`
  return (
    <section className="rounded-card border border-line bg-surface p-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatBytes(usedBytes)}</p>
          <p className="text-[0.8125rem] text-muted">
            used by downloads, {formatBytes(freeBytes)} free of {formatBytes(totalBytes)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={FolderOpen} onClick={() => void attempt(call('app.openFolder', { folder: 'downloads' }))}>
            Open folder
          </Button>
          <Button icon={FolderCog} onClick={() => navigation.go({ page: 'settings', section: 'downloads' })}>
            Change settings
          </Button>
        </div>
      </div>
      <div role="img" aria-label={`${formatBytes(usedBytes)} used by downloads, ${formatBytes(freeBytes)} free`} className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-ink/8">
        <span className="rounded-full bg-accent" style={{ width: `max(${usedBytes ? '4px' : '0px'}, ${share(usedBytes)})` }} />
        <span className="rounded-full bg-ink/18" style={{ width: share(others) }} />
      </div>
      <p className="selectable mt-3 truncate text-xs text-faint">{directory}</p>
    </section>
  )
}

function Queue({ items, paused, speeds }: { items: DownloadItem[]; paused: boolean; speeds: Record<string, DownloadProgress> }) {
  const active = items.filter((item) => item.status === 'downloading')
  const speed = active.reduce((sum, item) => sum + (speeds[item.chapterId]?.speed ?? 0), 0)
  // Pausing everything one by one amounts to the same thing as pausing the queue.
  const stopped = paused || items.every((item) => item.status === 'paused')
  const cancelAll = async () => {
    const answer = await confirm({
      title: `Cancel ${plural(items.length, 'download')}?`,
      body: 'Pages that have already arrived are deleted. Finished chapters stay.',
      confirmLabel: 'Cancel downloads',
      danger: true
    })
    if (answer) await attempt(call('downloads.cancel', { chapterIds: items.map((item) => item.chapterId) }))
  }
  return (
    <section>
      <SectionTitle title={stopped ? 'Paused' : 'In progress'} ja={stopped ? '一時停止' : '進行中'} subtitle={[plural(items.length, 'chapter'), speed > 0 && `${formatBytes(speed)}/s`].filter(Boolean).join(' · ')}>
        <Button size="sm" icon={stopped ? Play : Pause} onClick={() => void attempt(call(stopped ? 'downloads.resume' : 'downloads.pause', { chapterIds: null }))}>
          {stopped ? 'Resume all' : 'Pause all'}
        </Button>
        <Button size="sm" variant="ghost" icon={X} onClick={() => void cancelAll()}>
          Cancel all
        </Button>
      </SectionTitle>
      <ul className="overflow-hidden rounded-card border border-line bg-surface">
        {items.map((item) => (
          <QueueRow key={item.chapterId} item={item} live={speeds[item.chapterId]} queuePaused={paused} />
        ))}
      </ul>
    </section>
  )
}

function QueueRow({ item, live, queuePaused }: { item: DownloadItem; live: DownloadProgress | undefined; queuePaused: boolean }) {
  const { status, pagesDone, pagesTotal, chapterId } = item
  const running = status === 'downloading'
  const detail = running
    ? [pagesTotal ? `${pagesDone} of ${pagesTotal} pages` : 'Starting', live?.speed && `${formatBytes(live.speed)}/s`, live?.eta && `${formatDuration(live.eta * 1000)} left`].filter(Boolean).join(' · ')
    : status === 'paused' || queuePaused
      ? `Paused${pagesDone ? ` after ${plural(pagesDone, 'page')}` : ''}`
      : 'Waiting'
  return (
    <li className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-0">
      <Cover src={item.cover} title="" size="small" className="h-14 w-9.5 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-4">
          <p className="truncate text-sm">
            <button type="button" onClick={() => navigation.openManga(item.mangaId)} className="font-medium hover:underline">
              {item.mangaTitle}
            </button>
            <span className="ml-2 text-muted">{item.chapterLabel}</span>
          </p>
          <span className="shrink-0 text-xs text-faint tabular-nums">{detail}</span>
        </div>
        <ProgressBar value={pagesTotal ? pagesDone / pagesTotal : 0} label={`Download of ${item.chapterLabel}`} tone={running ? 'accent' : 'muted'} className="mt-2.5" />
      </div>
      <div className="flex shrink-0">
        {status === 'paused' ? (
          <IconButton icon={Play} label="Resume" size="sm" onClick={() => void attempt(call('downloads.resume', { chapterIds: [chapterId] }))} />
        ) : (
          <IconButton icon={Pause} label="Pause" size="sm" disabled={queuePaused} onClick={() => void attempt(call('downloads.pause', { chapterIds: [chapterId] }))} />
        )}
        <IconButton icon={X} label="Cancel" size="sm" onClick={() => void attempt(call('downloads.cancel', { chapterIds: [chapterId] }))} />
      </div>
    </li>
  )
}

function Failed({ items }: { items: DownloadItem[] }) {
  return (
    <section>
      <SectionTitle title="Didn’t finish" ja="失敗" subtitle={plural(items.length, 'chapter')}>
        <Button size="sm" icon={RotateCw} onClick={() => void attempt(call('downloads.retry', { chapterIds: null }))}>
          Try all again
        </Button>
        <Button size="sm" variant="ghost" icon={X} onClick={() => void attempt(call('downloads.cancel', { chapterIds: items.map((item) => item.chapterId) }))}>
          Clear
        </Button>
      </SectionTitle>
      <ul className="overflow-hidden rounded-card border border-line bg-surface">
        {items.map((item) => (
          <li key={item.chapterId} className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-0">
            <CircleAlert size={18} className="shrink-0 text-danger" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">
                <span className="font-medium">{item.mangaTitle}</span>
                <span className="ml-2 text-muted">{item.chapterLabel}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-muted">{item.error ?? 'The download stopped unexpectedly.'}</p>
            </div>
            <Button size="sm" icon={RotateCw} onClick={() => void attempt(call('downloads.retry', { chapterIds: [item.chapterId] }))}>
              Try again
            </Button>
            <IconButton icon={X} label="Remove" size="sm" onClick={() => void attempt(call('downloads.cancel', { chapterIds: [item.chapterId] }))} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function Saved({ items }: { items: DownloadItem[] }) {
  const [open, setOpen] = usePageState<string[]>('open', [])
  const [sort, setSort] = useState<'recent' | 'size'>('recent')
  const groups = useMemo(() => {
    const byManga = new Map<string, DownloadItem[]>()
    for (const item of items) byManga.set(item.mangaId, [...(byManga.get(item.mangaId) ?? []), item])
    return [...byManga.values()]
      .map((chapters) => ({
        id: chapters[0]!.mangaId,
        title: chapters[0]!.mangaTitle,
        cover: chapters[0]!.cover,
        bytes: chapters.reduce((sum, chapter) => sum + chapter.bytes, 0),
        latest: Math.max(...chapters.map((chapter) => chapter.finishedAt ?? 0)),
        chapters: chapters.toSorted((a, b) => a.chapterLabel.localeCompare(b.chapterLabel, 'en', { numeric: true }))
      }))
      .sort((a, b) => (sort === 'size' ? b.bytes - a.bytes : b.latest - a.latest))
  }, [items, sort])

  const removeRead = async () => {
    const answer = await confirm({
      title: 'Delete chapters you have finished?',
      body: 'Frees up space by deleting the files of every chapter marked as read. Your progress stays, and you can download them again.',
      confirmLabel: 'Delete read chapters',
      danger: true
    })
    if (!answer) return
    const count = await attempt(call('downloads.deleteRead'))
    if (count === undefined) return
    if (count) toast.success(`${plural(count, 'chapter')} deleted`)
    else toast.info('No finished chapters to delete')
  }

  return (
    <section>
      <SectionTitle title="Saved" ja="保存済み" subtitle={`${plural(items.length, 'chapter')} in ${plural(groups.length, 'series', 'series')}`}>
        <Button size="sm" variant="ghost" onClick={() => setSort(sort === 'size' ? 'recent' : 'size')}>
          {sort === 'size' ? 'Largest first' : 'Newest first'}
        </Button>
        <Button size="sm" variant="ghost" icon={Sparkles} onClick={() => void removeRead()}>
          Delete read chapters
        </Button>
      </SectionTitle>
      <ul className="flex flex-col gap-2">
        {groups.map((group) => {
          const expanded = open.includes(group.id)
          const ids = group.chapters.map((chapter) => chapter.chapterId)
          return (
            <li key={group.id} className="overflow-hidden rounded-card border border-line bg-surface">
              <div
                onContextMenu={(event) =>
                  openMenu(event, () => [
                    { label: 'Open series', icon: LibraryBig, onSelect: () => navigation.openManga(group.id) },
                    { type: 'separator' },
                    { label: 'Delete downloads…', icon: Trash2, danger: true, onSelect: () => void remove(group.title, ids) }
                  ])
                }
                className="group relative flex items-center gap-4 px-4 py-3 transition-colors hover:bg-ink/3"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`Chapters of ${group.title}`}
                  onClick={() => setOpen(expanded ? open.filter((id) => id !== group.id) : [...open, group.id])}
                  className="absolute inset-0 rounded-card -outline-offset-2"
                />
                <Cover src={group.cover} title="" size="small" className="pointer-events-none h-14 w-9.5 shrink-0 rounded-md" />
                <div className="pointer-events-none min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{group.title}</p>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {plural(group.chapters.length, 'chapter')} · {formatBytes(group.bytes)}
                    {group.latest > 0 && ` · ${formatRelative(group.latest)}`}
                  </p>
                </div>
                <IconButton icon={Trash2} label="Delete downloads" size="sm" onClick={() => void remove(group.title, ids)} className="relative opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
                <ChevronDown size={18} className={cn('pointer-events-none text-faint transition-transform', expanded && 'rotate-180')} />
              </div>
              {expanded && (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-1 border-t border-line p-2">
                  {group.chapters.map((chapter) => (
                    <li key={chapter.chapterId} className="group/chapter relative flex h-10 items-center gap-2 rounded-lg px-3 transition-colors hover:bg-ink/5">
                      <button type="button" aria-label={`Read ${chapter.chapterLabel}`} onClick={() => navigation.read(chapter.chapterId)} className="absolute inset-0 rounded-lg -outline-offset-2" />
                      <span className="pointer-events-none relative min-w-0 flex-1 truncate text-[0.8125rem]">{chapter.chapterLabel}</span>
                      <span className="pointer-events-none relative text-xs text-faint tabular-nums group-hover/chapter:hidden">{formatBytes(chapter.bytes)}</span>
                      <button
                        type="button"
                        aria-label={`Delete ${chapter.chapterLabel}`}
                        onClick={() => void attempt(call('downloads.delete', { chapterIds: [chapter.chapterId] }))}
                        className="relative hidden size-7 place-items-center rounded-md text-faint group-hover/chapter:grid hover:text-danger"
                      >
                        <Trash2 size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

async function remove(title: string, chapterIds: string[]): Promise<void> {
  const answer = await confirm({
    title: `Delete ${plural(chapterIds.length, 'chapter')}?`,
    body: `The downloaded files of “${title}” are removed from this computer. Your progress stays.`,
    confirmLabel: 'Delete',
    danger: true
  })
  if (answer) await attempt(call('downloads.delete', { chapterIds }))
}
