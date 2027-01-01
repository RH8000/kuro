import { Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { comboFromEvent, comboLabels, DEFAULT_SHORTCUTS, findConflicts, SHORTCUTS, type ShortcutDefinition, type ShortcutMap, type ShortcutScope } from '@shared/shortcuts'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm } from '@/lib/dialogs'
import { updateSettings, usePreferences, useSection } from '@/lib/settings'
import { recording } from '@/lib/shortcuts'
import { attempt } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Keys } from '@/ui/Tooltip'
import { Group, Row } from './parts'

const MAX_COMBOS = 4

const GROUPS: { scope: ShortcutScope; title: string; description: string }[] = [
  { scope: 'global', title: 'Everywhere', description: 'Fullscreen also works in the reader.' },
  { scope: 'reader', title: 'In the reader', description: 'Page left and Page right follow the direction the pages run in.' }
]

export function Shortcuts() {
  const shortcuts = useSection('shortcuts')
  /** The action waiting for a key press, and a combination that turned out to be taken. */
  const [listening, setListening] = useState<{ id: ShortcutDefinition['id']; taken: { combo: string; by: ShortcutDefinition[] } | null } | null>(null)
  const changed = SHORTCUTS.some(({ id }) => shortcuts[id].join() !== DEFAULT_SHORTCUTS[id].join())

  const assign = (id: ShortcutDefinition['id'], combo: string, takeFrom: ShortcutDefinition[] = []) => {
    const next: Partial<ShortcutMap> = { [id]: [...shortcuts[id].filter((entry) => entry !== combo), combo].slice(-MAX_COMBOS) }
    for (const other of takeFrom) next[other.id] = shortcuts[other.id].filter((entry) => entry !== combo)
    void updateSettings({ shortcuts: next })
    setListening(null)
  }

  useEffect(() => {
    if (!listening || listening.taken) return
    const { id } = listening
    recording.active = true
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const combo = comboFromEvent(event)
      if (!combo || combo === 'Tab' || combo === 'Shift+Tab') return
      // Escape is how most people back out, unless Escape is what they are trying to assign.
      if (combo === 'Escape' && id !== 'exit') return setListening(null)
      const by = findConflicts(shortcuts, id, combo)
      if (by.length) setListening({ id, taken: { combo, by } })
      else assign(id, combo)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      recording.active = false
      window.removeEventListener('keydown', onKeyDown, true)
    }
  })

  const resetAll = async () => {
    const answer = await confirm({ title: 'Restore the original shortcuts?', body: 'Your own key combinations are replaced.', confirmLabel: 'Restore' })
    if (!answer) return
    const settings = await attempt(call('settings.reset', { section: 'shortcuts' }))
    if (settings) usePreferences.setState({ settings })
  }

  return GROUPS.map(({ scope, title, description }) => (
    <Group
      key={scope}
      title={title}
      description={description}
      actions={
        scope === 'global' &&
        changed && (
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => void resetAll()}>
            Restore all
          </Button>
        )
      }
    >
      {SHORTCUTS.filter((shortcut) => shortcut.scope === scope).map((shortcut) => {
        const { id, label } = shortcut
        const combos = shortcuts[id]
        const isListening = listening?.id === id
        const isDefault = combos.join() === DEFAULT_SHORTCUTS[id].join()
        return (
          <Row key={id} label={label} hint={shortcut.description} keywords={`key ${combos.join(' ')}`}>
            {isListening && listening.taken ? (
              <TakenNotice combo={listening.taken.combo} by={listening.taken.by} onReplace={() => assign(id, listening.taken!.combo, listening.taken!.by)} onCancel={() => setListening(null)} />
            ) : isListening ? (
              <Listener onCancel={() => setListening(null)} />
            ) : (
              <>
                {!isDefault && <IconButton icon={RotateCcw} label="Restore the original" size="sm" onClick={() => void updateSettings({ shortcuts: { [id]: DEFAULT_SHORTCUTS[id] } })} />}
                {combos.length === 0 && <span className="text-[0.8125rem] text-faint">Not set</span>}
                {combos.map((combo) => (
                  <Combo key={combo} combo={combo} onRemove={() => void updateSettings({ shortcuts: { [id]: combos.filter((entry) => entry !== combo) } })} />
                ))}
                <IconButton icon={Plus} label={`Add a key for ${label}`} size="sm" onClick={() => setListening({ id, taken: null })} />
              </>
            )}
          </Row>
        )
      })}
    </Group>
  ))
}

function Combo({ combo, onRemove }: { combo: string; onRemove: () => void }) {
  const label = comboLabels(combo).join(' ')
  return (
    <span className="group/combo flex h-8 items-center gap-1 rounded-lg border border-line bg-card pr-1 pl-2">
      <Keys label={label} />
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="grid size-5 place-items-center rounded text-faint hover:text-ink">
        <X size={12} />
      </button>
    </span>
  )
}

function Listener({ onCancel }: { onCancel: () => void }) {
  const box = useRef<HTMLButtonElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <button ref={box} type="button" onClick={onCancel} onBlur={onCancel} className={cn('h-8 rounded-lg border border-accent bg-accent/12 px-3 text-[0.8125rem] text-accent-text')}>
      Press the keys…
    </button>
  )
}

interface TakenNoticeProps {
  combo: string
  by: ShortcutDefinition[]
  onReplace: () => void
  onCancel: () => void
}

const TakenNotice = ({ combo, by, onReplace, onCancel }: TakenNoticeProps) => (
  <>
    <span className="flex items-center gap-2 text-[0.8125rem] text-warning">
      <Keys label={comboLabels(combo).join(' ')} /> already does “{by.map((entry) => entry.label).join('” and “')}”
    </span>
    <Button size="sm" variant="ghost" onClick={onCancel}>
      Cancel
    </Button>
    <Button size="sm" onClick={onReplace}>
      Use it here
    </Button>
  </>
)
