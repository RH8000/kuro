import {
  ChartColumn,
  Compass,
  Download,
  Heart,
  History,
  House,
  Layers,
  LibraryBig,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Search,
  Settings,
  type LucideIcon
} from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { APP_NAME } from '@shared/app-info'
import { Logo } from '@/components/Logo'
import { Avatar } from '@/components/Avatar'
import { cn } from '@/lib/cn'
import { navigation, useEntryKey, useNavigation, type PageName, type Route } from '@/lib/navigation'
import { useDownloads } from '@/lib/query'
import { updateSettings, usePreferences, useProfile, useSection } from '@/lib/settings'
import { useShortcutLabel, useShortcuts } from '@/lib/shortcuts'
import { IconButton } from '@/ui/Button'
import { Ja } from '@/ui/Dialog'
import { Tooltip } from '@/ui/Tooltip'

interface NavItem {
  route: Route
  label: string
  ja: string
  icon: LucideIcon
}

const SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Main',
    items: [
      { route: { page: 'home' }, label: 'Home', ja: 'ホーム', icon: House },
      { route: { page: 'discover' }, label: 'Discover', ja: '発見', icon: Compass },
      { route: { page: 'search', text: '' }, label: 'Search', ja: '検索', icon: Search },
      { route: { page: 'library' }, label: 'My Library', ja: '本棚', icon: LibraryBig }
    ]
  },
  {
    label: 'Personal',
    items: [
      { route: { page: 'favourites' }, label: 'Favourites', ja: 'お気に入り', icon: Heart },
      { route: { page: 'history' }, label: 'History', ja: '履歴', icon: History },
      { route: { page: 'downloads' }, label: 'Downloads', ja: '保存済み', icon: Download },
      { route: { page: 'statistics' }, label: 'Statistics', ja: '記録', icon: ChartColumn }
    ]
  },
  {
    label: 'Management',
    items: [
      { route: { page: 'sources' }, label: 'Sources', ja: '配信元', icon: Plug },
      { route: { page: 'collections' }, label: 'Collections', ja: 'コレクション', icon: Layers },
      { route: { page: 'settings', section: 'general' }, label: 'Settings', ja: '設定', icon: Settings }
    ]
  }
]

const PARENTS: Partial<Record<PageName, PageName>> = { opds: 'sources', source: 'sources', collection: 'collections' }
const PAGES = new Set(SECTIONS.flatMap((section) => section.items.map((item) => item.route.page)))

/** Inside a series, the sidebar keeps pointing at the place it was opened from. */
function useActivePage(): PageName | null {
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

function useActiveDownloads(): number {
  const { data } = useDownloads()
  return data?.items.filter((item) => item.status === 'queued' || item.status === 'downloading').length ?? 0
}

/** Leave the page enough space at every text size. A temporary expansion floats over it. */
function useSidebar() {
  const { sidebarCollapsed, sidebarWidth, fontSize } = useSection('appearance')
  const entry = useEntryKey()
  const [expanded, setExpanded] = useState(false)
  const query = useMemo(() => {
    const media = window.matchMedia(`(width < ${sidebarWidth + 640 * fontSize / 14}px)`)
    return {
      matches: () => media.matches,
      subscribe: (change: () => void) => {
        media.addEventListener('change', change)
        return () => media.removeEventListener('change', change)
      }
    }
  }, [sidebarWidth, fontSize])
  const narrow = useSyncExternalStore(query.subscribe, query.matches)
  const collapsed = narrow ? !expanded : sidebarCollapsed
  const toggle = () => {
    if (narrow) setExpanded(!expanded)
    else void updateSettings({ appearance: { sidebarCollapsed: !collapsed } })
  }
  useShortcuts({ toggleSidebar: toggle })
  useEffect(() => setExpanded(false), [narrow, entry])
  useEffect(() => {
    if (!expanded) return
    const leave = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest('nav[aria-label="Main"]')) setExpanded(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('pointerdown', leave, true)
    window.addEventListener('focusin', leave)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', leave, true)
      window.removeEventListener('focusin', leave)
      window.removeEventListener('keydown', key)
    }
  }, [expanded])
  return { narrow, collapsed, sidebarWidth, toggle }
}

export function Sidebar() {
  const { narrow, collapsed, sidebarWidth, toggle } = useSidebar()
  const active = useActivePage()
  const profile = useProfile()
  const version = usePreferences((state) => state.app.version)
  const downloads = useActiveDownloads()
  const toggleLabel = useShortcutLabel('toggleSidebar')

  return (
    <div className={cn('relative z-40 h-full shrink-0', narrow && 'w-[68px]')}>
    <motion.nav
      aria-label="Main"
      initial={false}
      animate={{ width: collapsed ? 68 : sidebarWidth }}
      transition={{ type: 'spring', stiffness: 420, damping: 40 }}
      className={cn('relative flex h-full flex-col overflow-hidden border-r border-line bg-sidebar', narrow && !collapsed && 'shadow-pop')}
    >
      <div className={cn('drag flex h-(--k-topbar) shrink-0 items-center gap-2.5', collapsed ? 'justify-center' : 'pl-5')}>
        <Logo size={28} className="shrink-0" />
        {!collapsed && <span className="text-[1.0625rem] font-semibold tracking-tight">{APP_NAME}</span>}
      </div>

      <div className={cn('flex min-h-0 flex-1 flex-col gap-5 overflow-x-hidden overflow-y-auto py-3 no-scrollbar', collapsed ? 'px-[12px]' : 'px-3')}>
        {SECTIONS.map((section) => (
          <div key={section.label}>
            <div className="flex h-6 items-center px-2.5">
              {collapsed ? (
                <span className="h-px w-full bg-line" />
              ) : (
                <span className="text-xs font-medium text-faint">{section.label}</span>
              )}
            </div>
            <ul className="mt-1 flex flex-col gap-0.5">
              {section.items.map((item) => (
                <li key={item.label}>
                  <NavButton
                    item={item}
                    active={active === item.route.page}
                    collapsed={collapsed}
                    count={item.route.page === 'downloads' ? downloads : 0}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className={cn('flex shrink-0 items-center gap-1 border-t border-line p-3', collapsed && 'flex-col')}>
        <Tooltip label="Your profile" side="right">
          <button
            type="button"
            aria-label="Your profile"
            onClick={() => navigation.go({ page: 'profile' })}
            className="flex min-w-0 flex-1 items-center justify-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-ink/6"
          >
            <Avatar profile={profile} size={32} />
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8125rem] leading-tight font-medium">{profile.username}</span>
                <span className="block text-xs text-faint">Version {version}</span>
              </span>
            )}
          </button>
        </Tooltip>
        <IconButton
          icon={collapsed ? PanelLeftOpen : PanelLeftClose}
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          shortcut={toggleLabel}
          tooltipSide="right"
          size="sm"
          onClick={toggle}
        />
      </div>
    </motion.nav>
    </div>
  )
}

function NavButton({ item, active, collapsed, count }: { item: NavItem; active: boolean; collapsed: boolean; count: number }) {
  const { icon: Icon, label, ja, route } = item
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={() => navigation.go(route)}
      className={cn(
        'group relative flex h-9 w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm transition-colors',
        collapsed && 'justify-center px-0',
        active ? 'font-medium text-ink' : 'text-muted hover:bg-ink/5 hover:text-ink'
      )}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          transition={{ type: 'spring', stiffness: 520, damping: 42 }}
          className="absolute inset-0 rounded-[10px] bg-ink/8"
        >
          {/* One of the four drops from the logo. */}
          <span className="absolute top-1/2 -left-px h-4 w-1 -translate-y-1/2 -skew-y-12 rounded-full bg-accent" />
        </motion.span>
      )}
      <Icon size={18} strokeWidth={active ? 2.2 : 1.9} className={cn('relative shrink-0', active && 'text-accent-text')} />
      {!collapsed && (
        <>
          <span className="relative truncate">{label}</span>
          {count > 0 ? (
            <span className="relative ml-auto rounded-md bg-accent/20 px-1.5 text-xs leading-5 font-medium text-accent-text tabular-nums">{count}</span>
          ) : (
            <Ja className="relative ml-auto truncate opacity-0 transition-opacity group-hover:opacity-100">{ja}</Ja>
          )}
        </>
      )}
      {collapsed && count > 0 && <span className="absolute top-1.5 right-2 size-2 rounded-full bg-accent" />}
    </button>
  )
  return collapsed ? (
    <Tooltip label={label} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  )
}
