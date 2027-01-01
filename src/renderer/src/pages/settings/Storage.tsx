import { FolderOpen, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatBytes, plural } from '@shared/format'
import { Cover } from '@/components/Cover'
import { call } from '@/lib/api'
import { navigation } from '@/lib/navigation'
import { queryClient, useStorage } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Skeleton } from '@/ui/Feedback'
import { Group, Row, Searchable, SliderRow } from './parts'

export function Storage() {
  const { data: storage } = useStorage()
  const [clearing, setClearing] = useState(false)

  const clear = async () => {
    setClearing(true)
    const freed = await attempt(call('storage.clearCache'))
    setClearing(false)
    if (freed === undefined) return
    void queryClient.invalidateQueries({ queryKey: ['storage'] })
    toast.success(freed ? `${formatBytes(freed)} freed` : 'The cache was already empty')
  }

  return (
    <>
      <Usage />
      <Group title="Image cache" description="Covers and pages you have looked at, kept so they open instantly the next time.">
        <SliderRow
          section="storage"
          name="cacheLimitMb"
          label="Largest size"
          hint={storage ? `${formatBytes(storage.cacheBytes)} in use. The oldest pictures make room for new ones.` : undefined}
          min={256}
          max={10_240}
          step={256}
          format={(value) => formatBytes(value * 1024 * 1024)}
          keywords="limit cache"
        />
        <Row label="Clear the cache" hint="Downloads, your library and its covers are not touched">
          <Button size="sm" icon={Trash2} busy={clearing} onClick={() => void clear()}>
            Clear
          </Button>
        </Row>
      </Group>
      <Group title="Kuro’s files">
        <Row label="Data folder" hint={<span className="selectable break-all">{storage?.dataDirectory}</span>} keywords="location database">
          <Button size="sm" icon={FolderOpen} onClick={() => void attempt(call('app.openFolder', { folder: 'data' }))}>
            Open
          </Button>
        </Row>
      </Group>
      <LargestDownloads />
    </>
  )
}

function Usage() {
  const { data: storage } = useStorage()
  if (!storage) return <Skeleton className="h-40 rounded-card" />
  const parts = [
    { label: 'Downloads', bytes: storage.downloadsBytes, color: 'var(--k-accent)' },
    { label: 'Copied files', bytes: storage.localBytes, color: 'color-mix(in srgb, var(--k-accent) 62%, var(--k-card))' },
    { label: 'Image cache', bytes: storage.cacheBytes, color: 'var(--k-warning)' },
    { label: 'Covers and pictures', bytes: storage.coversBytes, color: 'var(--k-success)' },
    { label: 'Library', bytes: storage.databaseBytes, color: 'color-mix(in srgb, var(--k-text) 55%, var(--k-card))' }
  ]
  const used = parts.reduce((sum, part) => sum + part.bytes, 0)
  return (
    <Group title="In use" ja="使用量" bare>
      <Searchable text="disk space free size" className="rounded-card border border-line bg-surface p-5">
        <div className="flex items-baseline justify-between gap-4">
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatBytes(used)}</p>
          <p className="text-[0.8125rem] text-muted tabular-nums">
            {formatBytes(storage.freeBytes)} free of {formatBytes(storage.totalBytes)}
          </p>
        </div>
        <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-ink/8">
          {parts.map(({ label, bytes, color }) => bytes > 0 && <span key={label} title={`${label}: ${formatBytes(bytes)}`} style={{ flex: `${bytes} 0 3px`, background: color }} />)}
        </div>
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
          {parts.map(({ label, bytes, color }) => (
            <li key={label} className="flex items-center gap-2 text-[0.8125rem] text-muted">
              <span className="size-2.5 rounded-[3px]" style={{ background: color }} />
              {label}
              <span className="text-ink tabular-nums">{formatBytes(bytes)}</span>
            </li>
          ))}
        </ul>
      </Searchable>
    </Group>
  )
}

function LargestDownloads() {
  const { data: storage } = useStorage()
  if (!storage?.perManga.length) return null
  return (
    <Group
      title="Largest downloads"
      actions={
        <Button size="sm" variant="ghost" onClick={() => navigation.go({ page: 'downloads' })}>
          Manage downloads
        </Button>
      }
    >
      {storage.perManga.slice(0, 8).map((manga) => (
        <Searchable key={manga.id} text={manga.title}>
          <button type="button" onClick={() => navigation.openManga(manga.id)} className="flex w-full items-center gap-4 px-5 py-2.5 text-left transition-colors hover:bg-ink/4">
            <Cover src={manga.cover} title="" size="small" className="h-12 w-8 shrink-0 rounded-md" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{manga.title}</span>
            <span className="text-[0.8125rem] text-faint">{plural(manga.chapters, 'chapter')}</span>
            <span className="w-20 text-right text-[0.8125rem] text-muted tabular-nums">{formatBytes(manga.bytes)}</span>
          </button>
        </Searchable>
      ))}
    </Group>
  )
}
