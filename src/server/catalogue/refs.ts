/** Names for things in the shared catalogue. They stay the same for as long as libraries may hold them. */

import { createHash } from 'node:crypto'

const hash = (text: string, length: number): string => createHash('sha1').update(text).digest('hex').slice(0, length)

/** An edition is called after the first title that was listed for it: `mangadex.c52b2ce3-…`. */
export const editionIdFor = (sourceId: string, key: string): string => `${sourceId}.${/^[\w-]{1,80}$/.test(key) ? key : `h${hash(key, 16)}`}`

/** The edition a chapter belongs to, which its key begins with. */
export const editionOf = (chapterKey: string): string => chapterKey.slice(0, chapterKey.indexOf('/'))

// ─── Covers ─────────────────────────────────────────────────────────────────

/**
 * Covers are asked for by the title they belong to and not by their address, so nobody can have the
 * server fetch something else. The end changes with the cover, because browsers keep it for good.
 */
export const coverRef = (sourceId: string, key: string, address: string): string => `cover:${sourceId}/${encodeURIComponent(key)}/${hash(address, 8)}`

export function readCoverRef(ref: string): { sourceId: string; key: string } | null {
  const match = /^cover:([\w-]+)\/([^/]+)\/[0-9a-f]{8}$/.exec(ref)
  return match && { sourceId: match[1]!, key: decodeURIComponent(match[2]!) }
}

// ─── Titles by their place at a source ──────────────────────────────────────

/** A title or chapter somebody has pasted the address of. */
export const placeRef = (sourceId: string, key: string): string => `at:${sourceId}/${encodeURIComponent(key)}`

export function readPlaceRef(ref: string): { sourceId: string; key: string } | null {
  const match = /^at:([\w-]+)\/([^/]+)$/.exec(ref)
  return match && { sourceId: match[1]!, key: decodeURIComponent(match[2]!) }
}
