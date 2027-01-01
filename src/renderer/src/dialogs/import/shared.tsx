import { ClipboardPaste } from 'lucide-react'
import { useEffect, useState } from 'react'
import { STATUS_LABELS } from '@shared/library-query'
import type { LibraryStatus, TaskProgress } from '@shared/types'
import { call } from '@/lib/api'
import { useCollections } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { useWindow } from '@/lib/window'
import { Button } from '@/ui/Button'
import { Chip, type Option } from '@/ui/Controls'
import { Drops } from '@/ui/Drops'
import { ProgressBar } from '@/ui/Feedback'

export type StatusChoice = LibraryStatus | 'none'

export const STATUS_OPTIONS: Option<StatusChoice>[] = [
  ...(Object.keys(STATUS_LABELS) as LibraryStatus[]).map((status) => ({ value: status, label: STATUS_LABELS[status] })),
  { value: 'none', label: 'No category' }
]

export const toStatus = (choice: StatusChoice): LibraryStatus | null => (choice === 'none' ? null : choice)

export function Working({ task, label }: { task: TaskProgress['task']; label: string }) {
  const progress = useWindow((state) => state.tasks[task])
  return (
    <div className="flex flex-col items-center gap-4 py-14 text-center">
      <Drops size={28} className="text-accent" label={label} />
      <div>
        <p className="font-medium">{label}</p>
        <p className="mt-1 max-w-md truncate text-sm text-muted">{progress?.label || 'One moment'}</p>
      </div>
      {progress && progress.total > 1 && (
        <div className="flex w-64 items-center gap-3 text-xs text-faint tabular-nums">
          <ProgressBar value={progress.done / progress.total} label={label} className="flex-1" />
          {progress.done} of {progress.total}
        </div>
      )}
    </div>
  )
}

const ADDRESS = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)+\/\S+/i

/** Offers a link that has just been copied, which is how most people get here. */
export function CopiedLink({ onUse }: { onUse: (text: string) => void }) {
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void call('app.readClipboard')
      .then((clipboard) => alive && clipboard.length < 5000 && ADDRESS.test(clipboard) && setCopied(clipboard.trim()))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (!copied) return null
  return (
    <button
      type="button"
      onClick={() => onUse(copied)}
      className="mt-3 flex w-full items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-left transition-colors hover:bg-accent/16"
    >
      <ClipboardPaste size={18} className="shrink-0 text-accent-text" />
      <span className="min-w-0">
        <span className="block text-sm font-medium">Use the link you copied</span>
        <span className="block truncate text-xs text-muted">{copied.split(/\s+/)[0]}</span>
      </span>
    </button>
  )
}

export const PasteButton = ({ onPaste }: { onPaste: (text: string) => void }) => (
  <Button
    variant="ghost"
    icon={ClipboardPaste}
    className="mr-auto"
    onClick={() => void attempt(call('app.readClipboard')).then((clipboard) => clipboard && onPaste(clipboard.trim()))}
  >
    Paste
  </Button>
)

export function CollectionChips({ value, onChange }: { value: number[]; onChange: (value: number[]) => void }) {
  const { data: collections = [] } = useCollections()
  if (collections.length === 0) return null
  return (
    <div>
      <p className="mb-2 text-[0.8125rem] font-medium text-muted">Collections</p>
      <div className="flex flex-wrap gap-1.5">
        {collections.map((collection) => {
          const selected = value.includes(collection.id)
          return (
            <Chip key={collection.id} selected={selected} onClick={() => onChange(selected ? value.filter((id) => id !== collection.id) : [...value, collection.id])}>
              <span className="size-2 rounded-full" style={{ background: collection.color }} />
              {collection.name}
            </Chip>
          )
        })}
      </div>
    </div>
  )
}
