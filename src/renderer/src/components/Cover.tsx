import { useState } from 'react'
import { sizedCover, type CoverSize } from '@shared/ids'
import { cn } from '@/lib/cn'
import { Logo } from './Logo'

interface CoverProps {
  src: string | null
  title: string
  size?: CoverSize
  className?: string
  /** Loads straight away instead of waiting until the cover scrolls near the screen. */
  eager?: boolean
}

/** Artwork that fades in when it arrives, and a titled placeholder when there is none. */
export function Cover({ src, title, size = 'medium', className, eager }: CoverProps) {
  const url = sizedCover(src, size)
  const [failed, setFailed] = useState<string | null>(null)
  const missing = !url || failed === url
  return (
    <div className={cn('relative overflow-hidden bg-card', className)}>
      {missing ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-linear-to-b from-card-hover to-card p-3 text-center">
          <Logo size={30} className="text-ink/20" />
          <span className="line-clamp-4 text-xs leading-snug font-medium text-muted">{title}</span>
        </div>
      ) : (
        <img
          key={url}
          ref={(image) => {
            // Pictures already in memory are ready before React attaches the load handler.
            if (image?.complete && image.naturalWidth > 0) image.dataset.ready = ''
          }}
          src={url}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={(event) => {
            event.currentTarget.dataset.ready = ''
          }}
          onError={() => setFailed(url)}
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-300 data-ready:opacity-100"
        />
      )}
    </div>
  )
}
