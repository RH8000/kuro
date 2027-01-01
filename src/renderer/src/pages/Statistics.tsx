import { ChartColumn, ChevronLeft, ChevronRight, EyeOff, Flame, Target } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { formatDuration, plural } from '@shared/format'
import { STATUS_LABELS } from '@shared/library-query'
import type { GoalKind, GoalProgress, MonthSummary, StatsReport } from '@shared/types'
import { Cover } from '@/components/Cover'
import { Donut, Heatmap, HoursChart, MonthChart, Ranking, WeekChart, type Slice } from '@/components/charts'
import { Page } from '@/components/Page'
import { cn } from '@/lib/cn'
import { navigation, usePageState } from '@/lib/navigation'
import { useStats } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { Button, IconButton } from '@/ui/Button'
import { Segmented } from '@/ui/Controls'
import { Ja } from '@/ui/Dialog'
import { EmptyState, ErrorState, ProgressBar, Skeleton } from '@/ui/Feedback'

export const GOAL_LABELS: Record<GoalKind, { title: string; unit: (value: number) => string }> = {
  dailyMinutes: { title: 'Every day', unit: (value) => plural(value, 'minute') },
  weeklyChapters: { title: 'This week', unit: (value) => plural(value, 'chapter') },
  monthlyChapters: { title: 'This month', unit: (value) => plural(value, 'chapter') },
  yearlyCompleted: { title: 'This year', unit: (value) => `${plural(value, 'series', 'series')} finished` }
}

const STATUS_COLORS: Record<string, string> = {
  reading: 'var(--k-accent)',
  plan_to_read: 'color-mix(in srgb, var(--k-accent) 48%, var(--k-card))',
  completed: 'var(--k-success)',
  on_hold: 'var(--k-warning)',
  dropped: 'var(--k-danger)',
  uncategorised: 'color-mix(in srgb, var(--k-text) 26%, var(--k-card))'
}

export default function Statistics() {
  const [year, setYear] = usePageState<number | null>('year', null)
  const { data: stats, error, refetch } = useStats(year)
  const { trackStatistics, privateMode } = useSection('privacy')
  if (error && !stats) return <ErrorState error={error} onRetry={() => void refetch()} className="pt-48" />

  return (
    <Page title="Statistics" ja="記録" description="Only time spent actually reading counts. Kuro stops the clock when you look away.">
      {(!trackStatistics || privateMode) && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
          <EyeOff size={17} className="shrink-0 text-accent-text" />
          <span className="flex-1">{privateMode ? 'Private reading is on, so nothing is being counted.' : 'Statistics are switched off, so nothing new is being counted.'}</span>
          <Button size="sm" onClick={() => void updateSettings({ privacy: privateMode ? { privateMode: false } : { trackStatistics: true } })}>
            Turn {privateMode ? 'it off' : 'them on'}
          </Button>
        </div>
      )}
      {!stats ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-32 rounded-card" />
          ))}
        </div>
      ) : stats.totals.library === 0 && stats.totals.readingMs === 0 ? (
        <EmptyState
          icon={ChartColumn}
          title="Your story starts with the first page"
          ja="最初の一ページから"
          actions={
            <Button variant="primary" onClick={() => navigation.go({ page: 'discover' })}>
              Find something to read
            </Button>
          }
        >
          Read a chapter and this page fills up with your habits, favourites and streaks.
        </EmptyState>
      ) : (
        <Report stats={stats} onYear={setYear} />
      )}
    </Page>
  )
}

function Report({ stats, onYear }: { stats: StatsReport; onYear: (year: number) => void }) {
  const { totals, genres, statuses, topManga, topAuthors, goals, months, yearShown, years } = stats
  const [range, setRange] = useState<'week' | 'month'>('week')
  const rangeMs = stats[range].reduce((sum, day) => sum + day.ms, 0)
  const slices: Slice[] = statuses
    .filter((entry) => entry.count > 0)
    .map(({ status, count }) => ({ label: status === 'uncategorised' ? 'No category' : STATUS_LABELS[status], value: count, color: STATUS_COLORS[status]! }))

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-[1.15fr_2fr]">
        <Panel className="flex flex-col justify-between gap-6">
          <div>
            <p className="text-[0.8125rem] text-muted">Time spent reading</p>
            <p className="mt-1 text-[2.75rem] leading-none font-semibold tracking-tight tabular-nums">{formatDuration(totals.readingMs)}</p>
            <p className="mt-2.5 text-[0.8125rem] text-muted">
              {totals.activeDays ? `${formatDuration(totals.averageDailyMs)} a day on average, with ${plural(totals.activeDays, 'day')} of reading` : 'The clock starts with your next chapter'}
            </p>
          </div>
          <div className="flex items-center gap-4 rounded-xl bg-accent/10 p-4">
            <Flame size={26} className={cn('shrink-0', totals.currentStreak ? 'fill-accent/30 text-accent-text' : 'text-faint')} />
            <div>
              <p className="font-semibold">{totals.currentStreak ? `${plural(totals.currentStreak, 'day')} in a row` : 'No streak at the moment'}</p>
              <p className="text-[0.8125rem] text-muted">{totals.longestStreak ? `Your longest is ${plural(totals.longestStreak, 'day')}` : 'Read on two days in a row to start one'}</p>
            </div>
          </div>
        </Panel>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          <Figure label="Chapters read" value={totals.chaptersRead} hint={totals.chaptersMarked > totals.chaptersRead ? `${totals.chaptersMarked.toLocaleString('en')} marked as read` : undefined} />
          <Figure label="Pages read" value={totals.pagesRead} />
          <Figure label="Series in your library" value={totals.library} />
          <Figure label="Series completed" value={totals.completed} />
          <Figure
            label="Your average rating"
            value={totals.averageRating === null ? 'None yet' : totals.averageRating.toFixed(1)}
            hint={totals.ratedCount ? `Across ${plural(totals.ratedCount, 'series', 'series')}` : undefined}
          />
          <Figure label="Pages in an hour" value={totals.readingMs > 60_000 ? Math.round(totals.pagesRead / (totals.readingMs / 3_600_000)) : 0} />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[2fr_1.15fr]">
        <Panel>
          <Heading title={formatDuration(rangeMs)} subtitle={range === 'week' ? 'in the last seven days' : 'in the last thirty days'}>
            <Segmented
              label="Period"
              value={range}
              onChange={setRange}
              options={[
                { value: 'week', label: 'Week' },
                { value: 'month', label: 'Month' }
              ]}
            />
          </Heading>
          {range === 'week' ? <WeekChart days={stats.week} className="h-60" /> : <MonthChart days={stats.month} className="pt-2" />}
        </Panel>
        <Panel>
          <Heading title="Goals" ja="目標">
            <Button variant="ghost" size="sm" onClick={() => navigation.go({ page: 'profile' })}>
              {goals.length ? 'Change' : 'Set a goal'}
            </Button>
          </Heading>
          {goals.length ? (
            <GoalList goals={goals} />
          ) : (
            <div className="grid place-items-center py-10 text-center text-sm text-muted">
              <Target size={26} strokeWidth={1.6} className="mb-3 text-faint" />
              A few minutes a day adds up.
            </div>
          )}
        </Panel>
      </div>

      <Panel>
        <Heading title={String(yearShown)} subtitle="Every day of the year">
          <IconButton icon={ChevronLeft} label="Previous year" size="sm" disabled={!years.some((entry) => entry < yearShown)} onClick={() => onYear(Math.max(...years.filter((entry) => entry < yearShown)))} />
          <IconButton icon={ChevronRight} label="Next year" size="sm" disabled={!years.some((entry) => entry > yearShown)} onClick={() => onYear(Math.min(...years.filter((entry) => entry > yearShown)))} />
        </Heading>
        <Heatmap days={stats.year} year={yearShown} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel>
          <Heading title="Favourite genres" ja="ジャンル" />
          {genres.length ? (
            <Ranking
              items={genres.slice(0, 8).map((genre) => ({
                label: genre.name,
                // Before anything has been read, what is on the shelf says the most.
                value: totals.readingMs ? genre.ms : genre.count,
                detail: genre.ms ? formatDuration(genre.ms) : plural(genre.count, 'series', 'series')
              }))}
            />
          ) : (
            <Nothing />
          )}
        </Panel>
        <Panel>
          <Heading title="Your library" ja="本棚" />
          {slices.length ? <Donut slices={slices} total={totals.library} unit="series" /> : <Nothing />}
        </Panel>
        <Panel className="lg:col-span-2 xl:col-span-1">
          <Heading title="When you read" ja="時間帯" />
          {stats.hours.some(Boolean) ? <HoursChart hours={stats.hours} /> : <Nothing />}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <Heading title="Most read" ja="よく読む作品" />
          {topManga.length ? (
            <ol className="-mx-2 flex flex-col">
              {topManga.slice(0, 6).map((manga, index) => (
                <li key={manga.id}>
                  <button type="button" onClick={() => navigation.openManga(manga.id)} className="flex w-full items-center gap-4 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-ink/5">
                    <span className="w-4 text-center text-sm text-faint tabular-nums">{index + 1}</span>
                    <Cover src={manga.cover} title="" size="small" className="h-13 w-9 shrink-0 rounded-md" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{manga.title}</span>
                    <span className="shrink-0 text-right text-[0.8125rem] text-muted tabular-nums">
                      {formatDuration(manga.ms)}
                      <span className="block text-xs text-faint">{plural(manga.chapters, 'chapter')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <Nothing />
          )}
        </Panel>
        <Panel>
          <Heading title="Favourite authors" ja="作者" />
          {topAuthors.length ? (
            <Ranking items={topAuthors.slice(0, 7).map((author) => ({ label: author.name, value: author.ms, detail: `${formatDuration(author.ms)}${author.titles > 1 ? `, ${author.titles} series` : ''}` }))} />
          ) : (
            <Nothing />
          )}
        </Panel>
      </div>

      {months.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3.5 flex items-baseline gap-2.5 text-lg font-semibold tracking-tight">
            Month by month <Ja>月ごと</Ja>
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-4">
            {months.map((month) => (
              <Month key={month.month} month={month} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export function GoalList({ goals }: { goals: GoalProgress[] }) {
  return (
    <ul className="flex flex-col gap-5">
      {goals.map(({ kind, current, target }) => {
        const reached = current >= target
        const { title, unit } = GOAL_LABELS[kind]
        return (
          <li key={kind}>
            <div className="mb-2 flex items-baseline justify-between text-[0.8125rem]">
              <span className="font-medium">{title}</span>
              <span className={cn('tabular-nums', reached ? 'text-success' : 'text-muted')}>
                {current.toLocaleString('en')} of {unit(target)}
              </span>
            </div>
            <ProgressBar value={current / target} label={title} tone={reached ? 'success' : 'accent'} className="h-1.5" />
          </li>
        )
      })}
    </ul>
  )
}

const Panel = ({ className, children }: { className?: string; children: ReactNode }) => (
  <section className={cn('min-w-0 rounded-card border border-line bg-surface p-6', className)}>{children}</section>
)

const Heading = ({ title, ja, subtitle, children }: { title: string; ja?: string; subtitle?: string; children?: ReactNode }) => (
  <header className="mb-5 flex min-h-8 items-center justify-between gap-3">
    <h2 className="flex items-baseline gap-2.5 text-[1.0625rem] font-semibold tracking-tight tabular-nums">
      {title}
      {ja && <Ja>{ja}</Ja>}
      {subtitle && <span className="text-[0.8125rem] font-normal text-muted">{subtitle}</span>}
    </h2>
    {children && <div className="flex items-center gap-1">{children}</div>}
  </header>
)

const Figure = ({ label, value, hint }: { label: string; value: number | string; hint?: string }) => (
  <div className="flex flex-col justify-between gap-3 rounded-card border border-line bg-surface p-5">
    <p className="text-[0.8125rem] text-muted">{label}</p>
    <div>
      <p className="text-[1.625rem] leading-tight font-semibold tracking-tight tabular-nums">{typeof value === 'number' ? value.toLocaleString('en') : value}</p>
      <p className="h-4 truncate text-xs text-faint">{hint}</p>
    </div>
  </div>
)

const Nothing = () => <p className="py-8 text-center text-sm text-faint">This fills in as you read.</p>

const monthTitle = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })

function Month({ month }: { month: MonthSummary }) {
  const [year, index] = month.month.split('-').map(Number) as [number, number]
  return (
    <article className="flex gap-4 rounded-card border border-line bg-surface p-4">
      {month.topManga && (
        <button type="button" aria-label={`Open ${month.topManga.title}`} title={month.topManga.title} onClick={() => navigation.openManga(month.topManga!.id)} className="shrink-0 self-start rounded-lg">
          <Cover src={month.topManga.cover} title={month.topManga.title} size="small" className="aspect-2/3 w-16 rounded-lg" />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold">{monthTitle.format(new Date(year, index - 1, 1))}</h3>
        <p className="mt-0.5 text-[0.8125rem] text-muted tabular-nums">
          {formatDuration(month.ms)}, {plural(month.chapters, 'chapter')}
        </p>
        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-faint">
          {[`Read on ${plural(month.activeDays, 'day')}`, month.topManga && `mostly ${month.topManga.title}`, month.topGenre && `with a taste for ${month.topGenre}`].filter(Boolean).join(', ')}.
        </p>
      </div>
    </article>
  )
}
