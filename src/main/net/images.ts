/** Recognising image files by their contents, and reading their size without decoding them. */

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif' | 'image/gif' | 'image/bmp'

export function sniffImage(bytes: Uint8Array): ImageType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(0, 4) === 'GIF8') return 'image/gif'
  if (ascii(4, 8) === 'ftyp' && /avi[fs]|mif1|msf1/.test(ascii(8, Math.min(bytes.length, 40)))) return 'image/avif'
  if (ascii(0, 2) === 'BM') return 'image/bmp'
  return null
}

export const extensionFor = (type: ImageType): string =>
  ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', 'image/bmp': 'bmp' })[type]

/** Pixel dimensions for the formats whose headers are simple to read; null otherwise. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const valid = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)
  try {
    switch (sniffImage(bytes)) {
      case 'image/png':
        return valid(view.getUint32(16), view.getUint32(20))
      case 'image/gif':
        return valid(view.getUint16(6, true), view.getUint16(8, true))
      case 'image/bmp':
        return valid(view.getInt32(18, true), Math.abs(view.getInt32(22, true)))
      case 'image/jpeg':
        return jpegSize(view)
      case 'image/webp':
        return webpSize(view)
      case 'image/avif':
        return avifSize(view)
      default:
        return null
    }
  } catch {
    // Truncated headers read past the end of the view.
    return null
  }
}

function jpegSize(view: DataView): { width: number; height: number } | null {
  let offset = 2
  let rotated = false
  while (offset < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null
    const marker = view.getUint8(offset + 1)
    if (marker === 0xff) {
      offset += 1
      continue
    }
    const length = view.getUint16(offset + 2)
    if (marker === 0xe1) rotated = exifRotated(view, offset + 4, length - 2)
    // Start-of-frame markers, leaving out the Huffman, arithmetic and JPG extension ones.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const [height, width] = [view.getUint16(offset + 5), view.getUint16(offset + 7)]
      return rotated ? { width: height, height: width } : { width, height }
    }
    offset += 2 + length
  }
  return null
}

/** Orientations 5–8 are stored on their side. */
function exifRotated(view: DataView, start: number, length: number): boolean {
  if (length < 14 || view.getUint32(start) !== 0x45786966) return false
  const tiff = start + 6
  const little = view.getUint16(tiff) === 0x4949
  const directory = tiff + view.getUint32(tiff + 4, little)
  const entries = view.getUint16(directory, little)
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) >= 5
  }
  return false
}

function webpSize(view: DataView): { width: number; height: number } | null {
  const format = view.getUint32(12)
  if (format === 0x56503858) {
    const u24 = (at: number) => view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16)
    return { width: u24(24) + 1, height: u24(27) + 1 }
  }
  if (format === 0x5650384c) {
    const bits = view.getUint32(21, true)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
}

function avifSize(view: DataView): { width: number; height: number } | null {
  // The largest "ispe" box describes the full image; smaller ones are thumbnails or tiles.
  let best: { width: number; height: number } | null = null
  for (let i = 0; i + 16 <= Math.min(view.byteLength, 4096); i++) {
    if (view.getUint32(i) !== 0x69737065) continue
    const size = { width: view.getUint32(i + 8), height: view.getUint32(i + 12) }
    if (size.width > 0 && size.height > 0 && (!best || size.width * size.height > best.width * best.height)) best = size
  }
  return best
}
