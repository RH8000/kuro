import { ArrowLeft, ArrowRight, BookOpen, Check, ExternalLink, List, Plus, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { canOpen, chapterName, findNeighbours, groupChapters, isReadable } from '@shared/chapters'
import { publisherOf } from '@shared/publishers'
import type { ReadingSession } from '@shared/reading-session'
import type { ReaderPayload } from '@shared/types'
import { Cover } from '@/components/Cover'
import { addToLibrary, openElsewhere, toggleFavourite, wasOpenedElsewhere } from '@/lib/actions'
import { call } from '@/lib/api'
import { skippedChapters } from '@/lib/labels'
import { navigation } from '@/lib/navigation'
import { useSection } from '@/lib/settings'
import { useShortcuts } from '@/lib/shortcuts'
import { attempt, toast } from '@/lib/toast'
import { ChapterMenu } from '@/reader/ChapterMenu'
import { Button, IconButton } from '@/ui/Button'
import { Popover } from '@/ui/Popover'

interface AwayProps {
  payload: ReaderPayload
  session: ReadingSession
  onOpen: (chapterId: string, at?: number) => void
  onLeave: () => void
}

/** Stored as the place in a chapter that has been opened. How far someone got only the publisher's website knows. */
const OPENED = 0.0001

/**
 * A chapter that only its publisher shows. Publishers don't let other websites show their pages, so it is
 * in a tab of its own, and this is what somebody comes back to.
 */
export default function Away({ payload, session, onOpen, onLeave }: AwayProps) {
  const { chapter, chapters, manga } = payload
  const { id, externalUrl } = chapter
  const publisher = publisherOf(externalUrl)
  const place = publisher?.name ?? 'its publisher’s website'
  const name = chapterName(chapter)
  const { privateMode } = useSection('privacy')
  const { previous, next, nextExternal, gap } = useMemo(() => findNeighbours(chapters, chapter, manga.volumeOrder), [chapters, chapter, manga.volumeOrder])
  const versions = useMemo(() => groupChapters(chapters, manga.volumeOrder).find((group) => group.versions.some((version) => version.id === id))?.versions ?? [chapter], [chapters, manga.volumeOrder, chapter, id])
  const closed = chapter.access === 'closed'
  /** The same chapter, where no other website is needed for it. */
  const here = versions.find((version) => version.id !== id && isReadable(version))
  const other = closed && !here ? versions.find((version) => version.id !== id && canOpen(version)) : undefined

  const [opened, setOpened] = useState(() => wasOpenedElsewhere(id))
  const [read, setRead] = useState(chapter.read)
  const [panel, setPanel] = useState(false)
  const [inLibrary, setInLibrary] = useState(manga.inLibrary)
  const [favourite, setFavourite] = useState(manga.favourite)

  useEffect(() => {
    // Opening it counts as having begun, like the first page of any other chapter.
    if (opened) void call('reader.progress', { chapterId: id, page: 0, offset: OPENED, pageCount: 0, finished: false }).catch(() => undefined)
  }, [opened, id])

  const openTab = () => {
    openElsewhere(chapter)
    setOpened(true)
  }

  const finish = async () => {
    setRead(true)
    session.finishChapter()
    // Private reading records nothing by itself, but this has been asked for.
    if (privateMode) await attempt(call('chapters.setRead', { ids: [id], read: true }))
    else await attempt(call('reader.progress', { chapterId: id, page: 0, offset: 0, pageCount: 0, finished: true }))
  }
  const unread = async () => {
    setRead(false)
    await attempt(call('chapters.setRead', { ids: versions.map((version) => version.id), read: false }))
  }

  const goOn = () => {
    if (!next) {
      toast.info(nextExternal ? `${chapterName(nextExternal)} can’t be read at the moment` : 'There is nothing after this yet')
      return
    }
    if (!read && opened) void finish()
    onOpen(next.id)
  }
  const goBack = () => {
    if (previous) onOpen(previous.id)
    else toast.info('This is the first chapter')
  }
  const toggle = async () => {
    if (!(await toggleFavourite({ ...manga, favourite }))) return
    setFavourite(!favourite)
    toast.success(favourite ? 'No longer a favourite' : 'Added to favourites')
  }
  useShortcuts({ nextChapter: goOn, previousChapter: goBack, search: () => setPanel(true), favourite: () => void toggle() })

  const named = chapter.number !== null || chapter.volume !== null
  return (
    <div className="absolute inset-0 flex flex-col bg-bg text-ink">
      <header className="flex h-(--k-topbar) shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)]">
        <IconButton icon={ArrowLeft} label="Leave the reader" onClick={onLeave} className="touch:size-11" />
        <div className="flex-1" />
        {!inLibrary && <IconButton icon={Plus} label="Add to library" onClick={() => void addToLibrary(manga).then((done) => done && setInLibrary(true))} className="touch:size-11" />}
        <Popover
          open={panel}
          onOpenChange={setPanel}
          title="Chapters"
          className="h-128 w-92"
          trigger={<IconButton icon={List} label="Chapters" active={panel} className="touch:size-11" />}
        >
          <ChapterMenu
            payload={payload}
            page={0}
            onOpen={(chapterId) => {
              setPanel(false)
              if (chapterId !== id) onOpen(chapterId)
            }}
          />
        </Popover>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid min-h-full place-items-center px-6 pt-4 pb-[max(3rem,env(safe-area-inset-bottom))]">
          <div className="flex w-full max-w-sm flex-col items-center text-center">
            <button type="button" aria-label={`About ${manga.title}`} onClick={() => navigation.exchange({ page: 'manga', id: manga.id })} className="w-32 rounded-card">
              <Cover src={manga.cover} title={manga.title} eager className="aspect-5/7 w-full rounded-card shadow-cover" />
            </button>
            <p className="mt-6 max-w-full truncate text-[0.8125rem] text-muted">{manga.title}</p>
            <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-balance">{name}</h1>
            {named && chapter.title && <p className="text-sm text-muted">{chapter.title}</p>}

            <p className="mt-4 text-sm leading-relaxed text-pretty text-muted">
              {closed
                ? `${name} isn’t free on ${place} at the moment. Publishers only give some chapters away, and they change over time.`
                : opened
                  ? `It is open in another tab, on ${place}. Come back here when you’re done, and Kuro takes you on from there.`
                  : `Its publisher shows this chapter for free, but only on ${place}. It opens in a tab of its own, and Kuro keeps your place.`}
            </p>

            <div className="mt-6 flex w-full flex-col gap-2">
              {here ? (
                <Button variant="primary" size="lg" icon={BookOpen} onClick={() => onOpen(here.id)}>
                  Read it here instead
                </Button>
              ) : other ? (
                <Button variant="primary" size="lg" icon={ExternalLink} onClick={() => onOpen(other.id)}>
                  Read it on {publisherOf(other.externalUrl)?.name ?? 'another website'}
                </Button>
              ) : null}
              {closed ? null : opened ? (
                <>
                  {next ? (
                    <>
                      {gap > 0 && <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">{skippedChapters(gap)}</p>}
                      <Button variant={here ? 'secondary' : 'primary'} size="lg" onClick={goOn}>
                        I’ve read it, on to {chapterName(next)} {isReadable(next) ? <ArrowRight size={18} /> : <ExternalLink size={17} />}
                      </Button>
                    </>
                  ) : (
                    !read && (
                      <Button variant={here ? 'secondary' : 'primary'} size="lg" icon={Check} onClick={() => void finish()}>
                        I’ve read it
                      </Button>
                    )
                  )}
                  <Button variant="ghost" icon={ExternalLink} onClick={openTab}>
                    Open it again
                  </Button>
                </>
              ) : (
                <Button variant={here ? 'secondary' : 'primary'} size="lg" icon={ExternalLink} onClick={openTab}>
                  Open on {place}
                </Button>
              )}
              {read && (
                <Button variant="ghost" icon={Undo2} onClick={() => void unread()}>
                  Mark as unread
                </Button>
              )}
            </div>
            {publisher?.terms && <p className="mt-5 text-xs text-faint">{publisher.terms}</p>}
          </div>
        </div>
      </main>
    </div>
  )
}
