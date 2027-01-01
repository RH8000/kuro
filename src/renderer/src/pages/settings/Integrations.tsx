import { ChevronDown, Copy, Download, ExternalLink, RefreshCw, TriangleAlert, Unplug } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { formatRelative, plural } from '@shared/format'
import type { TrackerId, TrackerImportReport, TrackerStatus } from '@shared/types'
import { copyText, openWebsite } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm } from '@/lib/dialogs'
import { useIntegrations } from '@/lib/query'
import { flushSettings, updateSettings, useSection } from '@/lib/settings'
import { attempt, report, toast } from '@/lib/toast'
import { useWindow } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { Switch } from '@/ui/Controls'
import { ProgressBar, StatusDot } from '@/ui/Feedback'
import { Field, TextInput } from '@/ui/Field'
import { Searchable } from './parts'

export function Integrations() {
  const { data } = useIntegrations()
  return (
    <>
      <p className="-mt-3 max-w-2xl text-sm leading-relaxed text-muted">
        These connections are optional. Each service requires an application ID. Open the setup guide on each card for registration steps.
      </p>
      {data && !data.secureStorage && (
        <p className="flex items-center gap-3 rounded-card border border-warning/30 bg-warning/8 px-5 py-4 text-sm text-warning">
          <TriangleAlert size={18} className="shrink-0" />
          Windows can’t encrypt sign-ins at the moment, so Kuro won’t store any. Accounts can’t be connected until that works again.
        </p>
      )}
      <Discord />
      <Tracker id="anilist" status={data?.trackers.find((tracker) => tracker.id === 'anilist')} />
      <Tracker id="myanimelist" status={data?.trackers.find((tracker) => tracker.id === 'myanimelist')} />
    </>
  )
}

// ─── Shared pieces ──────────────────────────────────────────────────────────

interface CardProps {
  title: string
  description: string
  color: string
  letters: string
  status: ReactNode
  action?: ReactNode
  children?: ReactNode
}

const Card = ({ title, description, color, letters, status, action, children }: CardProps) => (
  <Searchable text={`${title} ${description} connect account sync`} className="overflow-hidden rounded-card border border-line bg-surface">
    <header className="flex items-start gap-4 p-5">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl text-sm font-bold text-white" style={{ background: color }}>
        {letters}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted">{description}</p>
        <div className="mt-2">{status}</div>
      </div>
      {action}
    </header>
    {children}
  </Searchable>
)

const Option = ({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (next: boolean) => void }) => (
  <div className="flex items-center justify-between gap-6 border-t border-line px-5 py-3">
    <span className="text-sm">
      {label}
      {hint && <span className="block text-xs text-faint">{hint}</span>}
    </span>
    <Switch label={label} checked={checked} onChange={onChange} />
  </div>
)

/** How to get an ID, folded away once there is one. */
function Guide({ open: initial, children }: { open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-5 py-3 text-[0.8125rem] font-medium text-muted hover:text-ink">
        How to set this up
        <ChevronDown size={16} className={cn('transition-transform', open && 'rotate-180')} />
      </button>
      {open && <ol className="flex list-decimal flex-col gap-2 px-5 pb-5 pl-10 text-[0.8125rem] leading-relaxed text-muted marker:text-faint">{children}</ol>}
    </div>
  )
}

const Link = ({ url, children }: { url: string; children: string }) => (
  <button type="button" onClick={() => void openWebsite(url)} className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline">
    {children} <ExternalLink size={12} />
  </button>
)

const Code = ({ children, copyable }: { children: string; copyable?: boolean }) => (
  <span className="inline-flex items-center gap-0.5 align-middle">
    <code className="selectable rounded-md border border-line bg-bg px-1.5 py-0.5 font-sans text-xs text-ink">{children}</code>
    {copyable && <IconButton icon={Copy} label="Copy" size="sm" className="size-6" onClick={() => void copyText(children, 'Address')} />}
  </span>
)

/** Saves an ID as it is typed or pasted, once it looks like one. */
function useIdField(stored: string, pattern: RegExp, save: (id: string) => void) {
  const [text, setText] = useState(stored)
  useEffect(() => setText(stored), [stored])
  const valid = pattern.test(text)
  return {
    text,
    valid,
    change: (value: string) => {
      const next = value.trim()
      setText(next)
      if (pattern.test(next) && next !== stored) save(next)
    }
  }
}

// ─── Discord ────────────────────────────────────────────────────────────────

function Discord() {
  const { data } = useIntegrations()
  const options = useSection('integrations').discord
  const { privateMode } = useSection('privacy')
  const [testing, setTesting] = useState(false)
  const change = (patch: Partial<typeof options>) => void updateSettings({ integrations: { discord: { ...options, ...patch } } })
  const id = useIdField(options.clientId, /^\d{0,25}$/, (clientId) => change({ clientId }))
  const status = data?.discord

  const test = async () => {
    setTesting(true)
    await report(call('integrations.testDiscord'))
    setTesting(false)
  }

  return (
    <Card
      title="Discord"
      description="Shows what you are reading on your Discord profile."
      color="#5865F2"
      letters="Dc"
      status={
        !options.enabled ? (
          <StatusDot tone="muted">Off</StatusDot>
        ) : !options.clientId ? (
          <StatusDot tone="warning">Needs an application ID</StatusDot>
        ) : status?.connected ? (
          <StatusDot tone="success">{status.user ? `Connected as ${status.user}` : 'Connected'}</StatusDot>
        ) : (
          <StatusDot tone={status?.lastError ? 'danger' : 'muted'}>{status?.lastError ?? 'Connects when you start reading'}</StatusDot>
        )
      }
      action={<Switch label="Show activity on Discord" checked={options.enabled} onChange={(enabled) => change({ enabled })} />}
    >
      {options.enabled && (
        <>
          <div className="flex items-end gap-2 border-t border-line px-5 py-4">
            <Field label="Application ID" className="flex-1" error={id.valid ? null : 'An application ID is a long number.'}>
              {(field) => <TextInput id={field} inputMode="numeric" placeholder="For example 1234567890123456789" value={id.text} onChange={(event) => id.change(event.target.value)} />}
            </Field>
            <Button busy={testing} disabled={!options.clientId || !id.valid} onClick={() => void test()}>
              Test
            </Button>
          </div>
          <Option label="Show the title" hint="Otherwise it just says “Reading manga”" checked={options.showTitle} onChange={(showTitle) => change({ showTitle })} />
          <Option label="Show the chapter" checked={options.showChapter} onChange={(showChapter) => change({ showChapter })} />
          <Option label="Show how long I have been reading" checked={options.showElapsed} onChange={(showElapsed) => change({ showElapsed })} />
          <p className="border-t border-line px-5 py-3 text-xs text-faint">{privateMode ? 'Private reading is on, so Discord sees nothing at the moment.' : 'Nothing is shown while private reading is on.'}</p>
          <Guide open={!options.clientId}>
            <li>
              Open the <Link url="https://discord.com/developers/applications">Discord developer portal</Link>, choose New Application, and name it <Code>Kuro</Code>. Discord shows that name as the activity.
            </li>
            <li>
              <button type="button" onClick={() => void report(call('app.saveIcon'))} className="font-medium text-accent-text hover:underline">
                Save Kuro’s icon
              </button>
              , then upload it under Rich Presence → Art Assets with the name <Code>kuro</Code>.
            </li>
            <li>Copy the Application ID from General Information and paste it above.</li>
            <li>Keep the Discord desktop app running while you read. The website can’t show activities.</li>
          </Guide>
        </>
      )}
    </Card>
  )
}

// ─── AniList and MyAnimeList ────────────────────────────────────────────────

const TRACKERS: Record<TrackerId, { name: string; color: string; letters: string; id: RegExp; example: string; wrong: string }> = {
  anilist: { name: 'AniList', color: '#02A9FF', letters: 'AL', id: /^\d{0,12}$/, example: 'For example 12345', wrong: 'An AniList client ID is a number.' },
  myanimelist: { name: 'MyAnimeList', color: '#2E51A2', letters: 'MAL', id: /^[0-9a-f]{0,64}$/i, example: '32 letters and digits', wrong: 'A MyAnimeList client ID only has the digits 0–9 and letters a–f.' }
}

function Tracker({ id, status }: { id: TrackerId; status: TrackerStatus | undefined }) {
  const { name, color, letters, id: pattern, example, wrong } = TRACKERS[id]
  const options = useSection('integrations')[id]
  const [secret, setSecret] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [working, setWorking] = useState<'import' | 'sync' | null>(null)
  const [result, setResult] = useState<TrackerImportReport | null>(null)
  const progress = useWindow((state) => state.tasks['tracker-import'])
  const change = (patch: Partial<typeof options>) => void updateSettings({ integrations: { [id]: { ...options, ...patch } } })
  const field = useIdField(options.clientId, pattern, (clientId) => change({ clientId }))
  const connected = status?.connected ?? false

  const connect = async () => {
    flushSettings()
    setConnecting(true)
    const ok = await report(call('integrations.connect', { tracker: id, clientSecret: secret.trim() || null }))
    setConnecting(false)
    if (ok) setSecret('')
  }
  const importList = async () => {
    setWorking('import')
    setResult(null)
    const outcome = await attempt(call('integrations.importList', { tracker: id }))
    setWorking(null)
    if (outcome) setResult(outcome)
  }
  const sync = async () => {
    setWorking('sync')
    const outcome = await attempt(call('integrations.syncAll', { tracker: id }))
    setWorking(null)
    if (!outcome) return
    if (outcome.failed) toast.error(new Error(`${plural(outcome.failed, 'series', 'series')} could not be synced. Try again later.`))
    else if (outcome.synced) toast.success(`${plural(outcome.synced, 'series', 'series')} updated on ${name}`)
    else toast.info(`${name} is already up to date`)
  }
  const disconnect = async () => {
    const answer = await confirm({ title: `Disconnect from ${name}?`, body: `Your list on ${name} and your library here both stay as they are. They just stop following each other.`, confirmLabel: 'Disconnect' })
    if (answer) await attempt(call('integrations.disconnect', { tracker: id }))
  }

  return (
    <Card
      title={name}
      description="Import your list, and keep progress, ratings and categories in step."
      color={color}
      letters={letters}
      status={
        connected ? (
          <StatusDot tone={status?.lastError ? 'warning' : 'success'}>
            {status?.lastError ?? `Connected as ${status?.username}`}
            {!status?.lastError && status?.lastSyncAt && <span className="text-faint">synced {formatRelative(status.lastSyncAt)}</span>}
          </StatusDot>
        ) : (
          <StatusDot tone="muted">Not connected</StatusDot>
        )
      }
      action={
        connected && (
          <Button size="sm" variant="ghost" icon={Unplug} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        )
      }
    >
      {connected ? (
        <>
          <Option label="Send reading progress" hint="Only ever moves forward, so older entries are never overwritten" checked={options.syncProgress} onChange={(syncProgress) => change({ syncProgress })} />
          <Option label="Send ratings" checked={options.syncRatings} onChange={(syncRatings) => change({ syncRatings })} />
          <Option label="Send categories" hint="Reading, Completed, On Hold and so on" checked={options.syncStatus} onChange={(syncStatus) => change({ syncStatus })} />
          <div className="flex items-center gap-2 border-t border-line px-5 py-4">
            <Button size="sm" icon={Download} busy={working === 'import'} disabled={working !== null} onClick={() => void importList()}>
              Import my list
            </Button>
            <Button size="sm" icon={RefreshCw} busy={working === 'sync'} disabled={working !== null} onClick={() => void sync()}>
              Sync everything now
            </Button>
            {working && progress && (
              <div className="ml-3 min-w-0 flex-1">
                <p className="truncate text-xs text-muted">
                  {progress.done} of {progress.total} · {progress.label}
                </p>
                <ProgressBar value={progress.done / Math.max(1, progress.total)} label="Progress" className="mt-1.5" />
              </div>
            )}
          </div>
          {result && <ImportResult report={result} />}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 border-t border-line px-5 py-4">
            <Field label="Client ID" className="min-w-56 flex-1" error={field.valid ? null : wrong}>
              {(input) => <TextInput id={input} placeholder={example} value={field.text} onChange={(event) => field.change(event.target.value)} />}
            </Field>
            {id === 'myanimelist' && (
              <Field label="Client secret, if it has one" className="min-w-48 flex-1">
                {(input) => <TextInput id={input} type="password" value={secret} onChange={(event) => setSecret(event.target.value)} />}
              </Field>
            )}
            {connecting ? (
              <Button onClick={() => void call('integrations.cancel')}>Cancel</Button>
            ) : (
              <Button variant="primary" disabled={!options.clientId || !field.valid} onClick={() => void connect()}>
                Connect
              </Button>
            )}
          </div>
          {connecting && <p className="px-5 pb-4 text-[0.8125rem] text-accent-text">Your browser has opened. Approve Kuro there and come back.</p>}
          <Guide open={!options.clientId}>{id === 'anilist' ? <AniListSteps redirect={status?.redirectUrl ?? ''} /> : <MalSteps redirect={status?.redirectUrl ?? ''} />}</Guide>
        </>
      )}
    </Card>
  )
}

const AniListSteps = ({ redirect }: { redirect: string }) => (
  <>
    <li>
      Open <Link url="https://anilist.co/settings/developer">AniList’s developer settings</Link> and choose Create New Client.
    </li>
    <li>
      Name it Kuro and enter this as the redirect URL: <Code copyable>{redirect}</Code>
    </li>
    <li>Save, then paste the client ID above and choose Connect. The secret isn’t needed.</li>
  </>
)

const MalSteps = ({ redirect }: { redirect: string }) => (
  <>
    <li>
      Open <Link url="https://myanimelist.net/apiconfig">MyAnimeList’s API page</Link> and choose Create ID.
    </li>
    <li>
      Set the app type to <Code>other</Code> and enter this as the app redirect URL: <Code copyable>{redirect}</Code>
    </li>
    <li>Fill in the remaining fields as you like, save, and paste the client ID above. A secret only exists for apps of the type “web”.</li>
  </>
)

function ImportResult({ report: { total, imported, updated, unmatched, failed } }: { report: TrackerImportReport }) {
  const missing = [...unmatched, ...failed]
  return (
    <div className="border-t border-line px-5 py-4 text-[0.8125rem] leading-relaxed text-muted">
      <p className="text-sm text-ink">
        {plural(imported, 'series', 'series')} added and {plural(updated, 'series', 'series')} updated, out of {total}.
      </p>
      {missing.length > 0 && (
        <details className="mt-2">
          <summary className="font-medium text-accent-text">{plural(missing.length, 'title')} could not be matched</summary>
          <p className="mt-1 text-xs text-faint">They may be missing from your preferred source, or left out by the content filter. You can import them by address instead.</p>
          <ul className="selectable mt-2 max-h-48 list-disc overflow-y-auto pl-5">
            {missing.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
