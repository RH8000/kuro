/** Builds the website: the same interface as in the app, with a browser around it instead of Electron. */

import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { bridges, codeSplitting, folders, license } from './scripts/vite/interface.ts'
import { splash } from './scripts/vite/splash.ts'

const root = import.meta.dirname
/** Where the server runs during development. See `npm run dev:server`. */
const server = process.env.KURO_SERVER ?? 'http://127.0.0.1:8420'

export default defineConfig({
  root: resolve(root, 'src/web'),
  // Every page has an address of its own, so files can't be looked for next to it.
  base: '/',
  define: { __WEB__: 'true' },
  resolve: { alias: { ...folders, ...bridges.web } },
  plugins: [react(), tailwindcss(), splash()],
  server: { port: 5173, strictPort: true, proxy: Object.fromEntries(['/api', '/img'].map((path) => [path, { target: server, changeOrigin: true, headers: { origin: server } }])) },
  build: {
    outDir: resolve(root, 'dist/web'),
    emptyOutDir: true,
    license,
    // The oldest versions that the styles work in.
    target: ['chrome111', 'edge111', 'firefox128', 'safari16.4'],
    assetsInlineLimit: 2048,
    rolldownOptions: { output: { codeSplitting } }
  }
})
