/** What may become a source, whoever adds it, and what is known about some of them in advance. */

import { publisherOf } from '@shared/publishers'
import { SUGGESTIONS, type Suggestion } from '@shared/suggestions'
import { websiteFor } from '@shared/websites'
import { addressKey, hostKey } from './address'
import type { SourceFile } from './format'

/** Names that leave no doubt about what is on a website. */
const ADULT = /hentai|porn|nsfw|rule34|(?:^|[.-])xxx|xxx(?:$|[.-])|(?:^|\.)18(?:comic|manga|toon|mh)/i

export interface Refusal {
  reason:
    /** Its own website shows the chapters, and Kuro leads there. */
    | 'publisher'
    /** Nothing says that whoever made the comics agrees to them being there. */
    | 'unconfirmed'
    | 'adult'
  name: string
}

/** Why Kuro doesn't read from a website, or null if nothing speaks against it. */
export function refusalOf(address: string): Refusal | null {
  const publisher = publisherOf(address)
  if (publisher) return { reason: 'publisher', name: publisher.name }
  const site = websiteFor(address)
  if (site) return { reason: 'unconfirmed', name: site.name }
  const host = hostKey(new URL(address))
  return ADULT.test(host) ? { reason: 'adult', name: host } : null
}

export const suggestionOn = (address: string): Suggestion | undefined => SUGGESTIONS.find((suggestion) => hostKey(new URL(suggestion.address)) === hostKey(new URL(address)))

/** What Kuro knows about the comics it suggests itself is better than what their websites say. */
export function describe(file: SourceFile, address: string): SourceFile {
  const known = suggestionOn(address)
  if (!known) return file
  const { name, by, description, rating } = known
  // Another address on the same website may be about something else, but it is meant for the same people.
  if (addressKey(known.address) !== addressKey(address)) return { ...file, rating }
  const [comic, ...others] = file.titles ?? []
  const isSingle = comic !== undefined && others.length === 0
  return { ...file, name, description, rating, ...(isSingle && { titles: [{ ...comic, title: name, authors: [by], description: comic.description ?? description }] }) }
}
