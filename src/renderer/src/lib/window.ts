import { create } from 'zustand'
import type { TaskProgress } from '@shared/types'
import { call, listen } from './api'

interface WindowState {
  fullscreen: boolean
  focused: boolean
  online: boolean
  /** True while the computer is locked or asleep. */
  away: boolean
  /** Long jobs that are running, by kind. */
  tasks: Partial<Record<TaskProgress['task'], TaskProgress>>
}

export const useWindow = create<WindowState>()(() => ({
  fullscreen: false,
  focused: document.hasFocus(),
  online: navigator.onLine,
  away: false,
  tasks: {}
}))

listen('window:state', ({ fullscreen, focused }) => useWindow.setState({ fullscreen, focused }))
listen('system:away', ({ away }) => useWindow.setState({ away }))
listen('task:progress', (progress) =>
  useWindow.setState(({ tasks }) => {
    const { [progress.task]: _finished, ...rest } = tasks
    return { tasks: progress.finished ? rest : { ...tasks, [progress.task]: progress } }
  })
)
window.addEventListener('online', () => useWindow.setState({ online: true }))
window.addEventListener('offline', () => useWindow.setState({ online: false }))

/** Room for the window's own buttons at the end of a bar along the top. */
export const BESIDE_WINDOW_BUTTONS = 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 12px)'

export const isFullscreen = (): boolean => useWindow.getState().fullscreen

export function setFullscreen(fullscreen: boolean): void {
  void call('window.setFullscreen', { fullscreen })
}

export const toggleFullscreen = (): void => setFullscreen(!isFullscreen())

/** The window buttons float over the page; only their colour changes. */
export function setTitleBarSymbols(symbolColor: string): void {
  void call('window.setTitleBar', { color: '#00000000', symbolColor }).catch(() => undefined)
}
