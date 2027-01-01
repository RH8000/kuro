import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { dropPath, LOGO_BAR_RADIUS, LOGO_BARS, LOGO_DROP_WIDTH, LOGO_DROPS, LOGO_GRID } from './src/shared/logo'

const root = import.meta.dirname
const shared = resolve(root, 'src/shared')
// Collected with native libraries' notices by scripts/licenses.mjs after the build.
const license = { fileName: 'licenses.json' }

/** Draws the logo into the page itself, so it is on screen before any script has loaded. */
function splashLogo(): Plugin {
  const bars = LOGO_BARS.map(
    ({ x, y, width, height, pen }, i) =>
      `<rect class="${pen}" style="--n:${i}" x="${x}" y="${y}" width="${width}" height="${height}" rx="${LOGO_BAR_RADIUS}"/>`
  )
  const drops = LOGO_DROPS.map((drop, i) => `<path style="--n:${i}" d="${dropPath(drop)}"/>`)
  const svg =
    `<svg viewBox="0 0 ${LOGO_GRID} ${LOGO_GRID}"><g fill="currentColor">${bars.join('')}</g>` +
    `<g fill="none" stroke-width="${LOGO_DROP_WIDTH}" stroke-linecap="round">${drops.join('')}</g></svg>`
  return { name: 'kuro:splash', transformIndexHtml: (html) => html.replace('<!--logo-->', svg) }
}

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared, '@main': resolve(root, 'src/main') } },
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
    resolve: { alias: { '@shared': shared } },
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
    resolve: { alias: { '@shared': shared, '@': resolve(root, 'src/renderer/src') } },
    plugins: [react(), tailwindcss(), splashLogo()],
    build: {
      license,
      target: 'chrome150',
      minify: true,
      rolldownOptions: {
        input: { index: resolve(root, 'src/renderer/index.html') },
        output: {
          // Keep the two large, rarely changing runtimes cacheable across interface changes.
          codeSplitting: {
            includeDependenciesRecursively: false,
            groups: [
              { name: 'react', test: /node_modules[/\\](?:react|react-dom|scheduler)[/\\]/ },
              { name: 'motion', test: /node_modules[/\\](?:motion|motion-dom|motion-utils|framer-motion)[/\\]/ }
            ]
          }
        }
      }
    }
  }
})
