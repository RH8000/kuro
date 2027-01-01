import { useEffect, useRef } from 'react'
import { comboFromEvent, comboLabels, DEFAULT_SHORTCUTS, isCommand, passesWebsite, WEB_SHORTCUTS, type ShortcutId } from '@shared/shortcuts'
import { isWeb } from './platform'
import { currentSettings, useSection } from './settings'

const TYPING = 'input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], [role=combobox]'

/** Menus, panels and dialogs that are open. Ones that are just fading out don't count. */
export const FLOATING = ['menu', 'dialog', 'alertdialog', 'listbox'].map((role) => `[role=${role}]:not([data-state=closed])`).join()

/** Escape also closes tooltips, which should not use up the key for anything else. */
export const closedTooltip = new WeakSet<Event>()

/** Set while someone is recording a new shortcut, so pressing the old one does nothing. */
export const recording = { active: false }

function isTyping(event: KeyboardEvent): boolean {
  return event.target instanceof HTMLElement && event.target.matches(TYPING)
}

/** The keys before anybody changed them. */
export const originalShortcuts = isWeb ? WEB_SHORTCUTS : DEFAULT_SHORTCUTS

type Handlers = Partial<Record<ShortcutId, (event: KeyboardEvent) => void>>

/** Reacts to the person's own key bindings. Handlers may change between renders. */
export function useShortcuts(handlers: Handlers, enabled = true): void {
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (recording.active || (event.defaultPrevented && !closedTooltip.has(event))) return
      const combo = comboFromEvent(event)
      if (!combo) return
      // Plain letters belong to the text field; Ctrl combinations and function keys still work there.
      if (isTyping(event) && !isCommand(combo)) return
      // An open menu or dialog handles its own keys.
      if (document.querySelector(FLOATING) && !/^(?:Ctrl|Alt)\+/.test(combo)) return
      const { shortcuts } = currentSettings()
      for (const [id, handler] of Object.entries(latest.current) as [ShortcutId, (event: KeyboardEvent) => void][]) {
        if (!shortcuts[id]?.includes(combo)) continue
        event.preventDefault()
        handler(event)
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}

/** The first key combination for an action, for tooltips and menus. While a website is open, only some of them get through. */
export function useShortcutLabel(id: ShortcutId, overWebsite = false): string | undefined {
  const combos = useSection('shortcuts')[id]
  const combo = overWebsite ? combos?.find(passesWebsite) : combos?.[0]
  return combo && comboLabels(combo).join(' ')
}
