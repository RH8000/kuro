/** Every picture of the interface has an address. This finds what is behind it, for the window as for the website. */

import { AppError } from '@shared/errors'
import type { CoverSize } from '@shared/ids'
import type { ErrorCode } from '@shared/ipc'
import type { Kernel } from '../kernel'
import type { ImageData } from '../sources/types'
import { PREVIEW_PREFIX } from './source-maker'

/** `kind` is the first part of the address: what sort of picture it is. */
export async function loadPicture(kernel: Kernel, kind: string, path: string, query: URLSearchParams, signal?: AbortSignal): Promise<ImageData> {
  const [name = '', index = ''] = path.split('/').filter(Boolean).map(decodeURIComponent)
  const wanted = query.get('s')
  const size: CoverSize = wanted === 'small' || wanted === 'full' ? wanted : 'medium'
  switch (kind) {
    case 'cover':
      return kernel.images.cover(name, size)
    case 'remote':
      return kernel.images.remote(name, query.get('u') ?? '', size)
    case 'page':
      return kernel.reader.page(name, Number.parseInt(index, 10), signal)
    case 'asset':
      return kernel.images.asset(name)
    case 'banner':
      return kernel.images.banner(query.get('u') ?? '', (address) => kernel.anilist.bannerImage(address))
    case 'preview':
      return name.startsWith(PREVIEW_PREFIX) ? kernel.sourceMaker.preview(name) : kernel.local.preview(name)
    default:
      throw new AppError('not-found', 'There is no picture at that address.')
  }
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  'not-found': 404,
  blocked: 403,
  invalid: 422,
  unauthorised: 401,
  'rate-limited': 429,
  offline: 503,
  unavailable: 502
}

/** What went wrong, in the numbers that web requests are answered with. */
export const statusOf = (code: ErrorCode): number => STATUS[code] ?? 500
