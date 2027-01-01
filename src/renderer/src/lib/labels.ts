import { BookmarkCheck, BookOpen, CircleCheck, CirclePause, CircleX, type LucideIcon } from 'lucide-react'
import type { Demographic, LibraryStatus } from '@shared/types'

export const STATUS_ICONS: Record<LibraryStatus, LucideIcon> = {
  reading: BookOpen,
  plan_to_read: BookmarkCheck,
  completed: CircleCheck,
  on_hold: CirclePause,
  dropped: CircleX
}

export const DEMOGRAPHIC_LABELS: Record<Demographic, string> = {
  shounen: 'Shounen',
  shoujo: 'Shoujo',
  seinen: 'Seinen',
  josei: 'Josei'
}

/** What going on with the next free chapter leaves out. */
export const skippedChapters = (count: number): string =>
  `${count === 1 ? 'The chapter in between isn’t' : `The ${count.toLocaleString('en')} chapters in between aren’t`} free to read here, so this skips part of the story.`

/** What screen readers call the colours people can choose from. */
export const COLOR_NAMES: Record<string, string> = {
  '#8B5CF6': 'Purple',
  '#7C4DEB': 'Deep purple',
  '#5B8DEF': 'Blue',
  '#22B8CF': 'Cyan',
  '#34C38F': 'Green',
  '#EAB308': 'Yellow',
  '#F97316': 'Orange',
  '#E5383B': 'Red',
  '#EC4899': 'Pink',
  '#F19CBB': 'Pastel pink',
  '#94A3B8': 'Grey',
  '#F2F2F2': 'White'
}

/** Colours offered for collections. */
export const COLLECTION_COLORS = ['#8B5CF6', '#5B8DEF', '#22B8CF', '#34C38F', '#EAB308', '#F97316', '#E5383B', '#EC4899', '#94A3B8']

/** Colours offered for buttons, progress and highlights. */
export const ACCENT_COLORS = ['#8B5CF6', '#5B8DEF', '#22B8CF', '#34C38F', '#EAB308', '#F97316', '#E5383B', '#EC4899', '#F2F2F2']
