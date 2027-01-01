import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { dropPath, LOGO_BAR_RADIUS, LOGO_BARS, LOGO_DROP_WIDTH, LOGO_DROPS, LOGO_GRID } from '../../src/shared/logo.ts'
import { root } from './interface.ts'

/** Draws the logo into the page itself, so it is on screen before any script has loaded. The app and the website both begin with it. */
export function splash(): Plugin {
  const style = readFileSync(resolve(root, 'src/renderer/splash.css'), 'utf8')
  const bars = LOGO_BARS.map(
    ({ x, y, width, height, pen }, i) =>
      `<rect class="${pen}" style="--n:${i}" x="${x}" y="${y}" width="${width}" height="${height}" rx="${LOGO_BAR_RADIUS}"/>`
  )
  const drops = LOGO_DROPS.map((drop, i) => `<path style="--n:${i}" d="${dropPath(drop)}"/>`)
  const svg =
    `<svg viewBox="0 0 ${LOGO_GRID} ${LOGO_GRID}"><g fill="currentColor">${bars.join('')}</g>` +
    `<g fill="none" stroke-width="${LOGO_DROP_WIDTH}" stroke-linecap="round">${drops.join('')}</g></svg>`
  return {
    name: 'kuro:splash',
    transformIndexHtml: (html) =>
      html.replace('<!--splash-style-->', `<style>\n${style}</style>`).replace('<!--splash-->', `<div id="splash" aria-hidden="true">${svg}</div>`)
  }
}
