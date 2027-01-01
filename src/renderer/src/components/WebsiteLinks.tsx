import { ChevronDown, ExternalLink, Globe, Search } from 'lucide-react'
import { publisherOf } from '@shared/publishers'
import { wholeTitle } from '@shared/titles'
import { WEBSITES, websiteDestination } from '@shared/websites'
import { visitWebsite } from '@/lib/actions'
import { useSection } from '@/lib/settings'
import { Button } from '@/ui/Button'
import { openMenu } from '@/ui/Menu'

/** The websites someone kept, and what pressing each one does with this title. */
function useWebsites(text: string) {
  const { hiddenWebsites } = useSection('sources')
  return WEBSITES.filter((site) => !hiddenWebsites.includes(site.id)).map((site) => {
    const searches = text.trim() !== '' && site.search !== null
    return {
      id: site.id,
      name: site.name,
      label: `${searches ? 'Search' : 'Open'} ${site.name}`,
      icon: searches ? Search : publisherOf(site.url) ? Globe : ExternalLink,
      onSelect: () => visitWebsite(websiteDestination(site, wholeTitle(text)))
    }
  })
}

/** All of them at once, for the screen that is about finding things. */
export function WebsiteLinks({ text }: { text: string }) {
  const sites = useWebsites(text)
  if (!sites.length) return null
  return (
    <div role="group" aria-label="On other websites" className="flex gap-3">
      <span className="shrink-0 text-xs leading-8 font-medium text-faint">On other websites</span>
      <div className="flex min-w-0 flex-wrap gap-2">
        {sites.map(({ id, name, label, icon, onSelect }) => (
          <Button key={id} size="sm" icon={icon} aria-label={label} onClick={onSelect}>
            {name}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** The same websites behind one button, for a screen where something else matters more. */
export function WebsiteMenu({ text }: { text: string }) {
  const sites = useWebsites(text)
  if (!sites.length) return null
  return (
    <Button size="sm" icon={Globe} aria-haspopup="menu" onClick={(event) => openMenu(event, () => sites.map(({ label, icon, onSelect }) => ({ label, icon, onSelect })))}>
      Find on another site
      <ChevronDown size={15} className="-mr-1 opacity-60" />
    </Button>
  )
}
