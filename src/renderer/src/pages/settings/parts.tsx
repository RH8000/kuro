/** The pieces every settings section is built from. Rows hide themselves when a search doesn't match. */

import { Check, FolderOpen, RotateCcw } from 'lucide-react'
import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import type { Settings, SettingsPatch, SettingsSection } from '@shared/settings'
import { readableOn } from '@shared/themes'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { COLOR_NAMES } from '@/lib/labels'
import { adjustSettings, updateSettings, useSection } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { LazySlider, Segmented, Select, Slider, Switch, type Option } from '@/ui/Controls'
import { Ja } from '@/ui/Dialog'
import { TextInput } from '@/ui/Field'

/** Words being searched for, and the headings a row sits under. */
export const SearchContext = createContext<{ words: string[]; heading: string }>({ words: [], heading: '' })

const useMatch = (...texts: unknown[]): boolean => {
  const { words, heading } = use(SearchContext)
  if (words.length === 0) return true
  const text = [heading, ...texts].filter((entry) => typeof entry === 'string').join(' ').toLowerCase()
  return words.every((word) => text.includes(word))
}

interface GroupProps {
  title: string
  ja?: string
  description?: ReactNode
  actions?: ReactNode
  /** Leaves out the panel around the content, for things that bring their own. */
  bare?: boolean
  children: ReactNode
}

export function Group({ title, ja, description, actions, bare, children }: GroupProps) {
  const { words, heading } = use(SearchContext)
  return (
    <SearchContext value={{ words, heading: `${heading} ${title}` }}>
      <section className="[&:not(:has([data-setting]))]:hidden">
        <header className={cn('mb-3 flex flex-wrap items-end justify-between gap-3', actions && 'min-h-8')}>
          <div className="min-w-0">
            <h3 className="flex items-baseline gap-2.5 text-[0.9375rem] font-semibold tracking-tight">
              {title}
              {ja && <Ja>{ja}</Ja>}
            </h3>
            {description && <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
        {bare ? children : <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{children}</div>}
      </section>
    </SearchContext>
  )
}

interface RowProps {
  label: string
  hint?: ReactNode
  /** Other words someone might look for. */
  keywords?: string
  disabled?: boolean
  /** Puts the control underneath instead of beside the text. */
  stacked?: boolean
  children?: ReactNode
}

export function Row({ label, hint, keywords, disabled, stacked, children }: RowProps) {
  if (!useMatch(label, hint, keywords)) return null
  return (
    <div data-setting className={cn('px-5 py-3.5', stacked ? 'flex flex-col gap-3' : 'flex min-h-15 flex-wrap items-center justify-between gap-x-6 gap-y-3', disabled && 'opacity-50')}>
      <div className={cn('min-w-0', !stacked && 'grow basis-44')}>
        <p className="text-sm font-medium">{label}</p>
        {hint && <div className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted">{hint}</div>}
      </div>
      {children && <div className={cn('flex max-w-full items-center gap-2', !stacked && 'shrink-0 flex-wrap')}>{children}</div>}
    </div>
  )
}

/** Any other content that should take part in the search. */
export function Searchable({ text, className, children }: { text: string; className?: string; children: ReactNode }) {
  if (!useMatch(text)) return null
  return (
    <div data-setting className={className}>
      {children}
    </div>
  )
}

// ─── Rows tied to one preference ────────────────────────────────────────────

type KeysOf<S extends SettingsSection, V> = { [K in keyof Settings[S]]-?: Settings[S][K] extends V ? K : never }[keyof Settings[S]] & string

const patchOf = (section: string, name: string, value: unknown) => ({ [section]: { [name]: value } }) as SettingsPatch

type Text = Pick<RowProps, 'label' | 'hint' | 'keywords' | 'disabled'>

export function ToggleRow<S extends SettingsSection>({ section, name, ...text }: Text & { section: S; name: KeysOf<S, boolean> }) {
  const values = useSection(section)
  return (
    <Row {...text}>
      <Switch label={text.label} checked={values[name] as boolean} disabled={text.disabled} onChange={(next) => void updateSettings(patchOf(section, name, next))} />
    </Row>
  )
}

type ChoiceRowProps<S extends SettingsSection, N extends KeysOf<S, string>> = Text & {
  section: S
  name: N
  options: readonly Option<Settings[S][N] & string>[]
}

export function SelectRow<S extends SettingsSection, N extends KeysOf<S, string>>({ section, name, options, ...text }: ChoiceRowProps<S, N>) {
  const values = useSection(section)
  return (
    <Row {...text}>
      <Select label={text.label} value={values[name] as Settings[S][N] & string} options={options} disabled={text.disabled} onChange={(next) => void updateSettings(patchOf(section, name, next))} />
    </Row>
  )
}

/** For two to four short choices that are worth seeing side by side. */
export function ChoiceRow<S extends SettingsSection, N extends KeysOf<S, string>>({ section, name, options, ...text }: ChoiceRowProps<S, N>) {
  const values = useSection(section)
  return (
    <Row {...text}>
      <Segmented label={text.label} value={values[name] as Settings[S][N] & string} options={options} onChange={(next) => void updateSettings(patchOf(section, name, next))} />
    </Row>
  )
}

interface SliderRowProps<S extends SettingsSection> extends Text {
  section: S
  name: KeysOf<S, number>
  min: number
  max: number
  step?: number
  format: (value: number) => string
  /** Waits until the handle is released, for changes that would move the slider itself. */
  lazy?: boolean
}

export function SliderRow<S extends SettingsSection>({ section, name, min, max, step, format, lazy, ...text }: SliderRowProps<S>) {
  const value = useSection(section)[name] as number
  const props = { label: text.label, min, max, step, format, disabled: text.disabled, value, className: 'w-66' }
  return (
    <Row {...text}>
      {lazy ? (
        <LazySlider {...props} onChange={(next) => void updateSettings(patchOf(section, name, next))} />
      ) : (
        <Slider {...props} onChange={(next) => adjustSettings(patchOf(section, name, next))} />
      )}
    </Row>
  )
}

// ─── Folders and colours ────────────────────────────────────────────────────

interface FolderRowProps extends Text {
  /** Where things are kept at the moment, whether chosen or not. */
  path: string | undefined
  chosen: string | null
  onChange: (path: string | null) => void
  folder: 'data' | 'downloads' | 'library' | 'backups'
}

export function FolderRow({ path, chosen, onChange, folder, ...text }: FolderRowProps) {
  const choose = async () => {
    const next = await attempt(call('app.pickFolder', { title: text.label, current: path ?? null }))
    if (next) onChange(next)
  }
  return (
    <Row {...text} hint={<PathHint text={text.hint} path={path} />} keywords={`folder location ${text.keywords ?? ''}`}>
      {chosen && <IconButton icon={RotateCcw} label="Back to the usual folder" size="sm" onClick={() => onChange(null)} />}
      <IconButton icon={FolderOpen} label="Open folder" size="sm" onClick={() => void attempt(call('app.openFolder', { folder }))} />
      <Button size="sm" onClick={() => void choose()}>
        Change
      </Button>
    </Row>
  )
}

const PathHint = ({ text, path }: { text: ReactNode; path: string | undefined }) => (
  <>
    {text}
    {path && <span className="selectable mt-0.5 block text-xs break-all text-faint">{path}</span>}
  </>
)

const HEX = /^#[0-9a-f]{6}$/i

/** A swatch that opens a colour picker, with the value beside it for typing or pasting. */
export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div className="flex items-center gap-2">
      <span className="relative size-9 shrink-0 overflow-hidden rounded-[10px] border border-line-strong focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-soft" style={{ background: value }}>
        <input type="color" aria-label={label} value={value} onChange={(event) => onChange(event.target.value.toUpperCase())} className="absolute inset-0 size-full opacity-0" />
      </span>
      <TextInput
        aria-label={`${label} as a hex value`}
        value={text}
        maxLength={7}
        onChange={(event) => {
          const next = event.target.value.trim()
          setText(next)
          if (HEX.test(next)) onChange(next.toUpperCase())
        }}
        onBlur={() => setText(value)}
        className="w-24 uppercase tabular-nums"
      />
    </div>
  )
}

interface SwatchesProps {
  label: string
  colors: readonly string[]
  value: string | null
  onChange: (value: string) => void
  /** Bigger, with a tick instead of a ring. For places where the colour is the main choice. */
  large?: boolean
}

export function Swatches({ label, colors, value, onChange, large }: SwatchesProps) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-2">
      {colors.map((color) => {
        const selected = value?.toUpperCase() === color.toUpperCase()
        return (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={COLOR_NAMES[color] ?? color}
            onClick={() => onChange(color)}
            className={cn(
              'grid place-items-center rounded-full border border-ink/16 transition-transform hover:scale-112',
              large ? 'size-8' : 'size-6',
              selected && !large && 'ring-2 ring-ink ring-offset-2 ring-offset-surface'
            )}
            style={{ background: color, color: readableOn(color) }}
          >
            {selected && large && <Check size={15} strokeWidth={3} />}
          </button>
        )
      })}
    </div>
  )
}
