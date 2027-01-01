/** Builds the server of the website into plain files for Node. Only native libraries are left to be installed. */

import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import packageFile from './package.json' with { type: 'json' }
import { folders, license } from './scripts/vite/interface.ts'

const root = import.meta.dirname
const installed = Object.keys(packageFile.dependencies)

export default defineConfig({
  root,
  publicDir: false,
  resolve: { alias: folders },
  ssr: { noExternal: true, external: installed },
  build: {
    ssr: true,
    outDir: resolve(root, 'dist/server'),
    emptyOutDir: true,
    license,
    target: 'node22',
    minify: false,
    rolldownOptions: {
      // Workers are entries of their own so they can be started from disk by URL.
      input: {
        index: resolve(root, 'src/server/index.ts'),
        'media-worker': resolve(root, 'src/main/media/worker.ts'),
        'web-worker': resolve(root, 'src/main/web/worker.ts')
      },
      external: [...builtinModules, /^node:/, ...installed],
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' }
    }
  }
})
