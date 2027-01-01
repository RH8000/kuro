import { BookOpen, Compass, Play, Plus, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatDuration, formatRelative, plural } from '@shared/format'
import { HOME_SECTIONS, type HomeSectionId } from '@shared/settings'
import type { HomeLibrary, MangaCard as Card, ShelfId } from '@shared/types'
import { Cover } from '@/components/Cover'
import { MangaCard } from '@/components/MangaCard'
import { mangaMenu } from '@/components/mangaMenu'
import { OnlineShelf } from '@/components/OnlineShelf'
import { Row, SectionTitle } from '@/components/Row'
import { WeekChart } from '@/components/charts'
import { startReading } from '@/lib/actions'
import { openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { queryClient, useFeatured, useHomeLibrary, useShelf, useStats } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { Button } from '@/ui/Button'
import { EmptyState, ProgressBar } from '@/ui/Feedback'
import { openMenu } from '@/ui/Menu'
import { Banner, BannerSkeleton } from './home/Banner'

const LABELS = Object.fromEntries(HOME_SECTIONS.map((section) => [section.id, section])) as Record<HomeSectionId, (typeof HOME_SECTIONS)[number]>

export function Home() {
  const { showBanner, sections } = useSection('home')
  const featured = useFeatured(showBanner)
  const { data: library } = useHomeLibrary()
  const visible = sections.filter((section) => section.visible)
  const hasBanner = showBanner && (featured.isPending || (featured.data?.length ?? 0) > 0)
  // Not everything someone reads is on their shelf, and getting back to it comes first.
  const isReading = visible.some(({ id }) => id === 'continueReading') && Boolean(library?.continueReading.length)

  return (
    <div className="pb-16">
      {showBanner && featured.isPending && <BannerSkeleton />}
      {hasBanner && featured.data && <Banner items={featured.data} />}
      <div className="mx-auto flex max-w-440 flex-col gap-11 px-gutter pt-3 max-sm:gap-8">
        {!hasBanner && <div className="h-(--k-topbar)" />}
        {library?.libraryCount === 0 && !isReading && <Welcome />}
        {visible.map(({ id }) => (
          <HomeSection key={id} id={id} library={library} />
        ))}
        <OfflineNote />
      </div>
    </div>
  )
}

function HomeSection({ id, library }: { id: HomeSectionId; library: HomeLibrary | undefined }) {
  switch (id) {
    case 'continueReading':
      return library?.continueReading.length ? <ContinueReading items={library.continueReading} /> : null
    case 'newChapters':
      return library?.newChapters.length ? (
        <Row title={LABELS[id].label} ja={LABELS[id].ja} subtitle="Released since you last looked">
          {library.newChapters.map(({ manga, chapter, label }) => (
            <MangaCard key={chapter.id} manga={manga} note={`${label}${chapter.uploadedAt ? ` · ${formatRelative(chapter.uploadedAt)}` : ''}`} />
          ))}
        </Row>
      ) : null
    case 'recentlyUpdated':
      return <Shelf id={id} items={library?.recentlyUpdated} subtitle="From your library" />
    case 'favourites':
      return (
        <Shelf
          id={id}
          items={library?.favourites}
          actions={
            <Button variant="ghost" size="sm" onClick={() => navigation.go({ page: 'favourites' })}>
              Show all
            </Button>
          }
        />
      )
    case 'recentlyAdded':
      return <Shelf id={id} items={library?.recentlyAdded} />
    case 'statistics':
      return library?.libraryCount ? <ReadingStatistics /> : null
    case 'official':
      return (
        <OnlineShelf
          id={id}
          actions={
            <Button variant="ghost" size="sm" onClick={() => navigation.go({ page: 'discover', publisher: 'mangamillion' })}>
              Show all
            </Button>
          }
        />
      )
    default:
      return <OnlineShelf id={id} />
  }
}

function Shelf({ id, items, subtitle, actions }: { id: HomeSectionId; items: Card[] | undefined; subtitle?: string; actions?: ReactNode }) {
  if (!items?.length) return null
  return (
    <Row title={LABELS[id].label} ja={LABELS[id].ja} subtitle={subtitle} actions={actions}>
      {items.map((manga) => (
        <MangaCard key={manga.id} manga={manga} />
      ))}
    </Row>
  )
}

function ContinueReading({ items }: { items: Card[] }) {
  return (
    <section>
      <SectionTitle title={LABELS.continueReading.label} ja={LABELS.continueReading.ja} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-3.5">
        {items.slice(0, 6).map((manga) => (
          <article
            key={manga.id}
            onContextMenu={(event) => openMenu(event, () => mangaMenu(manga), manga.title)}
            className="group relative flex items-stretch gap-4 overflow-hidden rounded-card border border-line bg-surface p-3 transition-colors hover:border-line-strong hover:bg-card"
          >
            <button type="button" aria-label={manga.title} onClick={() => navigation.openManga(manga.id)} className="absolute inset-0 rounded-card -outline-offset-2" />
            <Cover src={manga.cover} title={manga.title} className="h-30 w-20 shrink-0 rounded-lg" />
            <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col py-0.5">
              <h3 className="line-clamp-2 leading-snug font-medium">{manga.title}</h3>
              <p className="mt-1 truncate text-xs text-faint">
                {[manga.lastReadAt && formatRelative(manga.lastReadAt), manga.unreadCount && `${manga.unreadCount} left`].filter(Boolean).join(' · ')}
              </p>
              <div className="mt-auto flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex justify-between text-xs text-muted tabular-nums">
                    <span>{manga.continueLabel}</span>
                    {manga.continueProgress > 0 && <span>{Math.round(manga.continueProgress * 100)}%</span>}
                  </div>
                  {manga.continueProgress > 0 && <ProgressBar value={manga.continueProgress} label="Progress in this chapter" />}
                </div>
                <button
                  type="button"
                  aria-label={`Continue ${manga.title}`}
                  onClick={() => void startReading(manga)}
                  className="pointer-events-auto grid size-9.5 shrink-0 place-items-center rounded-full bg-ink/8 text-ink transition-[background-color,color,transform] group-hover:bg-accent group-hover:text-on-accent hover:scale-107 active:scale-95"
                >
                  <Play size={15} className="ml-0.5 fill-current" />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

function ReadingStatistics() {
  const { data: stats } = useStats(null)
  if (!stats) return null
  const { totals, week, goals } = stats
  const [goal] = goals
  const figures = [
    { label: 'Reading time', value: formatDuration(totals.readingMs) },
    { label: 'Chapters read', value: totals.chaptersRead.toLocaleString('en') },
    { label: 'Pages read', value: totals.pagesRead.toLocaleString('en') },
    { label: 'Current streak', value: plural(totals.currentStreak, 'day') }
  ]
  return (
    <section>
      <SectionTitle title={LABELS.statistics.label} ja={LABELS.statistics.ja}>
        <Button variant="ghost" size="sm" onClick={() => navigation.go({ page: 'statistics' })}>
          Show all
        </Button>
      </SectionTitle>
      <div className="grid gap-8 rounded-card border border-line bg-surface p-6 max-sm:p-4.5 lg:grid-cols-[1fr_1.3fr]">
        <dl className="grid grid-cols-2 content-between gap-6">
          {figures.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-[0.8125rem] text-muted">{label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</dd>
            </div>
          ))}
          {goal && (
            <div className="col-span-2">
              <div className="mb-2 flex justify-between text-[0.8125rem] text-muted tabular-nums">
                <span>Today’s goal</span>
                <span>
                  {goal.kind === 'dailyMinutes' ? `${goal.current} of ${goal.target} min` : `${goal.current} of ${goal.target}`}
                </span>
              </div>
              <ProgressBar value={goal.current / goal.target} label="Goal" tone={goal.current >= goal.target ? 'success' : 'accent'} />
            </div>
          )}
        </dl>
        <WeekChart days={week} />
      </div>
    </section>
  )
}

function Welcome() {
  return (
    <EmptyState
      icon={BookOpen}
      title="Your shelf is empty"
      ja="本棚はまだ空です"
      className="py-10"
      actions={
        <>
          <Button variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'import', tab: 'url' })}>
            Import manga
          </Button>
          <Button icon={Compass} onClick={() => navigation.go({ page: 'discover' })}>
            Browse Discover
          </Button>
        </>
      }
    >
      {isWeb ? 'Find something new below, or paste the link of a series you know.' : 'Paste a MangaDex link, drop in comics you own, or find something new below.'}
    </EmptyState>
  )
}

const ONLINE: ShelfId[] = ['official', 'trending', 'popularWeek', 'recommended', 'becauseYouRead']

/** One calm line instead of an error in every row. */
function OfflineNote() {
  const { sections } = useSection('home')
  const shown = new Set(sections.filter((section) => section.visible).map((section) => section.id as string))
  const trending = useShelf('trending', shown.has('trending'))
  const popular = useShelf('popularWeek', shown.has('popularWeek'))
  const failed = [trending, popular].find((shelf) => shelf.isError)
  if (!failed) return null
  return (
    <div className="flex items-center justify-between gap-4 rounded-card border border-line bg-surface px-5 py-4 text-sm text-muted">
      <span>{failed.error.message} Recommendations and trends will be back when it answers.</span>
      <Button
        size="sm"
        icon={RefreshCw}
        onClick={() => {
          for (const id of ONLINE) void queryClient.refetchQueries({ queryKey: ['shelf', id] })
          void queryClient.refetchQueries({ queryKey: ['featured'] })
        }}
      >
        Try again
      </Button>
    </div>
  )
}
