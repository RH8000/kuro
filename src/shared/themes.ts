/** Theme tokens, the built-in themes, and the colour maths used to derive the rest. */

export interface ThemeColors {
  background: string
  sidebar: string
  surface: string
  card: string
  accent: string
  accentSoft: string
  text: string
  textMuted: string
  border: string
}

export interface Theme {
  id: string
  name: string
  description: string
  scheme: 'dark' | 'light'
  builtIn: boolean
  colors: ThemeColors
}

export const BUILT_IN_THEMES: Theme[] = [
  {
    id: 'kuro',
    name: 'Kuro Default',
    description: 'Black and purple',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#0D0D10',
      sidebar: '#101014',
      surface: '#16161B',
      card: '#1C1C23',
      accent: '#8B5CF6',
      accentSoft: '#A78BFA',
      text: '#FFFFFF',
      textMuted: '#A1A1AA',
      border: '#27272A'
    }
  },
  {
    id: 'oled',
    name: 'OLED',
    description: 'Pure black',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#000000',
      sidebar: '#000000',
      surface: '#0B0B0D',
      card: '#121215',
      accent: '#8B5CF6',
      accentSoft: '#A78BFA',
      text: '#FFFFFF',
      textMuted: '#9A9AA3',
      border: '#1F1F23'
    }
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Dark navy',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#0A0F1C',
      sidebar: '#0C1222',
      surface: '#121A2C',
      card: '#18223A',
      accent: '#5B8DEF',
      accentSoft: '#8FB3FA',
      text: '#F4F7FF',
      textMuted: '#97A3BC',
      border: '#222D47'
    }
  },
  {
    id: 'sakura',
    name: 'Sakura',
    description: 'Black and pastel pink',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#100D0F',
      sidebar: '#141012',
      surface: '#1B1619',
      card: '#231C20',
      accent: '#F19CBB',
      accentSoft: '#F8C3D5',
      text: '#FFF8FB',
      textMuted: '#B3A3AA',
      border: '#30262B'
    }
  },
  {
    id: 'crimson',
    name: 'Crimson',
    description: 'Black and red',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#0E0B0B',
      sidebar: '#120E0E',
      surface: '#191313',
      card: '#211919',
      accent: '#E5383B',
      accentSoft: '#F47C7E',
      text: '#FFFAFA',
      textMuted: '#AFA1A1',
      border: '#2E2323'
    }
  },
  {
    id: 'snow',
    name: 'Snow',
    description: 'Light mode',
    scheme: 'light',
    builtIn: true,
    colors: {
      background: '#F6F6F8',
      sidebar: '#FFFFFF',
      surface: '#FFFFFF',
      card: '#ECECF0',
      accent: '#7C4DEB',
      accentSoft: '#6D3FD9',
      text: '#16161B',
      textMuted: '#5F5F6B',
      border: '#DEDEE4'
    }
  },
  {
    id: 'monochrome',
    name: 'Monochrome',
    description: 'Black and white',
    scheme: 'dark',
    builtIn: true,
    colors: {
      background: '#0C0C0C',
      sidebar: '#0F0F0F',
      surface: '#161616',
      card: '#1E1E1E',
      accent: '#F2F2F2',
      accentSoft: '#CFCFCF',
      text: '#FFFFFF',
      textMuted: '#9E9E9E',
      border: '#2A2A2A'
    }
  }
]

export const THEME_FILE_KIND = 'kuro-theme'

export const COLOR_LABELS: Record<keyof ThemeColors, string> = {
  background: 'Background',
  sidebar: 'Sidebar',
  surface: 'Panels',
  card: 'Cards',
  accent: 'Accent',
  accentSoft: 'Secondary accent',
  text: 'Text',
  textMuted: 'Secondary text',
  border: 'Borders'
}

type Rgb = [number, number, number]

export function parseHex(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function toHex([r, g, b]: Rgb): string {
  const channel = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase()
}

/** Blends `a` towards `b`; an amount of 0 is `a`, 1 is `b`. */
export function mix(a: string, b: string, amount: number): string {
  const [from, to] = [parseHex(a), parseHex(b)]
  return toHex(from.map((channel, i) => channel + ((to[i] ?? 0) - channel) * amount) as Rgb)
}

export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** Picks black or white text, whichever is easier to read on the colour. */
export function readableOn(background: string): string {
  return contrastRatio(background, '#FFFFFF') >= 4 ? '#FFFFFF' : '#0D0D10'
}

/**
 * Applies the "accent" and "background" overrides from settings. Related surfaces shift with a
 * custom background so panels and borders keep the same relationship to it.
 */
export function resolveTheme(theme: Theme, accent: string | null, background: string | null): Theme {
  let colors = { ...theme.colors }
  let scheme = theme.scheme
  if (background) {
    scheme = luminance(background) > 0.35 ? 'light' : 'dark'
    const lift = scheme === 'dark' ? '#FFFFFF' : '#000000'
    const text = scheme === 'dark' ? '#FFFFFF' : '#16161B'
    colors = {
      ...colors,
      background,
      sidebar: mix(background, lift, 0.014),
      surface: scheme === 'dark' ? mix(background, lift, 0.04) : mix(background, '#FFFFFF', 0.6),
      card: mix(background, lift, scheme === 'dark' ? 0.068 : 0.05),
      border: mix(background, lift, scheme === 'dark' ? 0.11 : 0.1),
      text,
      textMuted: mix(text, background, 0.36)
    }
  }
  if (accent) {
    colors.accent = accent
    colors.accentSoft = scheme === 'dark' ? mix(accent, '#FFFFFF', 0.28) : mix(accent, '#000000', 0.12)
  }
  return { ...theme, scheme, colors }
}

/** The complete set of CSS custom properties for a theme. */
export function themeVariables(theme: Theme): Record<string, string> {
  const { colors, scheme } = theme
  const dark = scheme === 'dark'
  const lift = dark ? '#FFFFFF' : '#000000'
  // Small accent-coloured text has to stay legible on the page background.
  const accentText = contrastRatio(colors.accentSoft, colors.background) >= 4.5
    ? colors.accentSoft
    : mix(colors.accentSoft, lift, 0.35)
  return {
    '--k-bg': colors.background,
    '--k-sidebar': colors.sidebar,
    '--k-surface': colors.surface,
    '--k-card': colors.card,
    '--k-card-hover': mix(colors.card, lift, dark ? 0.045 : 0.05),
    '--k-raised': dark ? mix(colors.card, lift, 0.03) : '#FFFFFF',
    '--k-border': colors.border,
    '--k-border-strong': mix(colors.border, lift, dark ? 0.12 : 0.14),
    '--k-text': colors.text,
    '--k-text-muted': colors.textMuted,
    '--k-text-faint': mix(colors.textMuted, colors.background, 0.34),
    '--k-accent': colors.accent,
    '--k-accent-hover': mix(colors.accent, lift, dark ? 0.12 : 0.1),
    '--k-accent-soft': colors.accentSoft,
    '--k-accent-text': accentText,
    '--k-on-accent': readableOn(colors.accent),
    '--k-success': dark ? '#4ADE80' : '#15803D',
    '--k-warning': dark ? '#FBBF24' : '#B45309',
    '--k-danger': dark ? '#F87171' : '#DC2626',
    '--k-shadow': dark ? '0 0 0' : '24 24 32',
    '--k-shadow-strength': dark ? '0.5' : '0.14'
  }
}
