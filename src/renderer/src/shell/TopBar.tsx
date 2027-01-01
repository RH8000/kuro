import { ChevronLeft, ChevronRight, EyeOff, Plus, WifiOff } from 'lucide-react'
import { APP_NAME } from '@shared/app-info'
import { Avatar } from '@/components/Avatar'
import { Logo } from '@/components/Logo'
import { useOwnName } from '@/lib/account'
import { cn } from '@/lib/cn'
import { openDialog } from '@/lib/dialogs'
import { navigation, useNavigation, useRoute } from '@/lib/navigation'
import { isWeb, useCompact } from '@/lib/platform'
import { updateSettings, useProfile, useSection } from '@/lib/settings'
import { useShortcutLabel } from '@/lib/shortcuts'
import { useWindow } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { Drops } from '@/ui/Drops'
import { Tooltip } from '@/ui/Tooltip'
import { Notifications } from './Notifications'
import { MAIN } from './places'
import { SearchBox } from './SearchBox'

const TASK_LABELS = {
  import: 'Importing',
  'local-scan': 'Reading files',
  'local-import': 'Adding files',
  updates: 'Checking for new chapters',
  'tracker-import': 'Importing your list',
  backup: 'Backing up',
  source: 'Looking at a website'
}

const BAR = 'absolute inset-x-0 top-0 z-30 flex h-(--k-topbar) items-center border-b border-transparent pt-[env(safe-area-inset-top)] transition-[background-color,border-color]'

const importManga = () => openDialog({ kind: 'import', tab: 'url' })

export function TopBar({ scrolled }: { scrolled: boolean }) {
  const compact = useCompact()
  return compact ? <PhoneTopBar scrolled={scrolled} /> : <WideTopBar scrolled={scrolled} />
}

function WideTopBar({ scrolled }: { scrolled: boolean }) {
  const canGoBack = useNavigation((state) => state.index > 0)
  const canGoForward = useNavigation((state) => state.index < state.entries.length - 1)
  const profile = useProfile()
  const name = useOwnName()
  const labels = { back: useShortcutLabel('back'), forward: useShortcutLabel('forward'), import: useShortcutLabel('importManga') }

  return (
    <header
      className={cn(BAR, 'drag gap-1 pl-2 @min-[43rem]/shell:gap-3 @min-[43rem]/shell:pl-5', scrolled && 'border-line frosted')}
      // Leaves room for the window's own buttons.
      style={{ paddingRight: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 12px)' }}
    >
      <div className="flex">
        <IconButton icon={ChevronLeft} label="Back" shortcut={labels.back} disabled={!canGoBack} onClick={navigation.back} />
        <IconButton icon={ChevronRight} label="Forward" shortcut={labels.forward} disabled={!canGoForward} onClick={navigation.forward} />
      </div>
      <SearchBox />
      <div className="min-w-0 flex-1" />
      <Status />

      <Tooltip label={isWeb ? 'Add manga from a link' : 'Add manga from a link or from your files'} shortcut={labels.import}>
        <Button variant="primary" icon={Plus} className="@max-[38rem]/shell:w-9 @max-[38rem]/shell:p-0" onClick={importManga}>
          <span className="@max-[38rem]/shell:sr-only">Import manga</span>
        </Button>
      </Tooltip>
      <Notifications />
      <Tooltip label={name}>
        <button type="button" aria-label="Your profile" onClick={() => navigation.go({ page: 'profile' })} className="no-drag rounded-full transition-transform active:scale-94">
          <Avatar profile={{ ...profile, username: name }} size={30} />
        </button>
      </Tooltip>
    </header>
  )
}

/** Searching and the profile have their own places along the bottom of a phone. */
function PhoneTopBar({ scrolled }: { scrolled: boolean }) {
  const { page } = useRoute()
  const isMain = MAIN.some(({ route }) => route.page === page)
  const back = () => (navigation.canGoBack() ? navigation.back() : navigation.replace({ page: 'home' }))
  return (
    <header className={cn(BAR, 'gap-1 pr-2 pl-3', scrolled && 'border-line frosted')}>
      {isMain ? (
        <span className="flex items-center gap-2.5 pl-1">
          <Logo size={26} className="shrink-0" />
          <span className="text-[1.0625rem] font-semibold tracking-tight">{APP_NAME}</span>
        </span>
      ) : (
        <IconButton icon={ChevronLeft} label="Back" size="lg" onClick={back} className="-ml-1.5" />
      )}
      <div className="min-w-0 flex-1" />
      <Status />
      <IconButton icon={Plus} label="Import manga" size="lg" onClick={importManga} />
      <Notifications />
    </header>
  )
}

/** What is going on at the moment, if anything is. */
function Status() {
  const { privateMode } = useSection('privacy')
  const online = useWindow((state) => state.online)
  const tasks = useWindow((state) => state.tasks)
  const [task] = Object.values(tasks)
  return (
    <>
      {task && (
        <Tooltip label={task.label || TASK_LABELS[task.task]}>
          <span role="status" className="no-drag flex min-w-0 items-center gap-2 text-xs text-muted">
            <Drops size={13} className="text-accent" />
            <span className="hidden truncate min-[1180px]:inline">
              {TASK_LABELS[task.task]}
              {task.total > 1 && ` ${task.done}/${task.total}`}
            </span>
          </span>
        </Tooltip>
      )}
      {!online && (
        <Tooltip label={isWeb ? 'You’re offline. Where you are in a chapter is kept and sent when the connection is back.' : 'You’re offline. Your library, downloads and local files still work.'}>
          <span className="no-drag flex items-center gap-1.5 text-xs text-warning">
            <WifiOff size={15} /> <span className="@max-[56rem]/shell:sr-only">Offline</span>
          </span>
        </Tooltip>
      )}
      {privateMode && (
        <Tooltip label="Private reading is on: nothing you read is recorded. Press to turn it off.">
          <button
            type="button"
            aria-label="Turn private reading off"
            onClick={() => void updateSettings({ privacy: { privateMode: false } })}
            className="no-drag flex h-7 items-center gap-1.5 rounded-lg bg-ink/8 px-2 text-xs text-ink"
          >
            <EyeOff size={14} /> <span className="@max-[56rem]/shell:sr-only">Private</span>
          </button>
        </Tooltip>
      )}
    </>
  )
}
