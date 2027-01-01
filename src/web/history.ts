/**
 * Keeps the history of the browser and that of the interface in step. The interface remembers more than an
 * address does, such as how far somebody had scrolled, and that survives loading the page again as well.
 */

import { entry, useNavigation, type Entry, type Route } from '@/lib/navigation'
import { FLOATING } from '@/lib/shortcuts'
import { pathOf, routeAt } from './address'
import { isStartingOver } from './site'

const KEY = 'kuro.visited'

interface Mark {
  key: number
  /** How many screens of Kuro there are behind this one. */
  depth: number
}

const markOf = (state: unknown): Mark | null => {
  const mark = state as Partial<Mark> | null
  return typeof mark?.key === 'number' && typeof mark.depth === 'number' ? { key: mark.key, depth: mark.depth } : null
}

function recall(): Entry[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Entry[]
    return Array.isArray(stored) ? stored : []
  } catch {
    return []
  }
}

function remember(): void {
  if (isStartingOver()) return
  try {
    sessionStorage.setItem(KEY, JSON.stringify(useNavigation.getState().entries))
  } catch {
    // Too much to keep, or not allowed. Then a page that is loaded again starts at its top.
  }
}

/** Closes the menu or dialog on top, if there is one. */
function closeTop(): boolean {
  if (!document.querySelector(FLOATING)) return false
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  return true
}

/** Begins at the address that is open, or with `first` if that is just the one of the website. */
export function startHistory(first: Route): void {
  const open = routeAt(new URL(window.location.href))
  const mark = markOf(window.history.state)
  const before = recall()
  const at = mark ? before.findIndex(({ key }) => key === mark.key) : -1
  // The same page once more: everything around it is still there.
  const isSame = at >= 0 && open !== null && pathOf(before[at]!.route) === pathOf(open)
  const isArrival = open?.page === 'home' && mark === null
  useNavigation.setState({
    entries: isSame ? before : [entry(isArrival ? first : (open ?? { page: 'missing' }))],
    index: isSame ? at : 0,
    back: () => {
      if (useNavigation.getState().index > 0) window.history.back()
    },
    forward: () => window.history.forward()
  })

  const current = (): Entry => {
    const { entries, index } = useNavigation.getState()
    return entries[index]!
  }
  const markFor = ({ key }: Entry): Mark => ({ key, depth: useNavigation.getState().index })
  window.history.scrollRestoration = 'manual'
  // An address that leads nowhere stays as it is, so that somebody can see what is wrong with it.
  window.history.replaceState(markFor(current()), '', open ? pathOf(current().route) : undefined)

  /** Set while the interface only follows the browser. */
  let following = false
  useNavigation.subscribe((state, previous) => {
    if (following) return
    const [now, then] = [state.entries[state.index]!, previous.entries[previous.index]!]
    if (now.key === then.key && now.route === then.route) return
    const wasThere = previous.entries.some(({ key }) => key === now.key)
    const isBehind = now.key !== then.key && state.entries[state.index - 1]?.key === then.key
    if (isBehind && !wasThere) window.history.pushState(markFor(now), '', pathOf(now.route))
    else window.history.replaceState(markFor(now), '', pathOf(now.route))
  })

  window.addEventListener('popstate', ({ state }) => {
    const target = markOf(state)
    const { entries, index } = useNavigation.getState()
    const known = target ? entries.findIndex(({ key }) => key === target.key) : -1
    if (known === index) return
    // Going back closes what lies on top of a page first. Phones have no other key for that.
    if (known >= 0 && closeTop()) {
      window.history.go(index - known)
      return
    }
    following = true
    try {
      if (known >= 0) {
        useNavigation.setState({ index: known })
        return
      }
      // A screen from before this page was loaded, or an address somebody has typed.
      const route = routeAt(new URL(window.location.href)) ?? { page: 'missing' as const }
      const next: Entry = target ? { ...entry(route), key: target.key } : entry(route)
      const isBefore = target !== null && target.depth < index
      useNavigation.setState(isBefore ? { entries: [next, ...entries], index: 0 } : { entries: [...entries.slice(0, index + 1), next], index: index + 1 })
      if (!target) window.history.replaceState(markFor(next), '')
    } finally {
      following = false
    }
  })
  window.addEventListener('pagehide', remember)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && remember())
}
