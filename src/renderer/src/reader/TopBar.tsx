import { ArrowLeft, Bookmark, ChevronDown, Ellipsis, EyeOff, Maximize, Minimize, SlidersHorizontal, WifiOff } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { chapterName } from '@shared/chapters'
import type { ReaderMode } from '@shared/settings'
import type { ReaderPayload } from '@shared/types'
import { cn } from '@/lib/cn'
import { READER_MODES } from '@/lib/reader-options'
import { useSection } from '@/lib/settings'
import { useShortcutLabel } from '@/lib/shortcuts'
import { BESIDE_WINDOW_BUTTONS, toggleFullscreen, useWindow } from '@/lib/window'
import { IconButton } from '@/ui/Button'
import { openMenu, type MenuItem } from '@/ui/Menu'
import { Popover } from '@/ui/Popover'
import { Tooltip } from '@/ui/Tooltip'

export type PanelName = 'chapters' | 'settings'

interface TopBarProps {
  payload: ReaderPayload
  visible: boolean
  onHover: (over: boolean) => void
  mode: ReaderMode
  onMode: (mode: ReaderMode) => void
  bookmarked: boolean
  onBookmark: () => void
  onLeave: () => void
  onSeries: () => void
  menu: () => MenuItem[]
  panel: PanelName | null
  onPanel: (panel: PanelName | null) => void
  chapters: ReactNode
  settings: ReactNode
}

export function TopBar({ payload, visible, onHover, mode, onMode, bookmarked, onBookmark, onLeave, onSeries, menu, panel, onPanel, chapters, settings }: TopBarProps) {
  const { manga, chapter, origin } = payload
  const fullscreen = useWindow((state) => state.fullscreen)
  const online = useWindow((state) => state.online)
  const { privateMode } = useSection('privacy')
  const keys = { exit: useShortcutLabel('exit'), bookmark: useShortcutLabel('bookmark'), fullscreen: useShortcutLabel('fullscreen') }
  const reading = READER_MODES.find((option) => option.value === mode)!
  const named = chapter.number !== null || chapter.volume !== null

  return (
    <motion.header
      inert={!visible}
      initial={false}
      animate={{ y: visible ? 0 : -18, opacity: visible ? 1 : 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      className={cn(
        'absolute inset-x-0 top-0 z-30 flex h-(--k-topbar) items-center gap-1 border-b border-line pl-3 text-ink frosted',
        // The window must not be dragged by a bar nobody can see.
        visible ? 'drag' : 'pointer-events-none'
      )}
      style={{ paddingRight: BESIDE_WINDOW_BUTTONS }}
    >
      <IconButton icon={ArrowLeft} label="Leave the reader" shortcut={fullscreen ? undefined : keys.exit} onClick={onLeave} />
      <div className="ml-1.5 flex min-w-0 flex-col items-start">
        <button type="button" onClick={onSeries} className="no-drag max-w-full truncate rounded text-xs text-muted transition-colors hover:text-ink">
          {manga.title}
        </button>
        <Popover
          open={panel === 'chapters'}
          onOpenChange={(open) => onPanel(open ? 'chapters' : null)}
          title="Chapters"
          align="start"
          gap={18}
          forgetFocus
          className="h-128 w-92"
          trigger={
            <button type="button" className="no-drag group flex max-w-full items-center gap-1 rounded text-sm font-medium">
              <span className="truncate">
                {chapterName(chapter)}
                {named && chapter.title && <span className="font-normal text-muted"> · {chapter.title}</span>}
              </span>
              <ChevronDown size={15} className="shrink-0 text-faint transition-colors group-hover:text-ink" />
            </button>
          }
        >
          {chapters}
        </Popover>
      </div>
      <div className="min-w-4 flex-1" />

      {!online && origin === 'online' && (
        <Tooltip label="You’re offline. Pages that have already been loaded can still be read.">
          <span className="no-drag mr-1 flex items-center gap-1.5 text-xs text-warning">
            <WifiOff size={15} /> Offline
          </span>
        </Tooltip>
      )}
      {privateMode && (
        <Tooltip label="Private reading is on: nothing you read is recorded.">
          <span className="no-drag mr-1 flex h-7 items-center gap-1.5 rounded-lg bg-ink/8 px-2 text-xs">
            <EyeOff size={14} /> Private
          </span>
        </Tooltip>
      )}

      <Tooltip label="Reading direction">
        <button
          type="button"
          aria-label={`Reading direction: ${reading.label}`}
          onClick={(event) => openMenu(event, () => READER_MODES.map(({ value, label, hint, icon }) => ({ label, hint: value === mode ? undefined : hint, icon, checked: value === mode, onSelect: () => onMode(value) })))}
          className="no-drag flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-[0.8125rem] font-medium text-muted transition-colors hover:bg-ink/6 hover:text-ink"
        >
          <reading.icon size={17} /> <span className="max-[860px]:hidden">{reading.label}</span>
        </button>
      </Tooltip>
      <IconButton icon={Bookmark} label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'} shortcut={keys.bookmark} active={bookmarked} iconClassName={bookmarked ? 'fill-current' : undefined} onClick={onBookmark} />
      <Popover
        open={panel === 'settings'}
        onOpenChange={(open) => onPanel(open ? 'settings' : null)}
        title="Reader settings"
        gap={18}
        forgetFocus
        className="w-96"
        trigger={<IconButton icon={SlidersHorizontal} label="Reader settings" active={panel === 'settings'} />}
      >
        {settings}
      </Popover>
      <IconButton icon={fullscreen ? Minimize : Maximize} label={fullscreen ? 'Leave fullscreen' : 'Fullscreen'} shortcut={keys.fullscreen} onClick={toggleFullscreen} />
      <IconButton icon={Ellipsis} label="More" onClick={(event) => openMenu(event, menu)} />
    </motion.header>
  )
}
