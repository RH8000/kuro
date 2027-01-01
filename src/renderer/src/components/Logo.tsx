import { dropPath, LOGO_BARS_PATH, LOGO_DROP_WIDTH, LOGO_DROPS, LOGO_GRID } from '@shared/logo'

/** The 黒 mark. The bars take the text colour, the four drops the accent, unless only some of them are lit. */
export function Logo({ size = 28, lit = LOGO_DROPS.length, className }: { size?: number; lit?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${LOGO_GRID} ${LOGO_GRID}`} className={className} aria-hidden>
      <path fill="currentColor" d={LOGO_BARS_PATH} />
      <g fill="none" strokeWidth={LOGO_DROP_WIDTH} strokeLinecap="round">
        {LOGO_DROPS.map((drop, index) => (
          <path key={index} d={dropPath(drop)} stroke={index < lit ? 'var(--k-accent)' : 'currentColor'} className="transition-[stroke]" />
        ))}
      </g>
    </svg>
  )
}

/** The app icon as it looks on the desktop, always in Kuro's own colours. */
export const AppIcon = ({ size = 72 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 256 256" aria-hidden>
    <defs>
      <linearGradient id="icon-tile" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#22222B" />
        <stop offset="1" stopColor="#0B0B0E" />
      </linearGradient>
      <linearGradient id="icon-drops" gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="86" y2="0">
        <stop offset="0" stopColor="#8B5CF6" />
        <stop offset="1" stopColor="#A78BFA" />
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="244" height="244" rx="56" fill="url(#icon-tile)" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="3" />
    <g transform="translate(41 39) scale(1.8125)">
      <path fill="#FFFFFF" d={LOGO_BARS_PATH} />
      <g fill="none" stroke="url(#icon-drops)" strokeWidth={LOGO_DROP_WIDTH} strokeLinecap="round">
        {LOGO_DROPS.map((drop, index) => (
          <path key={index} d={dropPath(drop)} />
        ))}
      </g>
    </g>
  </svg>
)
