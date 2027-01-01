import { create } from 'zustand'
import { AppError } from '@shared/errors'
import { messageOf } from './api'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  title: string
  body?: string
  action?: { label: string; run: () => void }
}

interface Toasts {
  items: Toast[]
}

export const useToasts = create<Toasts>()(() => ({ items: [] }))

let nextId = 1

export function dismissToast(id: number): void {
  useToasts.setState(({ items }) => ({ items: items.filter((item) => item.id !== id) }))
}

/** Takes away whatever only says that something worked. */
export function clearNotes(): void {
  useToasts.setState(({ items }) => ({ items: items.filter(({ kind, action }) => kind === 'error' || action) }))
}

function show(kind: Toast['kind'], title: string, options: Pick<Toast, 'body' | 'action'> = {}): number {
  const id = nextId++
  useToasts.setState(({ items }) => ({
    // Repeating a message replaces the old one instead of stacking up.
    items: [...items.filter((item) => item.title !== title || item.body !== options.body), { id, kind, title, ...options }].slice(-4)
  }))
  setTimeout(() => dismissToast(id), options.action ? 8000 : kind === 'error' ? 6500 : 3800)
  return id
}

export const toast = {
  info: (title: string, options?: Pick<Toast, 'body' | 'action'>) => show('info', title, options),
  success: (title: string, options?: Pick<Toast, 'body' | 'action'>) => show('success', title, options),
  /** Says why something failed. Cancelling something is not a failure. */
  error: (error: unknown, title?: string) => {
    if (error instanceof AppError && error.code === 'cancelled') return
    show('error', title ?? messageOf(error), title ? { body: messageOf(error) } : {})
  }
}

/** Runs an action and reports a failure as a toast. Returns undefined when it failed. */
export async function attempt<T>(work: Promise<T>, title?: string): Promise<T | undefined> {
  try {
    return await work
  } catch (error) {
    toast.error(error, title)
    return undefined
  }
}

/** For requests that answer with a message instead of throwing: exports, sign-ins and the like. */
export async function report(work: Promise<{ ok: boolean; message: string | null }>): Promise<boolean> {
  const result = await attempt(work)
  if (!result?.message) return result?.ok ?? false
  if (result.ok) toast.success(result.message)
  else toast.error(new Error(result.message))
  return result.ok
}
