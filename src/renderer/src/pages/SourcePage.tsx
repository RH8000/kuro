import { ExternalLink, Link2, Plug } from 'lucide-react'
import { SourceResults } from '@/components/SourceResults'
import { Page } from '@/components/Page'
import { openWebsite } from '@/lib/actions'
import { openDialog } from '@/lib/dialogs'
import { navigation, useRouteText } from '@/lib/navigation'
import { useSources } from '@/lib/query'
import { Button } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { EmptyState } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'

/** The series on a website someone has added. */
export default function SourcePage({ sourceId, text }: { sourceId: string; text: string }) {
  const { data: sources } = useSources()
  const [draft, setDraft] = useRouteText(text)
  const source = sources?.find((entry) => entry.id === sourceId)

  if (!sources) return <Loading className="pt-60" />
  if (!source) {
    return (
      <EmptyState
        icon={Plug}
        title="This source has been removed"
        className="pt-48"
        actions={<Button onClick={() => navigation.replace({ page: 'sources' })}>Open Sources</Button>}
      />
    )
  }

  const { name, homepage, attribution, description, enabled, capabilities } = source
  const canBrowse = capabilities.includes('browse')
  const canSearch = capabilities.includes('search')
  const importLink = (
    <Button icon={Link2} onClick={() => openDialog({ kind: 'import', tab: 'url' })}>
      Add by link
    </Button>
  )
  return (
    <Page
      title={name}
      ja="配信元"
      description={attribution ?? description}
      actions={
        <>
          {canSearch && enabled && <SearchInput value={draft} onChange={setDraft} placeholder={`Search ${name}`} aria-label={`Search ${name}`} className="w-72" />}
          {homepage && (
            <Button icon={ExternalLink} onClick={() => void openWebsite(homepage)}>
              Open website
            </Button>
          )}
        </>
      }
    >
      {!enabled ? (
        <EmptyState icon={Plug} title={`${name} is switched off`} actions={<Button onClick={() => navigation.go({ page: 'sources' })}>Open Sources</Button>}>
          Turn it on again in Sources to see what it has.
        </EmptyState>
      ) : canBrowse || (canSearch && text) ? (
        <SourceResults
          key={sourceId}
          sourceId={sourceId}
          text={text}
          sort="relevance"
          empty={text ? 'Check the spelling, or try fewer words. Your content filter may also be hiding a match.' : 'The website’s list is empty, or your content filter hides what is on it.'}
        />
      ) : (
        <EmptyState icon={Link2} title={canSearch ? 'Search for a series' : 'Add a series by its link'} actions={importLink}>
          {canSearch ? `${name} has no list to look through, but Kuro can search it. ` : `${name} has no list that Kuro can read. `}
          You can also open a series on the website and paste its address here.
        </EmptyState>
      )}
    </Page>
  )
}
