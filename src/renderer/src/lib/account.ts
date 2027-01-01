/** Who is using Kuro. The app knows only its own profile; on the website there is an account behind it, even for guests. */

import { create } from 'zustand'
import type { Account } from '@shared/web-api'
import { isWeb } from './platform'
import { useProfile } from './settings'

export const useSession = create<{ account: Account | null }>()(() => ({ account: null }))

export const useIsAdmin = (): boolean => useSession(({ account }) => account?.role === 'admin')

/** Somebody who can only open this library in this browser. */
export const useIsGuest = (): boolean => useSession(({ account }) => account !== null && account.name === null)

/** What to call whoever is here. */
export function useOwnName(): string {
  const { username } = useProfile()
  const name = useSession(({ account }) => account?.name)
  return username || name || (isWeb ? 'Guest' : '')
}
