import { useMemo, useState } from 'react'
import { groupChapters, numeric, tidyNumber } from '@shared/chapters'
import { plural } from '@shared/format'
import { call } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { useChapters, useManga } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Field, TextInput } from '@/ui/Field'

/** Catches the library up with chapters that were read somewhere else. */
export function CurrentChapterDialog({ open, mangaId }: { open: boolean; mangaId: string }) {
  const { data: manga } = useManga(mangaId)
  const { data: chapters = [] } = useChapters(mangaId)
  const [value, setValue] = useState('')
  const numbers = useMemo(
    () => groupChapters(chapters, manga?.volumeOrder).flatMap((group) => (group.number === null ? [] : [tidyNumber(group.number)])),
    [chapters, manga?.volumeOrder]
  )
  const wanted = value.trim().replace(',', '.')
  const known = numbers.includes(wanted)
  const before = known ? numbers.filter((number) => (numeric(number) ?? 0) < (numeric(wanted) ?? 0)).length : 0

  const save = async () => {
    const changed = await attempt(call('manga.setCurrentChapter', { id: mangaId, number: wanted }))
    if (changed === undefined) return
    closeDialog()
    toast.success(`You’re on chapter ${wanted}`, { body: changed ? `${plural(changed, 'chapter')} marked as read.` : undefined })
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title="Set current chapter"
      ja="現在の話"
      description="Everything before this chapter is marked as read. Statistics don’t count it as time spent reading."
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!known} onClick={() => void save()}>
            Set chapter
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (known) void save()
        }}
      >
        <Field
          label="The chapter you will read next"
          error={value.trim() && !known && numbers.length ? 'There is no chapter with that number.' : null}
          hint={
            known
              ? `Marks ${plural(before, 'chapter')} as read.`
              : numbers.length
                ? `From ${numbers[0]} to ${numbers.at(-1)}`
                : 'This series has no numbered chapters.'
          }
        >
          {(id) => <TextInput id={id} autoFocus inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} />}
        </Field>
      </form>
    </Dialog>
  )
}
