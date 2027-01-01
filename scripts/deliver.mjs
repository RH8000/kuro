/** Package the reproducible inputs and human-readable release files after testing. */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import yazl from 'yazl'
import './schema.mjs'

const release = 'release'
const inputs = [
  '.gitignore', '.npmrc', '.oxlintrc.json', 'README.md', 'THIRD-PARTY-LICENSES.txt',
  'package.json', 'package-lock.json', 'electron-builder.yml', 'electron.vite.config.ts',
  'tsconfig.base.json', 'tsconfig.json', 'tsconfig.node.json', 'tsconfig.web.json', 'vitest.config.ts'
]
for (const folder of ['src', 'tests', 'scripts', 'build', 'resources', 'docs']) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true })
  for (const file of files) {
    if (!file.isFile() || file.name.endsWith('.log') || file.name.startsWith('.env')) continue
    const path = join(file.parentPath, file.name).replaceAll('\\', '/')
    if (!path.includes('/.artifacts/')) inputs.push(path)
  }
}

await mkdir(join(release, 'docs'), { recursive: true })
for (const path of ['README.md', 'THIRD-PARTY-LICENSES.txt', 'docs/SOURCES.md', 'docs/DEVELOPMENT.md', 'docs/TEST-RESULTS.md', 'docs/schema.sql']) {
  await copyFile(path, join(release, path))
}
await copyFile('resources/icon.ico', join(release, 'Kuro.ico'))
await copyFile('resources/icon.png', join(release, 'Kuro.png'))
const zip = new yazl.ZipFile()
const target = join(release, 'Kuro-Source.zip')
const output = pipeline(zip.outputStream, createWriteStream(`${target}.part`))
for (const input of inputs.sort()) zip.addFile(input, `kuro/${input}`)
zip.end()
await output
const reader = await yauzl.openPromise(`${target}.part`, { lazyEntries: true, autoClose: false })
const missing = new Set(inputs)
try {
  for await (const entry of reader.eachEntry()) {
    const file = entry.fileName.slice(5)
    if (!entry.fileName.startsWith('kuro/') || !missing.delete(file)) throw new Error(`Unexpected entry: ${entry.fileName}`)
    const a = await hash(await reader.openReadStreamPromise(entry))
    if (a !== await hash(createReadStream(file))) throw new Error(`Archive mismatch: ${file}`)
  }
} finally { reader.close() }
if (missing.size) throw new Error(`Missing entries: ${[...missing].join(', ')}`)
await rename(`${target}.part`, target)
console.log(`Verified ${inputs.length} source files.`)

const sums = []
for (const name of ['Kuro-Setup.exe', 'Kuro-Portable.exe', 'Kuro-Source.zip', 'win-unpacked/Kuro.exe', 'Kuro.ico', 'Kuro.png']) {
  const path = join(release, name)
  const digest = await hash(createReadStream(path))
  sums.push(`${digest}  ${name}`)
  console.log(name, (await stat(path)).size, digest)
}
await writeFile(join(release, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)

async function hash(stream) {
  const digest = createHash('sha256')
  for await (const chunk of stream) digest.update(chunk)
  return digest.digest('hex')
}
