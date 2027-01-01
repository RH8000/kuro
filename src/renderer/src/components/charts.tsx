/** Small charts drawn by hand, so they follow the theme and stay light. */

import { useMemo, useState } from 'react'
import { formatDuration, parseDay, plural, shiftDay } from '@shared/format'
import type { DayStat } from '@shared/types'
import { cn } from '@/lib/cn'
import { Tooltip } from '@/ui/Tooltip'

const weekday = new Intl.DateTimeFormat('en', { weekday: 'short' })
const fullDay = new Intl.DateTimeFormat('en', { weekday: 'long', day: 'numeric', month: 'long' })
const monthName = new Intl.DateTimeFormat('en', { month: 'short' })

const describe = (day: DayStat) =>
  day.ms ? `${formatDuration(day.ms)} · ${plural(day.pages, 'page')} · ${plural(day.chapters, 'chapter')}` : 'No reading'

/** Rounds up to a friendly number of minutes for the top of the scale. */
function ceiling(ms: number): number {
  const minutes = Math.max(10, ms / 60_000)
  const step = [10, 20, 30, 60, 120, 180, 240, 360, 480, 720].find((value) => value >= minutes)
  return (step ?? Math.ceil(minutes / 240) * 240) * 60_000
}

export function WeekChart({ days, className }: { days: DayStat[]; className?: string }) {
  const top = ceiling(Math.max(0, ...days.map((day) => day.ms)))
  return (
    <figure className={cn('flex min-h-44 flex-col', className)}>
      <figcaption className="sr-only">Reading time over the last seven days</figcaption>
      <div className="relative flex flex-1 items-end gap-2">
        {[1, 0.5].map((line) => (
          <div key={line} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${line * 100}%` }}>
            <span className="absolute -top-2 right-0 bg-surface pl-2 text-[0.6875rem] leading-4 text-faint tabular-nums">{formatDuration(top * line)}</span>
          </div>
        ))}
        {days.map((day, index) => (
          <Tooltip key={day.day} label={<DayLabel day={day} />} side="top">
            <div tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center rounded-md">
              <div
                className={cn(
                  'w-full max-w-11 origin-bottom animate-[grow-up_.5s_cubic-bezier(.2,.8,.2,1)_backwards] rounded-t-md rounded-b-[3px] transition-colors',
                  index === days.length - 1 ? 'bg-accent' : 'bg-accent/45 group-hover:bg-accent/75'
                )}
                style={{ height: day.ms ? `max(4px, ${(day.ms / top) * 100}%)` : 3, animationDelay: `${index * 35}ms`, opacity: day.ms ? 1 : 0.35 }}
              />
            </div>
          </Tooltip>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        {days.map((day, index) => (
          <span key={day.day} className={cn('flex-1 text-center text-xs text-faint', index === days.length - 1 && 'font-medium text-ink')}>
            {weekday.format(parseDay(day.day))}
          </span>
        ))}
      </div>
    </figure>
  )
}

const DayLabel = ({ day }: { day: DayStat }) => (
  <span className="block">
    <span className="block font-medium">{fullDay.format(parseDay(day.day))}</span>
    <span className="text-muted">{describe(day)}</span>
  </span>
)

/** The last thirty days as a filled line. */
export function MonthChart({ days, className }: { days: DayStat[]; className?: string }) {
  const [active, setActive] = useState<number | null>(null)
  const [width, height] = [720, 200]
  const top = ceiling(Math.max(0, ...days.map((day) => day.ms)))
  const x = (index: number) => (index / Math.max(1, days.length - 1)) * width
  const y = (ms: number) => height - (ms / top) * (height - 8)
  const line = smooth(days.map((day, index) => [x(index), y(day.ms)]))
  const shown = active === null ? null : days[active]

  return (
    <figure className={cn('relative', className)}>
      <figcaption className="sr-only">Reading time over the last thirty days</figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-50 w-full overflow-visible"
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setActive(Math.round(((event.clientX - box.left) / box.width) * (days.length - 1)))
        }}
        onPointerLeave={() => setActive(null)}
      >
        <defs>
          <linearGradient id="month-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--k-accent)" stopOpacity="0.36" />
            <stop offset="1" stopColor="var(--k-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((share) => (
          <line key={share} x1="0" x2={width} y1={y(top * share)} y2={y(top * share)} stroke="var(--k-border)" strokeDasharray={share ? '4 5' : undefined} vectorEffect="non-scaling-stroke" />
        ))}
        <path d={`${line}L${width},${height}L0,${height}Z`} fill="url(#month-fill)" />
        <path d={line} fill="none" stroke="var(--k-accent)" strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2={height} stroke="var(--k-text-muted)" strokeOpacity="0.5" vectorEffect="non-scaling-stroke" />}
      </svg>
      {shown && active !== null && (
        <div
          className="pointer-events-none absolute -top-3 z-10 rounded-lg border border-line-strong bg-raised px-2.5 py-1.5 text-xs whitespace-nowrap shadow-pop"
          style={{ left: `${(active / Math.max(1, days.length - 1)) * 100}%`, transform: `translate(${active > days.length / 2 ? 'calc(-100% - 10px)' : '10px'}, 0)` }}
        >
          <DayLabel day={shown} />
        </div>
      )}
      <div className="mt-2 flex justify-between text-xs text-faint tabular-nums">
        {[0, 0.25, 0.5, 0.75, 1].map((share) => {
          const day = days[Math.round(share * (days.length - 1))]
          return day && <span key={share}>{new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(parseDay(day.day))}</span>
        })}
      </div>
    </figure>
  )
}

/** A curve through the points that never dips below or above its neighbours. */
function smooth(points: [number, number][]): string {
  if (points.length === 0) return ''
  let path = `M${points[0]![0]},${points[0]![1]}`
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]!
    const [x1, y1] = points[i]!
    const middle = (x0 + x1) / 2
    path += `C${middle},${y0} ${middle},${y1} ${x1},${y1}`
  }
  return path
}

/** A year of reading, one square a day. */
export function Heatmap({ days, year }: { days: DayStat[]; year: number }) {
  const weeks = useMemo(() => {
    const byDay = new Map(days.map((day) => [day.day, day]))
    const first = new Date(year, 0, 1)
    // Columns start on Monday.
    const lead = (first.getDay() + 6) % 7
    const columns: { month: string | null; days: (DayStat | null)[] }[] = []
    let day = `${year}-01-01`
    let column: (DayStat | null)[] = Array.from({ length: lead }, () => null)
    let lastMonth = -1
    while (day.startsWith(String(year))) {
      column.push(byDay.get(day) ?? { day, ms: 0, pages: 0, chapters: 0 })
      day = shiftDay(day, 1)
      if (column.length === 7 || !day.startsWith(String(year))) {
        const firstDay = column.find((entry) => entry !== null)!
        const month = parseDay(firstDay.day).getMonth()
        columns.push({ month: month === lastMonth ? null : monthName.format(parseDay(firstDay.day)), days: column })
        lastMonth = month
        column = []
      }
    }
    return columns
  }, [days, year])

  const levels = useMemo(() => {
    const active = days.map((day) => day.ms).filter(Boolean).sort((a, b) => a - b)
    const at = (share: number) => active[Math.floor(share * (active.length - 1))] ?? 0
    return [at(0.25), at(0.5), at(0.8)]
  }, [days])
  const level = (ms: number) => (ms === 0 ? 0 : 1 + levels.filter((limit) => ms > limit).length)
  const shades = ['bg-ink/7', 'bg-accent/30', 'bg-accent/52', 'bg-accent/76', 'bg-accent']

  return (
    <figure>
      <figcaption className="sr-only">Reading activity in {year}</figcaption>
      <div className="flex gap-[3px]">
        <div className="mt-5 flex w-8 shrink-0 flex-col gap-[3px] text-[0.6875rem] text-faint">
          {['Mon', '', 'Wed', '', 'Fri', '', ''].map((label, index) => (
            <span key={index} className="flex flex-1 items-center leading-none">
              {label}
            </span>
          ))}
        </div>
        {weeks.map((week, index) => (
          <div key={index} className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="h-4 overflow-visible text-[0.6875rem] leading-4 whitespace-nowrap text-faint">{week.month}</span>
            {Array.from({ length: 7 }, (_, row) => {
              const day = week.days[row]
              if (!day) return <span key={row} className="aspect-square" />
              return (
                <Tooltip key={row} label={<DayLabel day={day} />} side="top">
                  <span className={cn('aspect-square rounded-[3px] transition-transform hover:scale-125', shades[level(day.ms)])} />
                </Tooltip>
              )
            })}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-1 text-[0.6875rem] text-faint">
        <span className="mr-1">Less</span>
        {shades.map((shade) => (
          <span key={shade} className={cn('size-2.5 rounded-[3px]', shade)} />
        ))}
        <span className="ml-1">More</span>
      </div>
    </figure>
  )
}

/** Hours of the day, midnight to midnight. */
export function HoursChart({ hours }: { hours: number[] }) {
  const top = Math.max(1, ...hours)
  return (
    <figure>
      <figcaption className="sr-only">Reading time by hour of the day</figcaption>
      <div className="flex h-28 items-end gap-[3px]">
        {hours.map((ms, hour) => (
          <Tooltip key={hour} label={`${String(hour).padStart(2, '0')}:00 · ${ms ? formatDuration(ms) : 'No reading'}`} side="top">
            <span className="group flex h-full flex-1 items-end">
              <span
                className="w-full rounded-t-[3px] bg-accent/45 transition-colors group-hover:bg-accent"
                style={{ height: ms ? `max(3px, ${(ms / top) * 100}%)` : 2, opacity: ms ? 1 : 0.4 }}
              />
            </span>
          </Tooltip>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-faint tabular-nums">
        {['00:00', '06:00', '12:00', '18:00', '24:00'].map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </figure>
  )
}

export interface Slice {
  label: string
  value: number
  color: string
}

/** A ring of proportions with its legend. */
export function Donut({ slices, total, unit }: { slices: Slice[]; total: number; unit: string }) {
  const radius = 42
  const length = 2 * Math.PI * radius
  const sum = Math.max(1, slices.reduce((all, slice) => all + slice.value, 0))
  const segments = slices.map((slice, index) => ({
    ...slice,
    share: (slice.value / sum) * length,
    offset: (slices.slice(0, index).reduce((all, earlier) => all + earlier.value, 0) / sum) * length
  }))
  return (
    <div className="flex items-center gap-7">
      <svg viewBox="0 0 100 100" className="size-36 shrink-0 -rotate-90" role="img" aria-label={slices.map((slice) => `${slice.label}: ${slice.value}`).join(', ')}>
        <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--k-border)" strokeWidth="11" />
        {segments.map(({ label, color, share, offset }) => {
          const gap = segments.length > 1 ? Math.min(1.6, share / 2) : 0
          return (
            <circle
              key={label}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={color}
              strokeWidth="11"
              strokeDasharray={`${share - gap} ${length - share + gap}`}
              strokeDashoffset={-offset}
            />
          )
        })}
        <g transform="rotate(90 50 50)" textAnchor="middle" fill="var(--k-text)">
          <text x="50" y="51" fontSize="19" fontWeight="600">
            {total}
          </text>
          <text x="50" y="62" fontSize="7.5" fill="var(--k-text-muted)">
            {unit}
          </text>
        </g>
      </svg>
      <ul className="flex min-w-0 flex-1 flex-col gap-2">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center gap-2.5 text-[0.8125rem]">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: slice.color }} />
            <span className="truncate text-muted">{slice.label}</span>
            <span className="ml-auto font-medium tabular-nums">{slice.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Ranked horizontal bars. */
export function Ranking({ items }: { items: { label: string; value: number; detail: string }[] }) {
  const top = Math.max(1, ...items.map((item) => item.value))
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.label}>
          <div className="mb-1.5 flex justify-between gap-3 text-[0.8125rem]">
            <span className="truncate">{item.label}</span>
            <span className="shrink-0 text-muted tabular-nums">{item.detail}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-ink/7">
            <div className="h-full rounded-full bg-accent/75" style={{ width: `${Math.max(2, (item.value / top) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}
