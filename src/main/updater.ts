/**
 * Updates for Kuro itself. They need a place to come from: until UPDATE_FEED_URL is filled in at
 * build time, nothing is contacted and the interface says so.
 */

import { APP_NAME, UPDATE_FEED_URL } from '@shared/app-info'
import { toAppError } from '@shared/errors'
import type { UpdateState } from '@shared/types'
import type { AppUpdater } from 'electron-updater'
import type { EventHub } from './core/events'
import { log } from './core/log'
import type { NotificationService } from './services/notifications'

const DAY = 86_400_000

export class AppUpdates {
  private current: UpdateState = { status: 'unconfigured', version: null, progress: null, message: null }
  private updater: AppUpdater | null = null
  private timers: NodeJS.Timeout[] = []

  constructor(
    private readonly events: EventHub,
    private readonly notifications: NotificationService,
    private readonly options: { isPackaged: boolean; isPortable: boolean; isOnline: () => boolean; enabled: () => boolean }
  ) {
    if (!UPDATE_FEED_URL) this.current.message = 'This build has no update address, so new versions are installed by hand.'
    else if (options.isPortable) this.current.message = 'The portable version is updated by replacing its file.'
    else if (!options.isPackaged) this.current.message = 'Updates only apply to the installed app.'
    else this.current = { ...this.current, status: 'idle' }
  }

  state(): UpdateState {
    return this.current
  }

  start(): void {
    if (this.current.status === 'unconfigured') return
    const check = () => {
      if (this.options.enabled() && this.options.isOnline()) void this.check()
    }
    this.timers = [setTimeout(check, 45_000), setInterval(check, DAY)]
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
  }

  async check(): Promise<UpdateState> {
    if (['unconfigured', 'checking', 'downloading', 'ready'].includes(this.current.status)) return this.current
    this.set({ status: 'checking', version: null, progress: null, message: null })
    try {
      const updater = await this.connect()
      await updater.checkForUpdates()
    } catch (error) {
      log.warn('updates', 'app update check failed', error)
      this.set({ status: 'error', version: null, progress: null, message: toAppError(error).message.split('\n')[0]! })
    }
    return this.current
  }

  install(): void {
    if (this.current.status === 'ready') this.updater?.quitAndInstall()
  }

  private async connect(): Promise<AppUpdater> {
    if (this.updater) return this.updater
    const { autoUpdater } = (await import('electron-updater')).default
    autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED_URL })
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.logger = null
    autoUpdater.on('update-not-available', () => this.set({ status: 'current', version: null, progress: null, message: null }))
    autoUpdater.on('update-available', ({ version }) => this.set({ status: 'available', version, progress: null, message: null }))
    autoUpdater.on('download-progress', ({ percent }) =>
      this.set({ ...this.current, status: 'downloading', progress: Math.round(percent) })
    )
    autoUpdater.on('update-downloaded', ({ version }) => {
      this.set({ status: 'ready', version, progress: 100, message: null })
      void this.notifications.push('app_update', `${APP_NAME} ${version} is ready`, 'Restart to finish updating.')
    })
    autoUpdater.on('error', (error) =>
      this.set({ status: 'error', version: null, progress: null, message: error.message.split('\n')[0]! })
    )
    this.updater = autoUpdater
    return autoUpdater
  }

  private set(state: UpdateState): void {
    this.current = state
    this.events.emit('updates:state', state)
  }
}
