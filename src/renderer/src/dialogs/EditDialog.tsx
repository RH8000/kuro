import { useState } from 'react'
import type { MangaDetails } from '@shared/types'
import { call } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { useManga } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Loading } from '@/ui/Drops'
import { formProblem, MetadataFields, toEdit, toForm } from './MetadataFields'

export function EditDialog({ open, mangaId }: { open: boolean; mangaId: string }) {
  const { data: manga } = useManga(mangaId)
  return manga ? (
    <EditForm open={open} manga={manga} />
  ) : (
    <Dialog open={open} onClose={closeDialog} title="Edit details" ja="編集">
      <Loading className="py-16" />
    </Dialog>
  )
}

function EditForm({ open, manga }: { open: boolean; manga: MangaDetails }) {
  const [original] = useState(() => toForm(manga))
  const [form, setForm] = useState(original)
  const [saving, setSaving] = useState(false)
  const problem = formProblem(form)
  const edit = toEdit(form, original)

  const save = async () => {
    if (!edit) return closeDialog()
    setSaving(true)
    const done = await attempt(call('manga.edit', { id: manga.id, edit }).then(() => true))
    setSaving(false)
    if (!done) return
    closeDialog()
    toast.success('Details saved')
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title="Edit details"
      ja="編集"
      description={manga.isLocal ? undefined : 'Your version is kept when the source updates its own.'}
      sticky={edit !== null}
      className="max-w-2xl"
      footer={
        <>
          {problem && <p className="mr-auto text-sm text-danger">{problem}</p>}
          {manga.hasMetadataEdits && !manga.isLocal && !problem && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                void attempt(call('manga.edit', { id: manga.id, edit: null }))
                closeDialog()
              }}
            >
              Undo my edits
            </Button>
          )}
          <Button variant="ghost" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="primary" busy={saving} disabled={!!problem || !edit} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <MetadataFields value={form} onChange={setForm} />
    </Dialog>
  )
}
