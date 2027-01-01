import { FolderOpen, Link2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { closeDialog } from '@/lib/dialogs'
import { Segmented } from '@/ui/Controls'
import { Dialog } from '@/ui/Dialog'
import { FileImport } from './import/FileImport'
import { UrlImport } from './import/UrlImport'

interface ImportDialogProps {
  open: boolean
  tab: 'url' | 'files'
  text?: string
  paths?: string[]
}

export function ImportDialog({ open, tab: initial, text, paths }: ImportDialogProps) {
  const [tab, setTab] = useState(initial)
  /** Once something has been found, closing by accident should not throw it away. */
  const [busy, setBusy] = useState(false)

  return (
    <Dialog open={open} onClose={closeDialog} title="Import manga" ja="追加" sticky={busy} className="max-w-2xl">
      {!busy && !__WEB__ && (
        <Segmented
          label="Where from"
          value={tab}
          onChange={setTab}
          className="mb-5 flex"
          options={[
            { value: 'url', label: 'From a link', icon: Link2 },
            { value: 'files', label: 'From your files', icon: FolderOpen }
          ]}
        />
      )}
      {__WEB__ || tab === 'url' ? <UrlImport initialText={text} onBusy={setBusy} /> : <FileImport initialPaths={paths} onBusy={setBusy} />}
    </Dialog>
  )
}

/** A bar of buttons that stays at the bottom of a dialog while its content scrolls. */
export const DialogActions = ({ children }: { children: ReactNode }) => (
  <div className="sticky -bottom-6 z-10 -mx-6 mt-6 -mb-6 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-6 py-4 max-sm:-mx-5 max-sm:px-5">{children}</div>
)
