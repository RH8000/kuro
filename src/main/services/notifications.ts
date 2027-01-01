import type { Settings } from '@shared/settings'
import type { AppNotification, NotificationKind } from '@shared/types'
import type { EventHub } from '../core/events'
import type { DbClient } from '../db/database'
import type { SettingsService } from './settings'

const SWITCHES: Record<NotificationKind, keyof Settings['notifications'] | null> = {
  new_chapters: 'newChapters',
  manga_update: 'mangaUpdates',
  download_complete: 'downloadsCompleted',
  download_failed: 'downloadsFailed',
  app_update: 'appUpdates',
  goal: 'goals',
  info: null
}

/** The notification centre, plus optional Windows notifications. */
export class NotificationService {
  /** Shows a Windows notification. Set by the window layer, which knows how. */
  showDesktop: ((notification: AppNotification) => void) | null = null
  isReading: () => boolean = () => false

  constructor(
    private readonly db: DbClient,
    private readonly settings: SettingsService,
    private readonly events: EventHub
  ) {}

  async push(
    kind: NotificationKind,
    title: string,
    body: string,
    mangaId: string | null = null,
    chapterId: string | null = null
  ): Promise<void> {
    const { notifications } = this.settings.current
    const name = SWITCHES[kind]
    if (name && !notifications[name]) return
    const notification = await this.db.system.notify(kind, title, body, mangaId, chapterId)
    this.events.emit('notification:new', notification)
    this.events.changed(['notifications'])
    if (notifications.desktop && !(notifications.quietWhileReading && this.isReading())) {
      this.showDesktop?.(notification)
    }
  }
}
