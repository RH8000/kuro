import {
  ArrowDownUp,
  Bell,
  Blocks,
  BookOpen,
  DatabaseBackup,
  Download,
  HardDrive,
  Info,
  Keyboard,
  LibraryBig,
  Palette,
  Plug,
  SearchX,
  Shield,
  SlidersHorizontal,
  UserRound,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import { motion } from 'motion/react'
import { lazy, Suspense, useEffect, useRef, type ComponentType } from 'react'
import { Page } from '@/components/Page'
import { cn } from '@/lib/cn'
import { navigation, usePageState } from '@/lib/navigation'
import { useCompact } from '@/lib/platform'
import { usePreferences } from '@/lib/settings'
import { useScroller } from '@/shell/scroller'
import { Button } from '@/ui/Button'
import { Ja } from '@/ui/Dialog'
import { Loading } from '@/ui/Drops'
import { EmptyState } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'
import { About } from './About'
import { Advanced } from './Advanced'
import { Appearance } from './Appearance'
import { Backup } from './Backup'
import { Downloads } from './Downloads'
import { Exchange } from './Exchange'
import { General } from './General'
import { Integrations } from './Integrations'
import { Library } from './Library'
import { Notifications } from './Notifications'
import { SearchContext } from './parts'
import { Privacy } from './Privacy'
import { ReaderSettings } from './Reader'
import { Shortcuts } from './Shortcuts'
import { Sources } from './Sources'
import { Storage } from './Storage'

interface Section {
  id: string
  title: string
  ja: string
  icon: LucideIcon
  content: ComponentType
}

/** What is about somebody's own computer isn't on the website, which has accounts instead. */
const SECTIONS: Section[] = [
  ...(__WEB__ ? [{ id: 'account', title: 'Account', ja: 'アカウント', icon: UserRound, content: lazy(() => import('@web/account/Account')) }] : []),
  { id: 'general', title: 'General', ja: '一般', icon: SlidersHorizontal, content: General },
  { id: 'appearance', title: 'Appearance', ja: '外観', icon: Palette, content: Appearance },
  { id: 'reader', title: 'Reader', ja: 'リーダー', icon: BookOpen, content: ReaderSettings },
  { id: 'library', title: 'Library', ja: '本棚', icon: LibraryBig, content: Library },
  { id: 'sources', title: 'Sources', ja: 'ソース', icon: Plug, content: Sources },
  ...(__WEB__ ? [] : [{ id: 'downloads', title: 'Downloads', ja: 'ダウンロード', icon: Download, content: Downloads }]),
  { id: 'notifications', title: 'Notifications', ja: '通知', icon: Bell, content: Notifications },
  { id: 'shortcuts', title: 'Keyboard Shortcuts', ja: 'キー操作', icon: Keyboard, content: Shortcuts },
  ...(__WEB__ ? [] : [{ id: 'integrations', title: 'Integrations', ja: '連携', icon: Blocks, content: Integrations }]),
  { id: 'privacy', title: 'Privacy', ja: 'プライバシー', icon: Shield, content: Privacy },
  ...(__WEB__
    ? [{ id: 'files', title: 'Import and Export', ja: '入出力', icon: ArrowDownUp, content: Exchange }]
    : [
        { id: 'storage', title: 'Storage', ja: '保存容量', icon: HardDrive, content: Storage },
        { id: 'backup', title: 'Backup and Restore', ja: 'バックアップ', icon: DatabaseBackup, content: Backup }
      ]),
  { id: 'advanced', title: 'Advanced', ja: '詳細', icon: Wrench, content: Advanced },
  { id: 'about', title: 'About', ja: '情報', icon: Info, content: About }
]

export default function Settings({ section }: { section: string }) {
  const [search, setSearch] = usePageState('search', '')
  const scroller = useScroller()
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const open = SECTIONS.find((entry) => entry.id === section) ?? SECTIONS.find((entry) => entry.id === 'general')!
  const compact = useCompact()
  // Phones have no keys to press.
  const sections = compact ? SECTIONS.filter((entry) => entry.id !== 'shortcuts' || entry === open) : SECTIONS
  const list = useRef<HTMLElement>(null)

  // Where there is little room, the sections are next to each other, and not all of them are in sight.
  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [open])

  // A theme that was only being tried out goes away with the page.
  useEffect(() => () => usePreferences.setState({ previewTheme: null }), [])

  const choose = (id: string) => {
    setSearch('')
    navigation.replace({ page: 'settings', section: id })
    scroller?.scrollTo(0, 0)
  }

  return (
    <Page title="Settings" ja="設定" className="max-w-300">
      <div className="grid grid-cols-1 gap-5 @min-[48rem]/shell:grid-cols-[12.5rem_minmax(0,1fr)] @min-[48rem]/shell:gap-8 @min-[70rem]/shell:gap-12">
        <aside className="min-w-0 self-start @min-[48rem]/shell:sticky @min-[48rem]/shell:top-[calc(var(--k-topbar)+1.25rem)]">
          <SearchInput value={search} onChange={setSearch} placeholder="Find a setting" aria-label="Find a setting" className="mb-3" />
          <nav ref={list} aria-label="Settings sections" className="-mx-1 overflow-x-auto max-sm:-mx-(--k-gutter) max-sm:px-gutter max-sm:no-scrollbar px-1 pb-1 @min-[48rem]/shell:max-h-[calc(100vh-var(--k-topbar)-6rem)] @min-[48rem]/shell:overflow-y-auto">
            <ul className="flex gap-0.5 @min-[48rem]/shell:flex-col">
              {sections.map(({ id, title, icon: Icon }) => {
                const active = words.length === 0 && id === open.id
                return (
                  <li key={id} className="shrink-0">
                    <button
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => choose(id)}
                      className={cn(
                        'relative flex h-8.5 w-full items-center gap-3 rounded-[10px] px-3 text-left text-[0.8125rem] transition-colors',
                        active ? 'font-medium text-ink' : 'text-muted hover:bg-ink/5 hover:text-ink'
                      )}
                    >
                      {active && (
                        <motion.span layoutId="settings-active" transition={{ type: 'spring', stiffness: 520, damping: 42 }} className="absolute inset-0 rounded-[10px] bg-ink/8" />
                      )}
                      <Icon size={16} className={cn('relative shrink-0', active && 'text-accent-text')} />
                      <span className="relative truncate">{title}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
        </aside>

        {words.length === 0 ? (
          <SectionView key={open.id} section={open} words={words} />
        ) : (
          <div className="group/results flex flex-col gap-12">
            {sections.map((entry) => (
              <SectionView key={entry.id} section={entry} words={words} />
            ))}
            <EmptyState icon={SearchX} title={`Nothing found for “${search.trim()}”`} className="group-has-[[data-setting]]/results:hidden" actions={<Button onClick={() => setSearch('')}>Clear search</Button>}>
              Try a shorter or different word.
            </EmptyState>
          </div>
        )}
      </div>
    </Page>
  )
}

function SectionView({ section, words }: { section: Section; words: string[] }) {
  const { title, ja, content: Content } = section
  return (
    <SearchContext value={{ words, heading: title }}>
      <article className={cn('min-w-0', words.length > 0 && '[&:not(:has([data-setting]))]:hidden')}>
        <h2 className="mb-6 flex items-baseline gap-3 text-xl font-semibold tracking-tight">
          {title} <Ja>{ja}</Ja>
        </h2>
        <div className="flex flex-col gap-9">
          <Suspense fallback={<Loading className="py-16" />}>
            <Content />
          </Suspense>
        </div>
      </article>
    </SearchContext>
  )
}
