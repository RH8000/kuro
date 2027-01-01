import { keepPreviousData, queryOptions, useQueries } from '@tanstack/react-query'
import type { SourceInfo } from '@shared/types'
import { call } from '@/lib/api'
import { useLiveCards, useSources } from '@/lib/query'
import { EMPTY_QUERY } from '@/pages/discover/filters'
import { MangaCard } from './MangaCard'
import { Row } from './Row'

/** A source with a few comics of its own rather than a catalogue to browse. */
export const isSmall = (source: SourceInfo): boolean =>
  source.builtIn && source.capabilities.includes('search') && !source.capabilities.includes('popular')

/** Everything a small source has, or what matches a search. It knows them all, so this needs no connection. */
export const comicsOf = (sourceId: string, text = '') =>
  queryOptions({
    queryKey: ['comics', sourceId, text],
    queryFn: () => call('discover.search', { ...EMPTY_QUERY, sourceId, text, onlyReadable: false, offset: 0, limit: 50 }),
    placeholderData: keepPreviousData
  })

interface ComicsRowProps {
  title: string
  ja: string
  /** Comes before the names of the sources. */
  about?: string
  sources: SourceInfo[]
  text?: string
}

/** What several small sources have, together in one row. It stays away when there is nothing to show. */
export function ComicsRow({ title, ja, about, sources, text }: ComicsRowProps) {
  const results = useQueries({ queries: sources.map((source) => comicsOf(source.id, text)) })
  const found = sources.map((source, index) => ({ name: source.name, items: results[index]?.data?.items ?? [] })).filter(({ items }) => items.length > 0)
  const comics = useLiveCards(found.flatMap(({ items }) => items))
  if (comics.length === 0) return null
  return (
    <Row title={title} ja={ja} subtitle={about && `${about} · ${found.map(({ name }) => name).join(', ')}`}>
      {comics.map((manga) => (
        <MangaCard key={manga.id} manga={manga} />
      ))}
    </Row>
  )
}

/** What the small sources offer that come with Kuro. */
export function FreeComics({ text }: { text?: string }) {
  const { data = [] } = useSources()
  const sources = data.filter((source) => source.enabled && isSmall(source)).toSorted((a, b) => a.position - b.position)
  return <ComicsRow title="Free comics" ja="フリーコミック" about="Shared by their creators or free of copyright" sources={sources} text={text} />
}
