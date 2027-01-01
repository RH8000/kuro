import { ChevronDown, CircleAlert, CircleCheck, Plus, RotateCw, Save } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { languageName, plural } from '@shared/format'
import type { SourceCheck, SourceChoice, SourceDraft } from '@shared/types'
import { Cover } from '@/components/Cover'
import { cn } from '@/lib/cn'
import { Button } from '@/ui/Button'
import { Field, TextInput } from '@/ui/Field'
import { DialogActions } from '../ImportDialog'

const CHECKS: Record<SourceCheck['id'], string> = { list: 'List of series', search: 'Search', series: 'Series', chapters: 'Chapters', pages: 'Pages' }

interface SourcePreviewProps {
  draft: SourceDraft
  name: string
  /** Why another choice led nowhere. */
  mistake: string | null
  /** Someone has chosen something else before, and may want to do so again. */
  correcting: boolean
  reviewing: boolean
  busy: boolean
  onRename: (name: string) => void
  onChoose: (kind: 'chapters' | 'pictures', index: number) => void
  onLookAgain: () => void
  onBack: () => void
  onAdd: (name: string) => void
}

/** What a source would bring, read from the website a moment ago. */
export function SourcePreview({ draft, name, mistake, correcting, reviewing, busy, onRename, onChoose, onLookAgain, onBack, onAdd }: SourcePreviewProps) {
  const { checks, sample, titles, choices, replaces, single, origin } = draft
  const failed = checks.filter(({ ok }) => !ok)
  const isReadable = sample !== null && sample.pages > 0
  const facts = [draft.host, single && 'One comic', draft.language && languageName(draft.language), draft.madeBy && `File by ${draft.madeBy}`].filter(Boolean)
  const complete = name.trim() !== ''

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (complete && !busy) onAdd(name.trim())
      }}
    >
      <Field label="Name" hint={facts.join(' · ')}>
        {(id) => <TextInput id={id} maxLength={80} value={name} onChange={(event) => onRename(event.target.value)} />}
      </Field>
      {draft.description && <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted">{draft.description}</p>}
      {replaces && !reviewing && (
        <p className="mt-3 rounded-xl bg-accent/10 px-4 py-3 text-[0.8125rem] leading-relaxed text-muted">
          You have this website already. Adding it again brings it up to date, and everything you read from it stays as it is.
        </p>
      )}

      <ul className="mt-5 grid gap-x-6 gap-y-2.5 sm:grid-cols-2" aria-label="What Kuro tried">
        {checks
          // The series that was tried is shown in full below.
          .filter(({ id, ok }) => id !== 'series' || !ok)
          .map(({ id, ok, detail }) => (
            <li key={id} className={cn('flex gap-2.5 text-sm', !ok && 'sm:col-span-2')}>
              {ok ? <CircleCheck size={17} className="mt-0.5 shrink-0 text-success" /> : <CircleAlert size={17} className="mt-0.5 shrink-0 text-warning" />}
              <span className="min-w-0">
                <span className="font-medium">{CHECKS[id]}</span>
                <span className="sr-only">{ok ? ' works: ' : ' doesn’t work: '}</span>
                <span className="block text-[0.8125rem] leading-relaxed text-muted">{detail}</span>
              </span>
            </li>
          ))}
      </ul>

      {sample && (
        <Part title={single ? 'What Kuro found' : 'Tried with'}>
          <div className="flex gap-4 rounded-xl border border-line bg-bg/40 p-4">
            <Cover src={sample.cover} title={sample.title} eager className="aspect-2/3 w-24 shrink-0 self-start rounded-lg" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{sample.title}</p>
              {sample.chapters > 0 && (
                <p className="mt-0.5 text-[0.8125rem] text-muted">
                  {plural(sample.chapters, 'chapter')}
                  {sample.first && sample.last && `, ${sample.first} to ${sample.last}`}
                </p>
              )}
              {sample.description && <p className="mt-2 line-clamp-3 text-[0.8125rem] leading-relaxed text-muted">{sample.description}</p>}
            </div>
          </div>
        </Part>
      )}
      {sample && sample.pictures.length > 0 && (
        <Part title="The first pages of a chapter">
          <div className="grid grid-cols-3 gap-2">
            {sample.pictures.map((picture) => (
              <Page key={picture} src={picture} className="h-52" />
            ))}
          </div>
        </Part>
      )}
      {titles.length > 0 && (
        <Part title="On its list">
          <ul className="grid grid-cols-6 gap-2.5">
            {titles.slice(0, 6).map(({ title, cover }, index) => (
              <li key={index} title={title}>
                <Cover src={cover} title={title} size="small" className="aspect-2/3 rounded-lg" />
                <p className="mt-1.5 line-clamp-2 text-xs leading-snug wrap-break-word text-muted">{title}</p>
              </li>
            ))}
          </ul>
        </Part>
      )}

      {(choices.chapters.length > 1 || choices.pictures.length > 1) && (
        <Corrections choices={choices} initiallyOpen={correcting || !isReadable} inView={mistake !== null} onChoose={onChoose} />
      )}
      {reviewing && origin === 'website' && (
        <Button size="sm" variant={failed.length ? 'secondary' : 'ghost'} icon={RotateCw} className={cn('mt-5', !failed.length && '-ml-3')} onClick={onLookAgain}>
          Look at the website again
        </Button>
      )}

      <DialogActions>
        {mistake && (
          <p role="alert" className="mb-1 flex basis-full gap-2.5 text-[0.8125rem] leading-relaxed">
            <CircleAlert size={16} className="mt-0.5 shrink-0 text-danger" />
            {mistake}
          </p>
        )}
        <Button variant="ghost" onClick={onBack} className="mr-auto">
          {reviewing ? 'Cancel' : 'Back'}
        </Button>
        <Button variant={isReadable || reviewing ? 'primary' : 'secondary'} icon={reviewing ? Save : Plus} busy={busy} disabled={!complete} onClick={() => onAdd(name.trim())}>
          {reviewing ? 'Save' : !isReadable ? 'Add it anyway' : replaces ? 'Update source' : 'Add source'}
        </Button>
      </DialogActions>
      <button type="submit" hidden />
    </form>
  )
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-6">
    <h3 className="mb-2 text-[0.8125rem] font-medium text-muted">{title}</h3>
    {children}
  </section>
)

const Page = ({ src, className }: { src: string; className?: string }) => (
  <span className={cn('grid place-items-center overflow-hidden rounded-lg bg-card', className)}>
    <img src={src} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
  </span>
)

interface CorrectionsProps {
  choices: SourceDraft['choices']
  initiallyOpen: boolean
  inView: boolean
  onChoose: SourcePreviewProps['onChoose']
}

/** Websites can be misunderstood, and only a person can tell. */
function Corrections({ choices, initiallyOpen, inView, onChoose }: CorrectionsProps) {
  const [open, setOpen] = useState(initiallyOpen)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (inView) panel.current?.scrollIntoView({ block: 'start' })
  }, [inView])

  return (
    <div ref={panel} className="mt-6 rounded-xl border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-4 py-3 text-sm text-muted hover:text-ink">
        <ChevronDown size={16} className={cn('transition-transform', !open && '-rotate-90')} />
        These are the wrong chapters or pages
      </button>
      {open && (
        <div className="flex flex-col gap-5 border-t border-line p-4">
          {choices.chapters.length > 1 && (
            <Choices title="Which links are the chapters?">
              {choices.chapters.map((choice, index) => (
                <Choice key={index} choice={choice} onClick={() => onChoose('chapters', index)}>
                  <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                  <span className="shrink-0 text-xs text-faint tabular-nums">{choice.detail}</span>
                </Choice>
              ))}
            </Choices>
          )}
          {choices.pictures.length > 1 && (
            <Choices title="Which pictures are the pages?">
              {choices.pictures.map((choice, index) => (
                <Choice key={index} choice={choice} onClick={() => onChoose('pictures', index)}>
                  <span className="flex gap-1.5">
                    {choice.pictures.map((picture) => (
                      <Page key={picture} src={picture} className="h-16 w-14" />
                    ))}
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-faint tabular-nums">{choice.label}</span>
                </Choice>
              ))}
            </Choices>
          )}
        </div>
      )}
    </div>
  )
}

const Choices = ({ title, children }: { title: string; children: ReactNode }) => (
  <div role="radiogroup" aria-label={title}>
    <p className="mb-2 text-[0.8125rem] font-medium text-muted">{title}</p>
    <div className="flex flex-col gap-1.5">{children}</div>
  </div>
)

const Choice = ({ choice, onClick, children }: { choice: SourceChoice; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    role="radio"
    aria-checked={choice.chosen}
    onClick={() => !choice.chosen && onClick()}
    className={cn(
      'flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
      choice.chosen ? 'border-accent/60 bg-accent/12' : 'border-line hover:border-line-strong hover:bg-card'
    )}
  >
    <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border', choice.chosen ? 'border-accent' : 'border-line-strong')}>
      {choice.chosen && <span className="size-2 rounded-full bg-accent" />}
    </span>
    {children}
  </button>
)
