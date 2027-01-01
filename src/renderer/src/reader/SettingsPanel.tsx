import { ArrowRight, Minus, Plus, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { navigation } from '@/lib/navigation'
import { FIT_MODES, isStrip, PAGE_LAYOUTS, READER_BACKGROUNDS, READER_MODES, WIDE_PAGES } from '@/lib/reader-options'
import { ColorField, Swatches } from '@/pages/settings/parts'
import { adjustSettings } from '@/lib/settings'
import { Button, IconButton } from '@/ui/Button'
import { Segmented, Slider, Switch } from '@/ui/Controls'
import { nextZoom, type ReaderOptions, type Scope } from './options'

const percent = (value: number) => `${Math.round(value)}%`
const pixels = (value: number) => `${Math.round(value)} px`

const SCOPES: { value: Scope; label: string }[] = [
  { value: 'series', label: 'This series' },
  { value: 'everything', label: 'Every series' }
]

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-9 items-center justify-between gap-4">
    <span className="text-[0.8125rem] text-muted">{label}</span>
    {children}
  </div>
)

const Block = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-[0.8125rem] text-muted">{label}</span>
    {children}
  </div>
)

/** How pages look, changed while looking at them. */
export function SettingsPanel({ options, immersion, onZoom }: { options: ReaderOptions; immersion: boolean; onZoom: (zoom: number) => void }) {
  const { values, scope, setScope, customised, change, reset } = options
  const strip = isStrip(values.mode)
  // Immersion Mode has one of its own, for every series.
  const setBackground = (background: string) => (immersion ? adjustSettings({ reader: { immersionBackground: background } }) : change({ background }))
  const picture = { brightness: 100, contrast: 100, grayscale: false }
  const adjusted = values.brightness !== 100 || values.contrast !== 100 || values.grayscale

  return (
    <>
      <header className="flex items-center gap-2 border-b border-line p-3">
        <Segmented label="Changes apply to" value={scope} onChange={setScope} options={SCOPES} className="flex-1" />
        <IconButton icon={RotateCcw} label="Give this series the usual settings" disabled={!customised} onClick={reset} />
      </header>

      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-4">
        <div role="radiogroup" aria-label="Reading direction" className="grid grid-cols-5 gap-1.5">
          {READER_MODES.map(({ value, label, short, icon: Icon }) => {
            const selected = value === values.mode
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={label}
                title={label}
                onClick={() => change({ mode: value })}
                className={cn(
                  'flex h-16 flex-col items-center justify-center gap-1.5 rounded-xl border text-[0.6875rem] font-medium transition-colors',
                  selected ? 'border-accent/70 bg-accent/14 text-accent-text' : 'border-line bg-bg/40 text-muted hover:border-line-strong hover:text-ink'
                )}
              >
                <Icon size={18} />
                {short}
              </button>
            )
          })}
        </div>

        <section className="flex flex-col gap-3">
          {strip ? (
            <>
              <Block label="Page width">
                <Slider label="Page width" value={values.maxWidth} min={320} max={2400} step={20} format={pixels} onChange={(maxWidth) => change({ maxWidth })} />
              </Block>
              {values.mode === 'continuous' && (
                <Block label="Space between pages">
                  <Slider label="Space between pages" value={values.pageGap} min={0} max={120} format={pixels} onChange={(pageGap) => change({ pageGap })} />
                </Block>
              )}
            </>
          ) : (
            <>
              <Block label="Fit to">
                <Segmented label="Fit to" value={values.fit} onChange={(fit) => change({ fit })} options={FIT_MODES} className="flex" />
              </Block>
              {values.mode !== 'vertical' && (
                <Block label="Pages side by side">
                  <Segmented label="Pages side by side" value={values.layout} onChange={(layout) => change({ layout })} options={PAGE_LAYOUTS} className="flex" />
                </Block>
              )}
              {values.mode !== 'vertical' && values.layout !== 'single' && (
                <Line label="First page by itself">
                  <Switch label="First page by itself" checked={values.coverAlone} onChange={(coverAlone) => change({ coverAlone })} />
                </Line>
              )}
              <Block label="Drawings across two pages">
                <Segmented label="Drawings across two pages" value={values.widePages} onChange={(widePages) => change({ widePages })} options={WIDE_PAGES} className="flex" />
              </Block>
            </>
          )}
          <Line label="Zoom">
            <div className="flex items-center gap-1">
              <IconButton icon={Minus} label="Zoom out" size="sm" onClick={() => onZoom(nextZoom(values.zoom, -1))} />
              <button type="button" onClick={() => onZoom(1)} title="Back to 100%" className="h-8 w-14 rounded-lg text-[0.8125rem] font-medium tabular-nums hover:bg-ink/6">
                {percent(values.zoom * 100)}
              </button>
              <IconButton icon={Plus} label="Zoom in" size="sm" onClick={() => onZoom(nextZoom(values.zoom, 1))} />
            </div>
          </Line>
        </section>

        <section className="flex flex-col gap-3 border-t border-line pt-4">
          <Block label="Brightness">
            <Slider label="Brightness" value={values.brightness} min={20} max={160} format={percent} onChange={(brightness) => change({ brightness })} />
          </Block>
          <Block label="Contrast">
            <Slider label="Contrast" value={values.contrast} min={40} max={200} format={percent} onChange={(contrast) => change({ contrast })} />
          </Block>
          <Line label="Black and white">
            <Switch label="Black and white" checked={values.grayscale} onChange={(grayscale) => change({ grayscale })} />
          </Line>
          {adjusted && (
            <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => change(picture)} className="self-start">
              Back to the original picture
            </Button>
          )}
          <Block label={immersion ? 'Background in Immersion Mode' : 'Background'}>
            <div className="flex items-center justify-between gap-3">
              <Swatches label="Background" colors={READER_BACKGROUNDS} value={values.background} onChange={setBackground} />
              <ColorField label="Background" value={values.background} onChange={setBackground} />
            </div>
          </Block>
        </section>
      </div>

      <footer className="border-t border-line p-1.5">
        <button
          type="button"
          onClick={() => navigation.go({ page: 'settings', section: 'reader' })}
          className="flex h-9 w-full items-center justify-between rounded-lg px-2.5 text-[0.8125rem] text-muted transition-colors hover:bg-ink/6 hover:text-ink"
        >
          Controls, keys and everything else <ArrowRight size={15} />
        </button>
      </footer>
    </>
  )
}
