/** Where the comics come from, and why they may be shown here. */

import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Scale, ShieldCheck } from 'lucide-react'
import { plural } from '@shared/format'
import type { PublicSource } from '@shared/web-api'
import { Page } from '@/components/Page'
import { useIsAdmin } from '@/lib/account'
import { openWebsite } from '@/lib/actions'
import { navigation } from '@/lib/navigation'
import { Button } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { Badge, EmptyState, ErrorState } from '@/ui/Feedback'
import { ask } from '../requests'
import { useSite } from '../site'

const hostOf = (url: string): string => URL.parse(url)?.host.replace(/^www\./, '') ?? url

export const useCatalogue = () => useQuery({ queryKey: ['catalogue'], queryFn: () => ask('catalogue.overview'), staleTime: 30_000 })

export default function Sources() {
  const { data, error, refetch } = useCatalogue()
  const isAdmin = useIsAdmin()
  const { operator, contact } = useSite()
  return (
    <Page
      title="Sources"
      ja="配信元"
      description="Everything you can read here comes from these places. Kuro makes one list out of all their titles, and finds out for itself which chapters can really be opened."
      actions={
        isAdmin && (
          <Button icon={ShieldCheck} onClick={() => navigation.go({ page: 'admin', section: 'sources' })}>
            Look after them
          </Button>
        )
      }
    >
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <dl className="mb-8 grid grid-cols-3 gap-3 sm:gap-4">
            <Total value={data.titles} label="titles" />
            <Total value={data.readable} label="can be read" />
            <Total value={data.chapters} label="chapters" />
          </dl>
          {data.sources.length === 0 ? (
            <EmptyState icon={Scale} title="There are no sources yet">
              {isAdmin ? 'Add a website to the list of sources, and Kuro has a look at it.' : 'Whoever runs this website hasn’t added any.'}
            </EmptyState>
          ) : (
            <ul className="grid grid-cols-1 gap-4 @min-[60rem]/shell:grid-cols-2">
              {data.sources.map((source) => (
                <Source key={source.id} source={source} />
              ))}
            </ul>
          )}
          <p className="mt-8 max-w-2xl text-[0.8125rem] leading-relaxed text-faint">
            Kuro is independent, and none of these places run or endorse it. Comics belong to the people who made them. If one of them is yours and you don’t want it here, tell{' '}
            {contact ? `${operator ?? 'whoever runs this website'} (${contact})` : (operator ?? 'whoever runs this website')}, and it is taken out.
          </p>
        </>
      )}
    </Page>
  )
}

const Total = ({ value, label }: { value: number; label: string }) => (
  <div className="flex flex-col-reverse rounded-card border border-line bg-surface px-4 py-3.5 sm:px-5">
    <dt className="truncate text-xs text-muted sm:text-[0.8125rem]">{label}</dt>
    <dd className="text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value.toLocaleString('en')}</dd>
  </div>
)

function Source({ source }: { source: PublicSource }) {
  const { name, url, description, attribution, permission, state, titles, readable } = source
  return (
    <li className="flex flex-col rounded-card border border-line bg-surface p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold tracking-tight">
            {name}
            {state === 'down' ? <Badge tone="warning">Doesn’t answer</Badge> : state === 'waiting' ? <Badge>Being looked at</Badge> : <Badge tone="success">Working</Badge>}
          </h2>
          <p className="mt-0.5 truncate text-xs text-faint">{hostOf(url)}</p>
        </div>
        <Button size="sm" variant="ghost" icon={ExternalLink} className="-mt-0.5 -mr-2" onClick={() => void openWebsite(url)}>
          Visit
        </Button>
      </div>
      {description && <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted">{description}</p>}
      {permission && (
        <p className="mt-3 flex gap-2.5 text-[0.8125rem] leading-relaxed text-muted">
          <Scale size={15} className="mt-0.75 shrink-0 text-accent-text" />
          {permission}
        </p>
      )}
      {attribution && <p className="mt-2 text-xs leading-relaxed text-faint">{attribution}</p>}
      <p className="mt-auto pt-4 text-[0.8125rem] text-muted">
        {state === 'waiting' ? (
          'Kuro is finding out what there is.'
        ) : (
          <>
            {plural(titles, 'title')}, <span className="text-ink">{readable.toLocaleString('en')} of them can be read</span>
          </>
        )}
      </p>
    </li>
  )
}
