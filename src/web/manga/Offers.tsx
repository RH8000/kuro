/** Says whose pages these are. The places a title comes from ask for that, and readers want to know it. */

import { CloudOff, ExternalLink } from 'lucide-react'
import type { MangaDetails } from '@shared/types'
import { openWebsite } from '@/lib/actions'
import { useChapters, useOffers } from '@/lib/query'
import { Tooltip } from '@/ui/Tooltip'

export default function Offers({ manga }: { manga: MangaDetails }) {
  const { data } = useOffers(manga.id, useChapters(manga.id).isFetched)
  if (!data?.sources.length) return null
  return (
    <div className="-mt-3 mb-8 flex flex-wrap items-center gap-x-2 gap-y-2 text-[0.8125rem] text-muted">
      <span className="mr-1">{data.sources.length === 1 ? 'Comes from' : 'Put together from'}</span>
      {data.sources.map(({ id, name, url, isOut }) => {
        const chip = (
          <button
            key={id}
            type="button"
            disabled={!url}
            onClick={() => void openWebsite(url)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-card/60 px-2.5 text-ink transition-colors enabled:hover:border-line-strong enabled:hover:bg-card-hover touch:h-9"
          >
            {isOut && <CloudOff size={14} className="text-warning" />}
            {name}
            {url && <ExternalLink size={13} className="text-faint" />}
          </button>
        )
        return isOut ? (
          <Tooltip key={id} label={`${name} doesn’t answer at the moment. Kuro leaves it alone for a while and takes chapters from elsewhere if somebody else has them.`}>
            {chip}
          </Tooltip>
        ) : (
          chip
        )
      })}
    </div>
  )
}
