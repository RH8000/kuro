import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react'
import { closeDialog, useDialog, type ConfirmOptions, type DialogState } from '@/lib/dialogs'
import { Button } from '@/ui/Button'
import { Checkbox } from '@/ui/Controls'
import { Dialog } from '@/ui/Dialog'

const CollectionDialog = lazy(() => import('./CollectionDialog').then((m) => ({ default: m.CollectionDialog })))
const CurrentChapterDialog = lazy(() => import('./CurrentChapterDialog').then((m) => ({ default: m.CurrentChapterDialog })))
const EditDialog = lazy(() => import('./EditDialog').then((m) => ({ default: m.EditDialog })))
const ImportDialog = lazy(() => import('./ImportDialog').then((m) => ({ default: m.ImportDialog })))
const TagsDialog = lazy(() => import('./TagsDialog').then((m) => ({ default: m.TagsDialog })))
// Only the app has sources of somebody's own.
const OpdsDialog: ComponentType<{ open: boolean; sourceId: string | null }> = __WEB__ ? () => null : lazy(() => import('./OpdsDialog').then((m) => ({ default: m.OpdsDialog })))
const SourceDialog: ComponentType<{ open: boolean; text?: string; reviewId?: string }> = __WEB__ ? () => null : lazy(() => import('./SourceDialog').then((m) => ({ default: m.SourceDialog })))

/** Shows whichever dialog was asked for, and keeps it mounted long enough to fade out. */
export function DialogHost() {
  const open = useDialog((state) => state.open)
  const [shown, setShown] = useState<{ dialog: DialogState; key: number } | null>(null)
  const count = useRef(0)

  useEffect(() => {
    if (open) {
      count.current += 1
      setShown({ dialog: open, key: count.current })
      return
    }
    const timer = setTimeout(() => setShown(null), 220)
    return () => clearTimeout(timer)
  }, [open])

  if (!shown) return null
  return (
    <Suspense fallback={null}>
      <OpenDialog key={shown.key} dialog={shown.dialog} open={open === shown.dialog} />
    </Suspense>
  )
}

function OpenDialog({ dialog, open }: { dialog: DialogState; open: boolean }) {
  switch (dialog.kind) {
    case 'import':
      return <ImportDialog open={open} tab={dialog.tab} text={dialog.text} paths={dialog.paths} />
    case 'edit':
      return <EditDialog open={open} mangaId={dialog.mangaId} />
    case 'collection':
      return <CollectionDialog open={open} collection={dialog.collection} addIds={dialog.addIds} />
    case 'tags':
      return <TagsDialog open={open} ids={dialog.ids} />
    case 'currentChapter':
      return <CurrentChapterDialog open={open} mangaId={dialog.mangaId} />
    case 'opds':
      return <OpdsDialog open={open} sourceId={dialog.sourceId} />
    case 'source':
      return <SourceDialog open={open} text={dialog.text} reviewId={dialog.reviewId} />
    case 'confirm':
      return <ConfirmDialog open={open} options={dialog.options} resolve={dialog.resolve} />
  }
}

interface ConfirmDialogProps {
  open: boolean
  options: ConfirmOptions
  resolve: (result: { option: boolean } | null) => void
}

function ConfirmDialog({ open, options, resolve }: ConfirmDialogProps) {
  const [option, setOption] = useState(options.option?.initial ?? false)
  const answered = useRef(false)
  const answer = (result: { option: boolean } | null) => {
    if (answered.current) return
    answered.current = true
    closeDialog()
    resolve(result)
  }
  // Another dialog taking its place also counts as "no".
  useEffect(() => {
    if (!open && !answered.current) {
      answered.current = true
      resolve(null)
    }
  }, [open, resolve])

  return (
    <Dialog
      open={open}
      onClose={() => answer(null)}
      title={options.title}
      description={options.body}
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={() => answer(null)}>
            Cancel
          </Button>
          <Button variant={options.danger ? 'danger' : 'primary'} autoFocus onClick={() => answer({ option })}>
            {options.confirmLabel}
          </Button>
        </>
      }
    >
      {options.option && (
        <Checkbox label={options.option.label} checked={option} onChange={setOption}>
          {options.option.label}
        </Checkbox>
      )}
    </Dialog>
  )
}
