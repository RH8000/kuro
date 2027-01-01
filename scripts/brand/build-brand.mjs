/**
 * Draws the app icon, the installer artwork and the icons of the website from src/shared/logo.ts.
 *
 *   npm run brand
 *
 * Writes resources/icon.ico, resources/icon.png, everything electron-builder expects in build/, and
 * what browsers look for in src/web/public/.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { LOGO_GRID, logoMarkup } from '../../src/shared/logo.ts'

const root = join(import.meta.dirname, '../..')
const build = join(root, 'build')
const resources = join(root, 'resources')
const website = join(root, 'src/web/public')
for (const folder of [build, resources, website]) mkdirSync(folder, { recursive: true })

const INK = '#FFFFFF'
const PURPLE = '#8B5CF6'
const LILAC = '#A78BFA'

const defs = `<defs>
  <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22222B"/><stop offset="1" stop-color="#0B0B0E"/></linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".2"/><stop offset=".5" stop-color="#FFFFFF" stop-opacity=".05"/><stop offset="1" stop-color="${PURPLE}" stop-opacity=".3"/></linearGradient>
  <linearGradient id="drops" gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="86" y2="0"><stop offset="0" stop-color="${PURPLE}"/><stop offset="1" stop-color="${LILAC}"/></linearGradient>
</defs>`

/** The mark placed in a square of the given size. */
const mark = (x, y, size, bars = INK, drops = 'url(#drops)') =>
  `<g transform="translate(${x} ${y}) scale(${size / LOGO_GRID})">${logoMarkup(bars, drops)}</g>`

/** The icon at any size from 128 pixels up. */
const tile = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">${defs}
  <rect x="6" y="6" width="244" height="244" rx="56" fill="url(#tile)"/>
  <rect x="7.5" y="7.5" width="241" height="241" rx="54.5" fill="none" stroke="url(#rim)" stroke-width="3"/>
  ${mark(41, 39, 174)}
</svg>`

/**
 * Small icons are placed on whole pixels by hand, because a scaled-down drawing turns to grey mush.
 * Rows are the tops of the five horizontal bars; `drop` is where the purple drops begin.
 */
const SMALL = {
  16: { radius: 3.5, bar: 1, side: 1, stem: 2, box: [4, 12], rows: [2, 4, 6, 8, 10], short: [4, 12], long: [2, 14], drop: [12, 2], drops: [2, 5, 9, 12], dropWidth: 2 },
  20: { radius: 4.5, bar: 1, side: 2, stem: 2, box: [4, 16], rows: [2, 5, 8, 11, 14], short: [4, 16], long: [2, 18], drop: [16, 2], drops: [3, 7, 11, 15], dropWidth: 2 },
  24: { radius: 5.5, bar: 2, side: 2, stem: 2, box: [5, 19], rows: [3, 6, 9, 12, 15], short: [5, 19], long: [3, 21], drop: [18, 3], drops: [3, 8, 13, 18], dropWidth: 3 },
  32: { radius: 7, bar: 2, side: 2, stem: 2, box: [8, 24], rows: [4, 8, 12, 16, 20], short: [8, 24], long: [4, 28], drop: [24, 4], drops: [4, 11, 18, 25], dropWidth: 3 },
  40: { radius: 9, bar: 3, side: 3, stem: 2, box: [9, 31], rows: [5, 10, 15, 20, 25], short: [9, 31], long: [5, 35], drop: [30, 5], drops: [5, 14, 22, 31], dropWidth: 4 },
  48: { radius: 11, bar: 3, side: 4, stem: 4, box: [10, 38], rows: [6, 12, 18, 24, 30], short: [11, 37], long: [5, 43], drop: [37, 5], drops: [6, 17, 27, 38], dropWidth: 4, lean: 0.9 },
  64: { radius: 14.5, bar: 4, side: 4, stem: 4, box: [14, 50], rows: [8, 16, 24, 32, 40], short: [15, 49], long: [7, 57], drop: [49, 7], drops: [9, 23, 36, 50], dropWidth: 5, lean: 1.3 }
}

function smallTile(size) {
  const { radius, bar, side, stem, box, rows, short, long, drop, drops, dropWidth, lean = 0 } = SMALL[size]
  // There is only room for the drops to lean from 48 pixels up.
  const leaning = [-lean, lean * 0.4, lean * 0.8, lean]
  const rect = (x, y, width, height, fill = INK, rx = 0) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${fill}"/>`
  const [left, right] = box
  const boxHeight = rows[2] + bar - rows[0]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${defs}
    <rect width="${size}" height="${size}" rx="${radius}" fill="url(#tile)"/>
    <rect x=".5" y=".5" width="${size - 1}" height="${size - 1}" rx="${radius - 0.5}" fill="none" stroke="#FFFFFF" stroke-opacity=".12"/>
    ${rect(left, rows[0], side, boxHeight)}${rect(right - side, rows[0], side, boxHeight)}
    ${rows.slice(0, 3).map((y) => rect(left, y, right - left, bar)).join('')}
    ${rect((size - stem) / 2, rows[0], stem, rows[4] + bar - rows[0])}
    ${rect(short[0], rows[3], short[1] - short[0], bar)}${rect(long[0], rows[4], long[1] - long[0], bar)}
    ${drops
      .map((x, i) => {
        const fill = i < 2 ? '#9166F7' : LILAC
        if (!lean) return rect(x, drop[0], dropWidth, drop[1], fill, dropWidth > 2 ? 1 : 0.4)
        const [middle, top, bottom] = [x + dropWidth / 2, drop[0] + dropWidth / 2, drop[0] + drop[1] - dropWidth / 2 + 1]
        return `<path d="M${middle - leaning[i]} ${top}L${middle + leaning[i]} ${bottom}" stroke="${fill}" stroke-width="${dropWidth}" stroke-linecap="round"/>`
      })
      .join('')}
  </svg>`
}

const render = (svg) => sharp(Buffer.from(svg))
const iconSvg = (size) => (SMALL[size] ? smallTile(size) : tile(size))

// ─── Icon file ──────────────────────────────────────────────────────────────

/** Small sizes are stored as classic bitmaps, which every Windows component can read. */
async function bitmapEntry(size) {
  const pixels = await render(iconSvg(size)).ensureAlpha().raw().toBuffer()
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const body = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = ((size - 1 - y) * size + x) * 4
      body[to] = pixels[from + 2]
      body[to + 1] = pixels[from + 1]
      body[to + 2] = pixels[from]
      body[to + 3] = pixels[from + 3]
    }
  }
  const mask = Buffer.alloc((Math.ceil(size / 32) * 4) * size)
  return Buffer.concat([header, body, mask])
}

async function buildIcon(sizes) {
  const images = await Promise.all(sizes.map((size) => (size < 128 ? bitmapEntry(size) : render(iconSvg(size)).png().toBuffer())))
  const directory = Buffer.alloc(6 + 16 * sizes.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(sizes.length, 4)
  let offset = directory.length
  sizes.forEach((size, i) => {
    const entry = 6 + 16 * i
    directory[entry] = size % 256
    directory[entry + 1] = size % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(images[i].length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += images[i].length
  })
  return Buffer.concat([directory, ...images])
}

// ─── Installer artwork ──────────────────────────────────────────────────────

/** NSIS only accepts uncompressed 24-bit bitmaps. */
async function bitmap(svg, width, height) {
  const pixels = await render(svg).flatten({ background: '#0D0D10' }).removeAlpha().raw().toBuffer()
  const row = Math.ceil((width * 3) / 4) * 4
  const file = Buffer.alloc(54 + row * height)
  file.write('BM', 0)
  file.writeUInt32LE(file.length, 2)
  file.writeUInt32LE(54, 10)
  file.writeUInt32LE(40, 14)
  file.writeInt32LE(width, 18)
  file.writeInt32LE(height, 22)
  file.writeUInt16LE(1, 26)
  file.writeUInt16LE(24, 28)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3
      const to = 54 + (height - 1 - y) * row + x * 3
      file[to] = pixels[from + 2]
      file[to + 1] = pixels[from + 1]
      file[to + 2] = pixels[from]
    }
  }
  return file
}

/** The panels of an empty manga page, faint, behind the mark. */
const panels = `<g fill="none" stroke="#FFFFFF" stroke-opacity=".055" stroke-width="1">
  <path d="M12.5 178.5H98.5V236.5H12.5Z"/><path d="M106.5 178.5H151.5V212.5H106.5Z"/>
  <path d="M106.5 220.5H151.5V301.5H106.5Z"/><path d="M12.5 244.5H98.5V301.5H12.5Z"/></g>`

const sidebar = `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314">${defs}
  <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#17171D"/><stop offset="1" stop-color="#0B0B0E"/></linearGradient>
  <rect width="164" height="314" fill="url(#ground)"/>${panels}
  ${mark(42, 58, 80)}
  <rect width="164" height="2" y="312" fill="${PURPLE}"/>
</svg>`

const header = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57">${defs}
  <rect width="150" height="57" fill="#FFFFFF"/>${mark(101, 9, 39, '#16161B', PURPLE)}
</svg>`

const portable = `<svg xmlns="http://www.w3.org/2000/svg" width="310" height="188">${defs}
  <rect width="310" height="188" fill="#0D0D10"/>
  <rect x=".5" y=".5" width="309" height="187" fill="none" stroke="#28282F"/>
  ${mark(115, 54, 80)}
  <path d="M0 187H310" stroke="${PURPLE}" stroke-width="2"/>
</svg>`

const icon = await buildIcon([16, 20, 24, 32, 40, 48, 64, 128, 256])
writeFileSync(join(resources, 'icon.ico'), icon)
writeFileSync(join(build, 'icon.ico'), icon)
await render(iconSvg(512)).png().toFile(join(resources, 'icon.png'))
const sidebarBitmap = await bitmap(sidebar, 164, 314)
writeFileSync(join(build, 'installerSidebar.bmp'), sidebarBitmap)
writeFileSync(join(build, 'uninstallerSidebar.bmp'), sidebarBitmap)
writeFileSync(join(build, 'installerHeader.bmp'), await bitmap(header, 150, 57))
writeFileSync(join(build, 'portableSplash.bmp'), await bitmap(portable, 310, 188))

// ─── Website ────────────────────────────────────────────────────────────────

/** Fills the whole square. Phones cut their own shape out of it, so the mark keeps its distance from the edges. */
const full = (size, share) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">${defs}
  <rect width="256" height="256" fill="url(#tile)"/>
  ${mark(128 - 128 * share, 128 - 130 * share, 256 * share)}
</svg>`

writeFileSync(join(website, 'favicon.ico'), await buildIcon([16, 32, 48]))
writeFileSync(join(website, 'icon.svg'), `${tile(256).replace(/\n\s*/g, '')}\n`)
await render(full(180, 0.66)).png().toFile(join(website, 'apple-touch-icon.png'))
for (const size of [192, 512]) await render(tile(size)).png().toFile(join(website, `icon-${size}.png`))
await render(full(512, 0.54)).png().toFile(join(website, 'icon-maskable.png'))

// ─── Contact sheet, for checking the result by eye ──────────────────────────

if (process.argv[2]) {
  const layers = []
  let x = 20
  for (const size of [16, 20, 24, 32, 40, 48, 64]) {
    const png = await render(iconSvg(size)).png().toBuffer()
    layers.push({ input: png, left: x, top: 20 })
    layers.push({ input: await sharp(png).resize(size * 5, size * 5, { kernel: 'nearest' }).toBuffer(), left: x, top: 100 })
    x += size * 5 + 20
  }
  layers.push({ input: await render(iconSvg(256)).png().toBuffer(), left: 20, top: 440 })
  layers.push({ input: await render(sidebar).png().toBuffer(), left: 320, top: 440 })
  layers.push({ input: await render(header).png().toBuffer(), left: 520, top: 440 })
  await sharp({ create: { width: x, height: 780, channels: 3, background: '#3A4252' } }).composite(layers).png().toFile(process.argv[2])
}

console.log('Icons and installer artwork written to resources/, build/ and src/web/public/.')
