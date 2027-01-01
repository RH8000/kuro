import { Check, CircleSlash, CloudOff, Ellipsis, Heart, Play, Plus } from 'lucide-react'
import { memo, useRef, type MouseEvent } from 'react'
import { plural } from '@shared/format'
import { hasStarted } from '@shared/library-query'
import type { MangaCard as Card } from '@shared/types'
import { addToLibrary, startReading, toggleFavourite } from '@/lib/actions'
import { useLook } from '@/lib/availability'
import { cn } from '@/lib/cn'
import { availabilityLabel } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { useSection } from '@/lib/settings'
import { openMenu } from '@/ui/Menu'
import { Cover } from './Cover'
import { mangaMenu } from './mangaMenu'

interface MangaCardProps {
  manga: Card
  /** Replaces the usual line under the title. */
  note?: string
  selection?: { active: boolean; selected: boolean; toggle: (event: MouseEvent) => void }
  onStartSelection?: () => void
  className?: string
}

const GLASS = 'grid size-8 place-items-center rounded-lg bg-black/55 text-white backdrop-blur-md transition-[background-color,transform] hover:bg-black/80 active:scale-92'

export const MangaCard = memo(function MangaCard({ manga, note, selection, onStartSelection, className }: MangaCardProps) {
  const { showUnread, showProgress } = useSection('library')
  const box = useRef<HTMLElement>(null)
  useLook(box, manga)
  const started = hasStarted(manga)
  const progress = manga.totalCount ? (manga.readCount + manga.continueProgress) / manga.totalCount : 0
  const selecting = selection?.active ?? false
  /** Nothing opens at the moment, which someone should know before they click. */
  const unreadable = manga.availability === 'metadata' || manga.availability === 'down'
  const open = (event: MouseEvent) => {
    if (selecting) selection!.toggle(event)
    else if (event.ctrlKey && onStartSelection) onStartSelection()
    else navigation.openManga(manga.id)
  }

  return (
    <article
      ref={box}
      data-manga={manga.id}
      className={cn('group/card relative flex min-w-0 flex-col', className)}
      onContextMenu={(event) => openMenu(event, () => mangaMenu(manga, { onStartSelection }), manga.title)}
    >
      <div
        className={cn(
          '@container/card relative aspect-2/3 w-full overflow-hidden rounded-card shadow-cover ring-1 ring-ink/6 transition-[transform,box-shadow] duration-200 ease-swift',
          !selecting && 'group-hover/card:-translate-y-1 group-hover/card:ring-ink/18',
          selection?.selected && 'ring-2 ring-accent'
        )}
      >
        <Cover src={manga.cover} title={manga.title} className={cn('size-full transition-opacity', unreadable && 'opacity-45 grayscale-60', selecting && !selection?.selected && 'opacity-60')} />
        <button
          type="button"
          aria-label={selecting ? `Select ${manga.title}` : manga.title}
          aria-pressed={selecting ? selection?.selected : undefined}
          onClick={open}
          className="absolute inset-0 rounded-card -outline-offset-2"
        />
        {!selecting && (
          <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/80 via-black/15 to-black/25 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 touch:hidden" />
        )}

        {/* Resting state: what matters at a glance. */}
        <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between">
          {manga.favourite && !selecting ? (
            <Heart size={17} className="fill-accent-soft text-accent-soft drop-shadow-[0_1px_3px_rgb(0_0_0/0.8)] transition-opacity group-hover/card:opacity-0" />
          ) : (
            <span />
          )}
          {selecting ? (
            <span className={cn('grid size-6 place-items-center rounded-full border-2 border-white/80 bg-black/40 text-on-accent', selection?.selected && 'border-accent bg-accent')}>
              {selection?.selected && <Check size={14} strokeWidth={3} />}
            </span>
          ) : (
            showUnread &&
            manga.inLibrary &&
            manga.unreadCount > 0 && (
              <span
                title={plural(manga.unreadCount, 'unread chapter')}
                className="rounded-md bg-accent px-1.5 text-xs leading-5 font-semibold text-on-accent tabular-nums shadow-md transition-opacity group-hover/card:opacity-0"
              >
                {manga.unreadCount > 999 ? '999+' : manga.unreadCount}
              </span>
            )
          )}
        </div>

        {unreadable && (
          <p className="pointer-events-none absolute inset-x-2 bottom-2 flex h-7 items-center justify-center gap-1.5 rounded-md bg-black/70 px-1.5 text-xs font-medium text-white/90 transition-opacity group-focus-within/card:opacity-0 group-hover/card:opacity-0 touch:opacity-100!">
            {manga.availability === 'down' ? <CloudOff size={13} className="shrink-0 @max-[8rem]/card:hidden" /> : <CircleSlash size={13} className="shrink-0 @max-[8rem]/card:hidden" />}
            <span className="truncate">{availabilityLabel(manga)}</span>
          </p>
        )}

        {!selecting && (
          // Fingers can't rest on a cover. They open it, or hold it for the menu.
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-2 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 *:pointer-events-auto touch:hidden">
            <div className="flex justify-between self-stretch">
              <button
                type="button"
                aria-label={manga.favourite ? 'Remove favourite' : 'Add to favourites'}
                aria-pressed={manga.favourite}
                onClick={() => void toggleFavourite(manga)}
                className={GLASS}
              >
                <Heart size={16} className={cn(manga.favourite && 'fill-accent-soft text-accent-soft')} />
              </button>
              <button type="button" aria-label="More options" onClick={(event) => openMenu(event, () => mangaMenu(manga, { onStartSelection }))} className={GLASS}>
                <Ellipsis size={17} />
              </button>
            </div>
            {(manga.inLibrary || started) && manga.availability !== 'metadata' ? (
              <button
                type="button"
                onClick={() => void startReading(manga)}
                className="flex h-8.5 translate-y-1 items-center justify-center gap-1.5 rounded-lg bg-accent text-[0.8125rem] font-medium text-on-accent transition-[transform,background-color] group-hover/card:translate-y-0 hover:bg-accent-hover active:scale-97"
              >
                <Play size={13} className="fill-current @max-[8rem]/card:hidden" />
                {started ? 'Continue' : 'Start'}
                {manga.continueLabel && <span className="truncate opacity-75 @max-[9rem]/card:sr-only">{manga.continueLabel.replace(/^Ch\. /, '')}</span>}
              </button>
            ) : manga.inLibrary ? (
              <span />
            ) : (
              <button
                type="button"
                onClick={() => void addToLibrary(manga)}
                className="flex h-8.5 translate-y-1 items-center justify-center gap-1.5 rounded-lg bg-white/14 text-[0.8125rem] font-medium text-white backdrop-blur-md transition-[transform,background-color] group-hover/card:translate-y-0 hover:bg-white/24 active:scale-97"
              >
                <Plus size={15} className="@max-[8rem]/card:hidden" />
                <span>Add<span className="@max-[8rem]/card:sr-only"> to library</span></span>
              </button>
            )}
          </div>
        )}

        {showProgress && progress > 0 && progress < 1 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/55 transition-opacity group-hover/card:opacity-0">
            <div className="h-full bg-accent" style={{ width: `${Math.max(3, progress * 100)}%` }} />
          </div>
        )}
      </div>
      {/* The button on the cover does the same for the keyboard. */}
      <div onClick={open} className="pt-2.5">
        <h3 className="line-clamp-2 text-[0.8125rem] leading-snug font-medium text-ink" title={manga.title}>
          {manga.title}
        </h3>
        <p className="mt-0.5 truncate text-xs text-faint">{note ?? cardNote(manga)}</p>
      </div>
    </article>
  )
})

function cardNote(manga: Card): string {
  if (manga.availability === 'metadata') return 'No chapter can be read'
  if (manga.inLibrary && manga.totalCount > 0) {
    if (manga.unreadCount === 0) return 'All read'
    if (manga.continueLabel && hasStarted(manga)) return `Next: ${manga.continueLabel}`
    return plural(manga.totalCount, 'chapter')
  }
  return manga.authors[0] ?? (manga.year ? String(manga.year) : '')
}
