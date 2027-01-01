/** The reader's choices with their names, shared by Settings and the panel inside the reader. */

import { ChevronsDown, ChevronsLeft, ChevronsRight, GalleryVertical, ScrollText, type LucideIcon } from 'lucide-react'
import type { FitMode, ImageQuality, PageLayout, ReaderMode, TurnAnimation, WidePageMode } from '@shared/settings'

interface Choice<T extends string> {
  value: T
  label: string
  hint?: string
}

export const READER_MODES: (Choice<ReaderMode> & { icon: LucideIcon; short: string })[] = [
  { value: 'rtl', label: 'Right to left', short: 'Manga', hint: 'Manga', icon: ChevronsLeft },
  { value: 'ltr', label: 'Left to right', short: 'Comic', hint: 'Western comics', icon: ChevronsRight },
  { value: 'vertical', label: 'Top to bottom', short: 'Vertical', hint: 'One page at a time', icon: ChevronsDown },
  { value: 'continuous', label: 'Continuous', short: 'Scroll', hint: 'Pages with gaps', icon: GalleryVertical },
  { value: 'webtoon', label: 'Webtoon', short: 'Webtoon', hint: 'One long strip', icon: ScrollText }
]

export const PAGE_LAYOUTS: Choice<PageLayout>[] = [
  { value: 'single', label: 'One page' },
  { value: 'double', label: 'Two pages' },
  { value: 'auto', label: 'Automatic' }
]

export const FIT_MODES: Choice<FitMode>[] = [
  { value: 'screen', label: 'Screen' },
  { value: 'width', label: 'Width' },
  { value: 'height', label: 'Height' },
  { value: 'original', label: 'Original' }
]

export const WIDE_PAGES: Choice<WidePageMode>[] = [
  { value: 'spread', label: 'By itself' },
  { value: 'split', label: 'Split in two' },
  { value: 'fit', label: 'Like any page' }
]

export const IMAGE_QUALITIES: Choice<ImageQuality>[] = [
  { value: 'original', label: 'Original' },
  { value: 'saver', label: 'Data saver' }
]

export const TURN_ANIMATIONS: Choice<TurnAnimation>[] = [
  { value: 'slide', label: 'Slide' },
  { value: 'fade', label: 'Fade' },
  { value: 'none', label: 'None' }
]

export const READER_BACKGROUNDS = ['#000000', '#0D0D10', '#1C1C23', '#3A3A42', '#F4F1EA', '#FFFFFF']

/** Modes that scroll through the whole chapter instead of turning pages. */
export const isStrip = (mode: ReaderMode): boolean => mode === 'continuous' || mode === 'webtoon'
