/** Puts Kuro on a Home Screen or among the apps of a computer, where the browser can do that. Has to listen from the start. */

import { create } from 'zustand'

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>
}

const isStandalone = (): boolean => window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true

/** iPads say that they are Macs, but no Mac has a touch screen. */
export const isApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

export const useInstall = create<{ prompt: InstallPrompt | null; isInstalled: boolean }>()(() => ({ prompt: null, isInstalled: isStandalone() }))

window.addEventListener('beforeinstallprompt', (event) => {
  // Without this, some browsers put a banner over the page.
  event.preventDefault()
  useInstall.setState({ prompt: event as InstallPrompt })
})
window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null, isInstalled: true }))

export async function install(): Promise<void> {
  const { prompt } = useInstall.getState()
  // Each of them only works once. The browser sends another one if somebody says no.
  useInstall.setState({ prompt: null })
  await prompt?.prompt()
}
