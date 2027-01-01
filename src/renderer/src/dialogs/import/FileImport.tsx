import { FileArchive, FolderOpen, FolderSync, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { chapterLabel } from '@shared/chapters'
import { plural } from '@shared/format'
import type { ImportOutcome, LocalCandidate } from '@shared/types'
import { Cover } from '@/components/Cover'
import { call, messageOf } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { currentSettings } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Checkbox, Select } from '@/ui/Controls'
import { Field, TextInput } from '@/ui/Field'
import { DialogActions } from '../ImportDialog'
import { CollectionChips, STATUS_OPTIONS, toStatus, Working, type StatusChoice } from './shared'
import { Outcomes } from './UrlImport'

type Step = { name: 'choose' } | { name: 'scanning' } | { name: 'review'; candidates: LocalCandidate[] } | { name: 'adding' } | { name: 'done'; outcomes: ImportOutcome[] }

export function FileImport({ initialPaths, onBusy }: { initialPaths?: string[]; onBusy: (busy: boolean) => void }) {
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const [problem, setProblem] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    onBusy(step.name !== 'choose')
  }, [step.name, onBusy])

  const scan = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return
    setProblem(null)
    setStep({ name: 'scanning' })
    try {
      const candidates = await call('local.scan', { paths })
      if (alive.current) setStep({ name: 'review', candidates })
    } catch (error) {
      if (!alive.current) return
      setProblem(messageOf(error))
      setStep({ name: 'choose' })
    }
  }, [])

  useEffect(() => {
    alive.current = true
    if (initialPaths?.length) void scan(initialPaths)
    return () => {
      alive.current = false
    }
  }, [initialPaths, scan])

  const pick = async (kind: 'files' | 'folder') => {
    const paths = await attempt(call('local.pick', { kind }))
    if (paths) void scan(paths)
  }

  switch (step.name) {
    case 'choose':
      return (
        <div>
          <div className="rounded-2xl border-2 border-dashed border-line-strong px-6 py-10 text-center">
            <FileArchive size={34} strokeWidth={1.5} className="mx-auto text-accent-text" />
            <p className="mt-3 font-medium">Drop comics here, or choose them</p>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">
              CBZ, CBR, ZIP, RAR and PDF files, pictures, or whole folders. Series, volumes and chapters are recognised from their names.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button variant="primary" icon={FileArchive} onClick={() => void pick('files')}>
                Choose files
              </Button>
              <Button icon={FolderOpen} onClick={() => void pick('folder')}>
                Choose folders
              </Button>
            </div>
            {problem && <p className="mt-4 text-sm text-danger">{problem}</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              closeDialog()
              navigation.go({ page: 'sources' })
            }}
            className="mt-4 flex w-full items-center gap-3 rounded-xl border border-line px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-card"
          >
            <FolderSync size={18} className="shrink-0 text-accent-text" />
            <span>
              <span className="block text-sm font-medium">Keep a folder in sync instead</span>
              <span className="block text-xs text-muted">Kuro adds new files by itself. Set it up under Sources.</span>
            </span>
          </button>
        </div>
      )
    case 'scanning':
      return <Working task="local-scan" label="Reading your files" />
    case 'adding':
      return <Working task="local-import" label="Adding to your library" />
    case 'review':
      return (
        <Review
          candidates={step.candidates}
          onBack={() => setStep({ name: 'choose' })}
          onAdd={async (requests) => {
            setStep({ name: 'adding' })
            const outcomes = await attempt(call('local.commit', { items: requests }))
            if (!outcomes) return setStep({ name: 'choose' })
            if (outcomes.some((outcome) => !outcome.ok)) return setStep({ name: 'done', outcomes })
            closeDialog()
            const [only] = outcomes
            if (outcomes.length === 1 && only?.mangaId) {
              toast.success('Added to your library', {
                body: only.message ?? only.title,
                action: only.chapterId ? { label: 'Read now', run: () => navigation.read(only.chapterId!) } : undefined
              })
              navigation.openManga(only.mangaId)
            } else {
              toast.success(`${plural(outcomes.length, 'series', 'series')} added`)
              navigation.go({ page: 'library' })
            }
          }}
        />
      )
    case 'done':
      return <Outcomes outcomes={step.outcomes} />
  }
}

interface Choice {
  title: string
  /** An existing local series these chapters belong to. */
  mergeInto: string | null
}

interface ReviewProps {
  candidates: LocalCandidate[]
  onBack: () => void
  onAdd: (requests: Parameters<typeof requestsOf>[0]) => void
}

const requestsOf = (
  items: { token: string; title: string; status: ReturnType<typeof toStatus>; collectionIds: number[]; mergeInto: string | null; copyFiles: boolean }[]
) => items

function Review({ candidates: found, onBack, onAdd }: ReviewProps) {
  const [candidates, setCandidates] = useState(found)
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(found.map((candidate) => [candidate.token, { title: candidate.title, mergeInto: candidate.duplicates[0]?.id ?? null }]))
  )
  const [status, setStatus] = useState<StatusChoice>(currentSettings().library.addStatus ?? 'none')
  const [collectionIds, setCollectionIds] = useState<number[]>([])
  const [copyFiles, setCopyFiles] = useState(currentSettings().local.copyFiles)
  const usable = candidates.filter((candidate) => candidate.chapters.length > 0)
  const update = (token: string, patch: Partial<Choice>) => setChoices((all) => ({ ...all, [token]: { ...all[token]!, ...patch } }))

  return (
    <div>
      <ul className="flex flex-col gap-2">
        {candidates.map((candidate) => {
          const choice = choices[candidate.token]!
          return (
            <li key={candidate.token} className="rounded-xl border border-line bg-bg/40 p-3">
              <div className="flex gap-4">
                <Cover src={candidate.cover} title="" className="aspect-2/3 w-16 shrink-0 self-start rounded-md" />
                <div className="min-w-0 flex-1">
                  <TextInput
                    aria-label="Series title"
                    value={choice.title}
                    disabled={choice.mergeInto !== null}
                    maxLength={300}
                    onChange={(event) => update(candidate.token, { title: event.target.value })}
                    className="font-medium"
                  />
                  <p className="mt-2 truncate text-xs text-muted">{summary(candidate)}</p>
                  {candidate.duplicates[0] && (
                    <Checkbox
                      label="Add to the existing series"
                      checked={choice.mergeInto !== null}
                      onChange={(merge) => update(candidate.token, { mergeInto: merge ? candidate.duplicates[0]!.id : null })}
                      className="mt-2 text-[0.8125rem]"
                    >
                      Add these chapters to “{candidate.duplicates[0].title}”, which you already have
                    </Checkbox>
                  )}
                </div>
                {candidates.length > 1 && <IconButton icon={X} label="Leave out" size="sm" onClick={() => setCandidates(candidates.filter((entry) => entry !== candidate))} />}
              </div>
              {candidate.warnings.length > 0 && (
                <ul className="mt-3 flex flex-col gap-1 rounded-lg bg-warning/10 px-3 py-2 text-xs leading-relaxed text-muted">
                  {candidate.warnings.slice(0, 4).map((warning) => (
                    <li key={warning} className="flex gap-2">
                      <TriangleAlert size={13} className="mt-0.5 shrink-0 text-warning" />
                      {warning}
                    </li>
                  ))}
                  {candidate.warnings.length > 4 && <li className="pl-5">and {candidate.warnings.length - 4} more</li>}
                </ul>
              )}
            </li>
          )
        })}
      </ul>

      <div className="mt-6 flex flex-col gap-5">
        <Field label="Category" className="w-52">
          {(id) => <Select id={id} label="Category" value={status} onChange={setStatus} options={STATUS_OPTIONS} />}
        </Field>
        <CollectionChips value={collectionIds} onChange={setCollectionIds} />
        <Checkbox label="Copy the files into Kuro’s library folder" checked={copyFiles} onChange={setCopyFiles}>
          <span>
            Copy the files into Kuro’s library folder
            <span className="block text-xs text-faint">Otherwise Kuro reads them where they are, so don’t delete the originals.</span>
          </span>
        </Checkbox>
      </div>

      <DialogActions>
        <Button variant="ghost" onClick={onBack} className="mr-auto">
          Back
        </Button>
        <Button
          variant="primary"
          disabled={usable.length === 0 || usable.some((candidate) => !choices[candidate.token]!.title.trim())}
          onClick={() =>
            onAdd(
              usable.map((candidate) => ({
                token: candidate.token,
                title: choices[candidate.token]!.title.trim(),
                status: toStatus(status),
                collectionIds,
                mergeInto: choices[candidate.token]!.mergeInto,
                copyFiles
              }))
            )
          }
        >
          {usable.length > 1 ? `Add ${plural(usable.length, 'series', 'series')}` : 'Add to library'}
        </Button>
      </DialogActions>
    </div>
  )
}

function summary({ chapters, authors }: LocalCandidate): string {
  if (chapters.length === 0) return 'No readable chapters'
  const pages = chapters.reduce((sum, chapter) => sum + chapter.pageCount, 0)
  const [first, last] = [chapterLabel(chapters[0]!), chapterLabel(chapters.at(-1)!)]
  return [chapters.length === 1 ? first : `${plural(chapters.length, 'chapter')}, ${first} to ${last}`, plural(pages, 'page'), authors[0]].filter(Boolean).join(' · ')
}
