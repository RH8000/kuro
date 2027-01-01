import { useQuery } from '@tanstack/react-query'
import { BookOpen, Globe, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { SourceInfo } from '@shared/types'
import { openSource } from '@/lib/actions'
import { messageOf } from '@/lib/api'
import { navigation } from '@/lib/navigation'
import { useLiveCards, useSources } from '@/lib/query'
import { Button } from '@/ui/Button'
import { ComicsRow, comicsOf } from './FreeComics'
import { MangaCard } from './MangaCard'
import { Row, RowSkeleton, SectionTitle } from './Row'

/** The websites someone has added and not switched off, in their own order. */
export function useOwnSources(): SourceInfo[] {
  const { data = [] } = useSources()
  return data.filter((source) => source.enabled && source.type === 'web').toSorted((a, b) => a.position - b.position)
}

/** A quick way into each of them. */
export function OwnSourceLinks() {
  const own = useOwnSources()
  if (!own.length) return null
  return (
    <div role="group" aria-label="Your sources" className="mb-7 flex gap-3">
      <span className="shrink-0 text-xs leading-8 font-medium text-faint">Your sources</span>
      <div className="flex min-w-0 flex-wrap gap-2">
        {own.map((source) => (
          <Button key={source.id} size="sm" icon={source.onlySeries ? BookOpen : Globe} onClick={() => openSource(source)} className="max-w-60">
            <span className="truncate">{source.name}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}

/** What they have for a search: single comics together, and a row for every website with more. */
export function OwnResults({ text }: { text: string }) {
  const own = useOwnSources().filter((source) => source.capabilities.includes('search'))
  const settled = useSettled(text)
  return (
    <>
      <ComicsRow title="Comics you added" ja="マイコミック" sources={own.filter((source) => source.onlySeries)} text={text} />
      {own
        .filter((source) => !source.onlySeries)
        .map((source) => (
          <Results key={source.id} source={source} text={settled} />
        ))}
    </>
  )
}

/** Websites are only asked once someone has really finished typing. */
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 450)
    return () => clearTimeout(timer)
  }, [text])
  return settled
}

function Results({ source, text }: { source: SourceInfo; text: string }) {
  const { data, error, isPending, refetch } = useQuery(comicsOf(source.id, text))
  const cards = useLiveCards(data?.items ?? [])
  const title = `On ${source.name}`
  if (isPending) return <RowSkeleton title={title} />
  if (error && !data) {
    return (
      <section>
        <SectionTitle title={title}>
          <Button size="sm" variant="ghost" icon={RotateCw} onClick={() => void refetch()}>
            Try again
          </Button>
        </SectionTitle>
        <p className="text-sm text-muted">{messageOf(error)}</p>
      </section>
    )
  }
  if (cards.length === 0) return null
  return (
    <Row
      title={title}
      subtitle={source.attribution ?? source.description}
      actions={
        <Button size="sm" variant="ghost" onClick={() => navigation.go({ page: 'source', sourceId: source.id, text })}>
          Show all
        </Button>
      }
    >
      {cards.slice(0, 30).map((manga) => (
        <MangaCard key={manga.id} manga={manga} />
      ))}
    </Row>
  )
}
