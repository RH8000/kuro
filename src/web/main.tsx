/** Where the website begins: finds out who is there, lets them in, and shows the same interface as the app. */

import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import type { Hello } from '@shared/web-api'
import { App } from '@/App'
import { call, messageOf } from '@/lib/api'
import { useNavigation } from '@/lib/navigation'
import { queryClient } from '@/lib/query'
import { applyDefaults, loadPreferences } from '@/lib/settings'
import { toast } from '@/lib/toast'
import { invitationIn } from './address'
import { startHistory } from './history'
import './install'
import { startLook } from './look'
import { startNews } from './news'
import { startOutbox } from './outbox'
import { ask, whenSignedOut } from './requests'
import { meet, takeNote, useSite } from './site'
import { startTitles } from './titles'
import { startTouch } from './touch'
import './web.css'

const Door = lazy(() => import('./pages/Door'))

const root = createRoot(document.getElementById('root')!)

function raiseCurtain(): void {
  const splash = document.getElementById('splash')
  splash?.classList.add('leaving')
  setTimeout(() => splash?.remove(), 450)
}

/** Lets somebody in without asking who they are, where that is possible. Otherwise says why not. */
async function letIn(hello: Hello): Promise<{ hello: Hello; problem: string | null }> {
  const { pathname } = window.location
  const invite = invitationIn(pathname)
  // Whoever wants to sign in has a library already and doesn't need another one.
  if (hello.account || pathname === '/sign-in') return { hello, problem: null }
  if (hello.access === 'invite' && !invite) return { hello, problem: null }
  try {
    return { hello: await ask('account.start', { invite }), problem: null }
  } catch (error) {
    return { hello, problem: messageOf(error) }
  }
}

/** Opens the library of whoever is here. */
async function open(hello: Hello): Promise<void> {
  meet(hello)
  const boot = await call('app.bootstrap')
  loadPreferences(boot)
  queryClient.setQueryData(['sources'], boot.sources)
  startLook()
  startHistory({ page: boot.settings.general.startPage === 'downloads' ? 'home' : boot.settings.general.startPage })
  startTitles()
  startOutbox(hello.account!.id)
  startNews(hello.build, () =>
    toast.info('There is a new version of Kuro', { body: 'It starts the next time you load this page.', action: { label: 'Load it now', run: () => window.location.reload() } })
  )
  whenSignedOut(() => window.location.reload())

  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>
  )
  raiseCurtain()
  const note = takeNote()
  if (note) toast.info(note)
  // The most common screens are ready before they are opened.
  const warmUp = () => {
    void import('@/pages/manga/Manga')
    void import('@/reader/Reader')
    void import('@/pages/Library')
  }
  if ('requestIdleCallback' in window) window.requestIdleCallback(warmUp, { timeout: 4000 })
  else setTimeout(warmUp, 1500)
}

async function start(): Promise<void> {
  startTouch()
  const { hello, problem } = await letIn(await ask('web.hello'))
  if (hello.account) return open(hello)
  useSite.setState(hello)
  applyDefaults()
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <Door problem={problem} invited={invitationIn(window.location.pathname)} onIn={open} />
      </Suspense>
    </StrictMode>
  )
  raiseCurtain()
}

start().catch((error: unknown) => {
  const message = document.createElement('p')
  message.textContent = `Kuro could not start. ${messageOf(error)}`
  message.style.cssText = 'position:fixed;inset:auto 0 18%;text-align:center;font:14px system-ui;padding:0 10%'
  document.getElementById('splash')?.append(message)
})

// For the tests, which would otherwise have to guess what is on screen.
Object.assign(window, { kuroPlace: () => useNavigation.getState().entries[useNavigation.getState().index]?.route })
