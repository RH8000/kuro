import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { publisherOf, seriesOnPage } from '@shared/publishers'
import { navigation, rememberSite } from '@/lib/navigation'
import { useShortcuts } from '@/lib/shortcuts'
import { isFullscreen, setFullscreen } from '@/lib/window'
import { Button } from '@/ui/Button'
import { useSite } from './site'
import { SiteFrame, SiteNote } from './SiteFrame'

/** The website of a publisher, for looking around. */
export default function SitePage({ url }: { url: string }) {
  // The route follows the website, which must not open it again.
  const [address] = useState(url)
  const publisher = publisherOf(address)!
  const site = useSite(address)
  const { state } = site
  const [dismissed, setDismissed] = useState(false)
  const series = state && seriesOnPage(state.address, state.title)

  const here = state?.address
  useEffect(() => {
    if (here && publisherOf(here)) rememberSite(here)
  }, [here])

  const leave = () => (navigation.canGoBack() ? navigation.back() : navigation.replace({ page: 'sources' }))
  const find = (text: string) => navigation.go({ page: 'search', text })
  useShortcuts({
    exit: () => (isFullscreen() ? setFullscreen(false) : leave()),
    search: () => find(series ?? '')
  })

  // Fullscreen that was only meant for the website ends with it.
  const [wasFullscreen] = useState(isFullscreen)
  useEffect(
    () => () => {
      if (isFullscreen() && !wasFullscreen) setFullscreen(false)
    },
    [wasFullscreen]
  )

  return (
    <SiteFrame
      site={site}
      publisher={publisher}
      address={address}
      leaveLabel="Back to Kuro"
      onLeave={leave}
      heading={
        <>
          <p className="truncate text-xs text-muted">{publisher.name}</p>
          <p className="truncate text-sm font-medium">{state?.title || `A website by ${publisher.company}`}</p>
        </>
      }
      note={
        series &&
        !dismissed && (
          <SiteNote
            onDismiss={() => setDismissed(true)}
            actions={
              <Button size="sm" icon={Search} onClick={() => find(series)}>
                Find it in Kuro
              </Button>
            }
          >
            Reading {series}? Open it from Kuro instead, and Kuro remembers which chapters you have read.
          </SiteNote>
        )
      }
    />
  )
}
