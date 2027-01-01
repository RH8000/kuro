/**
 * One menu for the whole app. Right-click menus and "more" buttons describe their items as data and
 * ask for them to be shown, which keeps long lists of covers light. Phones get a sheet instead.
 */

import { Check, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { Fragment, useState, type MouseEvent } from 'react'
import { create } from 'zustand'
import { cn } from '@/lib/cn'
import { useCompact } from '@/lib/platform'
import { Sheet } from './Sheet'

export type MenuItem =
  | {
      type?: 'item'
      label: string
      icon?: LucideIcon
      hint?: string
      danger?: boolean
      disabled?: boolean
      /** Shows a tick. Items with a value here stay open when clicked. */
      checked?: boolean
      onSelect: () => void
    }
  | { type: 'submenu'; label: string; icon?: LucideIcon; items: MenuItem[] }
  | { type: 'separator' }
  | { type: 'heading'; label: string }

interface MenuState {
  open: boolean
  x: number
  y: number
  /** Height of the button that opened the menu, so it can flip above it. */
  height: number
  /** What it is about. Phones show this, because the sheet hides what was pressed. */
  title: string | null
  items: () => MenuItem[]
}

const useMenu = create<MenuState>()(() => ({ open: false, x: 0, y: 0, height: 0, title: null, items: () => [] }))

export const useMenuOpen = (): boolean => useMenu((state) => state.open)

/** Opens at the pointer for a right-click, or underneath the button that was pressed. */
export function openMenu(event: MouseEvent, items: () => MenuItem[], title: string | null = null): void {
  event.preventDefault()
  event.stopPropagation()
  const fromPointer = event.type === 'contextmenu'
  const box = event.currentTarget.getBoundingClientRect()
  useMenu.setState({
    open: true,
    x: fromPointer ? event.clientX : box.left,
    y: fromPointer ? event.clientY : box.top,
    height: fromPointer ? 0 : box.height,
    title,
    items
  })
}

const change = (open: boolean): void => useMenu.setState({ open })

export function MenuHost() {
  const compact = useCompact()
  return compact ? <MenuSheet /> : <FloatingMenu />
}

// ─── Next to the pointer ────────────────────────────────────────────────────

const PANEL =
  'z-80 max-h-(--radix-dropdown-menu-content-available-height) min-w-52 max-w-80 origin-(--radix-dropdown-menu-content-transform-origin) overflow-y-auto rounded-xl border border-line-strong bg-raised p-1 shadow-pop outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in'

const ROW =
  'flex min-h-8 items-center gap-2.5 rounded-lg px-2.5 py-1 text-sm outline-none touch:min-h-10 data-[disabled]:opacity-40 data-[highlighted]:bg-ink/8 data-[state=open]:bg-ink/8'

function FloatingMenu() {
  const { open, x, y, height, items } = useMenu()
  return (
    <DropdownMenu.Root open={open} onOpenChange={change} modal={false}>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden tabIndex={-1} className="pointer-events-none fixed w-0" style={{ left: x, top: y, height }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={height ? 6 : 2}
          collisionPadding={10}
          className={PANEL}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {open && <MenuItems items={items()} />}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const hasIcons = (items: MenuItem[]): boolean => items.some((item) => 'icon' in item && item.icon)

function MenuItems({ items }: { items: MenuItem[] }) {
  const alignIcons = hasIcons(items)
  return items.map((item, index) => {
    if (item.type === 'separator') return <DropdownMenu.Separator key={index} className="mx-2 my-1 h-px bg-line" />
    if (item.type === 'heading') {
      return (
        <DropdownMenu.Label key={index} className="px-2.5 pt-2 pb-1 text-xs font-medium text-faint">
          {item.label}
        </DropdownMenu.Label>
      )
    }
    const Icon = item.icon
    const lead = Icon ? <Icon size={16} className="shrink-0 opacity-70" /> : alignIcons && <span className="w-4" />
    if (item.type === 'submenu') {
      return (
        <DropdownMenu.Sub key={index}>
          <DropdownMenu.SubTrigger className={ROW}>
            {lead}
            <span className="truncate">{item.label}</span>
            <ChevronRight size={15} className="ml-auto text-faint" />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent sideOffset={4} alignOffset={-5} collisionPadding={10} className={PANEL}>
              <MenuItems items={item.items} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      )
    }
    return (
      <DropdownMenu.Item
        key={index}
        disabled={item.disabled}
        onSelect={item.onSelect}
        className={cn(ROW, item.danger && 'text-danger data-[highlighted]:bg-danger/12')}
      >
        {lead}
        <span className="truncate">{item.label}</span>
        <Fragment>
          {item.hint && <span className="ml-auto pl-4 text-xs text-faint">{item.hint}</span>}
          {item.checked && <Check size={15} className="ml-auto shrink-0 text-accent-text" />}
        </Fragment>
      </DropdownMenu.Item>
    )
  })
}

// ─── From the bottom edge ───────────────────────────────────────────────────

function MenuSheet() {
  const { open, title, items } = useMenu()
  return (
    <Sheet open={open} onClose={() => change(false)} title={title ?? 'Options'} bare={title === null}>
      <SheetItems items={items} />
    </Sheet>
  )
}

const SHEET_ROW = 'flex min-h-12 w-full items-center gap-3.5 rounded-xl px-3 py-2 text-left text-[0.9375rem] transition-colors active:bg-ink/8 disabled:opacity-40'

/** There is no room for a second menu beside the first, so it takes its place. */
function SheetItems({ items }: { items: () => MenuItem[] }) {
  const [inside, setInside] = useState<{ label: string; items: MenuItem[] } | null>(null)
  const [own] = useState(items)
  const shown = inside?.items ?? own
  const alignIcons = hasIcons(shown)
  return (
    <div className="px-2 pb-3">
      {inside && (
        <button type="button" onClick={() => setInside(null)} className={cn(SHEET_ROW, 'font-medium')}>
          <ChevronLeft size={19} className="shrink-0 text-muted" />
          {inside.label}
        </button>
      )}
      {shown.map((item, index) => {
        if (item.type === 'separator') return <div key={index} role="separator" className="mx-3 my-1.5 h-px bg-line" />
        if (item.type === 'heading') {
          return (
            <p key={index} className="px-3 pt-3 pb-1 text-xs font-medium text-faint">
              {item.label}
            </p>
          )
        }
        const Icon = item.icon
        const lead = Icon ? <Icon size={19} className="shrink-0 opacity-70" /> : alignIcons && <span className="w-4.75 shrink-0" />
        if (item.type === 'submenu') {
          return (
            <button key={index} type="button" onClick={() => setInside(item)} className={SHEET_ROW}>
              {lead}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <ChevronRight size={18} className="shrink-0 text-faint" />
            </button>
          )
        }
        return (
          <button
            key={index}
            type="button"
            disabled={item.disabled}
            aria-pressed={item.checked}
            onClick={() => {
              change(false)
              item.onSelect()
            }}
            className={cn(SHEET_ROW, item.danger && 'text-danger active:bg-danger/12')}
          >
            {lead}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && <span className="shrink-0 text-[0.8125rem] text-faint">{item.hint}</span>}
            {item.checked && <Check size={18} className="shrink-0 text-accent-text" />}
          </button>
        )
      })}
    </div>
  )
}
