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

/** Cover of a series Kuro has stored. The revision changes whenever the artwork does. */
export function coverUrl(mangaId: string, revision: number): string {
  return `${IMAGE_SCHEME}://cover/${encodeURIComponent(mangaId)}?v=${revision}`
}

/** Artwork that belongs to a source but not to the library, such as a search result. */
export function remoteImageUrl(sourceId: string, url: string): string {
  return `${IMAGE_SCHEME}://remote/${encodeURIComponent(sourceId)}?u=${encodeURIComponent(url)}`
}

/** Wide artwork for the banner on Home. */
export function bannerUrl(url: string): string {
  return `${IMAGE_SCHEME}://banner/?u=${encodeURIComponent(url)}`
}

/** First page of a file that is about to be imported. */
export function previewUrl(token: string): string {
  return `${IMAGE_SCHEME}://preview/${encodeURIComponent(token)}?v=1`
}

export function pageUrl(chapterId: string, index: number, revision: number | string = 0): string {
  return `${IMAGE_SCHEME}://page/${encodeURIComponent(chapterId)}/${index}?r=${revision}`
}

/** Pictures the person picked themselves: profile images and background artwork. */
export function assetUrl(name: string): string {
  return `${IMAGE_SCHEME}://asset/${encodeURIComponent(name)}`
}

export function sizedCover(url: string | null, size: CoverSize): string | undefined {
  return url ? `${url}&s=${size}` : undefined
}
