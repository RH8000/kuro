/** Where somebody can go from everywhere. The sidebar lists these places, and on phones the bar along the bottom. */

import { ChartColumn, Compass, Download, Heart, History, House, Layers, LibraryBig, Plug, Search, Settings, ShieldCheck, type LucideIcon } from 'lucide-react'
import { useIsAdmin } from '@/lib/account'
import { useNavigation, type PageName, type Route } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'

export interface Place {
  route: Route
  label: string
  ja: string
  icon: LucideIcon
}

export const MAIN: Place[] = [
  { route: { page: 'home' }, label: 'Home', ja: 'ホーム', icon: House },
  { route: { page: 'discover' }, label: 'Discover', ja: '発見', icon: Compass },
  { route: { page: 'search', text: '' }, label: 'Search', ja: '検索', icon: Search },
  { route: { page: 'library' }, label: 'My Library', ja: '本棚', icon: LibraryBig }
]

export const PERSONAL: Place[] = [
  { route: { page: 'favourites' }, label: 'Favourites', ja: 'お気に入り', icon: Heart },
  { route: { page: 'history' }, label: 'History', ja: '履歴', icon: History },
  ...(isWeb ? [] : [{ route: { page: 'downloads' }, label: 'Downloads', ja: '保存済み', icon: Download } as const]),
  { route: { page: 'statistics' }, label: 'Statistics', ja: '記録', icon: ChartColumn }
]

const MANAGEMENT: Place[] = [
  { route: { page: 'sources' }, label: 'Sources', ja: '配信元', icon: Plug },
  { route: { page: 'collections' }, label: 'Collections', ja: 'コレクション', icon: Layers },
  { route: { page: 'settings', section: 'general' }, label: 'Settings', ja: '設定', icon: Settings }
]
const ADMINISTRATION: Place = { route: { page: 'admin', section: 'sources' }, label: 'Administration', ja: '管理', icon: ShieldCheck }

/** Only whoever runs a website has all of them. */
export function useManagement(): Place[] {
  const isAdmin = useIsAdmin()
  return isAdmin ? [...MANAGEMENT, ADMINISTRATION] : MANAGEMENT
}

const PARENTS: Partial<Record<PageName, PageName>> = { opds: 'sources', source: 'sources', collection: 'collections' }
const PAGES = new Set([...MAIN, ...PERSONAL, ...MANAGEMENT, ADMINISTRATION].map(({ route }) => route.page))

/** Inside a series, this stays the place it was opened from. */
export function useActivePage(): PageName | null {
  return useNavigation(({ entries, index }) => {
    for (let i = index; i >= 0; i--) {
      const { page } = entries[i]!.route
      const shown = PARENTS[page] ?? page
      if (PAGES.has(shown)) return shown
      if (page === 'profile') return null
    }
    return null
  })
}
