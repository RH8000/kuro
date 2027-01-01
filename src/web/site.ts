/** What this page knows about the website it belongs to. */

import type { Account, Hello } from '@shared/web-api'
import { create } from 'zustand'
import { useSession } from '@/lib/account'

export type SiteFacts = Omit<Hello, 'account'>

export const useSite = create<SiteFacts>()(() => ({ version: '', build: '', access: 'open', operator: null, contact: null, needsAdmin: false }))

export function setAccount(account: Account): void {
  useSession.setState({ account })
}

/** Takes in what the server has said about itself and about who is here. */
export function meet({ account, ...facts }: Hello): void {
  useSite.setState(facts)
  useSession.setState({ account })
}

const NOTE = 'kuro.note'
let isLeaving = false

/** Set once nothing about this page is worth keeping any more. */
export const isStartingOver = (): boolean => isLeaving

/** Begins again at an address, with everything that belonged to somebody else forgotten. The note is for afterwards. */
export function startOver(path = '/', note: string | null = null): void {
  isLeaving = true
  try {
    sessionStorage.clear()
    if (note) sessionStorage.setItem(NOTE, note)
  } catch {
    // There was nothing to forget.
  }
  window.location.replace(path)
}

/** What there was left to say when the page was loaded again. */
export function takeNote(): string | null {
  try {
    const note = sessionStorage.getItem(NOTE)
    sessionStorage.removeItem(NOTE)
    return note
  } catch {
    return null
  }
}
