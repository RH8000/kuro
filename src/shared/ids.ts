/** Global identifiers look like `mangadex:c4ca02fb-…`: the source, a colon, the source's own key. */

import { IMAGE_SCHEME } from './app-info'

export function makeId(sourceId: string, key: string): string {
  return `${sourceId}:${key}`
}

export function splitId(id: string): { sourceId: string; key: string } {
  const colon = id.indexOf(':')
  return colon < 0 ? { sourceId: '', key: id } : { sourceId: id.slice(0, colon), key: id.slice(colon + 1) }
}

export const LOCAL_SOURCE = 'local'
export const MANGADEX_SOURCE = 'mangadex'
export const PEPPERCARROT_SOURCE = 'peppercarrot'
export const GAIA_SOURCE = 'gaia'
export const NDL_SOURCE = 'ndl'
/** The catalogue of the website, which brings all sources together. */
export const KURO_SOURCE = 'kuro'
/** A source that is only being tried out. */
export const TRIAL_SOURCE = 'trial'

export type CoverSize = 'small' | 'medium' | 'full'

/** What the addresses of pictures begin with: a scheme of Kuro's own in the app, and a path on the website. */
let pictures = `${IMAGE_SCHEME}://`

/** Called once, before the first address is made. */
export function setPictureBase(base: string): void {
  pictures = base
}

/** Cover of a series Kuro has stored. The revision changes whenever the artwork does. */
export function coverUrl(mangaId: string, revision: number): string {
  return `${pictures}cover/${encodeURIComponent(mangaId)}?v=${revision}`
}

/** Artwork that belongs to a source but not to the library, such as a search result. */
export function remoteImageUrl(sourceId: string, url: string): string {
  return `${pictures}remote/${encodeURIComponent(sourceId)}?u=${encodeURIComponent(url)}`
}

/** Wide artwork for the banner on Home. */
export function bannerUrl(url: string): string {
  return `${pictures}banner/?u=${encodeURIComponent(url)}`
}

/** First page of a file that is about to be imported. */
export function previewUrl(token: string): string {
  return `${pictures}preview/${encodeURIComponent(token)}?v=1`
}

export function pageUrl(chapterId: string, index: number, revision: number | string = 0): string {
  return `${pictures}page/${encodeURIComponent(chapterId)}/${index}?r=${revision}`
}

/** Pictures the person picked themselves: profile images and background artwork. */
export function assetUrl(name: string): string {
  return `${pictures}asset/${encodeURIComponent(name)}`
}

export function sizedCover(url: string | null, size: CoverSize): string | undefined {
  return url ? `${url}&s=${size}` : undefined
}
