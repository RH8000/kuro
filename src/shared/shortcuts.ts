/**
 * Keyboard shortcuts. A combination is written as modifiers followed by a key, for example
 * `Ctrl+Shift+F`, `Space` or `Plus`. Every action can hold any number of combinations.
 */

export type ShortcutScope = 'global' | 'reader'

export type ShortcutId =
  | 'search'
  | 'favourite'
  | 'importManga'
  | 'library'
  | 'settings'
  | 'back'
  | 'forward'
  | 'toggleSidebar'
  | 'pageLeft'
  | 'pageRight'
  | 'scrollUp'
  | 'scrollDown'
  | 'nextPage'
  | 'previousPage'
  | 'firstPage'
  | 'lastPage'
  | 'nextChapter'
  | 'previousChapter'
  | 'bookmark'
  | 'fullscreen'
  | 'exit'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'toggleInterface'
  | 'immersion'

export type ShortcutMap = Record<ShortcutId, string[]>

export interface ShortcutDefinition {
  id: ShortcutId
  scope: ShortcutScope
  label: string
  description: string
  keys: string[]
  /** In a browser, where some of the usual ones already mean something else. */
  web?: string[]
}

export const SHORTCUTS: ShortcutDefinition[] = [
  { id: 'search', scope: 'global', label: 'Search', description: 'Focus the search bar', keys: ['Ctrl+F'], web: ['Slash', 'Ctrl+K'] },
  { id: 'favourite', scope: 'global', label: 'Favourite', description: 'Favourite the open manga', keys: ['Ctrl+D'], web: ['Shift+F'] },
  { id: 'importManga', scope: 'global', label: 'Import manga', description: 'Open the import window', keys: ['Ctrl+I'], web: ['Shift+I'] },
  { id: 'library', scope: 'global', label: 'Library', description: 'Go to My Library', keys: ['Ctrl+L'], web: ['Shift+L'] },
  { id: 'settings', scope: 'global', label: 'Settings', description: 'Open Settings', keys: ['Ctrl+Comma'] },
  { id: 'back', scope: 'global', label: 'Back', description: 'Go to the previous screen', keys: ['Alt+ArrowLeft'] },
  { id: 'forward', scope: 'global', label: 'Forward', description: 'Go to the next screen', keys: ['Alt+ArrowRight'] },
  { id: 'toggleSidebar', scope: 'global', label: 'Collapse sidebar', description: 'Show or hide sidebar labels', keys: ['Ctrl+B'] },
  { id: 'fullscreen', scope: 'global', label: 'Fullscreen', description: 'Enter or leave fullscreen', keys: ['F', 'F11'] },
  { id: 'pageLeft', scope: 'reader', label: 'Page left', description: 'Turn towards the left, following the reading direction', keys: ['ArrowLeft'] },
  { id: 'pageRight', scope: 'reader', label: 'Page right', description: 'Turn towards the right, following the reading direction', keys: ['ArrowRight'] },
  { id: 'scrollUp', scope: 'reader', label: 'Scroll up', description: 'Scroll the page up', keys: ['ArrowUp'] },
  { id: 'scrollDown', scope: 'reader', label: 'Scroll down', description: 'Scroll the page down', keys: ['ArrowDown'] },
  { id: 'nextPage', scope: 'reader', label: 'Next page', description: 'Go to the next page', keys: ['Space', 'PageDown'] },
  { id: 'previousPage', scope: 'reader', label: 'Previous page', description: 'Go to the previous page', keys: ['Shift+Space', 'PageUp'] },
  { id: 'firstPage', scope: 'reader', label: 'First page', description: 'Jump to the start of the chapter', keys: ['Home'] },
  { id: 'lastPage', scope: 'reader', label: 'Last page', description: 'Jump to the end of the chapter', keys: ['End'] },
  { id: 'nextChapter', scope: 'reader', label: 'Next chapter', description: 'Open the next chapter', keys: ['N', 'Ctrl+N'], web: ['N'] },
  { id: 'previousChapter', scope: 'reader', label: 'Previous chapter', description: 'Open the previous chapter', keys: ['P', 'Ctrl+P'], web: ['P'] },
  { id: 'bookmark', scope: 'reader', label: 'Bookmark page', description: 'Add or remove a bookmark', keys: ['B'] },
  { id: 'zoomIn', scope: 'reader', label: 'Zoom in', description: 'Make pages larger', keys: ['Plus', 'Ctrl+Plus'], web: ['Plus'] },
  { id: 'zoomOut', scope: 'reader', label: 'Zoom out', description: 'Make pages smaller', keys: ['Minus', 'Ctrl+Minus'], web: ['Minus'] },
  { id: 'zoomReset', scope: 'reader', label: 'Reset zoom', description: 'Return to the original size', keys: ['0', 'Ctrl+0'], web: ['0'] },
  { id: 'toggleInterface', scope: 'reader', label: 'Toggle interface', description: 'Show or hide the reader controls', keys: ['H'] },
  { id: 'immersion', scope: 'reader', label: 'Immersion Mode', description: 'Show nothing but the page', keys: ['I'] },
  { id: 'exit', scope: 'reader', label: 'Exit', description: 'Leave Immersion Mode or fullscreen, then the reader', keys: ['Escape'] }
]

export const DEFAULT_SHORTCUTS = Object.fromEntries(
  SHORTCUTS.map((shortcut) => [shortcut.id, shortcut.keys])
) as ShortcutMap

export const WEB_SHORTCUTS = Object.fromEntries(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut.web ?? shortcut.keys])) as ShortcutMap

/** The parts of a keyboard event that decide which shortcut it is. */
export interface KeyPress {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

const NAMED_KEYS: Record<string, string> = {
  ' ': 'Space',
  ',': 'Comma',
  '.': 'Period',
  '+': 'Plus',
  '=': 'Plus',
  '-': 'Minus',
  _: 'Minus',
  '/': 'Slash',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '`': 'Backquote',
  Esc: 'Escape'
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock'])

/** Turns a key press into the text form used in settings, or null for a lone modifier. */
export function comboFromEvent(event: KeyPress): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.key === 'Dead' || event.key === 'Process') return null
  let key = NAMED_KEYS[event.key] ?? event.key
  // Digits are read from the physical key so Shift+1 stays "Shift+1" on every layout.
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)
  if (digit?.[1] && (key.length === 1 || /^\d$/.test(event.key))) key = digit[1]
  if (key.length === 1) key = key.toUpperCase()

  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  // "Plus" already implies Shift on most layouts, so it is not recorded twice.
  if (event.shiftKey && key !== 'Plus') parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

/** Combinations that nobody uses for typing, so they keep working inside a text field. */
export const isCommand = (combo: string): boolean => /^(?:Ctrl|Alt)\+|^F\d+$/.test(combo)

/** Combinations Kuro hears while a publisher's website has the keyboard. Anything that could be typed is the website's. */
export const passesWebsite = (combo: string): boolean => isCommand(combo) || combo === 'Escape'

export function matchesShortcut(event: KeyPress, combos: string[]): boolean {
  const combo = comboFromEvent(event)
  return combo !== null && combos.includes(combo)
}

const KEY_LABELS: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Comma: ',',
  Period: '.',
  Plus: '+',
  Minus: '−',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Escape: 'Esc',
  PageUp: 'PgUp',
  PageDown: 'PgDn'
}

/** Splits a combination into the labels shown on key caps. */
export function comboLabels(combo: string): string[] {
  return combo.split('+').map((part) => KEY_LABELS[part] ?? part)
}

/** Finds actions that would react to the same keys while both are active. */
export function findConflicts(map: ShortcutMap, id: ShortcutId, combo: string): ShortcutDefinition[] {
  const target = SHORTCUTS.find((shortcut) => shortcut.id === id)
  if (!target) return []
  return SHORTCUTS.filter(
    (other) =>
      other.id !== id &&
      (other.scope === target.scope || other.scope === 'global' || target.scope === 'global') &&
      (map[other.id] ?? []).includes(combo)
  )
}
