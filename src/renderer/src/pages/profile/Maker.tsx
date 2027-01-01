/** Makes a profile, for someone new and for anyone changing theirs: the form, and the card it fills in. */

import { Camera, Check, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type RefObject } from 'react'
import type { Profile } from '@shared/types'
import { Avatar } from '@/components/Avatar'
import { Logo } from '@/components/Logo'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { ACCENT_COLORS } from '@/lib/labels'
import { isWeb } from '@/lib/platform'
import { queryClient } from '@/lib/query'
import { previewAccent, updateProfile, updateSettings, usePreferences, useProfile, useSection, useThemeAccent } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Swatches } from '@/pages/settings/parts'
import { Button } from '@/ui/Button'
import { Chip } from '@/ui/Controls'
import { Drops } from '@/ui/Drops'
import { Field, FieldGroup, TextArea, TextInput } from '@/ui/Field'

const GENRES_MAX = 24

/** Offered while no source has told us its genres. */
export const COMMON_GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Isekai', 'Mystery', 'Psychological', 'Romance', 'School Life', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural']

export const toggleGenre = (genres: string[], name: string): string[] =>
  genres.includes(name) ? genres.filter((genre) => genre !== name) : [...genres, name].slice(-GENRES_MAX)

export const longDate = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', year: 'numeric' })

interface Draft extends Pick<Profile, 'username' | 'bio' | 'avatar' | 'favouriteGenres'> {
  /** Null keeps the colour that comes with the theme. */
  accent: string | null
}

interface Maker {
  draft: Draft
  change: (patch: Partial<Draft>) => void
  choosePicture: () => Promise<void>
  /** A picture is being chosen or prepared, which saving has to wait for. */
  choosing: boolean
  save: (event: FormEvent | MouseEvent) => void
  nameField: RefObject<HTMLInputElement | null>
  /** Someone tried to go on without a name. */
  nameless: boolean
}

/** A profile that is being tried on. The window takes its colour at once, but nothing is kept until it is saved. */
export function useMaker(onSaved?: () => void): Maker {
  const { username, bio, avatar, favouriteGenres } = useProfile()
  const { accent } = useSection('appearance')
  const [draft, setDraft] = useState<Draft>({ username, bio, avatar, favouriteGenres, accent })
  const [choosing, setChoosing] = useState(false)
  const [nameless, setNameless] = useState(false)
  const nameField = useRef<HTMLInputElement>(null)

  useEffect(() => previewAccent(draft.accent), [draft.accent])
  useEffect(() => () => usePreferences.setState({ previewTheme: null }), [])

  const change = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }))
    if (patch.username?.trim()) setNameless(false)
  }
  const choosePicture = async () => {
    setChoosing(true)
    const avatar = await attempt(call('app.pickImage', { purpose: 'avatar' }))
    setChoosing(false)
    if (avatar) change({ avatar })
  }
  const save = (event: FormEvent | MouseEvent) => {
    event.preventDefault()
    if (choosing) return
    const { accent, ...details } = { ...draft, username: draft.username.trim(), bio: draft.bio.trim() }
    // On the website there is an account, which has a name or is a guest's.
    if (!details.username && !isWeb) {
      setNameless(true)
      nameField.current?.focus()
      return
    }
    void updateSettings({ appearance: { accent } })
    void updateProfile(details).then(() => queryClient.invalidateQueries({ queryKey: ['shelf', 'recommended'] }))
    onSaved?.()
  }
  return { draft, change, choosePicture, choosing, save, nameField, nameless }
}

/** `bio` is left out for newcomers, who would rather start reading. */
export function MakerFields({ maker: { draft, change, nameField, nameless }, bio }: { maker: Maker; bio?: boolean }) {
  const own = useThemeAccent()
  const saved = { accent: useSection('appearance').accent, genres: useProfile().favouriteGenres }
  // Choices made elsewhere, such as a colour typed in Settings, stay on offer until this is saved.
  const colors = [...new Set([own, ...ACCENT_COLORS, ...(saved.accent ? [saved.accent] : [])])]
  const genres = [...new Set([...COMMON_GENRES, ...saved.genres])]

  return (
    <div className="flex flex-col gap-5.5">
      <Field label="Your name" hint="A nickname is fine." error={nameless ? 'Type a name first. A nickname is fine.' : null}>
        {(id) => (
          <TextInput
            id={id}
            ref={nameField}
            autoFocus
            maxLength={40}
            aria-invalid={nameless}
            value={draft.username}
            onChange={(event) => change({ username: event.target.value })}
            className="h-11 text-base font-medium"
          />
        )}
      </Field>
      {bio && (
        <Field label="About you">
          {(id) => <TextArea id={id} rows={3} maxLength={400} placeholder="Say something about yourself or what you love to read" value={draft.bio} onChange={(event) => change({ bio: event.target.value })} />}
        </Field>
      )}
      <FieldGroup label="Colour">
        <Swatches large label="Colour" colors={colors} value={draft.accent ?? own} onChange={(accent) => change({ accent: accent === own ? null : accent })} />
      </FieldGroup>
      <FieldGroup label="Favourite genres" hint="Kuro recommends more of what you pick.">
        <div className="flex flex-wrap gap-1.5">
          {genres.map((name) => {
            const selected = draft.favouriteGenres.includes(name)
            const Icon = selected ? Check : Plus
            return (
              <Chip key={name} selected={selected} onClick={() => change({ favouriteGenres: toggleGenre(draft.favouriteGenres, name) })}>
                <Icon size={13} className={cn(!selected && 'opacity-60')} />
                {name}
              </Chip>
            )
          })}
        </div>
      </FieldGroup>
    </div>
  )
}

/** What the profile looks like so far. Pressing the picture chooses another one. */
export function ProfileCard({ maker: { draft, change, choosePicture, choosing }, className }: { maker: Maker; className?: string }) {
  const { banner, createdAt } = useProfile()
  const name = draft.username.trim()
  const bio = draft.bio.trim()
  // The colour is there from the start. The name, picture and genres each light another drop of the logo.
  const lit = 1 + [name, draft.avatar, draft.favouriteGenres.length].filter(Boolean).length

  return (
    <div className={cn('overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-pop', className)}>
      <div className="relative h-32 overflow-hidden bg-card">
        {banner ? (
          <img src={banner} alt="" draggable={false} className="size-full object-cover" />
        ) : (
          <Logo size={160} lit={lit} className="absolute right-0 bottom-1.5 text-ink/8" />
        )}
      </div>
      <div className="relative -mt-14 px-6 pb-6">
        <div className="flex items-end justify-between">
          <button
            type="button"
            aria-label={draft.avatar ? 'Change your picture' : 'Add a picture of your own'}
            disabled={choosing}
            onClick={() => void choosePicture()}
            className="group relative rounded-full ring-6 ring-surface"
          >
            <Avatar profile={draft} size={104} />
            <span className="absolute right-0 bottom-0 grid size-8.5 place-items-center rounded-full border border-line-strong bg-raised text-ink transition-colors group-enabled:group-hover:bg-ink group-enabled:group-hover:text-bg">
              {choosing ? <Drops size={13} /> : <Camera size={16} />}
            </span>
          </button>
          {draft.avatar && (
            <Button variant="ghost" size="sm" disabled={choosing} onClick={() => change({ avatar: null })} className="-mr-2">
              Remove picture
            </Button>
          )}
        </div>
        {/* Everything below repeats the form, so it is only there to be looked at. */}
        <div aria-hidden>
          <p className={cn('mt-4 truncate text-2xl leading-tight font-semibold tracking-tight', !name && 'text-faint')}>{name || 'Your name'}</p>
          {bio && <p className="mt-1.5 line-clamp-4 text-sm leading-relaxed whitespace-pre-line text-muted">{bio}</p>}
          <p className="mt-1.5 text-[0.8125rem] text-faint">Reading since {longDate.format(createdAt)}</p>
          {draft.favouriteGenres.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-1.5">
              {draft.favouriteGenres.map((genre) => (
                <li key={genre} className="animate-pop-in rounded-lg bg-accent/14 px-2.5 py-1 text-[0.8125rem] text-accent-text">
                  {genre}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
