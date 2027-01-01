import { Bell, BookPlus, CheckCheck, CircleAlert, Download, Info, RefreshCw, Sparkles, Target, Trash2, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { formatRelative } from '@shared/format'
import type { AppNotification, NotificationKind } from '@shared/types'
import { Cover } from '@/components/Cover'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { navigation } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { useNotifications } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { IconButton } from '@/ui/Button'
import { Ja } from '@/ui/Dialog'
import { Popover } from '@/ui/Popover'

const ICONS: Record<NotificationKind, LucideIcon> = {
  new_chapters: BookPlus,
  manga_update: RefreshCw,
  download_complete: Download,
  download_failed: CircleAlert,
  app_update: Sparkles,
  goal: Target,
  info: Info
}

export function Notifications() {
  const [open, setOpen] = useState(false)
  const { data: items = [] } = useNotifications()
  const unread = items.filter((item) => !item.read).length

  const follow = (item: AppNotification) => {
    setOpen(false)
    if (item.chapterId) navigation.read(item.chapterId)
    else if (item.mangaId) navigation.openManga(item.mangaId)
    else if (item.kind === 'download_complete' || item.kind === 'download_failed') navigation.go({ page: 'downloads' })
    else if (item.kind === 'goal') navigation.go({ page: 'statistics' })
    else if (item.kind === 'app_update') navigation.go({ page: 'settings', section: 'about' })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // They count as seen once the list has been closed again.
        if (!next && unread) void attempt(call('notifications.markRead', { ids: null }))
      }}
      title="Notifications"
      titled
      className="w-96"
      trigger={
        <button
          type="button"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          className="no-drag relative grid size-9 max-sm:size-11 place-items-center rounded-[10px] text-muted transition-colors hover:bg-ink/6 hover:text-ink data-[state=open]:bg-ink/8 data-[state=open]:text-ink"
        >
          <Bell size={18} />
          {unread > 0 && (
            <span className="absolute top-1 right-1 max-sm:top-1.5 max-sm:right-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] leading-4 font-semibold text-on-accent tabular-nums">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      }
    >
      <header className="sticky top-0 z-10 flex h-13 items-center justify-between border-b border-line bg-raised pr-2 pl-4">
        <h2 className="flex items-baseline gap-2 font-semibold">
          Notifications <Ja>お知らせ</Ja>
        </h2>
        {items.length > 0 && (
          <div className="flex">
            {unread > 0 && (
              <IconButton icon={CheckCheck} label="Mark all as read" size="sm" onClick={() => void attempt(call('notifications.markRead', { ids: null }))} />
            )}
            <IconButton icon={Trash2} label="Clear all" size="sm" onClick={() => void attempt(call('notifications.clear'))} />
          </div>
        )}
      </header>
      {items.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-muted">New chapters{isWeb ? '' : ', finished downloads'} and reached goals will show up here.</p>
      ) : (
        <ul className="max-h-[60vh] min-h-0 overflow-y-auto p-1.5 max-sm:max-h-none max-sm:px-2.5">
          {items.map((item) => {
            const Icon = ICONS[item.kind]
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => follow(item)}
                  className="relative flex w-full gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-ink/6"
                >
                  {item.cover ? (
                    <Cover src={item.cover} title="" size="small" className="h-14 w-9.5 shrink-0 rounded-md" />
                  ) : (
                    <span className={cn('grid size-9.5 shrink-0 place-items-center rounded-[10px] bg-ink/6', item.kind === 'download_failed' ? 'text-danger' : 'text-accent-text')}>
                      <Icon size={17} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.title}</span>
                    <span className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-snug text-muted">{item.body}</span>
                    <span className="mt-1 block text-xs text-faint">{formatRelative(item.createdAt)}</span>
                  </span>
                  {!item.read && <span aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" />}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Popover>
  )
}
