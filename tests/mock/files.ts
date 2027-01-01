/** Builds small, genuine comic files for the tests. */

import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import yazl from 'yazl'
import { mockPage } from './mangadex'

export type FileMap = Record<string, Uint8Array | string>

export async function pagesNamed(names: string[]): Promise<FileMap> {
  return Object.fromEntries(await Promise.all(names.map(async (name, index) => [name, await mockPage(index, 300, 450)] as const)))
}

export async function writeZip(path: string, files: FileMap, compress = false): Promise<string> {
  mkdirSync(dirname(path), { recursive: true })
  const zip = new yazl.ZipFile()
  for (const [name, content] of Object.entries(files)) zip.addBuffer(Buffer.from(content as Uint8Array), name, { compress })
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(path))
  return path
}

export function writeFolder(path: string, files: FileMap): string {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), content)
  }
  return path
}

// ─── RAR ────────────────────────────────────────────────────────────────────

/** RAR's variable-length integers: seven bits at a time, lowest first. */
function vint(value: number): Buffer {
  const bytes: number[] = []
  do {
    bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0))
    value = Math.floor(value / 128)
  } while (value > 0)
  return Buffer.from(bytes)
}

function header(fields: Buffer[]): Buffer {
  const body = Buffer.concat(fields)
  const sized = Buffer.concat([vint(body.length), body])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32LE(crc32(sized))
  return Buffer.concat([checksum, sized])
}

/** Writes a RAR 5 archive with uncompressed entries. There is no free RAR packer to borrow. */
export function writeRar(path: string, files: FileMap, options: { solid?: boolean } = {}): string {
  const parts = [Buffer.from('Rar!\x1a\x07\x01\x00', 'latin1'), header([vint(1), vint(0), vint(options.solid ? 4 : 0)])]
  for (const [index, [name, content]] of Object.entries(files).entries()) {
    const data = Buffer.from(content as Uint8Array)
    const encoded = Buffer.from(name, 'utf8')
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32LE(crc32(data))
    parts.push(
      header([
        vint(2), // file header
        vint(2), // followed by data
        vint(data.length),
        vint(4), // a checksum is present
        vint(data.length),
        vint(0x20),
        checksum,
        vint(options.solid && index > 0 ? 0x40 : 0), // stored, not compressed
        vint(0), // Windows
        vint(encoded.length),
        encoded
      ]),
      data
    )
  }
  parts.push(header([vint(5), vint(0), vint(0)]))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat(parts))
  return path
}

// ─── PDF ────────────────────────────────────────────────────────────────────

/** A PDF with one coloured rectangle per page. */
export function writePdf(path: string, pageCount: number, title = 'Drawn Pages', author = 'P. Author'): string {
  const objects: string[] = []
  const add = (body: string) => objects.push(body)
  const kids = Array.from({ length: pageCount }, (_, index) => `${4 + index * 2} 0 R`)
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>`)
  add(`<< /Title (${title}) /Author (${author}) >>`)
  for (let index = 0; index < pageCount; index++) {
    const drawing = `${(index % 3) / 2} 0.4 0.8 rg 60 80 280 440 re f`
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Contents ${5 + index * 2} 0 R /Resources << >> >>`)
    add(`<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`)
  }
  let text = '%PDF-1.4\n'
  const offsets = objects.map((body, index) => {
    const offset = text.length
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const table = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  text += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, 'latin1')
  return path
}

export const COMIC_INFO = `<?xml version="1.0"?>
<ComicInfo>
  <Title>First Snow</Title>
  <Series>Winter Letters</Series>
  <Number>7</Number>
  <Volume>2</Volume>
  <Summary>Two pen pals finally meet.</Summary>
  <Year>2022</Year>
  <Writer>Mori Kana, Ito Jun</Writer>
  <Penciller>Mori Kana</Penciller>
  <Genre>Romance, Drama</Genre>
  <LanguageISO>en</LanguageISO>
  <Manga>YesAndRightToLeft</Manga>
</ComicInfo>`
