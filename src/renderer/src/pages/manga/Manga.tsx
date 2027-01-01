import { lazy, Suspense, useState, type ComponentType } from 'react'
import type { MangaDetails } from '@shared/types'
import { MangaCard } from '@/components/MangaCard'
import { Row } from '@/components/Row'
import { WebsiteMenu } from '@/components/WebsiteLinks'
import { useChapters, useLiveCards, useManga, useRelated } from '@/lib/query'
import { ErrorState, Skeleton } from '@/ui/Feedback'
import { ChapterList } from './ChapterList'
import { Header } from './Header'
import { SideInfo } from './SideInfo'

/** Where a title comes from, which is a question only where several sources are put together. */
const Offers: ComponentType<{ manga: MangaDetails }> = __WEB__ ? lazy(() => import('@web/manga/Offers')) : () => null

export default function Manga({ id }: { id: string }) {
  const { data: manga, error, refetch } = useManga(id)
  if (error && !manga) return <ErrorState error={error} onRetry={() => void refetch()} className="pt-48" />
  if (!manga) return <MangaSkeleton />
  return <Details manga={manga} />
}

function Details({ manga }: { manga: MangaDetails }) {
  const chapters = useChapters(manga.id)
  const related = useRelated(manga.id, !manga.isLocal)
  const relatedCards = useLiveCards(related.data ?? [])

  return (
    <article className="pb-16">
      <Header manga={manga} chapters={chapters.data} />
      <div className="mx-auto grid max-w-440 gap-x-12 gap-y-10 px-gutter pt-8 max-sm:pt-7 min-[1160px]:has-[>aside:not(:empty)]:grid-cols-[minmax(0,1fr)_18.5rem]">
        <div className="min-w-0">
          <Description text={manga.description} />
          {__WEB__ ? (
            <Suspense fallback={null}>
              <Offers manga={manga} />
            </Suspense>
          ) : (
            <div className="-mt-3 mb-8 empty:hidden">
              <WebsiteMenu text={manga.title} />
            </div>
          )}
          <ChapterList manga={manga} query={chapters} />
        </div>
        <SideInfo manga={manga} />
      </div>
      {relatedCards.length > 0 && (
        <div className="mx-auto mt-14 max-w-440 px-gutter">
          <Row title="You might also like" ja="関連作品" subtitle="Related titles and series with similar genres">
            {relatedCards.map((card) => (
              <MangaCard key={card.id} manga={card} />
            ))}
          </Row>
        </div>
      )}
    </article>
  )
}

/** Longer than this and the text is folded, with a button to open it. */
const FOLD_AT = 420

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  if (!text) return null
  const long = text.length > FOLD_AT || text.split('\n').length > 6
  return (
    <section className="mb-10 max-w-3xl">
      <h2 className="sr-only">Description</h2>
      <p className={`selectable text-[0.9375rem] leading-[1.7] whitespace-pre-line text-muted ${long && !open ? 'line-clamp-5' : ''}`}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-2 text-sm font-medium text-accent-text hover:underline">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </section>
  )
}

const MangaSkeleton = () => (
  <div className="mx-auto max-w-440 px-gutter pt-[calc(var(--k-topbar)+2.5rem)] max-sm:pt-[calc(var(--k-topbar)+1rem)]">
    <div className="flex gap-9 max-sm:flex-col max-sm:items-center">
      <Skeleton className="h-88 w-58 shrink-0 rounded-card max-sm:h-60 max-sm:w-40" />
      <div className="flex-1 pt-16 max-sm:w-full max-sm:pt-0">
        <Skeleton className="h-4 w-52" />
        <Skeleton className="mt-4 h-10 w-120 max-w-full" />
        <Skeleton className="mt-4 h-4 w-72" />
        <div className="mt-12 flex gap-2.5">
          <Skeleton className="h-11 w-44 rounded-xl" />
          <Skeleton className="h-11 w-36 rounded-xl" />
          <Skeleton className="size-11 rounded-xl" />
        </div>
      </div>
    </div>
    <div className="mt-14 flex flex-col gap-2">
      {Array.from({ length: 7 }, (_, index) => (
        <Skeleton key={index} className="h-14 max-w-4xl" />
      ))}
    </div>
  </div>
)
