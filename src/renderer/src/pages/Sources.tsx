import {
  Activity,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  BookOpen,
  Ellipsis,
  ExternalLink,
  FileDown,
  FolderPlus,
  FolderSearch,
  FolderSync,
  Globe,
  Languages,
  Library,
  Link2,
  PencilLine,
  Plug,
  Plus,
  Rss,
  Star,
  Trash2
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { formatRelative, languageName, plural } from '@shared/format'
import { publisherOf } from '@shared/publishers'
import type { Capability, SourceInfo } from '@shared/types'
import { WEBSITES } from '@shared/websites'
import { Cover } from '@/components/Cover'
import { comicsOf, isSmall } from '@/components/FreeComics'
import { Page } from '@/components/Page'
import { SectionTitle } from '@/components/Row'
import { openSource, openWebsite, visitWebsite, watchFolder } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { confirm, openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { queryClient, useFolders, useSources, useWebmarks } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { attempt, report, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Checkbox, Switch } from '@/ui/Controls'
import { Badge, ErrorState, Skeleton, StatusDot } from '@/ui/Feedback'
import { TextInput } from '@/ui/Field'
import { openMenu, type MenuItem } from '@/ui/Menu'
import { Popover } from '@/ui/Popover'
import { LinkSwitch } from './sources/LinkSwitch'
import { Publishers } from './sources/Publishers'
import { Suggestions } from './sources/Suggestions'

const CAPABILITIES: Record<Capability, string> = {
  search: 'Search',
  metadata: 'Details',
  covers: 'Covers',
  chapters: 'Chapters',
  pages: 'Reading',
  languages: 'Languages',
  latest: 'Latest updates',
  popular: 'Popular titles',
  tags: 'Genres',
  pagination: 'Long lists',
  url: 'Links',
  browse: 'Browsing',
  downloads: 'Downloads',
  official: 'Publishers’ chapters'
}

const save = (sources: SourceInfo[] | undefined) => sources && queryClient.setQueryData(['sources'], sources)

export default function Sources() {
  const { data: sources, error, refetch } = useSources()
  if (error && !sources) return <ErrorState error={error} onRetry={() => void refetch()} className="pt-48" />
  const sorted = sources?.toSorted((a, b) => a.position - b.position) ?? []
  const online = sorted.filter((source) => source.builtIn && source.type !== 'local')
  const own = sorted.filter((source) => source.type === 'web')
  const catalogues = sorted.filter((source) => source.type === 'opds')

  return (
    <Page
      title="Sources"
      ja="ソース"
      description="Where your manga comes from. Add websites, comic servers and folders of your own, and Kuro keeps to their rules and limits."
      actions={
        <Button variant="primary" icon={Plus} onClick={() => openDialog({ kind: 'source' })}>
          Add a source
        </Button>
      }
    >
      <div className="flex flex-col gap-12">
        <Publishers />

        <section>
          <SectionTitle title="Your websites" ja="マイソース" subtitle={own.length ? 'If one changes and stops working, choose “Check or rename” in its menu' : undefined} />
          {own.length ? (
            <div className="grid gap-4 xl:grid-cols-2">
              {own.map((source) => (
                <SourceCard key={source.id} source={source} siblings={own} />
              ))}
            </div>
          ) : (
            <Empty icon={<Globe size={18} />}>Missing a comic you like? Press “Add a source” and paste the address of its website to read it here.</Empty>
          )}
        </section>

        {sources && <Suggestions own={own} />}

        <section>
          <SectionTitle title="Online" ja="オンライン" subtitle="The preferred source fills Home and Discover" />
          <div className="grid gap-4 xl:grid-cols-2">
            {sources ? online.map((source) => <SourceCard key={source.id} source={source} siblings={online} />) : <Skeleton className="h-60 rounded-card" />}
          </div>
        </section>

        <Websites />

        <section>
          <SectionTitle title="Your catalogues" ja="カタログ" subtitle="Komga, Kavita, Calibre and other servers that speak OPDS">
            <Button size="sm" icon={Plus} onClick={() => openDialog({ kind: 'opds', sourceId: null })}>
              Add a catalogue
            </Button>
          </SectionTitle>
          {catalogues.length ? (
            <div className="grid gap-4 xl:grid-cols-2">
              {catalogues.map((source) => (
                <SourceCard key={source.id} source={source} siblings={catalogues} />
              ))}
            </div>
          ) : (
            <Empty icon={<Rss size={18} />}>If you keep comics on a home server, connect it here to browse and read them in Kuro.</Empty>
          )}
        </section>

        <Folders />
        <WebBookmarks />
      </div>
    </Page>
  )
}

const Empty = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <div className="flex items-center gap-4 rounded-card border border-dashed border-line-strong px-5 py-5 text-sm text-muted">
    <span className="text-faint">{icon}</span>
    {children}
  </div>
)

// ─── Online sources and catalogues ──────────────────────────────────────────

function SourceCard({ source, siblings }: { source: SourceInfo; siblings: SourceInfo[] }) {
  const { id, type, name, description, attribution, enabled, preferred, capabilities, status } = source
  const [testing, setTesting] = useState(false)
  const index = siblings.findIndex((entry) => entry.id === id)

  const update = async (patch: { enabled?: boolean; preferred?: boolean; languages?: string[] }) => save(await attempt(call('sources.update', { id, ...patch })))
  const move = async (step: 1 | -1) => {
    const ids = siblings.map((entry) => entry.id)
    ids.splice(index + step, 0, ...ids.splice(index, 1))
    save(await attempt(call('sources.reorder', { ids })))
  }
  const test = async () => {
    setTesting(true)
    const result = await attempt(call('sources.test', { id }))
    setTesting(false)
    if (!result) return
    queryClient.setQueryData<SourceInfo[]>(['sources'], (list) => list?.map((entry) => (entry.id === id ? { ...entry, status: result } : entry)))
  }
  const remove = async () => {
    const answer = await confirm({
      title: `Remove “${name}”?`,
      body: `${type === 'opds' ? 'Its address and sign-in details are forgotten. ' : ''}Series you added from it stay in your library, along with downloaded chapters. The rest can be read again once the source is back.`,
      confirmLabel: 'Remove',
      danger: true
    })
    if (answer) save(await attempt(call('sources.remove', { id })))
  }

  const menu = (): MenuItem[] => [
    ...(source.homepage ? [{ label: type === 'opds' ? 'Open in browser' : 'Open website', icon: ExternalLink, onSelect: () => void openWebsite(source.homepage) }] : []),
    { label: 'Move up', icon: ArrowUp, disabled: index <= 0, onSelect: () => void move(-1) },
    { label: 'Move down', icon: ArrowDown, disabled: index >= siblings.length - 1, onSelect: () => void move(1) },
    ...(type === 'opds'
      ? [
          { type: 'separator' } as const,
          { label: 'Edit…', icon: PencilLine, onSelect: () => openDialog({ kind: 'opds', sourceId: id }) },
          { label: 'Remove…', icon: Trash2, danger: true, onSelect: () => void remove() }
        ]
      : []),
    ...(type === 'web'
      ? [
          { type: 'separator' } as const,
          { label: 'Check or rename…', icon: PencilLine, onSelect: () => openDialog({ kind: 'source', reviewId: id }) },
          { label: 'Save as a file…', icon: FileDown, onSelect: () => void report(call('sources.export', { id })) },
          { label: 'Remove…', icon: Trash2, danger: true, onSelect: () => void remove() }
        ]
      : [])
  ]

  return (
    <article className="flex flex-col rounded-card border border-line bg-surface p-5">
      <header className="flex items-start gap-4">
        <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl', enabled ? 'bg-accent/14 text-accent-text' : 'bg-ink/6 text-faint')}>
          {type === 'opds' ? <Rss size={20} /> : <Globe size={20} />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 font-semibold">
            <span className="truncate">{name}</span>
            {preferred && <Badge tone="accent">Preferred</Badge>}
          </h3>
          <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted">{description}</p>
        </div>
        <Switch label={`Use ${name}`} checked={enabled} onChange={(next) => void update({ enabled: next })} />
      </header>

      <div className={cn('mt-4 flex flex-1 flex-col transition-opacity', !enabled && 'opacity-45')}>
        {isSmall(source) || source.onlySeries ? (
          <Comics source={source} />
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {capabilities.map((capability) => (
              <li key={capability}>
                <Badge>{CAPABILITIES[capability]}</Badge>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 mb-5 min-h-5">
          {status ? (
            <StatusDot tone={status.ok ? 'success' : 'danger'}>
              {status.ok ? `Connected${status.latencyMs !== null ? ` in ${status.latencyMs} ms` : ''}` : status.message}
              <span className="text-faint">{formatRelative(status.checkedAt)}</span>
            </StatusDot>
          ) : (
            <StatusDot tone="muted">{enabled ? 'Not checked since Kuro started' : 'Switched off'}</StatusDot>
          )}
          {attribution && <p className="mt-2 text-xs leading-relaxed text-faint">{attribution}</p>}
        </div>
        <footer className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {type === 'opds' && (
            <Button size="sm" variant="primary" icon={Library} disabled={!enabled} onClick={() => navigation.go({ page: 'opds', sourceId: id, url: null, search: null })}>
              Browse
            </Button>
          )}
          {type === 'web' && (
            <Button size="sm" variant="primary" icon={source.onlySeries ? BookOpen : Library} disabled={!enabled} onClick={() => openSource(source)}>
              {source.onlySeries ? 'Open comic' : 'Browse'}
            </Button>
          )}
          <Button size="sm" icon={Activity} busy={testing} disabled={!enabled} onClick={() => void test()}>
            Test connection
          </Button>
          {source.availableLanguages.length > 1 && <LanguagePicker source={source} onChange={(languages) => void update({ languages })} />}
          {!preferred && enabled && capabilities.includes('popular') && (
            <Button size="sm" variant="ghost" icon={Star} onClick={() => void update({ preferred: true })}>
              Prefer this
            </Button>
          )}
          <IconButton icon={Ellipsis} label="More options" size="sm" className="ml-auto" onClick={(event) => openMenu(event, menu)} />
        </footer>
      </div>
    </article>
  )
}

/** Everything a small source has, ready to open. */
function Comics({ source }: { source: SourceInfo }) {
  const { data } = useQuery({ ...comicsOf(source.id), enabled: source.enabled })
  const hidden = data ? data.total - data.items.length : 0
  return (
    <>
      <ul className="flex flex-wrap gap-4">
        {data?.items.map((manga) => (
          <li key={manga.id} className="w-28">
            <button type="button" disabled={!source.enabled} title={manga.title} onClick={() => navigation.openManga(manga.id)} className="group block w-full text-left">
              <Cover
                src={manga.cover}
                title={manga.title}
                size="small"
                className="aspect-2/3 rounded-lg shadow-cover ring-1 ring-ink/6 transition-transform duration-200 ease-swift group-hover:-translate-y-0.5"
              />
              <span className="mt-2 line-clamp-2 block text-xs leading-snug wrap-break-word text-muted transition-colors group-hover:text-ink">{manga.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button type="button" onClick={() => navigation.go({ page: 'settings', section: 'sources' })} className="mt-3 self-start text-left text-xs text-faint transition-colors hover:text-ink">
          Your content filter hides {plural(hidden, 'more title')} here.
        </button>
      )}
    </>
  )
}

function LanguagePicker({ source, onChange }: { source: SourceInfo; onChange: (languages: string[]) => void }) {
  const { preferredLanguages } = useSection('general')
  const { languages, availableLanguages, enabled } = source
  const inherited = languages.length === 0
  const shown = inherited ? preferredLanguages : languages
  const rank = (code: string) => (shown.includes(code) ? 0 : 1)
  const sorted = availableLanguages.toSorted((a, b) => rank(a) - rank(b) || languageName(a).localeCompare(languageName(b)))
  return (
    <Popover
      title="Languages"
      align="start"
      className="w-68 p-2"
      trigger={
        <Button size="sm" icon={Languages} disabled={!enabled}>
          {shown.length === 1 ? languageName(shown[0]!) : plural(shown.length, 'language')}
        </Button>
      }
    >
      <Checkbox label="Same as in Settings" checked={inherited} onChange={(checked) => onChange(checked ? [] : preferredLanguages)} className="rounded-lg px-2 py-1.5 hover:bg-ink/6">
        <span>
          Same as in Settings
          <span className="block text-xs text-faint">{preferredLanguages.map(languageName).join(', ')}</span>
        </span>
      </Checkbox>
      <div className="mx-2 my-1.5 h-px bg-line" />
      <div className="flex max-h-72 min-h-0 flex-col overflow-y-auto">
        {sorted.map((code) => (
          <Checkbox
            key={code}
            label={languageName(code)}
            checked={!inherited && languages.includes(code)}
            onChange={(checked) => {
              const next = checked ? [...languages, code] : languages.filter((entry) => entry !== code)
              onChange(next)
            }}
            className="rounded-lg px-2 py-1.5 hover:bg-ink/6"
          >
            {languageName(code)}
          </Checkbox>
        ))}
      </div>
    </Popover>
  )
}

// ─── Folders ────────────────────────────────────────────────────────────────

function Folders() {
  const { data: folders = [] } = useFolders()
  const [scanning, setScanning] = useState(false)

  const rescan = async () => {
    setScanning(true)
    const result = await attempt(call('local.rescan'))
    setScanning(false)
    if (!result) return
    const parts = [result.added && `${plural(result.added, 'chapter')} added`, result.missing && `${plural(result.missing, 'file')} missing`].filter(Boolean)
    if (parts.length) toast.success(parts.join(', '))
    else toast.info('Nothing new in your folders')
  }

  return (
    <section>
      <SectionTitle title="Your files" ja="ローカル" subtitle="CBZ, CBR, ZIP, RAR, PDF and folders of pictures">
        {folders.length > 0 && (
          <Button size="sm" variant="ghost" icon={FolderSync} busy={scanning} onClick={() => void rescan()}>
            Scan now
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={FolderSearch} onClick={() => openDialog({ kind: 'import', tab: 'files' })}>
          Import once
        </Button>
        <Button size="sm" icon={FolderPlus} busy={scanning} onClick={() => void watchFolder(setScanning)}>
          Watch a folder
        </Button>
      </SectionTitle>
      {folders.length ? (
        <ul className="overflow-hidden rounded-card border border-line bg-surface">
          {folders.map((folder) => (
            <li key={folder.id} className="flex items-center gap-4 border-b border-line px-5 py-3.5 last:border-0">
              <FolderSync size={19} className={cn('shrink-0', folder.enabled && folder.exists ? 'text-accent-text' : 'text-faint')} />
              <div className="min-w-0 flex-1">
                <p className="selectable truncate text-sm">{folder.path}</p>
                <p className={cn('mt-0.5 text-xs', folder.exists ? 'text-faint' : 'text-warning')}>
                  {!folder.exists ? 'This folder can’t be found. Is the drive connected?' : folder.lastScanAt ? `Checked ${formatRelative(folder.lastScanAt)}` : 'Not checked yet'}
                </p>
              </div>
              <Switch
                label={`Watch ${folder.path}`}
                checked={folder.enabled}
                onChange={(enabled) => void attempt(call('local.toggleFolder', { id: folder.id, enabled })).then((list) => list && queryClient.setQueryData(['folders'], list))}
              />
              <IconButton
                icon={Trash2}
                label="Stop watching"
                size="sm"
                onClick={async () => {
                  const answer = await confirm({
                    title: 'Stop watching this folder?',
                    body: 'Series already added from it stay in your library, and no files are deleted.',
                    confirmLabel: 'Stop watching'
                  })
                  if (!answer) return
                  const list = await attempt(call('local.removeFolder', { id: folder.id }))
                  if (list) queryClient.setQueryData(['folders'], list)
                }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={<Plug size={18} />}>Watch a folder and Kuro adds whatever you put in it. Your files stay where they are.</Empty>
      )}
    </section>
  )
}

// ─── Bookmarked websites ────────────────────────────────────────────────────

/** Sites Kuro can't read from are still worth remembering. They open in the normal browser. */
function Websites() {
  return (
    <section>
      <SectionTitle title="In your browser" ja="ウェブ" subtitle="Choose the links shown in Search and on manga pages. Reading, content filters and access rules are handled by each site." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {WEBSITES.filter(({ url }) => !publisherOf(url)).map(({ id, name, url, description }) => (
          <article key={id} className="flex min-w-0 flex-col gap-3 rounded-card border border-line bg-surface p-5">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{name}</h3>
              <LinkSwitch id={id} name={name} />
            </header>
            <p className="flex-1 text-[0.8125rem] leading-relaxed text-muted">{description}</p>
            <Button className="self-start" size="sm" icon={ExternalLink} onClick={() => void openWebsite(url)}>
              Open website
            </Button>
          </article>
        ))}
      </div>
    </section>
  )
}

function WebBookmarks() {
  const { data: marks = [] } = useWebmarks()
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)

  const add = async () => {
    const address = url.trim()
    const list = await attempt(call('webmarks.save', { url: /^https?:\/\//i.test(address) ? address : `https://${address}`, title: title.trim(), note: note.trim() }))
    if (!list) return
    queryClient.setQueryData(['webmarks'], list)
    setUrl('')
    setTitle('')
    setNote('')
    setEditing(false)
    setAdding(false)
  }

  return (
    <section>
      <SectionTitle title="Bookmarked websites" ja="ブックマーク" subtitle="Save a link to a series or chapter and note where you left off.">
        <Button size="sm" icon={adding ? undefined : BookmarkPlus} onClick={() => {
          setEditing(false)
          setUrl('')
          setTitle('')
          setNote('')
          setAdding(!adding)
        }}>
          {adding ? 'Cancel' : 'Save a link'}
        </Button>
      </SectionTitle>
      {adding && (
        <form
          className="mb-4 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (url.trim()) void add()
          }}
        >
          <TextInput autoFocus={!editing} readOnly={editing} aria-label="Address" placeholder="https://…" value={url} onChange={(event) => setUrl(event.target.value)} className="max-w-96" />
          <TextInput maxLength={300} aria-label="Name" placeholder="Name (optional)" value={title} onChange={(event) => setTitle(event.target.value)} className="max-w-60" />
          <TextInput autoFocus={editing} maxLength={2000} aria-label="Reading note" placeholder="Chapter or note" value={note} onChange={(event) => setNote(event.target.value)} className="max-w-72" />
          <Button variant="primary" disabled={!url.trim()} onClick={() => void add()}>
            Save
          </Button>
          <button type="submit" hidden />
        </form>
      )}
      {marks.length ? (
        <ul className="grid gap-2 lg:grid-cols-2">
          {marks.map((mark) => (
            <li key={mark.id} className="group relative flex items-center gap-4 rounded-xl border border-line bg-surface px-4 py-3 transition-colors hover:border-line-strong hover:bg-card">
              <button type="button" aria-label={`Open ${mark.title}`} onClick={() => visitWebsite(mark.url)} className="absolute inset-0 rounded-xl -outline-offset-2" />
              <Link2 size={17} className="pointer-events-none shrink-0 text-accent-text" />
              <div className="pointer-events-none min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{mark.title}</p>
                {mark.note && <p className="text-xs break-words text-muted">{mark.note}</p>}
                <p className="truncate text-xs text-faint">{mark.url}</p>
              </div>
              <IconButton icon={PencilLine} label={`Edit ${mark.title}`} size="sm" className="relative" onClick={() => {
                setUrl(mark.url)
                setTitle(mark.title)
                setNote(mark.note)
                setEditing(true)
                setAdding(true)
              }} />
              <IconButton
                icon={Trash2}
                label="Remove"
                size="sm"
                onClick={() => void attempt(call('webmarks.remove', { id: mark.id })).then((list) => list && queryClient.setQueryData(['webmarks'], list))}
                className="relative opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              />
            </li>
          ))}
        </ul>
      ) : (
        !adding && <Empty icon={<Link2 size={18} />}>When you import a link Kuro can’t read, you can keep it here instead.</Empty>
      )}
    </section>
  )
}
