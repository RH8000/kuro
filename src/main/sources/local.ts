/**
 * Files on this computer. Local series are created by the import service and read straight from
 * disk, so this adapter only has to describe itself; there is nothing to look up elsewhere.
 */

import { AppError } from '@shared/errors'
import { LOCAL_SOURCE } from '@shared/ids'
import type { Capability } from '@shared/types'
import type { ImageData, OpenChapter, SourceAdapter, UrlMatch } from './types'

const nowhere = () => Promise.reject(new AppError('invalid', 'Local files have no online information to look up.'))

export class LocalSource implements SourceAdapter {
  readonly id = LOCAL_SOURCE
  readonly type = 'local' as const
  readonly name = 'Local Files'
  readonly description = 'Comics you own, read from this computer: CBZ, CBR, ZIP, PDF and image folders.'
  readonly homepage = null
  readonly attribution = null
  readonly capabilities: Capability[] = ['metadata', 'covers', 'chapters', 'pages']
  readonly languages: string[] = []

  async check(): Promise<void> {}

  matchUrl(): UrlMatch | null {
    return null
  }

  getManga = nowhere
  getChapters = nowhere
  openChapter: () => Promise<OpenChapter> = nowhere
  getImage: () => Promise<ImageData> = nowhere

  ownsImage(): boolean {
    return false
  }
}
