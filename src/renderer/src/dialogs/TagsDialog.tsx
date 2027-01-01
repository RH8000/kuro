import { Plus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { plural } from '@shared/format'
import { call } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { useLibrary } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Chip } from '@/ui/Controls'
import { Dialog } from '@/ui/Dialog'
import { TextInput } from '@/ui/Field'

/** The person's own tags, for one series or many. Tags only some of them have are left alone. */
export function TagsDialog({ open, ids }: { open: boolean; ids: string[] }) {
  const { data: library = [] } = useLibrary()
  const chosen = useMemo(() => {
    const wanted = new Set(ids)
    return library.filter((item) => wanted.has(item.id))
  }, [library, ids])
  const everyone = useMemo(() => [...new Set(library.flatMap((item) => item.customTags))].sort((a, b) => a.localeCompare(b)), [library])
  const [initial] = useState(() => chosen[0]?.customTags.filter((tag) => chosen.every((item) => item.customTags.includes(tag))) ?? [])
  const [tags, setTags] = useState(initial)
  const [draft, setDraft] = useState('')
  const has = (tag: string) => tags.some((entry) => entry.toLowerCase() === tag.toLowerCase())

  const add = () => {
    const entered = draft.split(',').map((tag) => tag.trim().slice(0, 40)).filter((tag) => tag && !has(tag))
    setTags([...tags, ...new Set(entered)])
    setDraft('')
  }
  const save = async () => {
    const pending = draft.trim() && !has(draft.trim()) ? [draft.trim().slice(0, 40)] : []
    const next = [...tags, ...pending]
    const added = next.filter((tag) => !initial.includes(tag))
    const removed = initial.filter((tag) => !next.includes(tag))
    if (added.length || removed.length) {
      const done = await attempt(call('library.setTags', { ids, add: added, remove: removed }).then(() => true))
      if (!done) return
    }
    closeDialog()
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title="Your tags"
      ja="タグ"
      description={ids.length > 1 ? `For ${plural(ids.length, 'series', 'series')}. Tags that only some of them have stay as they are.` : 'Sort your library in your own words. You can filter by these tags.'}
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <TextInput autoFocus aria-label="New tag" placeholder="Type a tag and press Enter" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <Button icon={Plus} onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </form>
      <div className="mt-4 flex min-h-8 flex-wrap gap-1.5">
        {tags.map((tag) => (
          <Chip key={tag} selected onClick={() => setTags(tags.filter((entry) => entry !== tag))} title="Remove">
            {tag}
            <X size={13} />
          </Chip>
        ))}
      </div>
      {everyone.some((tag) => !has(tag)) && (
        <>
          <p className="mt-5 mb-2 text-xs font-medium text-faint">Used before</p>
          <div className="flex flex-wrap gap-1.5">
            {everyone
              .filter((tag) => !has(tag))
              .map((tag) => (
                <Chip key={tag} onClick={() => setTags([...tags, tag])}>
                  {tag}
                </Chip>
              ))}
          </div>
        </>
      )}
    </Dialog>
  )
}
