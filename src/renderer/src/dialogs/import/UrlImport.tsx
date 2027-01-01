import { useQuery } from '@tanstack/react-query'
import { BookmarkPlus, BookOpen, ChevronDown, ExternalLink, Globe, Heart, LibraryBig, Plus, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { languageName, plural } from '@shared/format'
import { PUBLICATION_LABELS } from '@shared/library-query'
import { publisherOf } from '@shared/publishers'
import { bookmarkTitle } from '@shared/websites'
import type { ImportCandidate, ImportOutcome, ImportRequest, MetadataEdit } from '@shared/types'
import { Cover } from '@/components/Cover'
import { visitWebsite } from '@/lib/actions'
import { call, messageOf } from '@/lib/api'
import { cn } from '@/lib/cn'
import { closeDialog, openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isTouch, isWeb } from '@/lib/platform'
import { queryClient, useWebmarks } from '@/lib/query'
import { currentSettings } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Chip, Select } from '@/ui/Controls'
import { Badge } from '@/ui/Feedback'
import { Field, TextArea, TextInput } from '@/ui/Field'
import { DialogActions } from '../ImportDialog'
import { MetadataFields, toEdit, toForm, type MetadataForm } from '../MetadataFields'
import { CollectionChips, CopiedLink, PasteButton, STATUS_OPTIONS, toStatus, Working, type StatusChoice } from './shared'

type Step = { name: 'enter' } | { name: 'looking' } | { name: 'review'; candidates: ImportCandidate[] } | { name: 'adding' } | { name: 'done'; outcomes: ImportOutcome[] }

export function UrlImport({ initialText, onBusy }: { initialText?: string; onBusy: (busy: boolean) => void }) {
  const [step, setStep] = useState<Step>({ name: 'enter' })
  const [text, setText] = useState(initialText ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    onBusy(step.name !== 'enter')
  }, [step.name, onBusy])

  const look = useCallback(async (input: string) => {
    setProblem(null)
    setStep({ name: 'looking' })
    try {
      const candidates = await call('import.resolve', { text: input })
      if (alive.current) setStep({ name: 'review', candidates })
    } catch (error) {
      if (!alive.current) return
      setProblem(messageOf(error))
      setStep({ name: 'enter' })
    }
  }, [])

  useEffect(() => {
    alive.current = true
    if (initialText?.trim()) void look(initialText)
    return () => {
      alive.current = false
    }
  }, [initialText, look])

  const add = async (requests: ImportRequest[], read: boolean) => {
    setStep({ name: 'adding' })
    const outcomes = await attempt(call('import.commit', { items: requests }))
    if (!outcomes) return setStep({ name: 'enter' })
    const failed = outcomes.filter((outcome) => !outcome.ok)
    if (failed.length) return setStep({ name: 'done', outcomes })
    closeDialog()
    const [only] = outcomes
    if (outcomes.length > 1) {
      toast.success(`${plural(outcomes.length, 'series', 'series')} added`, { action: { label: 'Open library', run: () => navigation.go({ page: 'library' }) } })
      return
    }
    if (!only) return
    if (read && only.chapterId) {
      // Going back from the reader should lead to the series, not to wherever the link was pasted.
      navigation.openManga(only.mangaId!)
      navigation.read(only.chapterId)
      return
    }
    toast.success('Added to your library', {
      body: only.message ?? only.title,
      action: only.chapterId ? { label: 'Read now', run: () => navigation.read(only.chapterId!) } : undefined
    })
    navigation.openManga(only.mangaId!)
  }

  switch (step.name) {
    case 'enter':
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void look(text)
          }}
        >
          <Field label="Addresses" hint={`One or many. Links to a series or to a single chapter both work${isWeb ? ', as long as they lead to one of Kuro’s sources.' : ', and you can drop links onto the window at any time.'}`} error={problem}>
            {(id) => (
              <TextArea
                id={id}
                autoFocus={!isTouch()}
                rows={4}
                value={text}
                placeholder="https://mangadex.org/title/…"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && text.trim()) {
                    event.preventDefault()
                    void look(text)
                  }
                }}
                className="font-mono text-[0.8125rem]"
              />
            )}
          </Field>
          {/* Browsers ask before a page may look at what was copied, so that only happens when somebody presses Paste. */}
          {!text && !isWeb && (
            <CopiedLink
              onUse={(copied) => {
                setText(copied)
                void look(copied)
              }}
            />
          )}
          <DialogActions>
            <PasteButton onPaste={setText} />
            <Button variant="ghost" onClick={closeDialog}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!text.trim()} onClick={() => void look(text)}>
              Find manga
            </Button>
          </DialogActions>
        </form>
      )
    case 'looking':
      return <Working task="import" label="Looking it up" />
    case 'adding':
      return <Working task="import" label="Adding to your library" />
    case 'review':
      return <Review candidates={step.candidates} onAdd={add} onBack={() => setStep({ name: 'enter' })} />
    case 'done':
      return <Outcomes outcomes={step.outcomes} />
  }
}

// ─── Reviewing what was found ───────────────────────────────────────────────

interface ReviewProps {
  candidates: ImportCandidate[]
  onAdd: (requests: ImportRequest[], read: boolean) => void
  onBack: () => void
}

function Review({ candidates: found, onAdd, onBack }: ReviewProps) {
  const [candidates, setCandidates] = useState(found)
  const ready = candidates.filter((candidate) => candidate.state === 'ready' && candidate.manga)
  const [status, setStatus] = useState<StatusChoice>(currentSettings().library.addStatus ?? 'none')
  const [collectionIds, setCollectionIds] = useState<number[]>([])
  const [favourite, setFavourite] = useState(false)
  const [language, setLanguage] = useState<string | null>(null)
  const [current, setCurrent] = useState('')
  const [edits, setEdits] = useState<MetadataEdit | null>(null)

  const single = ready.length === 1 && candidates.length === 1 ? ready[0]! : null
  const chosenLanguage = language ?? single?.suggestedLanguage ?? null
  const numbers = useQuery({
    queryKey: ['import-numbers', single?.manga?.id, chosenLanguage],
    queryFn: () => call('import.chapterNumbers', { id: single!.manga!.id, language: chosenLanguage! }),
    enabled: !!single && !!chosenLanguage
  })
  const wrongNumber = current.trim() !== '' && numbers.data !== undefined && !numbers.data.includes(current.trim())

  const submit = (read: boolean) => {
    const chosen = toStatus(status)
    onAdd(
      ready.map((candidate) => {
        const languageOf = single ? chosenLanguage : candidate.suggestedLanguage
        return {
          id: candidate.manga!.id,
          status: chosen,
          collectionIds,
          favourite,
          languages: languageOf ? [languageOf] : [],
          currentChapter: single && current.trim() ? current.trim() : null,
          edits: single ? edits : null
        }
      }),
      read
    )
  }

  return (
    <div>
      {single ? (
        <Preview candidate={single} />
      ) : (
        <ul className="flex flex-col gap-2">
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.input} candidate={candidate} onRemove={() => setCandidates(candidates.filter((entry) => entry !== candidate))} />
          ))}
        </ul>
      )}

      {ready.length > 0 && (
        <div className="mt-6 flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Category">{(id) => <Select id={id} label="Category" value={status} onChange={setStatus} options={STATUS_OPTIONS} className="w-full" />}</Field>
            {single && (
              <>
                <Field label="Chapters in">
                  {(id) => (
                    <Select
                      id={id}
                      label="Chapters in"
                      value={chosenLanguage ?? ''}
                      onChange={(next) => {
                        setLanguage(next)
                        setCurrent('')
                      }}
                      options={single.manga!.availableLanguages.map((code) => ({ value: code, label: languageName(code) }))}
                      disabled={single.manga!.availableLanguages.length === 0}
                      className="w-full"
                    />
                  )}
                </Field>
                <Field
                  label="I’m on chapter"
                  error={wrongNumber ? 'There is no such chapter in this language.' : null}
                  hint={numbers.data?.length ? `${numbers.data[0]} to ${numbers.data.at(-1)}` : numbers.isFetching ? 'Counting chapters…' : undefined}
                >
                  {(id) => <TextInput id={id} inputMode="decimal" value={current} placeholder="From the start" onChange={(event) => setCurrent(event.target.value)} />}
                </Field>
              </>
            )}
          </div>
          <CollectionChips value={collectionIds} onChange={setCollectionIds} />
          <div className="flex flex-wrap items-center gap-2">
            <Chip selected={favourite} onClick={() => setFavourite(!favourite)}>
              <Heart size={14} className={cn(favourite && 'fill-current')} />
              Favourite
            </Chip>
          </div>
          {single && <EditDetails manga={single.manga!} onChange={setEdits} />}
        </div>
      )}

      <DialogActions>
        <Button variant="ghost" onClick={onBack} className="mr-auto">
          Back
        </Button>
        {ready.length > 0 && (
          <Button variant={single ? 'secondary' : 'primary'} icon={LibraryBig} disabled={wrongNumber} onClick={() => submit(false)}>
            {single ? 'Add to library' : `Add ${plural(ready.length, 'series', 'series')}`}
          </Button>
        )}
        {single && (
          <Button variant="primary" icon={BookOpen} disabled={wrongNumber} onClick={() => submit(true)}>
            Add and read
          </Button>
        )}
      </DialogActions>
    </div>
  )
}

function Preview({ candidate }: { candidate: ImportCandidate }) {
  const manga = candidate.manga!
  const facts = [manga.authors.join(', '), manga.year, PUBLICATION_LABELS[manga.status], candidate.sourceName].filter(Boolean)
  return (
    <div>
      <div className="flex gap-5 max-sm:gap-4">
        <Cover src={manga.cover} title={manga.title} eager className="aspect-2/3 w-34 shrink-0 self-start rounded-card max-sm:w-24" />
        <div className="min-w-0 flex-1">
          <h3 className="text-xl leading-tight font-semibold tracking-tight">{manga.title}</h3>
          {manga.originalTitle && (
            <p lang={manga.originalLanguage ?? 'ja'} className="mt-1 truncate text-sm text-muted">
              {manga.originalTitle}
            </p>
          )}
          <p className="mt-2 text-[0.8125rem] text-muted">{facts.join(' · ')}</p>
          <div className="mt-3 flex flex-wrap gap-1">
            {manga.tags.slice(0, 8).map((tag) => (
              <Badge key={tag.id}>{tag.name}</Badge>
            ))}
          </div>
          {manga.description && <p className="mt-3 line-clamp-4 text-[0.8125rem] leading-relaxed text-muted">{manga.description}</p>}
        </div>
      </div>
      <Duplicates candidate={candidate} />
    </div>
  )
}

function Duplicates({ candidate }: { candidate: ImportCandidate }) {
  const [match] = candidate.duplicates
  if (!match) return null
  return (
    <div className="mt-4 flex items-center gap-3 rounded-xl bg-warning/10 px-4 py-3 text-sm">
      <TriangleAlert size={17} className="shrink-0 text-warning" />
      <span className="min-w-0 flex-1">
        {match.kind === 'exact' ? 'This is already in your library. Adding it again updates its category and language.' : `Your library already has “${match.title}”.`}
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          closeDialog()
          navigation.openManga(match.id)
        }}
      >
        Open it
      </Button>
    </div>
  )
}

function CandidateRow({ candidate, onRemove }: { candidate: ImportCandidate; onRemove: () => void }) {
  const { manga, state, message, input } = candidate
  const inside = !isWeb && publisherOf(input) !== null
  const { data: marks } = useWebmarks()
  const saved = marks?.find((mark) => mark.url === input)
  const [title, setTitle] = useState(() => bookmarkTitle(input))
  const [note, setNote] = useState('')

  const saveBookmark = async () => {
    const list = await attempt(call('webmarks.save', { url: input, title, note }))
    if (!list) return
    queryClient.setQueryData(['webmarks'], list)
  }

  return (
    <li className="flex items-center gap-4 rounded-xl border border-line bg-bg/40 p-3">
      {manga ? (
        <Cover src={manga.cover} title="" size="small" className="h-18 w-12 shrink-0 rounded-md" />
      ) : state === 'website' ? (
        <span className="grid h-18 w-12 shrink-0 place-items-center rounded-md bg-accent/10 text-accent-text">
          {inside ? <Globe size={18} /> : <ExternalLink size={18} />}
        </span>
      ) : (
        <span className="grid h-18 w-12 shrink-0 place-items-center rounded-md bg-card text-warning">
          <TriangleAlert size={18} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{manga?.title ?? saved?.title ?? (state === 'website' ? candidate.sourceName : input)}</p>
        {state === 'website' && <p className="truncate text-xs text-faint">{input}</p>}
        {state === 'ready' && manga ? (
          <p className="mt-0.5 truncate text-xs text-muted">
            {[manga.authors[0], candidate.sourceName, candidate.duplicates.length > 0 && (candidate.duplicates[0]!.kind === 'exact' ? 'Already in your library' : 'Looks like one you have')]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : (
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{message}</p>
        )}
        {state === 'website' && !saved && !isWeb && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <TextInput aria-label="Bookmark title" value={title} maxLength={300} onChange={(event) => setTitle(event.target.value)} />
            <TextInput aria-label="Reading note" placeholder="Chapter or note" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
          </div>
        )}
        {(state === 'unsupported' || state === 'website') && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {candidate.addable && (
              <Button size="sm" variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'source', text: input })}>
                Add as a source
              </Button>
            )}
            {!isWeb && (
              <Button size="sm" icon={BookmarkPlus} disabled={!!saved || !marks} onClick={() => void saveBookmark()}>
                {saved ? 'Saved in Sources' : 'Save as bookmark'}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              icon={inside ? Globe : ExternalLink}
              onClick={() => {
                if (inside) closeDialog()
                visitWebsite(/^https?:/i.test(input) ? input : `https://${input}`)
              }}
            >
              Open website
            </Button>
          </div>
        )}
      </div>
      <IconButton icon={X} label="Leave out" size="sm" onClick={onRemove} />
    </li>
  )
}

function EditDetails({ manga, onChange }: { manga: NonNullable<ImportCandidate['manga']>; onChange: (edit: MetadataEdit | null) => void }) {
  const original = toForm({ ...manga, tags: manga.tags.map((tag) => tag.name) })
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<MetadataForm>(original)
  return (
    <div className="rounded-xl border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-4 py-3 text-sm text-muted hover:text-ink">
        <ChevronDown size={16} className={cn('transition-transform', !open && '-rotate-90')} />
        Change title, description or other details
      </button>
      {open && (
        <div className="border-t border-line p-4">
          <MetadataFields
            value={form}
            onChange={(next) => {
              setForm(next)
              onChange(toEdit(next, original))
            }}
          />
        </div>
      )}
    </div>
  )
}

export function Outcomes({ outcomes }: { outcomes: ImportOutcome[] }) {
  const added = outcomes.filter((outcome) => outcome.ok).length
  return (
    <div>
      <p className="mb-4 text-sm text-muted">
        {added ? `${plural(added, 'series', 'series')} added. ` : ''}
        {plural(outcomes.length - added, 'entry', 'entries')} could not be added:
      </p>
      <ul className="flex flex-col gap-2">
        {outcomes
          .filter((outcome) => !outcome.ok)
          .map((outcome) => (
            <li key={outcome.input} className="rounded-xl border border-line bg-bg/40 px-4 py-3">
              <p className="truncate text-sm font-medium">{outcome.title}</p>
              <p className="mt-0.5 text-xs text-muted">{outcome.message}</p>
            </li>
          ))}
      </ul>
      <DialogActions>
        <Button variant="primary" onClick={closeDialog}>
          Done
        </Button>
      </DialogActions>
    </div>
  )
}
