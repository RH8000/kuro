import { TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { COLOR_LABELS, contrastRatio, mix, type Theme, type ThemeColors } from '@shared/themes'
import { call } from '@/lib/api'
import { updateSettings, usePreferences } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Segmented } from '@/ui/Controls'
import { Field, TextInput } from '@/ui/Field'
import { ColorField, Searchable } from './parts'

const COLOR_HINTS: Record<keyof ThemeColors, string> = {
  background: 'Behind everything',
  sidebar: 'Navigation on the left',
  surface: 'Panels and dialogs',
  card: 'Cards, chips and inputs',
  accent: 'Buttons and progress',
  accentSoft: 'Accent-coloured text',
  text: 'Titles and body text',
  textMuted: 'Descriptions and labels',
  border: 'Lines between things'
}

/** The whole app wears the theme while it is being edited, so what you see is what gets saved. */
export function ThemeEditor({ theme, onClose }: { theme: Theme; onClose: () => void }) {
  const [draft, setDraft] = useState(theme)
  const [saving, setSaving] = useState(false)
  const { colors } = draft

  useEffect(() => usePreferences.setState({ previewTheme: draft }), [draft])
  useEffect(() => () => usePreferences.setState({ previewTheme: null }), [])

  const setColor = (name: keyof ThemeColors, value: string) => setDraft((current) => ({ ...current, colors: { ...current.colors, [name]: value } }))
  /** Lays a sensible light or dark set underneath the accent that was already chosen. */
  const setScheme = (scheme: Theme['scheme']) => {
    if (scheme === draft.scheme) return
    const dark = scheme === 'dark'
    const [background, text] = dark ? ['#0D0D10', '#FFFFFF'] : ['#F6F6F8', '#16161B']
    setDraft((current) => ({
      ...current,
      scheme,
      colors: {
        ...current.colors,
        background,
        sidebar: dark ? '#101014' : '#FFFFFF',
        surface: dark ? '#16161B' : '#FFFFFF',
        card: dark ? '#1C1C23' : '#ECECF0',
        border: dark ? '#27272A' : '#DEDEE4',
        text,
        textMuted: dark ? '#A1A1AA' : '#5F5F6B',
        accentSoft: mix(current.colors.accent, dark ? '#FFFFFF' : '#000000', dark ? 0.28 : 0.12)
      }
    }))
  }

  const save = async () => {
    setSaving(true)
    const themes = await attempt(call('themes.save', { ...draft, name: draft.name.trim() || 'My theme' }))
    setSaving(false)
    if (!themes) return
    usePreferences.setState({ themes })
    void updateSettings({ appearance: { theme: draft.id, accent: null, background: null } })
    toast.success('Theme saved')
    onClose()
  }

  const faint = (['text', 'textMuted'] as const).filter((name) => contrastRatio(colors[name], colors.background) < (name === 'text' ? 7 : 4))

  return (
    <Searchable text="theme editor" className="rounded-card border border-accent/40 bg-surface p-5">
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <Field label="Name" className="w-64">
          {(id) => <TextInput id={id} autoFocus maxLength={60} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} onFocus={(event) => event.target.select()} />}
        </Field>
        <Segmented
          label="Light or dark"
          value={draft.scheme}
          onChange={setScheme}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' }
          ]}
        />
      </div>
      <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {(Object.keys(COLOR_LABELS) as (keyof ThemeColors)[]).map((name) => (
          <div key={name} className="flex items-center justify-between gap-4">
            <span className="min-w-0 text-sm">
              {COLOR_LABELS[name]}
              <span className="block truncate text-xs text-faint">{COLOR_HINTS[name]}</span>
            </span>
            <ColorField label={COLOR_LABELS[name]} value={colors[name]} onChange={(value) => setColor(name, value)} />
          </div>
        ))}
      </div>
      <footer className="mt-6 flex items-center gap-2">
        {faint.length > 0 && (
          <p className="mr-auto flex items-center gap-2 text-[0.8125rem] text-warning">
            <TriangleAlert size={15} className="shrink-0" />
            {faint.includes('text') ? 'Text' : 'Secondary text'} is hard to read on this background.
          </p>
        )}
        <Button variant="ghost" onClick={onClose} className="ml-auto">
          Cancel
        </Button>
        <Button variant="primary" busy={saving} onClick={() => void save()}>
          Save and use
        </Button>
      </footer>
    </Searchable>
  )
}
