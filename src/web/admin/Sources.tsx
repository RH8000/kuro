/** How each source is doing, and the list they come from. */

import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, ListChecks, RefreshCw, ScanSearch, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { formatBytes, formatDuration, formatRelative, plural } from '@shared/format'
import type { AdminOverview, AdminSource, RegistryStatus, SourceState } from '@shared/web-api'
import { openWebsite } from '@/lib/actions'
import { cn } from '@/lib/cn'
import { queryClient } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Group, Row } from '@/pages/settings/parts'
import { Button } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { Badge, EmptyState, ErrorState } from '@/ui/Feedback'
import { ask } from '../requests'

const KEY = ['admin', 'overview']
/** Often enough to watch a source being looked at. */
const EVERY_MS = 5000

/** Where the list can be changed, for the address it is read from. */
function editorOf(url: string): string | null {
  const [, owner, name, rest] = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?(.+)$/.exec(url) ?? []
  return owner ? `https://github.com/${owner}/${name}/blob/${rest}` : /^https?:/.test(url) ? url : null
}

const ago = (time: number | null, never = 'Never'): string => (time === null ? never : formatRelative(time))

/** The same for a time that is still to come. */
function ahead(time: number | null): string {
  if (time === null) return 'Not planned'
  const ms = time - Date.now()
  return ms < 60_000 ? 'In a moment' : `In ${formatDuration(Math.round(ms / 60_000) * 60_000)}`
}

export function Sources() {
  const { data, dataUpdatedAt, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => ask('admin.overview'), refetchInterval: EVERY_MS, staleTime: 0 })
  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data) return <Loading />
  const { registry, sources } = data
  return (
    <div className="flex flex-col gap-9">
      <Totals overview={data} now={dataUpdatedAt} />
      <Registry status={registry} />
      <section>
        <h3 className="mb-3 text-[0.9375rem] font-semibold tracking-tight">{plural(sources.length, 'source')}</h3>
        {sources.length === 0 ? (
          <EmptyState icon={ListChecks} title="The list is empty" className="rounded-card border border-line bg-surface py-14">
            Add an address to the list of sources. Kuro reads it again within {registry.minutes === 1 ? 'a minute' : `${registry.minutes} minutes`}.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {sources.map((source) => (
              <SourceCard key={source.id} source={source} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

// ─── The whole ──────────────────────────────────────────────────────────────

function Totals({ overview, now }: { overview: AdminOverview; now: number }) {
  const { titles, people, cache, memoryBytes, startedAt, version } = overview
  const facts: [string, string, string][] = [
    ['Titles', titles.editions.toLocaleString('en'), `${titles.readable.toLocaleString('en')} can be read, ${titles.checked.toLocaleString('en')} looked at`],
    ['Chapters', titles.chapters.toLocaleString('en'), 'that can be read'],
    ['People', people.accounts.toLocaleString('en'), `${plural(people.guests, 'guest')}, ${people.seenToday.toLocaleString('en')} here today`],
    ['Cache', formatBytes(cache.bytes), `of ${formatBytes(cache.limitBytes)}`],
    ['Memory', formatBytes(memoryBytes), `${people.openLibraries === 1 ? 'one library' : `${people.openLibraries} libraries`} open`],
    ['Running for', formatDuration(now - startedAt), `Kuro ${version}`]
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 @min-[52rem]/shell:grid-cols-3 @min-[76rem]/shell:grid-cols-6">
      {facts.map(([label, value, detail]) => (
        <div key={label} className="min-w-0 rounded-card border border-line bg-surface px-4 py-3.5">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="mt-0.5 truncate text-lg font-semibold tracking-tight tabular-nums">{value}</dd>
          <dd className="mt-0.5 line-clamp-2 text-xs leading-snug text-faint">{detail}</dd>
        </div>
      ))}
    </dl>
  )
}

function Registry({ status }: { status: RegistryStatus }) {
  const [busy, setBusy] = useState(false)
  const { url, checkedAt, changedAt, error, problems, hasWebhook, minutes } = status
  const editor = editorOf(url)
  const check = async () => {
    setBusy(true)
    const next = await attempt(ask('admin.checkRegistry'))
    setBusy(false)
    void queryClient.invalidateQueries({ queryKey: KEY })
    if (next && !next.error) toast.success('The list has been read', { body: next.problems.length ? `${plural(next.problems.length, 'entry doesn’t', 'entries don’t')} make sense.` : undefined })
  }
  return (
    <Group title="The list" description="One file says which websites Kuro reads from. Whatever is added there is looked at and comes in by itself.">
      <Row
        label="Address"
        hint={
          <>
            <span className="selectable break-all">{url}</span>
            <span className="mt-1 block text-faint">
              Read {ago(checkedAt, 'never')}, last changed {ago(changedAt, 'never')}. {hasWebhook ? 'GitHub tells this server about changes right away.' : `Kuro has a look every ${minutes === 1 ? 'minute' : `${minutes} minutes`}.`}
            </span>
          </>
        }
      >
        {editor && (
          <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void openWebsite(editor)}>
            Open
          </Button>
        )}
        <Button size="sm" icon={RefreshCw} busy={busy} onClick={() => void check()}>
          Read it now
        </Button>
      </Row>
      {error && <Warning title="The list can’t be read at the moment">{error} Until then, the sources stay as they are.</Warning>}
      {problems.map(({ entry, url: address, message }) => (
        <Warning key={`${entry}-${message}`} title={`Entry ${entry}${address ? `: ${address}` : ''}`}>
          {message}
        </Warning>
      ))}
    </Group>
  )
}

const Warning = ({ title, children }: { title: string; children: ReactNode }) => (
  <div data-setting role="alert" className="flex gap-3 px-5 py-3.5">
    <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" />
    <div className="min-w-0 text-[0.8125rem] leading-relaxed">
      <p className="font-medium break-words">{title}</p>
      <p className="text-muted">{children}</p>
    </div>
  </div>
)

// ─── One source ─────────────────────────────────────────────────────────────

const STATES: Record<SourceState, { tone: 'success' | 'warning' | 'danger' | 'neutral' | 'accent'; label: string }> = {
  active: { tone: 'success', label: 'Working' },
  pending: { tone: 'accent', label: 'Being looked at' },
  failing: { tone: 'danger', label: 'Makes no sense any more' },
  'needs-adapter': { tone: 'warning', label: 'Needs an adapter' },
  rejected: { tone: 'danger', label: 'Not allowed' },
  disabled: { tone: 'neutral', label: 'Switched off' }
}

const ADAPTERS: Record<NonNullable<AdminSource['adapter']>, string> = {
  'built-in': 'Part of Kuro',
  file: 'Written for it, from the list',
  found: 'Found out by Kuro itself'
}

function SourceCard({ source }: { source: AdminSource }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const { id, name, url, adapter, state, reason, permission, isOut, outUntil, failuresInARow, succeededAt, examinedAt, examineAt, addedAt, titles, chapters, traffic, problems } = source
  const shown = isOut && state === 'active' ? { tone: 'warning' as const, label: 'Doesn’t answer' } : STATES[state]

  const examine = async () => {
    setBusy(true)
    const next = await attempt(ask('admin.examine', { id }))
    setBusy(false)
    if (!next) return
    queryClient.setQueryData<AdminOverview>(KEY, (overview) => overview && { ...overview, sources: overview.sources.map((other) => (other.id === id ? next : other)) })
    if (next.state === 'active') toast.success(`${name} can be read`)
    else toast.info(STATES[next.state].label, { body: next.reason ?? undefined })
  }

  const facts: [string, ReactNode][] = [
    ['Last answer that made sense', ago(succeededAt)],
    ['Titles', `${titles.known.toLocaleString('en')}${titles.cut ? ' of more' : ''}, ${titles.checked.toLocaleString('en')} looked at`],
    ['Chapters', `${chapters.listed.toLocaleString('en')} listed, ${chapters.validated.toLocaleString('en')} confirmed`],
    ['Time to answer', traffic.averageMs === null ? 'Not asked today' : `${Math.round(traffic.averageMs).toLocaleString('en')} ms on average`],
    ['Requests in 24 hours', `${traffic.requests.toLocaleString('en')}${traffic.failures ? `, ${traffic.failures.toLocaleString('en')} failed` : ''}`],
    ['Read by', adapter ? ADAPTERS[adapter] : 'Nothing yet']
  ]
  const details: [string, ReactNode][] = [
    ['Name in Kuro', <code key="id" className="selectable font-mono text-xs">{id}</code>],
    ['On the list since', ago(addedAt)],
    ['How it works was last checked', ago(examinedAt)],
    ['And is checked again', ahead(examineAt)],
    ['List of titles was last read', ago(titles.readAt)],
    ['Chapters opened as a sample', chapters.opened.toLocaleString('en')]
  ]

  return (
    <li className="rounded-card border border-line bg-surface">
      <div className="p-5">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 grow basis-52">
            <h4 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold tracking-tight">
              {name}
              <Badge tone={shown.tone}>{shown.label}</Badge>
            </h4>
            <button type="button" onClick={() => void openWebsite(url)} className="mt-0.5 block max-w-full truncate text-left text-xs text-faint hover:text-ink hover:underline">
              {url}
            </button>
          </div>
          <Button size="sm" icon={ScanSearch} busy={busy || state === 'pending'} disabled={state === 'disabled'} onClick={() => void examine()}>
            Look again
          </Button>
        </div>
        {reason && <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted">{reason}</p>}
        {isOut && (
          <p className="mt-3 text-[0.8125rem] leading-relaxed text-warning">
            {failuresInARow > 1 ? `${failuresInARow} requests in a row have failed` : 'It has stopped answering'}, so it is left alone for now. Another try: {ahead(outUntil).toLowerCase()}.
          </p>
        )}
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2.5 @min-[40rem]/shell:grid-cols-2 @min-[64rem]/shell:grid-cols-3">
          {facts.map(([label, value]) => (
            <Fact key={label} label={label}>
              {value}
            </Fact>
          ))}
        </dl>
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-10 w-full items-center gap-2 border-t border-line px-5 text-left text-[0.8125rem] text-muted transition-colors hover:text-ink"
      >
        {problems.length ? <span className="text-warning">{plural(problems.length, 'problem')} lately</span> : 'Details'}
        <ChevronDown size={15} className={cn('ml-auto transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-line p-5">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 @min-[40rem]/shell:grid-cols-2 @min-[64rem]/shell:grid-cols-3">
            {details.map(([label, value]) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))}
          </dl>
          <p className="mt-4 text-[0.8125rem] leading-relaxed text-muted">
            <span className="text-faint">Why it may be read: </span>
            {permission ?? 'The list doesn’t say. It should, so that everybody can see that it is in order.'}
          </p>
          {problems.length > 0 && (
            <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
              {problems.map(({ code, message, count, firstAt, lastAt }) => (
                <li key={`${code}-${message}`} className="px-4 py-2.5 text-[0.8125rem]">
                  <p className="selectable break-words">{message}</p>
                  <p className="mt-0.5 text-xs text-faint">
                    {count > 1 ? `${plural(count, 'time')} since ${formatRelative(firstAt)}, last ${formatRelative(lastAt)}` : formatRelative(lastAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-faint">{label}</dt>
    <dd className="mt-0.5 text-[0.8125rem] tabular-nums">{children}</dd>
  </div>
)
