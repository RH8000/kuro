import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { rememberScroll, scrollOf, useEntryKey, useRoute, type Route } from '@/lib/navigation'
import { useSection } from '@/lib/settings'
import { Loading } from '@/ui/Drops'
import { Home } from '@/pages/Home'
import { ErrorBoundary } from './ErrorBoundary'
import { ScrollerContext } from './scroller'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'

// Screens that are not needed for the first paint load when they are opened.
const Discover = lazy(() => import('@/pages/Discover'))
const Search = lazy(() => import('@/pages/Search'))
const Library = lazy(() => import('@/pages/Library'))
const History = lazy(() => import('@/pages/History'))
const Downloads = lazy(() => import('@/pages/Downloads'))
const Statistics = lazy(() => import('@/pages/Statistics'))
const Sources = lazy(() => import('@/pages/Sources'))
const Opds = lazy(() => import('@/pages/Opds'))
const SourcePage = lazy(() => import('@/pages/SourcePage'))
const Collections = lazy(() => import('@/pages/Collections'))
const CollectionPage = lazy(() => import('@/pages/CollectionPage'))
const Settings = lazy(() => import('@/pages/settings/Settings'))
const Profile = lazy(() => import('@/pages/Profile'))
const Manga = lazy(() => import('@/pages/manga/Manga'))

function screen(route: Route): ReactNode {
  switch (route.page) {
    case 'home':
      return <Home />
    case 'discover':
      return <Discover tag={route.tag} publisher={route.publisher} />
    case 'search':
      return <Search text={route.text} />
    case 'library':
      return <Library tag={route.tag} />
    case 'favourites':
      return <Library favourites />
    case 'history':
      return <History />
    case 'downloads':
      return <Downloads />
    case 'statistics':
      return <Statistics />
    case 'sources':
      return <Sources />
    case 'opds':
      return <Opds sourceId={route.sourceId} url={route.url} search={route.search} />
    case 'source':
      return <SourcePage key={route.sourceId} sourceId={route.sourceId} text={route.text} />
    case 'collections':
      return <Collections />
    case 'collection':
      return <CollectionPage id={route.id} />
    case 'settings':
      return <Settings section={route.section} />
    case 'profile':
      return <Profile />
    case 'manga':
      return <Manga id={route.id} />
    // These two take over the whole window.
    case 'reader':
    case 'site':
      return null
  }
}

/** Everything except the reader: sidebar, top bar and the screen that is open. */
export function Shell() {
  const route = useRoute()
  const entryKey = useEntryKey()
  const [scrolled, setScrolled] = useState(false)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)

  return (
    <div className="flex h-full">
      <Artwork />
      <Sidebar />
      <div className="@container/shell relative min-w-0 flex-1">
        <TopBar scrolled={scrolled} />
        <ScrollerContext value={scroller}>
          <Scroller key={entryKey} entryKey={entryKey} onReady={setScroller} onScrolled={setScrolled}>
            <ErrorBoundary>
              <Suspense fallback={<Loading className="pt-60" />}>{screen(route)}</Suspense>
            </ErrorBoundary>
          </Scroller>
        </ScrollerContext>
      </div>
    </div>
  )
}

interface ScrollerProps {
  entryKey: number
  onReady: (element: HTMLElement | null) => void
  onScrolled: (scrolled: boolean) => void
  children: ReactNode
}

/** Holds one screen, and puts it back where it was when returning to it. */
function Scroller({ entryKey, onReady, onScrolled, children }: ScrollerProps) {
  const outer = useRef<HTMLElement>(null)
  const inner = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = outer.current!
    onReady(element)
    const target = scrollOf(entryKey)
    element.scrollTop = target
    onScrolled(target > 8)
    if (target === 0) return
    // Lists may still be loading, so the page can be too short at first. Keep trying briefly,
    // unless the person starts scrolling themselves.
    const retry = new ResizeObserver(() => {
      if (element.scrollTop < target) element.scrollTop = target
      else stop()
    })
    const stop = () => retry.disconnect()
    retry.observe(inner.current!)
    element.addEventListener('wheel', stop, { once: true, passive: true })
    const timer = setTimeout(stop, 2000)
    return () => {
      stop()
      clearTimeout(timer)
      element.removeEventListener('wheel', stop)
    }
  }, [entryKey, onReady, onScrolled])

  return (
    <main
      ref={outer}
      tabIndex={-1}
      onScroll={(event) => {
        rememberScroll(entryKey, event.currentTarget.scrollTop)
        onScrolled(event.currentTarget.scrollTop > 8)
      }}
      className="absolute inset-0 overflow-x-hidden overflow-y-auto outline-none [scrollbar-gutter:stable] [&::-webkit-scrollbar-track]:mt-(--k-topbar)"
    >
      <div ref={inner} className="min-h-full animate-page-in">
        {children}
      </div>
    </main>
  )
}

/** The person's own background picture, behind everything. */
function Artwork() {
  const { artwork } = useSection('appearance')
  if (!artwork.asset) return null
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
      <img
        src={artwork.asset}
        alt=""
        className="size-full scale-105 object-cover"
        style={{ opacity: artwork.opacity / 100, filter: artwork.blur ? `blur(${artwork.blur}px)` : undefined }}
      />
    </div>
  )
}
