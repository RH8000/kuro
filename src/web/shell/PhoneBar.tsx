/** The sidebar of a phone: the four places that matter most along the bottom edge, and the rest behind a fifth button. */

import { ChevronRight, Menu, UserRound, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Avatar } from '@/components/Avatar'
import { useIsGuest, useOwnName, useSession } from '@/lib/account'
import { cn } from '@/lib/cn'
import { navigation, useEntryKey, type Route } from '@/lib/navigation'
import { useProfile } from '@/lib/settings'
import { MAIN, PERSONAL, useActivePage, useManagement } from '@/shell/places'
import { Ja } from '@/ui/Dialog'
import { Sheet } from '@/ui/Sheet'

/** There is no room for two words. */
const SHORT: Record<string, string> = { 'My Library': 'Library' }

export default function PhoneBar() {
  const active = useActivePage()
  const entry = useEntryKey()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [entry])
  const isElsewhere = !MAIN.some(({ route }) => route.page === active)

  const go = (route: Route) => {
    setOpen(false)
    navigation.go(route)
  }
  return (
    <>
      <nav aria-label="Main" className="absolute inset-x-0 bottom-0 z-30 flex h-(--k-bottombar) items-start border-t border-line frosted px-1 pb-[env(safe-area-inset-bottom)]">
        {MAIN.map(({ route, label, icon }) => (
          <BarButton key={label} icon={icon} label={SHORT[label] ?? label} isActive={active === route.page && !open} onClick={() => go(route)} />
        ))}
        <BarButton icon={Menu} label="More" isActive={isElsewhere || open} expanded={open} onClick={() => setOpen(!open)} />
      </nav>
      <Sheet open={open} onClose={() => setOpen(false)} title="More" bare>
        <More go={go} />
      </Sheet>
    </>
  )
}

interface BarButtonProps {
  icon: LucideIcon
  label: string
  isActive: boolean
  expanded?: boolean
  onClick: () => void
}

function BarButton({ icon: Icon, label, isActive, expanded, onClick }: BarButtonProps) {
  return (
    <button
      type="button"
      aria-current={isActive && expanded === undefined ? 'page' : undefined}
      aria-expanded={expanded}
      onClick={onClick}
      className={cn('flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 transition-colors', isActive ? 'text-accent-text' : 'text-muted')}
    >
      <Icon size={21} strokeWidth={isActive ? 2.3 : 1.9} />
      <span className={cn('max-w-full truncate px-0.5 text-[0.6875rem] leading-none', isActive && 'font-medium')}>{label}</span>
    </button>
  )
}

function More({ go }: { go: (route: Route) => void }) {
  const profile = useProfile()
  const name = useOwnName()
  const isGuest = useIsGuest()
  const isNamed = useSession(({ account }) => account?.name !== null)
  const management = useManagement()
  const row = 'flex w-full items-center gap-3.5 rounded-xl px-3 text-left transition-colors active:bg-ink/8'
  return (
    <div className="px-3 pb-4">
      <button type="button" onClick={() => go({ page: 'profile' })} className={cn(row, 'py-2.5')}>
        <Avatar profile={{ ...profile, username: name }} size={42} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-medium">{name}</span>
          <span className="block truncate text-xs text-muted">{isGuest ? 'Your library is only in this browser' : 'Your profile'}</span>
        </span>
        <ChevronRight size={17} className="text-faint" />
      </button>
      <button type="button" onClick={() => go({ page: 'settings', section: 'account' })} className={cn(row, 'h-12')}>
        <UserRound size={19} className="w-10.5 shrink-0 text-accent-text" />
        <span className="text-[0.9375rem]">{isNamed ? 'Your account' : 'Sign in, or keep this library'}</span>
      </button>
      <div className="my-2 h-px bg-line" />
      <ul>
        {[...PERSONAL, ...management].map(({ route, label, ja, icon: Icon }) => (
          <li key={label}>
            <button type="button" onClick={() => go(route)} className={cn(row, 'h-12')}>
              <Icon size={19} className="w-10.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{label}</span>
              <Ja>{ja}</Ja>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
