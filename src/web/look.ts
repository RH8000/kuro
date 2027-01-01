/** Keeps the colours somebody has chosen in the browser, so that the next visit begins in them before the library has answered. */

import { activeTheme, usePreferences } from '@/lib/settings'

/** Read by the script in index.html. */
const KEY = 'kuro.look'
const COLORS = ['--k-bg', '--k-text', '--k-accent']

function remember(): void {
  const { style } = document.documentElement
  const { scheme } = activeTheme(usePreferences.getState())
  const colors = Object.fromEntries(COLORS.map((name) => [name, style.getPropertyValue(name)]))
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = colors['--k-bg']!
  try {
    localStorage.setItem(KEY, JSON.stringify({ scheme, colors }))
  } catch {
    // Then the next visit begins in the usual colours.
  }
}

export function startLook(): void {
  remember()
  usePreferences.subscribe((state, previous) => {
    if (state.settings.appearance !== previous.settings.appearance || state.themes !== previous.themes || state.previewTheme !== previous.previewTheme) remember()
  })
}
