import { Check, Trash2 } from 'lucide-react'
import { PUBLISHERS } from '@shared/publishers'
import { call } from '@/lib/api'
import { confirm } from '@/lib/dialogs'
import { isWeb } from '@/lib/platform'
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
        <ToggleRow section="privacy" name="privateMode" label="Private reading" hint={`Nothing you read is remembered: no history, no progress${isWeb ? ' and no statistics' : ', no statistics, no syncing and no Discord activity'}`} keywords="incognito private mode" />
        <ToggleRow section="privacy" name="saveHistory" label="Keep a reading history" disabled={privateMode} />
        <ToggleRow section="privacy" name="trackStatistics" label="Keep reading statistics" hint="Time, pages and streaks" disabled={privateMode} />
        <Row label="Clear history" keywords="delete erase">
          <Button size="sm" variant="danger" icon={Trash2} onClick={() => void clearHistory()}>
            Clear history
          </Button>
        </Row>
        {!isWeb && (
          <Row label="Publishers’ websites" hint="Cookies and other data they stored while you read there. During private reading, nothing of theirs is kept." keywords="cookies clear manga plus million">
            <Button size="sm" icon={Trash2} onClick={() => void clearSites()}>
              Clear website data
            </Button>
          </Row>
        )}
      </Group>
      {isWeb ? <Kept /> : <Connections />}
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
  return <Facts title="What leaves this computer" lines={lines} />
}

/** What a website knows about the people who use it. */
function Kept() {
  return (
    <Facts
      title="What happens to your data"
      lines={[
        'Your library, history, statistics and settings are kept on this website’s server, in a file of your own. Nobody else who reads here can open it.',
        'Whoever runs this website could look into the files on its server, as on any other website. Your password isn’t in there, only a fingerprint that it can be checked against.',
        'Kuro doesn’t ask for your e-mail address, and there are no adverts and no trackers.',
        'One cookie keeps you signed in. Your browser also remembers your colours, and the pages you read while there was no connection until they have been sent.',
        'Covers and pages come from this website’s own server. The places they come from don’t find out who reads them.',
        `${SITES} open in a tab of their own, where their own adverts, cookies and terms apply.`,
        'MangaDex is told how well its volunteers’ servers deliver pages. Nothing about you is part of that.'
      ]}
    />
  )
}

const Facts = ({ title, lines }: { title: string; lines: string[] }) => (
  <Group title={title} bare>
    <Searchable text="internet connection tracking telemetry data offline account cookies" className="rounded-card border border-line bg-surface p-5">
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
