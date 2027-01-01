import { AnimatePresence, MotionConfig } from 'motion/react'
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { DialogHost } from '@/dialogs/DialogHost'
import { startReading, toggleFavourite } from '@/lib/actions'
import { listen } from '@/lib/api'
import { openDialog } from '@/lib/dialogs'
import { navigation, saveSession, useEntryKey, useRoute } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { queryClient } from '@/lib/query'
import { flushSettings, motionIsReduced, useProfile, useSection, useTheme } from '@/lib/settings'
import { useShortcuts } from '@/lib/shortcuts'
import { setTitleBarSymbols, toggleFullscreen } from '@/lib/window'
import { DropZone } from '@/shell/DropZone'
import { Shell } from '@/shell/Shell'
import { Toasts } from '@/shell/Toasts'
import { MenuHost } from '@/ui/Menu'
import { TooltipProvider } from '@/ui/Tooltip'
import type { MangaDetails } from '@shared/types'
import { call } from '@/lib/api'
import { attempt, toast } from '@/lib/toast'

const Reader = lazy(() => import('@/reader/Reader'))
// On the website, publishers' pages open in a tab of their own, and nobody has to make a profile first.
const SitePage: ComponentType<{ url: string }> = __WEB__ ? () => null : lazy(() => import('@/site/SitePage'))
const NewProfile: ComponentType = __WEB__ ? () => null : lazy(() => import('@/pages/profile/NewProfile'))

export function App() {
  const route = useRoute()
  const entryKey = useEntryKey()
  const { animationSpeed, reducedMotion } = useSection('appearance')
  const { colors } = useTheme()
  const nameless = useProfile().username === ''
  const newcomer = nameless && !isWeb
  const inReader = route.page === 'reader' && !newcomer

  useEffect(() => {
    if (!inReader) setTitleBarSymbols(colors.textMuted)
  }, [colors.textMuted, inReader])

  useGlobalInput(inReader, newcomer)

  return (
    <MotionConfig reducedMotion={motionIsReduced(reducedMotion) ? 'always' : 'never'} transition={{ duration: 0.22 / animationSpeed }}>
      <TooltipProvider>
        {newcomer ? null : route.page === 'reader' ? (
          <Suspense fallback={<div className="h-full bg-black" />}>
            <Reader chapterId={route.chapterId} at={route.at} />
          </Suspense>
        ) : route.page === 'site' ? (
          <Suspense fallback={null}>
            <SitePage key={entryKey} url={route.url} />
          </Suspense>
        ) : (
          <Shell />
        )}
        <AnimatePresence>
          {newcomer && (
            <Suspense key="new-profile" fallback={null}>
              <NewProfile />
            </Suspense>
          )}
        </AnimatePresence>
        <DialogHost />
        <MenuHost />
        <Toasts />
        {!newcomer && !__WEB__ && <DropZone />}
      </TooltipProvider>
    </MotionConfig>
  )
}

/** Shortcuts, mouse buttons, the tray menu and notifications that work on every screen. */
function useGlobalInput(inReader: boolean, newcomer: boolean): void {
  useShortcuts(
    {
      importManga: () => openDialog({ kind: 'import', tab: 'url' }),
      library: () => navigation.go({ page: 'library' }),
      settings: () => navigation.go({ page: 'settings', section: 'general' }),
      back: navigation.back,
      forward: navigation.forward,
      fullscreen: toggleFullscreen,
      favourite: () => {
        const { route } = navigation.current()
        if (route.page !== 'manga') return
        const manga = queryClient.getQueryData<MangaDetails>(['manga', route.id])
        if (manga) void toggleFavourite(manga)
      }
    },
    !inReader && !newcomer
  )

  useEffect(() => {
    // The extra buttons on the side of a mouse.
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return
      event.preventDefault()
      if (event.button === 3) navigation.back()
      else navigation.forward()
    }
    window.addEventListener('mouseup', onMouseUp)
    return () => window.removeEventListener('mouseup', onMouseUp)
  }, [])

  useEffect(() => {
    // The tray menu leads nowhere until there is a profile.
    if (newcomer) return
    return listen('app:command', (command) => {
      switch (command.command) {
        case 'import':
          openDialog({ kind: 'import', tab: 'url' })
          break
        case 'settings':
          navigation.go({ page: 'settings', section: 'general' })
          break
        case 'downloads':
          navigation.go({ page: 'downloads' })
          break
        case 'open':
          navigation.openManga(command.mangaId)
          break
        case 'continue':
          void continueReading()
          break
      }
    })
  }, [newcomer])

  useEffect(() => {
    // The reader saves its own place first and then does the same.
    if (inReader) return
    return listen('app:beforeQuit', () => {
      flushSettings()
      void saveSession(true)
    })
  }, [inReader])
}

async function continueReading(): Promise<void> {
  const home = await attempt(call('home.library'))
  if (!home) return
  const [last] = home.continueReading
  if (last) await startReading(last)
  else toast.info('Nothing to continue yet')
}
