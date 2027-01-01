import { BookmarkPlus, ExternalLink, FileJson, FolderSync, Globe, Rss, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError } from '@shared/errors'
import { publisherOf } from '@shared/publishers'
import type { SourceDraft } from '@shared/types'
import { openWebsite, visitWebsite, watchFolder } from '@/lib/actions'
import { call, messageOf } from '@/lib/api'
import { closeDialog, openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { queryClient } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Field, TextInput } from '@/ui/Field'
import { DialogActions } from './ImportDialog'
import { CopiedLink, PasteButton, Working } from './import/shared'
import { SourcePreview } from './source/SourcePreview'

type Step =
  | { name: 'enter' }
  /** `before` is what was found earlier, which stays good if this leads nowhere. */
  | { name: 'looking'; label: string; before: SourceDraft | null }
  | { name: 'preview'; draft: SourceDraft; mistake: string | null }

interface Problem {
  message: string
  /** A website that can still be read just as it is. */
  site: string | null
}

const isFile = (text: string) => /^\s*[[{]/.test(text)
const hostOf = (text: string) => URL.parse(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`)?.hostname.replace(/^www\./, '') ?? 'the website'

interface SourceDialogProps {
  open: boolean
  /** An address or the content of a source file to start with. */
  text?: string
  /** A source that is there already. */
  reviewId?: string
}

/** Adds a website to read from. Kuro finds out by itself how it works, and shows what it found before anything is added. */
export function SourceDialog({ open, text: initialText, reviewId }: SourceDialogProps) {
  const [step, setStep] = useState<Step>({ name: 'enter' })
  const [text, setText] = useState(initialText && !isFile(initialText) ? initialText : '')
  const [problem, setProblem] = useState<Problem | null>(null)
  /** What someone calls the source, if it isn't what the website calls itself. */
  const [name, setName] = useState<string | null>(null)
  const [correcting, setCorrecting] = useState(false)
  const [adding, setAdding] = useState(false)
  /** Counts what was asked for, so that an answer that comes too late can be told apart. */
  const asked = useRef(0)

  /** Shows progress until there is an answer, and says what went wrong if there is none. */
  const look = useCallback(async (label: string, work: () => Promise<SourceDraft | null>, address: string | null, before: SourceDraft | null = null) => {
    const turn = ++asked.current
    setProblem(null)
    setStep({ name: 'looking', label, before })
    try {
      const draft = await work()
      if (turn === asked.current) setStep(draft ? { name: 'preview', draft, mistake: null } : { name: 'enter' })
    } catch (error) {
      if (turn !== asked.current || (error instanceof AppError && error.code === 'cancelled')) return
      if (before) return setStep({ name: 'preview', draft: before, mistake: messageOf(error) })
      setProblem({ message: messageOf(error), site: address && !(error instanceof AppError && error.code === 'invalid') ? address : null })
      setStep({ name: 'enter' })
    }
  }, [])

  const lookAt = useCallback(
    (input: string, before: SourceDraft | null = null) => {
      const address = isFile(input) ? null : input.trim()
      return look(address ? `Looking around on ${hostOf(address)}` : 'Reading the source file', () => call('sources.look', { text: input }), address, before)
    },
    [look]
  )

  useEffect(() => {
    if (reviewId) void look('Checking the source', () => call('sources.review', { id: reviewId }), null)
    else if (initialText?.trim()) void lookAt(initialText)
  }, [initialText, reviewId, look, lookAt])

  // Leaving the window ends whatever is still going on for it.
  useEffect(() => {
    if (!open) void call('sources.stopLooking', { keep: false }).catch(() => undefined)
  }, [open])

  /** One step back: to what was found before, or to the address. */
  const goBack = () => {
    const before = step.name === 'looking' ? step.before : null
    asked.current += 1
    void call('sources.stopLooking', { keep: before !== null }).catch(() => undefined)
    if (before) return setStep({ name: 'preview', draft: before, mistake: null })
    if (reviewId) return closeDialog()
    setName(null)
    setCorrecting(false)
    setStep({ name: 'enter' })
  }

  const add = async (draft: SourceDraft, name: string) => {
    setAdding(true)
    const added = await attempt(call('sources.add', { token: draft.token, name }))
    setAdding(false)
    if (!added) return
    queryClient.setQueryData(['sources'], added.sources)
    closeDialog()
    if (reviewId) return void toast.success(`${name} saved`)
    toast.success(draft.replaces ? `${name} updated` : `${name} added to your sources`)
    if (added.mangaId) navigation.openManga(added.mangaId)
    else navigation.go({ page: 'source', sourceId: added.id, text: '' })
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title={reviewId ? 'Check this source' : 'Add a source'}
      ja="配信元"
      description={step.name === 'enter' ? 'Paste the address of a website with comics, and Kuro works out how to read it.' : undefined}
      sticky={step.name !== 'enter'}
      className="max-w-2xl"
    >
      {step.name === 'enter' && (
        <Enter
          text={text}
          onChange={setText}
          problem={problem}
          onLook={(input) => {
            if (!isFile(input)) setText(input)
            void lookAt(input)
          }}
          onPickFile={() => void look('Reading the source file', () => call('sources.pickFile'), null)}
        />
      )}
      {step.name === 'looking' && (
        <>
          <Working task="source" label={step.label} />
          <DialogActions>
            <Button variant="ghost" onClick={goBack}>
              Stop
            </Button>
          </DialogActions>
        </>
      )}
      {step.name === 'preview' && (
        <SourcePreview
          key={step.draft.token}
          draft={step.draft}
          name={name ?? step.draft.replaces?.name ?? step.draft.name}
          mistake={step.mistake}
          correcting={correcting}
          reviewing={reviewId !== undefined}
          busy={adding}
          onRename={setName}
          onChoose={(kind, index) => {
            const { draft } = step
            setCorrecting(true)
            void look('Trying something else', () => call('sources.choose', { token: draft.token, kind, index }), null, draft)
          }}
          onLookAgain={() => void lookAt(step.draft.link ?? step.draft.site, step.draft)}
          onBack={goBack}
          onAdd={(chosen) => void add(step.draft, chosen)}
        />
      )}
    </Dialog>
  )
}

interface EnterProps {
  text: string
  onChange: (text: string) => void
  problem: Problem | null
  onLook: (text: string) => void
  onPickFile: () => void
}

function Enter({ text, onChange, problem, onLook, onPickFile }: EnterProps) {
  const complete = text.trim() !== ''
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (complete) onLook(text)
      }}
    >
      <Field label="Address" hint="The page of a series works best. A single chapter, the front page and links to source files work too." error={problem?.message}>
        {(id) => <TextInput id={id} autoFocus value={text} placeholder="https://example.com/comics/…" onChange={(event) => onChange(event.target.value)} className="h-11 text-[0.9375rem]" />}
      </Field>
      {problem?.site && <AsItIs address={problem.site} />}
      {!text && <CopiedLink onUse={onLook} />}

      <h3 className="mt-7 mb-2 text-[0.8125rem] font-medium text-muted">Or add something else</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <OtherWay icon={FileJson} title="A source file" onClick={onPickFile}>
          Someone else’s setup for a website, saved as a .json file
        </OtherWay>
        <OtherWay icon={Rss} title="A comic server" onClick={() => openDialog({ kind: 'opds', sourceId: null })}>
          Komga, Kavita, Calibre and other OPDS catalogues
        </OtherWay>
        <OtherWay icon={FolderSync} title="A folder" onClick={() => void watchFolder().then((added) => added && closeDialog())}>
          Comics on this PC, kept in sync with your library
        </OtherWay>
      </div>
      <p className="mt-5 text-xs leading-relaxed text-faint">
        Add websites that are allowed to share their comics. Kuro reads what they show every visitor, at a slow pace, and never gets around sign-ins or checks for robots.
      </p>

      <DialogActions>
        <PasteButton onPaste={onChange} />
        <Button variant="ghost" onClick={closeDialog}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!complete} onClick={() => onLook(text)}>
          Continue
        </Button>
      </DialogActions>
      <button type="submit" hidden />
    </form>
  )
}

/** What can still be done with a website that Kuro can't read. */
function AsItIs({ address }: { address: string }) {
  const [saved, setSaved] = useState(false)
  const url = /^https?:/i.test(address) ? address : `https://${address}`
  const save = async () => {
    const marks = await attempt(call('webmarks.save', { url, title: '', note: '' }))
    if (!marks) return
    queryClient.setQueryData(['webmarks'], marks)
    setSaved(true)
  }
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {publisherOf(url) ? (
        <Button
          size="sm"
          icon={Globe}
          onClick={() => {
            closeDialog()
            visitWebsite(url)
          }}
        >
          Open the website
        </Button>
      ) : (
        <Button size="sm" icon={ExternalLink} onClick={() => void openWebsite(url)}>
          Open in your browser
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={BookmarkPlus} disabled={saved} onClick={() => void save()}>
        {saved ? 'Saved in Sources' : 'Save the link'}
      </Button>
    </div>
  )
}

function OtherWay({ icon: Icon, title, children, onClick }: { icon: LucideIcon; title: string; children: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col gap-1 rounded-xl border border-line px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-card">
      <span className="flex items-center gap-2 text-sm font-medium">
        <Icon size={16} className="shrink-0 text-accent-text" />
        {title}
      </span>
      <span className="text-xs leading-relaxed text-muted">{children}</span>
    </button>
  )
}
