import { ExternalLink } from 'lucide-react'
import { lazy, Suspense, type ComponentType } from 'react'
import { APP_DEVELOPER, APP_NAME, APP_NAME_JA, APP_TAGLINE } from '@shared/app-info'
import type { UpdateState } from '@shared/types'
import { AppIcon } from '@/components/Logo'
import { openWebsite } from '@/lib/actions'
import { call } from '@/lib/api'
import { isWeb } from '@/lib/platform'
import { queryClient, useAppUpdate } from '@/lib/query'
import { usePreferences } from '@/lib/settings'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { ProgressBar } from '@/ui/Feedback'
import { Group, Row, Searchable } from './parts'

const ThisWebsite: ComponentType = __WEB__ ? lazy(() => import('@web/settings/ThisWebsite')) : () => null

const SERVICES = [
  { name: 'MangaDex', text: 'Titles, covers and chapters, thanks to its volunteers and the scanlation groups credited in every chapter.', url: 'https://mangadex.org' },
  { name: 'Pepper&Carrot', text: 'Free webcomics by David Revoy: Pepper&Carrot under the CC BY 4.0 licence and MiniFantasyTheater under CC BY-SA 4.0.', url: 'https://www.peppercarrot.com' },
  { name: 'Gaia and Scarlet', text: 'Free webcomics by Oliver Knörzer with Puri Andini and Elli Puukangas, shared unaltered under their CC BY-NC-ND licences.', url: 'https://www.sandraandwoo.com' },
  { name: 'National Diet Library', text: 'Early children’s manga that is free of copyright, digitised by Japan’s national library (国立国会図書館).', url: 'https://dl.ndl.go.jp' },
  { name: 'AniList', text: 'Wide artwork for the banner on Home, and list syncing if you connect it.', url: 'https://anilist.co' },
  { name: 'MyAnimeList', text: 'List syncing if you connect it.', url: 'https://myanimelist.net' }
]

export function About() {
  const { version, isPortable, isDevelopment } = usePreferences((state) => state.app)
  return (
    <>
      <Searchable text="version developer kuro" className="flex items-center gap-6 rounded-card border border-line bg-surface p-7">
        <AppIcon size={92} />
        <div>
          <h3 className="flex items-baseline gap-3 text-2xl font-semibold tracking-tight">
            {APP_NAME}
            <span lang="ja" className="text-lg font-medium text-muted">
              {APP_NAME_JA}
            </span>
          </h3>
          <p className="mt-1 text-muted">{APP_TAGLINE}</p>
          <p className="mt-3 text-[0.8125rem] text-faint">
            Version {version}
            {isPortable ? ', portable' : isDevelopment ? ', running from source' : ''}. Made by {APP_DEVELOPER}.
          </p>
        </div>
      </Searchable>

      {isWeb ? (
        <Suspense fallback={null}>
          <ThisWebsite />
        </Suspense>
      ) : (
        <>
          <Group title="Updates">
            <Updates />
          </Group>
          <Group title="Where the manga comes from" description="Kuro is independent and not run by, or endorsed by, any of these services.">
            {SERVICES.map(({ name, text, url }) => (
              <Row key={name} label={name} hint={text} keywords="credit source">
                <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void openWebsite(url)}>
                  Visit
                </Button>
              </Row>
            ))}
          </Group>
        </>
      )}

      <Group title="Built with">
        <Searchable text="licences licenses open source electron react fonts" className="px-5 py-4 text-[0.8125rem] leading-relaxed text-muted">
          {isWeb ? 'React, Tailwind CSS, Radix UI, Motion, Lucide, SQLite and sharp' : 'Electron, React, Tailwind CSS, Radix UI, Motion, Lucide, SQLite, sharp, PDFium and UnRAR'}, with the typefaces Geist and Inter.
          {isDevelopment ? (
            <p className="mt-2">Packaging collects their licences in THIRD-PARTY-LICENSES.txt.</p>
          ) : (
            <div className="mt-3">
              <Button size="sm" icon={ExternalLink} onClick={() => void attempt(call('app.openLicences'))}>View licences</Button>
            </div>
          )}
        </Searchable>
      </Group>
    </>
  )
}

const UPDATE_TEXT: Record<UpdateState['status'], (state: UpdateState) => string> = {
  unconfigured: ({ message }) => message ?? '',
  idle: () => 'Kuro looks for new versions once a day.',
  checking: () => 'Looking for a new version…',
  current: () => 'You have the latest version.',
  available: ({ version }) => `Version ${version} is available and starts downloading by itself.`,
  downloading: ({ version }) => `Downloading ${version ? `version ${version}` : 'the update'}…`,
  ready: ({ version }) => `Version ${version} is ready. Restart to finish.`,
  error: ({ message }) => message ?? 'The update check did not work.'
}

function Updates() {
  const { data: state } = useAppUpdate()
  if (!state) return null
  const { status, progress } = state
  const check = async () => {
    const next = await attempt(call('updates.check'))
    if (next) queryClient.setQueryData(['app-update'], next)
  }
  return (
    <Row label="New versions" hint={UPDATE_TEXT[status](state)} keywords="update check">
      {status === 'downloading' && <ProgressBar value={(progress ?? 0) / 100} label="Download" className="w-40" />}
      {status === 'ready' ? (
        <Button size="sm" variant="primary" onClick={() => void call('updates.install')}>
          Restart now
        </Button>
      ) : (
        ['idle', 'checking', 'current', 'error'].includes(status) && (
          <Button size="sm" busy={status === 'checking'} onClick={() => void check()}>
            Check now
          </Button>
        )
      )}
    </Row>
  )
}
