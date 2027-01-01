import { Check, Trash2 } from 'lucide-react'
import { PUBLISHERS } from '@shared/publishers'
import { call } from '@/lib/api'
import { confirm } from '@/lib/dialogs'
import { useIntegrations } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Group, Row, Searchable, ToggleRow } from './parts'

const SITES = PUBLISHERS.map(({ name }) => name).join(' and ')

export function Privacy() {
  const { privateMode } = useSection('privacy')

  const clearHistory = async () => {
    const answer = await confirm({
      title: 'Clear your reading history?',
      body: 'The list of what you read and when is erased. Read chapters, your place in each series and your statistics stay.',
      confirmLabel: 'Clear history',
      danger: true
    })
    if (!answer) return
    const done = await attempt(call('history.clear').then(() => true))
    if (done) toast.success('History cleared')
  }

  const clearSites = async () => {
    const answer = await confirm({
      title: 'Forget the publishers’ websites?',
      body: `Cookies and everything else that ${SITES} have stored on this computer are erased. If you are signed in there, you have to sign in again.`,
      confirmLabel: 'Forget them',
      danger: true
    })
    if (!answer) return
    const done = await attempt(call('site.clear').then(() => true))
    if (done) toast.success('Website data erased')
  }

  return (
    <>
      <Group title="While you read">
        <ToggleRow section="privacy" name="privateMode" label="Private reading" hint="Nothing you read is remembered: no history, no progress, no statistics, no syncing and no Discord activity" keywords="incognito private mode" />
        <ToggleRow section="privacy" name="saveHistory" label="Keep a reading history" disabled={privateMode} />
        <ToggleRow section="privacy" name="trackStatistics" label="Keep reading statistics" hint="Time, pages and streaks" disabled={privateMode} />
        <Row label="Clear history" keywords="delete erase">
          <Button size="sm" variant="danger" icon={Trash2} onClick={() => void clearHistory()}>
            Clear history
          </Button>
        </Row>
        <Row label="Publishers’ websites" hint="Cookies and other data they stored while you read there. During private reading, nothing of theirs is kept." keywords="cookies clear manga plus million">
          <Button size="sm" icon={Trash2} onClick={() => void clearSites()}>
            Clear website data
          </Button>
        </Row>
      </Group>
      <Connections />
    </>
  )
}

/** Spells out every reason Kuro has to use the internet. */
function Connections() {
  const { data } = useIntegrations()
  const { bannerArtwork } = useSection('sources')
  const discord = useSection('integrations').discord.enabled
  const connected = data?.trackers.filter((tracker) => tracker.connected).map((tracker) => (tracker.id === 'anilist' ? 'AniList' : 'MyAnimeList')) ?? []
  const lines = [
    'Your library, history, statistics and settings are kept on this computer.',
    'Kuro has no required account, adverts or usage tracking.',
    `${SITES} open inside Kuro as they would in a browser. They see your visit, and their own adverts, cookies and terms apply.`,
    'All other website links open in your browser. Choosing a website search sends the title to that site.',
    'Your sources are asked for the titles, covers and pages you open, and for news about series in your library.',
    'MangaDex requires a delivery report for pages from its volunteer servers. This includes the image URL, size, timing and success or failure.',
    ...(bannerArtwork ? ['AniList is asked for wide artwork of popular titles. You can switch that off under Sources.'] : []),
    connected.length ? `${connected.join(' and ')} receive${connected.length === 1 ? 's' : ''} the progress, ratings and categories you chose to send.` : 'No reading progress is sent anywhere.',
    discord ? 'Discord’s app on this computer is told what you are reading.' : 'Discord is told nothing.'
  ]
  return (
    <Group title="What leaves this computer" bare>
      <Searchable text="internet connection tracking telemetry data offline account" className="rounded-card border border-line bg-surface p-5">
        <ul className="flex flex-col gap-2.5">
          {lines.map((line) => (
            <li key={line} className="flex gap-3 text-sm leading-relaxed text-muted">
              <Check size={16} className="mt-0.75 shrink-0 text-accent-text" />
              {line}
            </li>
          ))}
        </ul>
      </Searchable>
    </Group>
  )
}
