import { Check, Download, Ellipsis, GripVertical, ImagePlus, PencilLine, Plus, Trash2, Upload } from 'lucide-react'
import { Reorder, useDragControls } from 'motion/react'
import { useState } from 'react'
import { HOME_SECTIONS, type Settings } from '@shared/settings'
import { resolveTheme, type Theme } from '@shared/themes'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm } from '@/lib/dialogs'
import { ACCENT_COLORS } from '@/lib/labels'
import { isWeb, useCompact } from '@/lib/platform'
import { adjustSettings, updateSettings, usePreferences, useSection, useTheme } from '@/lib/settings'
import { attempt, report, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Slider, Switch } from '@/ui/Controls'
import { openMenu } from '@/ui/Menu'
import { ChoiceRow, ColorField, Group, Row, Searchable, SliderRow, Swatches, ToggleRow } from './parts'
import { ThemeEditor } from './ThemeEditor'

const BACKGROUNDS = ['#0D0D10', '#000000', '#0A0F1C', '#0B1210', '#14100C', '#1A1A1F', '#F6F6F8']

const percent = (value: number) => `${Math.round(value)}%`
const pixels = (value: number) => `${Math.round(value)} px`

export function Appearance() {
  const theme = useTheme()
  const { accent, background, artwork, animationSpeed } = useSection('appearance')
  const { showBanner, rotateBanner } = useSection('home')
  const compact = useCompact()

  const pickArtwork = async () => {
    const asset = await attempt(call('app.pickImage', { purpose: 'artwork' }))
    if (asset) await updateSettings({ appearance: { artwork: { ...artwork, asset } } })
  }

  return (
    <>
      <Themes />

      <Group title="Colours" description="Laid over whichever theme is active.">
        <Row label="Accent colour" hint="Buttons, progress and highlights" keywords="color purple">
          <Reset shown={accent !== null} onClick={() => void updateSettings({ appearance: { accent: null } })} />
          <Swatches label="Accent colours" colors={ACCENT_COLORS} value={theme.colors.accent} onChange={(next) => void updateSettings({ appearance: { accent: next } })} />
          <ColorField label="Accent colour" value={theme.colors.accent} onChange={(next) => adjustSettings({ appearance: { accent: next } })} />
        </Row>
        <Row label="Background" hint="Panels and borders follow along" keywords="color dark light">
          <Reset shown={background !== null} onClick={() => void updateSettings({ appearance: { background: null } })} />
          <Swatches label="Backgrounds" colors={BACKGROUNDS} value={theme.colors.background} onChange={(next) => void updateSettings({ appearance: { background: next } })} />
          <ColorField label="Background" value={theme.colors.background} onChange={(next) => adjustSettings({ appearance: { background: next } })} />
        </Row>
      </Group>

      <Group title="Text and size">
        <ChoiceRow
          section="appearance"
          name="font"
          label="Font"
          options={[
            { value: 'geist', label: 'Geist' },
            { value: 'inter', label: 'Inter' },
            { value: 'system', label: isWeb ? 'Your device’s' : 'Windows' }
          ]}
          keywords="typeface"
        />
        <SliderRow section="appearance" name="fontSize" label="Text size" min={12} max={18} step={0.5} format={(value) => `${value} pt`} keywords="font" />
        {/* Browsers can do that themselves. */}
        {!isWeb && <SliderRow section="appearance" name="uiScale" label="Interface scale" hint="Makes everything larger or smaller, window buttons included" min={0.75} max={1.5} step={0.05} format={(value) => percent(value * 100)} lazy keywords="zoom dpi" />}
        <ToggleRow section="appearance" name="japaneseLabels" label="Japanese labels" hint="Small captions such as 本棚 beside headings" />
      </Group>

      <Group title="Layout">
        <SliderRow section="appearance" name="coverSize" label="Cover size" min={110} max={280} step={2} format={pixels} keywords="cards grid" />
        <SliderRow section="appearance" name="cardRadius" label="Rounded corners" min={0} max={28} format={pixels} keywords="card radius" />
        {!compact && <SliderRow section="appearance" name="sidebarWidth" label="Sidebar width" min={200} max={320} step={2} format={pixels} />}
      </Group>

      <Group title="Motion">
        <ChoiceRow
          section="appearance"
          name="reducedMotion"
          label="Reduce motion"
          hint={`Automatic follows the animation setting ${isWeb ? 'of your device' : 'in Windows'}`}
          options={[
            { value: 'system', label: 'Automatic' },
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' }
          ]}
          keywords="animation accessibility"
        />
        <SliderRow section="appearance" name="animationSpeed" label="Animation speed" min={0.5} max={2.5} step={0.1} format={(value) => `${value.toFixed(1)}×`} hint={animationSpeed > 1.8 ? 'Snappy' : animationSpeed < 0.8 ? 'Unhurried' : undefined} />
      </Group>

      <Group title="Background artwork" description="A picture of your own behind the whole app.">
        <Row label="Picture" keywords="wallpaper image">
          {artwork.asset && <img src={artwork.asset} alt="" className="h-10 w-16 rounded-lg border border-line object-cover" />}
          {artwork.asset && (
            <Button size="sm" variant="ghost" onClick={() => void updateSettings({ appearance: { artwork: { ...artwork, asset: null } } })}>
              Remove
            </Button>
          )}
          <Button size="sm" icon={ImagePlus} onClick={() => void pickArtwork()}>
            {artwork.asset ? 'Change' : 'Choose a picture'}
          </Button>
        </Row>
        {artwork.asset && (
          <>
            <Row label="Strength" keywords="artwork opacity">
              <Slider label="Strength" className="w-66" min={2} max={60} value={artwork.opacity} format={percent} onChange={(opacity) => adjustSettings({ appearance: { artwork: { ...artwork, opacity } } })} />
            </Row>
            <Row label="Blur" keywords="artwork">
              <Slider label="Blur" className="w-66" min={0} max={60} value={artwork.blur} format={pixels} onChange={(blur) => adjustSettings({ appearance: { artwork: { ...artwork, blur } } })} />
            </Row>
          </>
        )}
      </Group>

      <Group title="Home page" ja="ホーム" description="Drag the rows into the order you like, and switch off the ones you don’t need.">
        <ToggleRow section="home" name="showBanner" label="Featured banner" />
        <ToggleRow section="home" name="rotateBanner" label="Rotate the banner" disabled={!showBanner} />
        <SliderRow section="home" name="bannerSeconds" label="Time per title" min={4} max={30} format={(value) => `${value} s`} disabled={!showBanner || !rotateBanner} keywords="banner" />
        <HomeSections />
      </Group>
    </>
  )
}

const Reset = ({ shown, onClick }: { shown: boolean; onClick: () => void }) => (
  <Button size="sm" variant="ghost" onClick={onClick} className={cn('w-16', !shown && 'invisible')}>
    Reset
  </Button>
)

// ─── Themes ─────────────────────────────────────────────────────────────────

function Themes() {
  const { themes, previewTheme } = usePreferences()
  const { theme: activeId } = useSection('appearance')
  const active = useTheme()
  const [editing, setEditing] = useState<Theme | null>(null)

  const choose = (theme: Theme) => void updateSettings({ appearance: { theme: theme.id, accent: null, background: null } })
  const importTheme = async () => {
    const result = await attempt(call('themes.import'))
    if (!result) return
    if (result.message) toast.error(new Error(result.message))
    if (!result.imported) return
    usePreferences.setState({ themes: result.themes })
    choose(result.imported)
    toast.success(`“${result.imported.name}” imported`)
  }
  const remove = async (theme: Theme) => {
    const answer = await confirm({ title: `Delete “${theme.name}”?`, body: 'Export it first if you might want it back.', confirmLabel: 'Delete', danger: true })
    if (!answer) return
    const list = await attempt(call('themes.delete', { id: theme.id }))
    if (list) usePreferences.setState({ themes: list })
  }
  const create = () => {
    // Starts from what is on screen, adjustments included.
    const { accent, background } = usePreferences.getState().settings.appearance
    const base = resolveTheme(previewTheme ?? active, accent, background)
    setEditing({ ...base, id: `custom-${crypto.randomUUID()}`, name: 'My theme', description: `Based on ${active.name}`, builtIn: false })
  }

  return (
    <Group
      title="Theme"
      ja="テーマ"
      bare
      actions={
        !editing && (
          <>
            <Button size="sm" variant="ghost" icon={Upload} onClick={() => void importTheme()}>
              Import
            </Button>
            <Button size="sm" icon={Plus} onClick={create}>
              Create your own
            </Button>
          </>
        )
      }
    >
      {editing ? (
        <ThemeEditor key={editing.id} theme={editing} onClose={() => setEditing(null)} />
      ) : (
        <Searchable text={`dark light mode colours ${themes.map((theme) => theme.name).join(' ')}`}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
            {themes.map((theme) => {
              const selected = theme.id === activeId
              return (
                <li key={theme.id} className="group relative">
                  <button type="button" aria-pressed={selected} onClick={() => choose(theme)} className="w-full rounded-xl text-left">
                    <ThemePreview theme={theme} selected={selected} />
                    <span className="mt-2 block truncate text-[0.8125rem] font-medium">{theme.name}</span>
                    <span className="block truncate text-xs text-faint">{theme.description}</span>
                  </button>
                  {selected && (
                    <span className="pointer-events-none absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-accent text-on-accent">
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                  {!theme.builtIn && (
                    <IconButton
                      icon={Ellipsis}
                      label={`Options for ${theme.name}`}
                      size="sm"
                      className="absolute right-0 bottom-1"
                      onClick={(event) =>
                        openMenu(event, () => [
                          { label: 'Edit', icon: PencilLine, onSelect: () => setEditing(theme) },
                          { label: 'Export…', icon: Download, onSelect: () => void report(call('themes.export', { theme })) },
                          { type: 'separator' },
                          { label: 'Delete…', icon: Trash2, danger: true, onSelect: () => void remove(theme) }
                        ])
                      }
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </Searchable>
      )}
    </Group>
  )
}

/** The app in miniature, drawn with the theme's own colours. */
export function ThemePreview({ theme, selected }: { theme: Theme; selected?: boolean }) {
  const { background, sidebar, surface, card, accent, text, textMuted, border } = theme.colors
  return (
    <svg viewBox="0 0 160 96" className={cn('block w-full rounded-xl border border-line transition-shadow', selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-bg' : 'group-hover:border-line-strong')} aria-hidden>
      <rect width="160" height="96" fill={background} />
      <rect width="36" height="96" fill={sidebar} />
      <rect x="35.5" width="0.6" height="96" fill={border} />
      <rect x="7" y="9" width="9" height="9" rx="2.5" fill={accent} />
      {[28, 37, 46, 55].map((y, index) => (
        <rect key={y} x="7" y={y} width={index % 2 ? 16 : 21} height="3" rx="1.5" fill={index === 0 ? text : textMuted} opacity={index === 0 ? 0.9 : 0.45} />
      ))}
      <rect x="44" y="9" width="108" height="36" rx="4" fill={surface} stroke={border} strokeWidth="0.6" />
      <rect x="51" y="17" width="44" height="4.5" rx="2.25" fill={text} opacity="0.9" />
      <rect x="51" y="25" width="60" height="2.6" rx="1.3" fill={textMuted} opacity="0.6" />
      <rect x="51" y="33" width="20" height="6.5" rx="2.2" fill={accent} />
      {[44, 72, 100, 128].map((x) => (
        <g key={x}>
          <rect x={x} y="53" width="24" height="30" rx="3" fill={card} />
          <rect x={x} y="87" width="16" height="2.4" rx="1.2" fill={textMuted} opacity="0.5" />
        </g>
      ))}
    </svg>
  )
}

// ─── Home rows ──────────────────────────────────────────────────────────────

type HomeRow = Settings['home']['sections'][number]

function HomeSections() {
  const { sections } = useSection('home')
  const save = (next: HomeRow[]) => void updateSettings({ home: { sections: next } })
  return (
    <Searchable text={`home rows order ${HOME_SECTIONS.map((section) => section.label).join(' ')}`} className="p-2">
      <Reorder.Group axis="y" values={sections.map((section) => section.id)} onReorder={(ids) => adjustSettings({ home: { sections: ids.map((id) => sections.find((section) => section.id === id)!) } })}>
        {sections.map((section, index) => (
          <HomeRowItem
            key={section.id}
            section={section}
            onToggle={(visible) => save(sections.map((entry) => (entry.id === section.id ? { ...entry, visible } : entry)))}
            onMove={(step) => {
              const target = index + step
              if (target < 0 || target >= sections.length) return
              save(sections.with(index, sections[target]!).with(target, section))
            }}
          />
        ))}
      </Reorder.Group>
    </Searchable>
  )
}

function HomeRowItem({ section, onToggle, onMove }: { section: HomeRow; onToggle: (visible: boolean) => void; onMove: (step: 1 | -1) => void }) {
  const controls = useDragControls()
  const { label, ja } = HOME_SECTIONS.find((entry) => entry.id === section.id)!
  return (
    <Reorder.Item value={section.id} dragListener={false} dragControls={controls} className="relative flex h-11 items-center gap-3 rounded-lg bg-surface px-3">
      <button
        type="button"
        aria-label={`Move ${label}. Use the arrow keys.`}
        onPointerDown={(event) => controls.start(event)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          onMove(event.key === 'ArrowUp' ? -1 : 1)
        }}
        className="-ml-1 cursor-grab touch-none rounded p-1 text-faint hover:text-ink active:cursor-grabbing"
      >
        <GripVertical size={16} />
      </button>
      <span className={cn('flex flex-1 items-baseline gap-2.5 text-sm', !section.visible && 'text-faint')}>
        {label}
        <span lang="ja" className="label-ja in-data-[japanese=off]:hidden">
          {ja}
        </span>
      </span>
      <Switch label={`Show ${label}`} checked={section.visible} onChange={onToggle} />
    </Reorder.Item>
  )
}
