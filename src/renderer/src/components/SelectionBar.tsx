import { X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Button, IconButton } from '@/ui/Button'

interface SelectionBarProps {
  count: number
  onSelectAll: () => void
  onClose: () => void
  children: ReactNode
}

/** Floats over the end of a list while things are being picked. Escape leaves, Ctrl+A takes everything. */
export function SelectionBar({ count, onSelectAll, onClose, children }: SelectionBarProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, textarea')) return
      if (document.querySelector('[role=menu], [role=dialog]')) return
      if (event.key === 'Escape') onClose()
      else if (event.key.toLowerCase() === 'a' && event.ctrlKey) onSelectAll()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, onSelectAll])

  return (
    <div
      role="toolbar"
      aria-label="Selection"
      // Above the bar along the bottom of a phone, where the actions are moved sideways instead of taking up half the screen.
      className="sticky bottom-6 z-20 mx-auto mt-4 flex w-fit max-w-full animate-pop-in flex-wrap items-center gap-1 rounded-2xl border border-line-strong bg-raised p-1.5 pl-4 shadow-pop max-sm:bottom-[calc(var(--k-bottombar)+0.75rem)] max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:no-scrollbar max-sm:*:shrink-0"
    >
      <span className="mr-2 text-sm font-medium tabular-nums">{count} selected</span>
      <Button variant="ghost" size="sm" onClick={onSelectAll}>
        Select all
      </Button>
      <span className="mx-1 h-5 w-px bg-line" />
      {children}
      <IconButton icon={X} label="Stop selecting" shortcut="Esc" size="sm" onClick={onClose} />
    </div>
  )
}
