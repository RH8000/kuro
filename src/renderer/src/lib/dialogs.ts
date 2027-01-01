/** Dialogs can be opened from anywhere: a menu, a shortcut, a dropped file. */

import { create } from 'zustand'
import type { Collection } from '@shared/types'
import { clearNotes } from './toast'

export interface ConfirmOptions {
  title: string
  body?: string
  confirmLabel: string
  danger?: boolean
  /** An extra choice, such as "also delete downloaded chapters". */
  option?: { label: string; initial: boolean }
}

export type DialogState =
  | { kind: 'import'; tab: 'url' | 'files'; text?: string; paths?: string[] }
  | { kind: 'edit'; mangaId: string }
  | { kind: 'collection'; collection: Collection | null; addIds?: string[] }
  | { kind: 'tags'; ids: string[] }
  | { kind: 'currentChapter'; mangaId: string }
  | { kind: 'opds'; sourceId: string | null }
  /** Adds a source from an address or a file, or takes another look at one that is there already. */
  | { kind: 'source'; text?: string; reviewId?: string }
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (result: { option: boolean } | null) => void }

export const useDialog = create<{ open: DialogState | null }>()(() => ({ open: null }))

export function openDialog(dialog: DialogState): void {
  // They would lie on top of its buttons.
  clearNotes()
  useDialog.setState({ open: dialog })
}

export const closeDialog = (): void => useDialog.setState({ open: null })

/** Asks before doing something that can't be undone. Resolves to null when the answer is no. */
export function confirm(options: ConfirmOptions): Promise<{ option: boolean } | null> {
  return new Promise((resolve) => openDialog({ kind: 'confirm', options, resolve }))
}
