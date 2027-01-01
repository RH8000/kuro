import { Link2, Search as SearchIcon, SearchX } from 'lucide-react'
import { useMemo } from 'react'
import { EMPTY_FILTERS, filterLibrary, sortLibrary } from '@shared/library-query'
import type { SortOrder } from '@shared/types'
import { FreeComics, isSmall } from '@/components/FreeComics'
import { MangaCard } from '@/components/MangaCard'
import { OwnResults, useOwnSources } from '@/components/OwnSources'
import { Page } from '@/components/Page'
import { Row, SectionTitle } from '@/components/Row'
import { SourceResults } from '@/components/SourceResults'
import { WebsiteLinks } from '@/components/WebsiteLinks'
import { openDialog } from '@/lib/dialogs'
import { navigation, usePageState, useRouteText } from '@/lib/navigation'
import { isTouch, isWeb } from '@/lib/platform'
import { useLibrary, useSources, useTags } from '@/lib/query'
import { Button } from '@/ui/Button'
import { Chip, Select } from '@/ui/Controls'
import { EmptyState } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'
import { quickGenres, SORTS, tagLabel } from './discover/filters'

const SORT_OPTIONS: { value: SortOrder; label: string }[] = [{ value: 'relevance', label: 'Best match' }, ...SORTS]

export default function Search({ text }: { text: string }) {
  const [draft, setDraft] = useRouteText(text)
  const [sort, setSort] = usePageState<SortOrder>('sort', 'relevance')
  const { data: library = [] } = useLibrary()
  const { data: sources = [] } = useSources()
  const enabled = sources.filter((entry) => entry.enabled && entry.capabilities.includes('search'))
  // The small sources are searched together, in a row of their own, and so are those someone has added.
  const own = useOwnSources()
  const [source] = enabled
    .filter((entry) => entry.type !== 'opds' && entry.type !== 'web' && !isSmall(entry))
    .toSorted((a, b) => Number(b.preferred) - Number(a.preferred) || a.position - b.position)
  // Catalogues answer with folders as well as books, so they are searched on their own screen.
  const catalogues = enabled.filter((entry) => entry.type === 'opds')

  const owned = useMemo(
    () => (text ? sortLibrary(filterLibrary(library, { ...EMPTY_FILTERS, text }), 'read', true).slice(0, 24) : []),
    [library, text]
  )
  const isAddress = /^https?:\/\/\S+$/i.test(draft.trim())

  return (
    <Page title="Search" ja="検索">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput
          // On phones, a keyboard would cover what there is to choose from.
          autoFocus={!text && !isTouch()}
          value={draft}
          onChange={setDraft}
          placeholder="Titles in any language, or a link"
          aria-label="Search for manga"
          className="w-full max-w-xl *:[input]:h-11 *:[input]:rounded-xl *:[input]:text-[0.9375rem]"
        />
        {isAddress && (
          <Button variant="primary" size="lg" icon={Link2} onClick={() => openDialog({ kind: 'import', tab: 'url', text: draft })}>
            Import this link
          </Button>
        )}
      </div>

      <div className={isWeb ? 'mb-4' : 'mb-8'}>{!__WEB__ && !isAddress && <WebsiteLinks text={draft} />}</div>
      {!text ? (
        <Suggestions />
      ) : (
        <div className="flex flex-col gap-11">
          {owned.length > 0 && (
            <Row title="In your library" ja="本棚">
              {owned.map((manga) => (
                <MangaCard key={manga.id} manga={manga} />
              ))}
            </Row>
          )}
          {/* The website has all of its sources in one list. */}
          {!__WEB__ && !isAddress && !/^https?:\/\//i.test(text) && <OwnResults text={text} />}
          {!__WEB__ && !isAddress && <FreeComics text={text} />}
          {source && !isAddress && !/^https?:\/\//i.test(text) && (
            <section>
              <SectionTitle title={isWeb ? 'Everywhere' : `On ${source.name}`} ja={isWeb ? 'すべて' : undefined} subtitle={isWeb ? undefined : source.attribution}>
                {source.capabilities.includes('popular') && <Select label="Sort by" value={sort} options={SORT_OPTIONS} onChange={setSort} className="w-44" />}
              </SectionTitle>
              <SourceResults key={source.id} sourceId={source.id} text={text} sort={sort} empty="Check the spelling, or try the Japanese or romanised title." />
            </section>
          )}
          {catalogues.length > 0 && !isAddress && (
            <section>
              <SectionTitle title="In your catalogues" ja="カタログ" />
              <div className="flex flex-wrap gap-2">
                {catalogues.map((entry) => (
                  <Button key={entry.id} icon={SearchIcon} onClick={() => navigation.go({ page: 'opds', sourceId: entry.id, url: null, search: text })}>
                    Search {entry.name}
                  </Button>
                ))}
              </div>
            </section>
          )}
          {!source && catalogues.length === 0 && own.length === 0 && owned.length === 0 && (
            <EmptyState icon={SearchX} title="Not in your library">
              Turn on MangaDex in Sources to search further afield.
            </EmptyState>
          )}
        </div>
      )}
    </Page>
  )
}

function Suggestions() {
  const { data: tags = [] } = useTags(null)
  const { data: library = [] } = useLibrary()
  const recent = useMemo(() => sortLibrary(library.filter((item) => item.lastReadAt !== null), 'read', true).slice(0, 14), [library])
  const genres = quickGenres(tags)
  return (
    <div className="flex flex-col gap-11">
      {genres.length > 0 && (
        <section>
          <SectionTitle title="Browse a genre" ja="ジャンル" />
          <div className="flex flex-wrap gap-2">
            {genres.map((tag) => (
              <Chip key={tag.id} onClick={() => navigation.go({ page: 'discover', tag: tag.id })} className="h-9 px-3.5 text-sm">
                {tagLabel(tag)}
              </Chip>
            ))}
          </div>
        </section>
      )}
      {recent.length > 0 && (
        <Row title="Read lately" ja="最近読んだ作品">
          {recent.map((manga) => (
            <MangaCard key={manga.id} manga={manga} />
          ))}
        </Row>
      )}
    </div>
  )
}
