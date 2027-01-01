import { CornerDownLeft, Globe, Link2, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { EMPTY_FILTERS, filterLibrary, sortLibrary } from '@shared/library-query'
import { Cover } from '@/components/Cover'
import { cn } from '@/lib/cn'
import { openDialog } from '@/lib/dialogs'
import { navigation, useRoute } from '@/lib/navigation'
import { useLibrary } from '@/lib/query'
import { useShortcutLabel, useShortcuts } from '@/lib/shortcuts'
import { Keys } from '@/ui/Tooltip'

const looksLikeAddress = (text: string) => /^(?:https?:\/\/|www\.)\S+$/i.test(text.trim()) || /^[\w-]+(?:\.[\w-]+)+\/\S+$/.test(text.trim())

/** Searches the library as you type, and everything else when you press Enter. */
export function SearchBox() {
  const route = useRoute()
  const routeText = route.page === 'search' ? route.text : ''
  const [text, setText] = useState(routeText)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const { data: library } = useLibrary()
  const shortcut = useShortcutLabel('search')

  useEffect(() => setText(routeText), [routeText])
  useShortcuts({
    search: () => {
      input.current?.focus()
      input.current?.select()
    }
  })

  const trimmed = text.trim()
  const matches = useMemo(
    () => (trimmed ? sortLibrary(filterLibrary(library ?? [], { ...EMPTY_FILTERS, text: trimmed }), 'read', true).slice(0, 6) : []),
    [library, trimmed]
  )
  const isAddress = looksLikeAddress(trimmed)
  const showing = open && trimmed !== ''
  useEffect(() => {
    if (showing) document.getElementById(`suggestion-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, showing])

  const leave = () => {
    setOpen(false)
    input.current?.blur()
  }
  const everywhere = () => {
    leave()
    if (isAddress) {
      setText('')
      openDialog({ kind: 'import', tab: 'url', text: trimmed })
    } else if (route.page === 'search') navigation.replace({ page: 'search', text: trimmed })
    else navigation.go({ page: 'search', text: trimmed })
  }
  const pick = (index: number) => {
    const match = matches[index - 1]
    if (!match) return everywhere()
    leave()
    setText('')
    navigation.openManga(match.id)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 }
    const step = steps[event.key]
    if (step && showing) {
      event.preventDefault()
      setActive((current) => (current + step + matches.length + 1) % (matches.length + 1))
    } else if (event.key === 'Enter' && trimmed) {
      event.preventDefault()
      pick(active)
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      if (text) setText('')
      else leave()
    }
  }

  return (
    <div className="no-drag @container/search relative w-full min-w-0 max-w-md" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 z-1 -translate-y-1/2 text-faint" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Search"
        aria-expanded={showing}
        aria-controls="search-suggestions"
        aria-autocomplete="list"
        aria-activedescendant={showing ? `suggestion-${active}` : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder="Search manga, or paste a link"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-xl border border-ink/8 bg-ink/6 pr-16 pl-10 text-sm outline-none backdrop-blur-md transition-colors placeholder:text-faint hover:bg-ink/8 focus:border-accent-soft/70 focus:bg-raised @max-[21rem]/search:pr-9 @max-[18rem]/search:placeholder:text-transparent"
      />
      {!text && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-10 hidden items-center text-sm text-faint @min-[8rem]/search:@max-[18rem]/search:flex">Search</span>}
      <span className="absolute inset-y-0 right-2 flex items-center">
        {text ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setText('')
              input.current?.focus()
            }}
            className="grid size-6 place-items-center rounded-md text-faint hover:text-ink"
          >
            <X size={15} />
          </button>
        ) : (
          shortcut && <span className="@max-[21rem]/search:hidden"><Keys label={shortcut} /></span>
        )}
      </span>

      {showing && (
        <div
          id="search-suggestions"
          role="listbox"
          aria-label="Suggestions"
          // Keeps the focus in the field, so a click is not swallowed by the list closing.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute top-[calc(100%+8px)] left-0 max-h-[calc(100vh-var(--k-topbar)-1rem)] w-[max(100%,min(21rem,62vw))] animate-pop-in overflow-y-auto rounded-2xl border border-line-strong bg-raised p-1.5 shadow-pop"
        >
          <button
            type="button"
            role="option"
            id="suggestion-0"
            aria-selected={active === 0}
            onMouseMove={() => setActive(0)}
            onClick={everywhere}
            className={cn('flex h-10 w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm', active === 0 && 'bg-ink/8')}
          >
            {isAddress ? <Link2 size={16} className="text-accent-text" /> : <Globe size={16} className="text-accent-text" />}
            <span className="min-w-0 flex-1 truncate">
              {isAddress ? 'Import from this address' : <>Search everywhere for “{trimmed}”</>}
            </span>
            <CornerDownLeft size={14} className="text-faint" />
          </button>
          {matches.length > 0 && <p className="px-3 pt-2.5 pb-1 text-xs font-medium text-faint">In your library</p>}
          {matches.map((manga, index) => (
            <button
              key={manga.id}
              type="button"
              role="option"
              id={`suggestion-${index + 1}`}
              aria-selected={active === index + 1}
              onMouseMove={() => setActive(index + 1)}
              onClick={() => pick(index + 1)}
              className={cn('flex w-full items-center gap-3 rounded-[10px] px-2 py-1.5 text-left', active === index + 1 && 'bg-ink/8')}
            >
              <Cover src={manga.cover} title={manga.title} size="small" className="h-12 w-8 shrink-0 rounded-md" />
              <span className="min-w-0">
                <span className="block truncate text-sm">{manga.title}</span>
                <span className="block truncate text-xs text-faint">
                  {[manga.authors[0], manga.continueLabel && `Next: ${manga.continueLabel}`].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
