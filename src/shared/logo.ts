/**
 * The Kuro mark: 黒 drawn with plain bars on a 96 × 96 grid, in the order the strokes are written.
 * The box is a page with four panels, the two bars are the book beneath it, and the four purple
 * drops are the "fire" that gives the character its meaning. The icon, the installer artwork, the
 * startup animation and the logo inside the app are all drawn from this one description.
 */

export const LOGO_GRID = 96

export interface LogoBar {
  x: number
  y: number
  width: number
  height: number
  /** The direction a pen would move, which is how the bar appears during the startup animation. */
  pen: 'down' | 'right'
}

/** A drop runs from one point to another and has round ends. */
export interface LogoDrop {
  from: [number, number]
  to: [number, number]
}

const T = 7

export const LOGO_BARS: readonly LogoBar[] = [
  { x: 20, y: 5, width: T, height: 43, pen: 'down' },
  { x: 20, y: 5, width: 56, height: T, pen: 'right' },
  { x: 69, y: 5, width: T, height: 43, pen: 'down' },
  { x: 20, y: 23, width: 56, height: T, pen: 'right' },
  { x: 20, y: 41, width: 56, height: T, pen: 'right' },
  { x: 44.5, y: 5, width: T, height: 68, pen: 'down' },
  { x: 21, y: 54, width: 54, height: T, pen: 'right' },
  { x: 8, y: 67, width: 80, height: T, pen: 'right' }
]

export const LOGO_BAR_RADIUS = 1.75

/** All the bars as one shape, so that a see-through logo doesn't show where they cross. */
export const LOGO_BARS_PATH = LOGO_BARS.map(({ x, y, width, height }) => {
  const r = LOGO_BAR_RADIUS
  const corner = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
  return `M${x + r} ${y}h${width - 2 * r}${corner(r, r)}v${height - 2 * r}${corner(-r, r)}h${2 * r - width}${corner(-r, -r)}v${2 * r - height}${corner(r, -r)}z`
}).join('')

export const LOGO_DROPS: readonly LogoDrop[] = [
  { from: [16.4, 83.2], to: [13.2, 89.2] },
  { from: [36.2, 83.2], to: [37.8, 89.2] },
  { from: [57, 83.2], to: [59.6, 89.2] },
  { from: [78.6, 83.2], to: [82.4, 89.2] }
]

export const LOGO_DROP_WIDTH = 7.6

export const dropPath = ({ from, to }: LogoDrop): string => `M${from.join(' ')}L${to.join(' ')}`

/** The mark as SVG elements, for places that can't use the React component. */
export function logoMarkup(bars: string, drops: string): string {
  const rects = LOGO_BARS.map(
    ({ x, y, width, height }) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${LOGO_BAR_RADIUS}"/>`
  ).join('')
  const strokes = LOGO_DROPS.map((drop) => `<path d="${dropPath(drop)}"/>`).join('')
  return (
    `<g fill="${bars}">${rects}</g>` +
    `<g fill="none" stroke="${drops}" stroke-width="${LOGO_DROP_WIDTH}" stroke-linecap="round">${strokes}</g>`
  )
}
