import { Camera, Check, ImagePlus, LibraryBig, PencilLine, Trash2 } from 'lucide-react'
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { formatDuration, plural } from '@shared/format'
import { sizedCover } from '@shared/ids'
import type { GoalKind, LibraryItem } from '@shared/types'
import { Avatar } from '@/components/Avatar'
import { Cover } from '@/components/Cover'
import { Logo } from '@/components/Logo'
import { MangaCard } from '@/components/MangaCard'
import { SectionTitle } from '@/components/Row'
import { useOwnName } from '@/lib/account'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { navigation } from '@/lib/navigation'
import { isWeb, useCompact } from '@/lib/platform'
import { queryClient, useLibrary, useStats, useTags } from '@/lib/query'
import { updateProfile, useProfile } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Chip, LazySlider, Switch } from '@/ui/Controls'
import { Dialog, Ja } from '@/ui/Dialog'
import { SearchInput } from '@/ui/Field'
import { openMenu } from '@/ui/Menu'
import { COMMON_GENRES, longDate, MakerFields, ProfileCard, toggleGenre, useMaker } from './profile/Maker'
import { GOAL_LABELS, GoalList } from './Statistics'

const SHOWCASE_MAX = 12

export default function Profile() {
  const { data: library = [] } = useLibrary()
  const { showcase } = useProfile()
  const shown = useMemo(() => {
    const byId = new Map(library.map((item) => [item.id, item]))
    return showcase.flatMap((id) => byId.get(id) ?? [])
  }, [library, showcase])

  return (
    <div className="pb-16">
      <BannerArea fallback={shown[0]?.cover ?? null} />
      <div className="relative mx-auto max-w-440 px-gutter">
        <Identity />
        <Figures />
        <div className="mt-10 grid items-start gap-x-10 gap-y-10 xl:grid-cols-[1fr_22rem]">
          <Showcase items={shown} library={library} />
          <aside className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
            <Goals />
            <Genres />
          </aside>
        </div>
      </div>
    </div>
  )
}

// ─── Pictures ───────────────────────────────────────────────────────────────

/** Chooses a picture straight away the first time, and offers to remove it after that. */
async function changePicture(event: MouseEvent, kind: 'avatar' | 'banner', current: string | null): Promise<void> {
  const choose = async () => {
    const picture = await attempt(call('app.pickImage', { purpose: kind }))
    if (picture) await updateProfile({ [kind]: picture })
  }
  if (!current) return choose()
  openMenu(event, () => [
    { label: 'Choose another picture…', icon: ImagePlus, onSelect: () => void choose() },
    { label: 'Remove picture', icon: Trash2, danger: true, onSelect: () => void updateProfile({ [kind]: null }) }
  ])
}

function BannerArea({ fallback }: { fallback: string | null }) {
  const { banner } = useProfile()
  return (
    <div className="group relative h-76 max-sm:h-60">
      <div aria-hidden className="absolute inset-0 overflow-hidden mask-[linear-gradient(to_bottom,black_40%,transparent),linear-gradient(to_left,transparent,black_10rem)] mask-intersect">
        {banner ? (
          <img src={banner} alt="" draggable={false} className="size-full object-cover" />
        ) : fallback ? (
          <img src={sizedCover(fallback, 'medium')} alt="" draggable={false} className="size-full scale-125 object-cover opacity-55 blur-2xl saturate-125" />
        ) : (
          <div className="size-full bg-surface">
            <Logo size={560} className="absolute -top-24 -right-10 text-ink/5" />
          </div>
        )}
        <div className="absolute inset-0 bg-linear-to-t from-transparent to-bg/45" />
      </div>
      <Button
        variant="glass"
        size="sm"
        icon={ImagePlus}
        className="absolute right-gutter bottom-24 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
        onClick={(event) => void changePicture(event, 'banner', banner)}
      >
        {banner ? 'Change banner' : 'Add a banner'}
      </Button>
    </div>
  )
}

// ─── Name and bio ───────────────────────────────────────────────────────────

function Identity() {
  const profile = useProfile()
  const name = useOwnName()
  const [editing, setEditing] = useState(false)
  const compact = useCompact()
  return (
    <header className="-mt-20 flex items-end gap-6 max-sm:flex-wrap max-sm:gap-x-4 max-sm:gap-y-3">
      <button
        type="button"
        aria-label={profile.avatar ? 'Change your picture' : 'Add a picture of your own'}
        onClick={(event) => void changePicture(event, 'avatar', profile.avatar)}
        className="group relative shrink-0 rounded-full ring-6 ring-bg"
      >
        <Avatar profile={{ ...profile, username: name }} size={compact ? 92 : 132} />
        <span className="absolute inset-0 grid place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 touch:hidden">
          <Camera size={24} />
        </span>
      </button>
      <div className="min-w-0 flex-1 pb-1.5">
        <h1 className="selectable truncate text-[2rem] leading-tight font-semibold tracking-tight max-sm:text-2xl">{name}</h1>
        {profile.bio && <p className="selectable mt-1.5 max-w-2xl text-sm leading-relaxed whitespace-pre-line text-muted">{profile.bio}</p>}
        <p className="mt-1.5 text-[0.8125rem] text-faint">Reading with Kuro since {longDate.format(profile.createdAt)}. {isWeb ? 'Only you can see this profile.' : 'This profile never leaves your computer.'}</p>
      </div>
      <Button icon={PencilLine} onClick={() => setEditing(true)} className="mb-2 max-sm:mb-0 max-sm:w-full">
        Edit profile
      </Button>
      {editing && <EditProfile onClose={() => setEditing(false)} />}
    </header>
  )
}

function EditProfile({ onClose }: { onClose: () => void }) {
  const maker = useMaker(onClose)
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit your profile"
      ja="プロフィール"
      sticky
      className="max-w-4xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={maker.choosing} onClick={maker.save}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={maker.save} className="grid items-start gap-x-10 gap-y-7 md:grid-cols-[minmax(0,1fr)_18rem]">
        <MakerFields maker={maker} bio />
        <ProfileCard maker={maker} className="shadow-none" />
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

// ─── Figures ────────────────────────────────────────────────────────────────

function Figures() {
  const { data: stats } = useStats(null)
  const totals = stats?.totals
  const figures = [
    { label: 'Time spent reading', value: totals && formatDuration(totals.readingMs) },
    { label: 'Chapters read', value: totals?.chaptersRead.toLocaleString('en') },
    { label: 'Series completed', value: totals?.completed.toLocaleString('en') },
    { label: 'Longest streak', value: totals && plural(totals.longestStreak, 'day') }
  ]
  return (
    <button
      type="button"
      aria-label="Open your statistics"
      onClick={() => navigation.go({ page: 'statistics' })}
      className="mt-8 grid w-full grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line text-left lg:grid-cols-4"
    >
      {figures.map(({ label, value }) => (
        <span key={label} className="bg-surface px-6 py-5 max-sm:px-4 max-sm:py-3.5">
          <span className="block text-[0.8125rem] text-muted">{label}</span>
          <span className="mt-1 block h-9 text-[1.625rem] font-semibold tracking-tight tabular-nums max-sm:h-7 max-sm:text-xl">{value}</span>
        </span>
      ))}
    </button>
  )
}

// ─── Showcase ───────────────────────────────────────────────────────────────

function Showcase({ items, library }: { items: LibraryItem[]; library: LibraryItem[] }) {
  const [choosing, setChoosing] = useState(false)
  // Until something is chosen, favourites speak for themselves.
  const favourites = useMemo(() => library.filter((item) => item.favourite).slice(0, 6), [library])
  const shown = items.length ? items : favourites

  return (
    <section className="min-w-0">
      <SectionTitle title="Showcase" ja="自慢の棚" subtitle={items.length === 0 && favourites.length > 0 ? 'Your favourites, until you choose something else' : undefined}>
        {library.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setChoosing(true)}>
            {items.length ? 'Change' : 'Choose'}
          </Button>
        )}
      </SectionTitle>
      {shown.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(var(--k-shelf),1fr))] gap-x-4.5 gap-y-6 max-sm:gap-x-3">
          {shown.map((item) => (
            <MangaCard key={item.id} manga={item} note={item.authors[0] ?? ''} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center rounded-card border border-dashed border-line-strong px-6 py-14 text-center">
          <p className="font-medium">A shelf for the ones you’d recommend to anyone</p>
          <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted">
            {library.length ? `Pick up to ${SHOWCASE_MAX} series from your library.` : 'Add something to your library first, then put your best on display here.'}
          </p>
          <Button icon={LibraryBig} className="mt-5" onClick={() => (library.length ? setChoosing(true) : navigation.go({ page: 'discover' }))}>
            {library.length ? 'Choose series' : 'Find something to read'}
          </Button>
        </div>
      )}
      {choosing && <ShowcaseDialog library={library} initial={items.map((item) => item.id)} onClose={() => setChoosing(false)} />}
    </section>
  )
}

const RESULTS_MAX = 60

function ShowcaseDialog({ library, initial, onClose }: { library: LibraryItem[]; initial: string[]; onClose: () => void }) {
  const [chosen, setChosen] = useState(initial)
  const [text, setText] = useState('')
  const found = useMemo(() => {
    const wanted = text.trim().toLowerCase()
    const first = new Set(initial)
    return library
      .filter((item) => !wanted || item.title.toLowerCase().includes(wanted) || item.searchText.includes(wanted))
      .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || Number(b.favourite) - Number(a.favourite) || a.title.localeCompare(b.title))
  }, [library, text, initial])
  const full = chosen.length >= SHOWCASE_MAX

  const save = () => {
    void updateProfile({ showcase: chosen })
    onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Your showcase"
      description={`Choose up to ${SHOWCASE_MAX}. They appear in the order you pick them.`}
      className="max-w-3xl"
      footer={
        <>
          <span className="mr-auto text-[0.8125rem] text-muted tabular-nums">
            {chosen.length} of {SHOWCASE_MAX}
          </span>
          <Button variant="ghost" onClick={() => setChosen([])} disabled={chosen.length === 0}>
            Clear
          </Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <SearchInput autoFocus placeholder="Search your library" value={text} onChange={setText} className="sticky top-0 z-10 mb-4" />
      {found.length === 0 && <p className="py-14 text-center text-sm text-faint">Nothing in your library matches “{text.trim()}”.</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3.5">
        {found.slice(0, RESULTS_MAX).map((item) => {
          const position = chosen.indexOf(item.id)
          const selected = position >= 0
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              disabled={full && !selected}
              onClick={() => setChosen(selected ? chosen.filter((id) => id !== item.id) : [...chosen, item.id])}
              className="group min-w-0 rounded-lg text-left disabled:opacity-40"
            >
              <span className={cn('relative block overflow-hidden rounded-lg ring-1 ring-ink/8 transition-shadow group-hover:ring-ink/25', selected && 'ring-2 ring-accent group-hover:ring-accent')}>
                <Cover src={item.cover} title={item.title} size="small" className="aspect-2/3" />
                {selected && <span className="absolute top-1.5 right-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent tabular-nums">{position + 1}</span>}
              </span>
              <span className="mt-1.5 line-clamp-2 text-xs leading-snug text-muted">{item.title}</span>
            </button>
          )
        })}
      </div>
      {found.length > RESULTS_MAX && <p className="mt-5 text-center text-xs text-faint">{plural(found.length - RESULTS_MAX, 'more series', 'more series')}. Search to find them.</p>}
    </Dialog>
  )
}

// ─── Goals ──────────────────────────────────────────────────────────────────

const Panel = ({ title, ja, action, children }: { title: string; ja: string; action: ReactNode; children: ReactNode }) => (
  <section className="rounded-card border border-line bg-surface p-5">
    <header className="mb-4 flex min-h-8 items-center justify-between gap-3">
      <h2 className="flex items-baseline gap-2.5 font-semibold tracking-tight">
        {title} <Ja>{ja}</Ja>
      </h2>
      {action}
    </header>
    {children}
  </section>
)

const GOALS: { kind: GoalKind; label: string; min: number; max: number; step: number; initial: number; format: (value: number) => string }[] = [
  { kind: 'dailyMinutes', label: 'Minutes every day', min: 5, max: 240, step: 5, initial: 20, format: (value) => `${value} min` },
  { kind: 'weeklyChapters', label: 'Chapters each week', min: 1, max: 100, step: 1, initial: 10, format: String },
  { kind: 'monthlyChapters', label: 'Chapters each month', min: 5, max: 400, step: 5, initial: 40, format: String },
  { kind: 'yearlyCompleted', label: 'Series finished each year', min: 1, max: 100, step: 1, initial: 12, format: String }
]

function Goals() {
  const { goals } = useProfile()
  const { data: stats } = useStats(null)
  const [editing, setEditing] = useState(false)
  const setGoal = (kind: GoalKind, value: number | null) => void updateProfile({ goals: { ...goals, [kind]: value } })
  const any = Object.values(goals).some((value) => value !== null)

  return (
    <Panel
      title="Goals"
      ja="目標"
      action={
        <Button size="sm" variant={editing ? 'primary' : 'ghost'} onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit'}
        </Button>
      }
    >
      {editing ? (
        <ul className="flex flex-col gap-4">
          {GOALS.map(({ kind, label, min, max, step, initial, format }) => {
            const value = goals[kind]
            return (
              <li key={kind}>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm">{label}</span>
                  <Switch label={label} checked={value !== null} onChange={(on) => setGoal(kind, on ? initial : null)} />
                </div>
                {value !== null && <LazySlider label={label} min={min} max={Math.max(max, value)} step={step} value={value} format={format} onChange={(next) => setGoal(kind, next)} className="mt-1.5" />}
              </li>
            )
          })}
        </ul>
      ) : any ? (
        stats && <GoalList goals={stats.goals} />
      ) : (
        <p className="text-sm leading-relaxed text-muted">
          No goals at the moment. {GOAL_LABELS.dailyMinutes.unit(10)} a day is a good place to start.
        </p>
      )}
    </Panel>
  )
}

// ─── Favourite genres ───────────────────────────────────────────────────────


function Genres() {
  const { favouriteGenres } = useProfile()
  const { data: tags } = useTags(null)
  const { data: stats } = useStats(null)
  const [editing, setEditing] = useState(false)

  const choices = useMemo(() => {
    const offered = tags?.filter((tag) => tag.group === 'genre' || tag.group === 'theme').map((tag) => tag.name) ?? COMMON_GENRES
    const most = new Map(stats?.genres.map((genre, index) => [genre.name, index]))
    // What is read most is most likely to be wanted, so it comes first.
    return [...new Set([...offered, ...favouriteGenres])].sort((a, b) => (most.get(a) ?? 999) - (most.get(b) ?? 999) || a.localeCompare(b))
  }, [tags, stats, favouriteGenres])

  const toggle = (name: string) => updateProfile({ favouriteGenres: toggleGenre(favouriteGenres, name) })
  const finish = () => {
    setEditing(false)
    void queryClient.invalidateQueries({ queryKey: ['shelf', 'recommended'] })
  }

  return (
    <Panel
      title="Favourite genres"
      ja="ジャンル"
      action={
        <Button size="sm" variant={editing ? 'primary' : 'ghost'} onClick={() => (editing ? finish() : setEditing(true))}>
          {editing ? 'Done' : 'Edit'}
        </Button>
      }
    >
      {editing ? (
        <div className="-mr-2 flex max-h-72 flex-wrap content-start gap-1.5 overflow-y-auto pr-2">
          {choices.map((name) => {
            const selected = favouriteGenres.includes(name)
            return (
              <Chip key={name} selected={selected} onClick={() => void toggle(name)}>
                {selected && <Check size={13} />}
                {name}
              </Chip>
            )
          })}
        </div>
      ) : favouriteGenres.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {favouriteGenres.map((name) => (
            <li key={name} className="rounded-lg bg-accent/14 px-2.5 py-1 text-[0.8125rem] text-accent-text">
              {name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-relaxed text-muted">Pick a few and Kuro takes them into account when it recommends something.</p>
      )}
    </Panel>
  )
}
