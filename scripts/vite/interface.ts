import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/** The project's own folder. Some tools put this file together with their configuration first, and then it seems to be somewhere else. */
export const root = [resolve(import.meta.dirname, '../..'), import.meta.dirname].find((folder) => existsSync(resolve(folder, 'src/shared/logo.ts')))!

/** The names the code uses for its own folders. */
export const folders = {
  '@shared': resolve(root, 'src/shared'),
  '@main': resolve(root, 'src/main'),
  '@server': resolve(root, 'src/server'),
  '@web': resolve(root, 'src/web'),
  '@': resolve(root, 'src/renderer/src')
}

/** What the interface talks to. Both have the same shape, and each build only gets its own. */
export const bridges = {
  app: { '@bridge': resolve(root, 'src/renderer/src/lib/bridge.ts') },
  web: { '@bridge': resolve(root, 'src/web/bridge.ts') }
}

/** Keeps the two large, rarely changing runtimes cacheable across interface changes. */
export const codeSplitting = {
  includeDependenciesRecursively: false,
  groups: [
    { name: 'react', test: /node_modules[/\\](?:react|react-dom|scheduler)[/\\]/ },
    { name: 'motion', test: /node_modules[/\\](?:motion|motion-dom|motion-utils|framer-motion)[/\\]/ }
  ]
}

/** Collected by scripts/licenses.mjs after the build, together with the notices of native libraries. */
export const license = { fileName: 'licenses.json' }
