import { Check, ChevronLeft, ChevronRight, Info, Play, Plus, Star } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { sizedCover } from '@shared/ids'
import { hasStarted, PUBLICATION_LABELS, STATUS_LABELS } from '@shared/library-query'
import type { FeaturedManga } from '@shared/types'
import { Cover } from '@/components/Cover'
import { statusItems } from '@/components/mangaMenu'
import { addToLibrary, setStatus, startReading } from '@/lib/actions'
import { cn } from '@/lib/cn'
import { DEMOGRAPHIC_LABELS } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { liveCard, useLibraryMap, useSourceNames } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { useWindow } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { openMenu } from '@/ui/Menu'
import { Skeleton } from '@/ui/Feedback'

const HEIGHT = 'min-h-[clamp(27rem,58vh,36rem)]'
/** How many of the coming titles peek out beside the current one. */
const PEEKS = 3

export function Banner({ items }: { items: FeaturedManga[] }) {
  const { rotateBanner, bannerSeconds } = useSection('home')
  const focused = useWindow((state) => state.focused)
  const library = useLibraryMap()
  const nameOf = useSourceNames()
  const [index, setIndex] = useState(0)
  const [held, setHeld] = useState(false)
  const count = items.length
  const at = index % count
  const current = items[at]!
  const live = liveCard(current, library)
  const turning = rotateBanner && !held && focused && count > 1

  // Restarts whenever the banner moves, so every title gets its full time.
  useEffect(() => {
    if (!turning) return
    const timer = setTimeout(() => setIndex((value) => value + 1), bannerSeconds * 1000)
    return () => clearTimeout(timer)
  }, [turning, bannerSeconds, index])

  const panels = useMemo(
    () => Array.from({ length: Math.min(count, PEEKS + 1) }, (_, offset) => ({ item: items[(at + offset) % count]!, offset })),
    [items, at, count]
  )
  const facts = [PUBLICATION_LABELS[current.status], current.year, current.demographic && DEMOGRAPHIC_LABELS[current.demographic]].filter(Boolean)
  const started = hasStarted(live)

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured manga"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      className="relative overflow-hidden"
    >
      {/* Fades out before the scrollbar, where the artwork would otherwise end in a hard line. */}
      <div aria-hidden className="absolute inset-0 overflow-hidden mask-[linear-gradient(to_left,transparent,black_10rem)]">
        <AnimatePresence initial={false}>
          <motion.div
            key={current.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.9, ease: 'easeInOut' }}
            className="absolute inset-0"
          >
            {current.banner ? (
              <motion.img
                src={current.banner}
                alt=""
                draggable={false}
                initial={{ scale: 1.06 }}
                animate={{ scale: 1 }}
                transition={{ duration: 9, ease: 'easeOut' }}
                className="size-full object-cover object-[50%_28%] opacity-80"
              />
            ) : (
              <img src={sizedCover(current.cover, 'medium')} alt="" draggable={false} className="size-full scale-125 object-cover opacity-75 blur-2xl" />
            )}
          </motion.div>
        </AnimatePresence>
        <div className="absolute inset-0 bg-linear-to-r from-bg via-bg/65 to-bg/10" />
        <div className="absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-bg to-transparent" />
        <div className="absolute inset-x-0 top-0 h-28 bg-linear-to-b from-bg/70 to-transparent" />
      </div>

      <div className={cn('relative mx-auto flex max-w-440 items-end gap-10 px-8 pt-[calc(var(--k-topbar)+1.5rem)] pb-9', HEIGHT, count > 1 && '@max-[52rem]/shell:pb-16')}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.26 }}
            className="min-w-0 max-w-2xl flex-1"
          >
            <p className="mb-3 text-[0.8125rem] font-medium text-accent-text">Featured from {nameOf(current.sourceId)}</p>
            <h1 className="line-clamp-2 text-[clamp(1.875rem,5cqi,2.625rem)] leading-[1.08] font-semibold tracking-[-0.025em] text-balance wrap-anywhere">{current.title}</h1>
            <div className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-sm text-muted">
              {current.rating !== null && (
                <span className="flex items-center gap-1.5 font-medium text-ink tabular-nums">
                  <Star size={15} className="fill-accent-soft text-accent-soft" />
                  {current.rating.toFixed(1)}
                </span>
              )}
              {facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </div>
            {current.description && <p className="mt-3.5 line-clamp-3 max-w-xl text-[0.9375rem] leading-relaxed text-muted">{current.description}</p>}
            <ul className="mt-4 flex flex-wrap gap-1.5">
              {current.tags.slice(0, 5).map((tag) => (
                <li key={tag} className="rounded-md bg-ink/8 px-2 py-0.5 text-xs text-muted backdrop-blur-sm">
                  {tag}
                </li>
              ))}
            </ul>
            <div className="mt-6 flex max-w-[37rem] flex-wrap gap-2.5">
              <Button variant="primary" size="lg" icon={Play} onClick={() => void startReading(live)}>
                {started ? 'Continue reading' : 'Read now'}
              </Button>
              {live.inLibrary ? (
                <Button
                  variant="glass"
                  size="lg"
                  icon={Check}
                  onClick={(event) => openMenu(event, () => statusItems(live.libraryStatus, (status) => void setStatus([live.id], status)))}
                >
                  {live.libraryStatus ? STATUS_LABELS[live.libraryStatus] : 'In library'}
                </Button>
              ) : (
                <Button variant="glass" size="lg" icon={Plus} onClick={() => void addToLibrary(live)}>
                  Add to library
                </Button>
              )}
              <Button variant="glass" size="lg" icon={Info} onClick={() => navigation.openManga(current.id)}>
                More information
              </Button>
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Leaning panels, like a page of manga: the current title, then slivers of the ones to come. */}
        <div className="hidden h-[clamp(16rem,39vh,26rem)] shrink-0 -skew-x-6 items-stretch gap-2.5 self-center pr-6 @min-[62rem]/shell:flex">
          <AnimatePresence initial={false} mode="popLayout">
            {panels.map(({ item, offset }) => (
              <motion.button
                key={item.id}
                type="button"
                aria-label={offset === 0 ? `Open ${item.title}` : `Show ${item.title}`}
                onClick={() => (offset === 0 ? navigation.openManga(item.id) : setIndex(index + offset))}
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: offset === 0 ? 244 : 46, opacity: offset === 0 ? 1 : 0.72 - offset * 0.16 }}
                exit={{ width: 0, opacity: 0 }}
                whileHover={{ opacity: 1 }}
                transition={{ type: 'spring', stiffness: 190, damping: 27 }}
                className="relative h-full overflow-hidden rounded-xl shadow-cover ring-1 ring-ink/14"
              >
                <span className="absolute top-0 left-1/2 h-full w-76 -translate-x-1/2 skew-x-6">
                  <Cover src={item.cover} title={item.title} eager className="size-full" />
                </span>
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      </div>

      {count > 1 && (
        <div className="absolute right-8 bottom-9 flex items-center gap-1 @max-[52rem]/shell:bottom-4">
          <IconButton icon={ChevronLeft} label="Previous" size="sm" onClick={() => setIndex(index + count - 1)} />
          <div className="flex items-center gap-1.5 px-1">
            {items.map((item, position) => (
              <button
                key={item.id}
                type="button"
                aria-label={`Show ${item.title}`}
                aria-current={position === at}
                onClick={() => setIndex(index + ((position - at + count) % count))}
                className="group grid h-6 place-items-center"
              >
                <span
                  className={cn(
                    'relative block h-1.5 -skew-x-16 overflow-hidden rounded-full bg-ink/22 transition-[width] duration-300 group-hover:bg-ink/40',
                    position === at ? 'w-7' : 'w-2.5'
                  )}
                >
                  {position === at && (
                    <span
                      key={`${index}-${turning}`}
                      className="absolute inset-0 origin-left bg-accent"
                      style={turning ? { animation: `fill-up ${bannerSeconds}s linear` } : undefined}
                    />
                  )}
                </span>
              </button>
            ))}
          </div>
          <IconButton icon={ChevronRight} label="Next" size="sm" onClick={() => setIndex(index + 1)} />
        </div>
      )}
    </section>
  )
}

export const BannerSkeleton = () => (
  <div className="relative">
    <div className={cn('mx-auto flex max-w-440 flex-col justify-end px-8 pb-9', HEIGHT)}>
      <Skeleton className="h-4 w-36" />
      <Skeleton className="mt-4 h-11 w-96 max-w-full" />
      <Skeleton className="mt-5 h-4 w-120 max-w-full" />
      <Skeleton className="mt-2 h-4 w-104 max-w-full" />
      <div className="mt-7 flex gap-2.5">
        <Skeleton className="h-11 w-32 rounded-xl" />
        <Skeleton className="h-11 w-40 rounded-xl" />
      </div>
    </div>
  </div>
)
