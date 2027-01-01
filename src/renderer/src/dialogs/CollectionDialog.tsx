import { useState } from 'react'
import type { Collection } from '@shared/types'
import { call } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { COLLECTION_COLORS } from '@/lib/labels'
import { useCollections } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Swatches } from '@/pages/settings/parts'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Field, FieldGroup, TextArea, TextInput } from '@/ui/Field'

export function CollectionDialog({ open, collection, addIds }: { open: boolean; collection: Collection | null; addIds?: string[] }) {
  const { data: collections = [] } = useCollections()
  const [name, setName] = useState(collection?.name ?? '')
  const [description, setDescription] = useState(collection?.description ?? '')
  const [color, setColor] = useState(collection?.color ?? COLLECTION_COLORS[collections.length % COLLECTION_COLORS.length]!)
  const [saving, setSaving] = useState(false)
  const taken = collections.some((other) => other.id !== collection?.id && other.name.toLowerCase() === name.trim().toLowerCase())

  const save = async () => {
    setSaving(true)
    const details = { name: name.trim(), description: description.trim(), color }
    const done = await attempt(
      (async () => {
        if (collection) await call('collections.update', { id: collection.id, ...details })
        else {
          const created = await call('collections.create', details)
          if (addIds?.length) await call('collections.setMembers', { id: created.id, add: addIds, remove: [] })
        }
        return true
      })()
    )
    setSaving(false)
    if (!done) return
    closeDialog()
    if (!collection) toast.success(`“${details.name}” created`)
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title={collection ? 'Edit collection' : 'New collection'}
      ja="コレクション"
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="primary" busy={saving} disabled={!name.trim() || taken} onClick={() => void save()}>
            {collection ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim() && !taken) void save()
        }}
      >
        <Field label="Name" error={taken ? 'You already have a collection with that name.' : null}>
          {(id) => <TextInput id={id} autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Field label="Description">
          {(id) => <TextArea id={id} rows={3} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />}
        </Field>
        <FieldGroup label="Colour">
          <Swatches large label="Colour" colors={COLLECTION_COLORS} value={color} onChange={setColor} />
        </FieldGroup>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
