import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { bridges, codeSplitting, folders, license } from './scripts/vite/interface.ts'
import { splash } from './scripts/vite/splash.ts'

const root = import.meta.dirname
const only = (...names: (keyof typeof folders)[]) => ({ alias: Object.fromEntries(names.map((name) => [name, folders[name]])) })

export default defineConfig({
  main: {
    resolve: only('@shared', '@main'),
    build: {
      license,
      sourcemap: false,
      rollupOptions: {
        // Workers are separate entries so they can be started from disk by URL.
        input: {
          index: resolve(root, 'src/main/index.ts'),
          'db-worker': resolve(root, 'src/main/db/worker.ts'),
          'media-worker': resolve(root, 'src/main/media/worker.ts'),
          'web-worker': resolve(root, 'src/main/web/worker.ts')
        },
        output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' }
      }
    }
  },
  preload: {
    resolve: only('@shared'),
    build: {
      license,
      // Sandboxed preloads can only require `electron`, so everything else is bundled.
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(root, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    define: { __WEB__: 'false' },
    resolve: { alias: { ...only('@shared', '@web', '@').alias, ...bridges.app } },
    plugins: [react(), tailwindcss(), splash()],
    build: {
      license,
      target: 'chrome150',
      minify: true,
      rolldownOptions: {
        input: { index: resolve(root, 'src/renderer/index.html') },
        output: { codeSplitting }
      }
    }
  }
})
