import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './app.css'
import { call } from './lib/api'
import { parseRoute, startAt } from './lib/navigation'
import { queryClient } from './lib/query'
import { loadPreferences, motionIsReduced } from './lib/settings'

/** Long enough for the logo to be drawn, counted from when the page appeared. */
const SPLASH_MS = 1150

async function start(): Promise<void> {
  const boot = await call('app.bootstrap')
  loadPreferences(boot)
  queryClient.setQueryData(['sources'], boot.sources)
  const { general, appearance } = boot.settings
  startAt(general.startPage, general.restoreSession ? parseRoute(boot.session?.route) : null)

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>
  )
  // The most common screens are ready before they are opened.
  setTimeout(() => {
    void import('./pages/manga/Manga')
    void import('./reader/Reader')
    void import('./pages/Library')
    void import('./dialogs/ImportDialog')
  }, 1500)

  const animated = general.startupAnimation && !motionIsReduced(appearance.reducedMotion)
  const wait = animated ? Math.max(0, SPLASH_MS - performance.now()) : 0
  setTimeout(() => {
    const splash = document.getElementById('splash')
    splash?.classList.add('leaving')
    setTimeout(() => splash?.remove(), 450)
  }, wait)
}

start().catch((error: unknown) => {
  const message = document.createElement('p')
  message.textContent = `Kuro could not start: ${error instanceof Error ? error.message : String(error)}`
  message.style.cssText = 'position:fixed;inset:auto 0 18%;text-align:center;font:14px system-ui;padding:0 10%'
  document.getElementById('splash')?.append(message)
})
