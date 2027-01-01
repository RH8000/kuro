/**
 * Build the distributable notice from the code actually bundled by Vite, the
 * published production dependency tree and the font and binary notices.
 * Deliberately offline: the same lockfile and build produce the same text.
 *
 *   node scripts/licenses.mjs        for the app, after `npm run build`
 *   node scripts/licenses.mjs web    for the website, after its own build
 */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const text = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n').trim()
const json = (path) => JSON.parse(text(path))
const notices = new Map()
const mit = text('scripts/notices/nodable.txt')
const { version } = json('package.json')

function add({ name, version, identifier, text: licence }) {
  const key = `${name} ${version}`
  if (notices.has(key)) return
  // These MIT packages declare their licences but omit the files from npm.
  if (!licence && name === '@nodable/entities' && identifier === 'MIT') licence = mit
  if (!licence && name === 'lazy-val' && identifier === 'MIT') {
    licence = mit.replace('Copyright (c) 2026 Nodable', 'Copyright (c) Vladimir Krivosheev')
  }
  if (!licence) throw new Error(`Missing licence text for ${key}. Check the upstream distribution.`)
  notices.set(key, `${key} • ${identifier ?? 'see below'}\n\n${licence}`)
}

function installed(path) {
  const { name, version, license } = json(`${path}/package.json`)
  const files = readdirSync(join(root, path), { withFileTypes: true })
  const licence = files.find((file) => file.isFile() && /^(licen[cs]e|copying)(\.|$)/i.test(file.name))
  add({ name, version, identifier: license, text: licence && text(`${path}/${licence.name}`) })
}

/** What goes into the styles and isn't seen by the bundler. */
const STYLES = ['@fontsource-variable/geist', '@fontsource-variable/inter', 'tailwindcss', 'radix-ui']
const sorted = () => Array.from(notices.keys()).sort().map((key) => notices.get(key))
const joined = (parts) => parts.join(`\n\n${'─'.repeat(80)}\n\n`)

function forWebsite() {
  const list = 'dist/web/licenses.json'
  for (const dependency of json(list)) add(dependency)
  for (const name of STYLES) installed(`node_modules/${name}`)
  const content = joined([
    `Kuro ${version} • Third-party licences and acknowledgements

This website uses the software and fonts below. The applicable licences and
notices are reproduced here.

Manga, chapter images and catalogue artwork belong to their respective
owners. See Sources for where they come from and why they may be shown.`,
    ...sorted()
  ])
  writeFileSync(join(root, 'dist/web/licenses.txt'), `${content}\n`)
  rmSync(join(root, list))
  console.log(`Collected ${notices.size} package licences for the website.`)
}

function forApp() {
  for (const part of ['main', 'preload', 'renderer']) {
    for (const dependency of json(`out/${part}/licenses.json`)) add(dependency)
  }
  for (const [path, pkg] of Object.entries(json('package-lock.json').packages)) {
    if (!path || pkg.dev || !existsSync(join(root, path))) continue
    if (pkg.os && !pkg.os.includes('win32')) continue
    if (pkg.cpu && !pkg.cpu.includes('x64')) continue
    installed(path)
  }
  for (const name of [...STYLES, 'electron']) installed(`node_modules/${name}`)
  const sharp = 'node_modules/@img/sharp-win32-x64'
  const versions = json(`${sharp}/versions.json`)
  const content = [
    `Kuro ${version} • Third-party licences and acknowledgements

Kuro uses the software and fonts below. The applicable licences and notices
are reproduced here. Chromium's additional notices are provided alongside
Kuro.exe in LICENSES.chromium.html. SQLite is in the public domain:
https://sqlite.org/copyright.html

Manga, chapter images and catalogue artwork belong to their respective
owners. Kuro distributes no manga. See Settings → About for source credits.`,
    ...sorted(),
    `UnRAR • extraction only\n\n${text('scripts/notices/unrar.txt')}`,
    `PDFium\n\n${text('node_modules/@hyzyla/pdfium/THIRD_PARTY_NOTICES.md')}`,
    `libvips and supporting libraries

Kuro uses the unmodified Windows DLLs supplied with sharp. For source,
build recipes and the upstream sources of the components see:
https://github.com/lovell/sharp-libvips
https://github.com/libvips/libvips/releases/tag/v${versions.vips}

These libraries may be replaced with compatible modified versions under
their respective licences. The LGPL permits reverse engineering for
debugging modifications to the covered libraries.

${Object.entries(versions).map(([name, version]) => `${name} ${version}`).join('\n')}

${text(`${sharp}/README.md`)}`,
    text('scripts/notices/lgpl-3.0.txt'),
    text('scripts/notices/gpl-3.0.txt')
  ]
  const output = joined(content).replace(/\r?\n/g, '\r\n') + '\r\n'
  writeFileSync(join(root, 'THIRD-PARTY-LICENSES.txt'), output)
  console.log(`Collected ${notices.size} package licences plus binary notices.`)
}

if (process.argv[2] === 'web') forWebsite()
else forApp()
