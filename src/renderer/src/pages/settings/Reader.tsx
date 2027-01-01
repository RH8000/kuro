import { FIT_MODES, IMAGE_QUALITIES, PAGE_LAYOUTS, READER_BACKGROUNDS, READER_MODES, TURN_ANIMATIONS, WIDE_PAGES } from '@/lib/reader-options'
import { canFillScreen } from '@/lib/platform'
import { adjustSettings, updateSettings, useSection } from '@/lib/settings'
import { ChoiceRow, ColorField, Group, Row, SelectRow, SliderRow, Swatches, ToggleRow } from './parts'

const percent = (value: number) => `${Math.round(value)}%`
const pixels = (value: number) => `${Math.round(value)} px`

export function ReaderSettings() {
  const { layout, background, autoHide, autoNextChapter, clickTurnsPages, immersionBackground } = useSection('reader')

  return (
    <>
      <Group title="Pages" ja="ページ" description="The starting point for every series. Anything you change while reading can be kept for that series only.">
        <SelectRow section="reader" name="mode" label="Reading direction" hint="Long strips always scroll, and comics from outside Japan are not turned back to front" options={READER_MODES.map(({ value, label, hint }) => ({ value, label, hint }))} keywords="right to left manga webtoon vertical mode" />
        <ChoiceRow section="reader" name="layout" label="Page layout" hint="Automatic shows two pages when the window is wide enough" options={PAGE_LAYOUTS} keywords="double single spread" />
        <ToggleRow section="reader" name="coverAlone" label="First page by itself" hint="Keeps the following pages paired the way they were printed" disabled={layout === 'single'} keywords="cover double" />
        <ChoiceRow section="reader" name="widePages" label="Wide pages" hint="Drawings that cover two pages" options={WIDE_PAGES} keywords="landscape double spread split" />
        <ChoiceRow section="reader" name="fit" label="Fit pages to" hint="When turning pages one at a time" options={FIT_MODES} keywords="zoom scale" />
        <SliderRow section="reader" name="pageGap" label="Space between pages" hint="For Continuous. Webtoon pages always join up." min={0} max={120} format={pixels} keywords="gap spacing" />
        <SliderRow section="reader" name="maxWidth" label="Page width when scrolling" hint="For Continuous and Webtoon" min={320} max={2400} step={20} format={pixels} keywords="maximum webtoon continuous" />
      </Group>

      <Group title="Picture" ja="画質">
        <SliderRow section="reader" name="brightness" label="Brightness" min={20} max={160} format={percent} />
        <SliderRow section="reader" name="contrast" label="Contrast" min={40} max={200} format={percent} />
        <ToggleRow section="reader" name="grayscale" label="Black and white" keywords="greyscale colour" />
        <Row label="Background" keywords="color">
          <Swatches label="Reader backgrounds" colors={READER_BACKGROUNDS} value={background} onChange={(next) => void updateSettings({ reader: { background: next } })} />
          <ColorField label="Reader background" value={background} onChange={(next) => adjustSettings({ reader: { background: next } })} />
        </Row>
        <ChoiceRow section="reader" name="quality" label="Image quality" hint="Data saver loads smaller, compressed pages where a source offers them" options={IMAGE_QUALITIES} />
      </Group>

      <Group title="Immersion Mode" ja="没入" description="Nothing but the page, as large as the screen allows, with one chapter running into the next. An edge of the screen, a key or a tap in the middle brings the controls back for a moment.">
        <ToggleRow section="reader" name="immersion" label="Read in Immersion Mode" hint="Stays the way it was last left in the reader" keywords="distraction free fullscreen" />
        {canFillScreen() && <ToggleRow section="reader" name="immersionFullscreen" label="Use the whole screen" keywords="fullscreen" />}
        <Row label="Background" hint="Pure black turns the pixels of an OLED screen off" keywords="color oled black immersion">
          <Swatches label="Immersion Mode backgrounds" colors={READER_BACKGROUNDS} value={immersionBackground} onChange={(next) => void updateSettings({ reader: { immersionBackground: next } })} />
          <ColorField label="Immersion Mode background" value={immersionBackground} onChange={(next) => adjustSettings({ reader: { immersionBackground: next } })} />
        </Row>
      </Group>

      <Group title="Controls" ja="操作">
        <ToggleRow section="reader" name="clickTurnsPages" label="Click to turn pages" hint="Left and right edges turn the page, the middle shows the controls" />
        <ToggleRow section="reader" name="invertClicks" label="Swap the click areas" disabled={!clickTurnsPages} keywords="invert" />
        <ToggleRow section="reader" name="wheelTurnsPages" label="Mouse wheel turns pages" hint="A page taller than the window is scrolled first" />
        <ToggleRow section="reader" name="smoothScroll" label="Smooth scrolling" />
        <ChoiceRow section="reader" name="turnAnimation" label="Turning a page" options={TURN_ANIMATIONS} keywords="animation transition effect" />
        <ToggleRow section="reader" name="autoHide" label="Hide the controls while reading" hint="Otherwise they keep a place of their own beside the pages" keywords="interface toolbar" />
        <SliderRow section="reader" name="autoHideDelay" label="Hide after" min={500} max={10_000} step={250} format={(value) => `${(value / 1000).toFixed(1)} s`} disabled={!autoHide} keywords="controls delay" />
        <ToggleRow section="reader" name="hideCursor" label="Hide the mouse pointer too" disabled={!autoHide} keywords="cursor" />
        <ToggleRow section="reader" name="showPageNumber" label="Page number" hint="Stays visible where a page leaves room for it" />
        <ToggleRow section="reader" name="showProgressBar" label="Progress bar" hint="A thin line at the edge, where a page leaves room for it" />
      </Group>

      <Group title="Chapters" ja="章">
        <ToggleRow section="reader" name="autoNextChapter" label="Continue with the next chapter" hint="Counts down on the last screen of a chapter. Any key or movement stops it." keywords="automatic" />
        <SliderRow section="reader" name="autoNextDelay" label="Wait before continuing" min={0} max={30} format={(value) => (value ? `${value} s` : 'None')} disabled={!autoNextChapter} keywords="next chapter delay" />
        <SliderRow section="reader" name="preloadPages" label="Pages loaded ahead" min={0} max={15} format={String} keywords="preload" />
        <ToggleRow section="reader" name="keepAwake" label="Keep the screen on" hint="While you are reading, not while Kuro is just open" keywords="sleep display" />
      </Group>
    </>
  )
}
