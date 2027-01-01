/**
 * Age-appropriate filtering. It is always on: the setting only chooses between all-ages and
 * teen titles, and adult ratings cannot be enabled anywhere in the app.
 */

import type { ContentFilter } from './settings'
import type { ContentRating } from './types'

export function allowedRatings(filter: ContentFilter): ContentRating[] {
  return filter === 'teen' ? ['safe', 'suggestive'] : ['safe']
}

/** Themes that are never offered, listed or opened, whatever a title's rating says. */
const RESTRICTED_TAGS = new Set(['sexual violence', 'loli', 'lolicon', 'shota', 'shotacon', 'incest', 'rape'])

/** Whether a genre or theme has to stay out of lists, filters and searches. */
export const isHiddenTag = (name: string, hideGore: boolean): boolean =>
  RESTRICTED_TAGS.has(name.toLowerCase()) || (hideGore && name.toLowerCase() === 'gore')

const ADULT_TAGS = /^(?:adults?(?: only)?|mature|smut|hentai|erotica?|porn\w*|nsfw|18\s?\+|r-?18|sexual content|doujinshi hentai|borderline h)$/i
const TEEN_TAGS = /^(?:ecchi|fan ?service|suggestive|partial nudity|gore|graphic violence)$/i

/** The rating of a title from a website that has no ratings, judging by its genres. */
export function ratingOf(tags: string[], usual: 'everyone' | 'teen' | null): ContentRating {
  if (tags.some((tag) => ADULT_TAGS.test(tag.trim()))) return 'erotica'
  if (usual === 'teen' || tags.some((tag) => TEEN_TAGS.test(tag.trim()))) return 'suggestive'
  return usual === 'everyone' ? 'safe' : 'unknown'
}

export type FilterVerdict = 'allowed' | 'needs-teen' | 'adult' | 'restricted'

/** The verdict on a whole title: its themes first, then its rating. */
export function checkTitle(title: { contentRating: ContentRating; tags: { name: string }[] }, filter: ContentFilter): FilterVerdict {
  return title.tags.some((tag) => isHiddenTag(tag.name, false)) ? 'restricted' : checkRating(title.contentRating, filter)
}

export function checkRating(rating: ContentRating, filter: ContentFilter): FilterVerdict {
  if (rating === 'erotica' || rating === 'pornographic') return 'adult'
  if (rating === 'suggestive' && filter !== 'teen') return 'needs-teen'
  return 'allowed'
}

export function verdictMessage(verdict: FilterVerdict): string | null {
  if (verdict === 'adult') return 'This title is rated for adults, so Kuro will not open it.'
  if (verdict === 'restricted') return 'This title has themes that Kuro always leaves out, so it will not open it.'
  if (verdict === 'needs-teen') {
    return 'This title is meant for teens and older. Your content filter is set to all-ages; you can change it to Teen in Settings → Sources.'
  }
  return null
}
