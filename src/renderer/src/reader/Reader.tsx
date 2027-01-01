import { ArrowLeft, CloudOff, RotateCw, TriangleAlert, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { chapterName, isOfficial } from '@shared/chapters'
import { AppError } from '@shared/errors'
import type { ReadingSession } from '@shared/reading-session'
import { readableOn } from '@shared/themes'
import type { ReaderPayload } from '@shared/types'
import { call, listen, messageOf } from '@/lib/api'
import { openDialog } from '@/lib/dialogs'
import { navigation, saveSession } from '@/lib/navigation'
import { flushSettings, useTheme } from '@/lib/settings'
import { useShortcuts } from '@/lib/shortcuts'
import { isFullscreen, setFullscreen, setTitleBarSymbols, toggleFullscreen } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { Drops } from '@/ui/Drops'
import { EmptyState } from '@/ui/Feedback'
import { ChapterView } from './ChapterView'
import { useControls } from './input'
import { Notice, useNotice } from './Notice'
import { Official } from './Official'
import { useReaderOptions } from './options'
import type { Beginning } from './stage'
import { useSitting } from './tracking'

interface Opened {
  payload: ReaderPayload
  start: Beginning
}

/** Where to begin: at the page asked for, or where this chapter was left. */
function beginningOf({ chapter, pages }: ReaderPayload, at: number | undefined): Beginning {
  const last = pages.length - 1
  if (at !== undefined && at < 0) return { page: last, offset: 0, fromEnd: true }
  if (at !== undefined && at !== chapter.page) return { page: Math.min(at, last), offset: 0, fromEnd: false }
  // Opening a chapter again after finishing it means reading it again.
  const again = at === undefined && chapter.read && chapter.page >= last
  return { page: again ? 0 : chapter.page, offset: again ? 0 : chapter.offset, fromEnd: false }
}

function useOpenChapter(chapterId: string, at: number | undefined, session: ReadingSession) {
  const [opened, setOpened] = useState<Opened | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [tries, setTries] = useState(0)
  const place = useRef(at)
  useEffect(() => {
    place.current = at
  })
  useEffect(() => {
    let wanted = true
    setError(null)
    call('reader.open', { chapterId }).then(
      (payload) => {
        if (!wanted) return
        session.open(chapterId)
        setOpened({ payload, start: beginningOf(payload, place.current) })
      },
      (reason: unknown) => wanted && setError(reason)
    )
    return () => {
      wanted = false
    }
  }, [chapterId, tries, session])
  return { opened, error, retry: () => setTries((count) => count + 1) }
}

/** Counts along while a source looks for the pages of a chapter one by one. */
function usePagesFound(chapterId: string): number {
  const [found, setFound] = useState({ chapterId, pages: 0 })
  useEffect(() => listen('reader:finding', setFound), [])
  return found.chapterId === chapterId ? found.pages : 0
}

/** Reading. Takes over the whole window, and keeps the last chapter on screen until the next one is ready. */
export default function Reader({ chapterId, at }: { chapterId: string; at?: number }) {
  const session = useSitting()
  const { opened, error, retry } = useOpenChapter(chapterId, at, session)
  const payload = opened?.payload ?? null
  const options = useReaderOptions(payload?.manga ?? null)
  const { background, autoHide, autoHideDelay } = options.values
  const controls = useControls(autoHide, autoHideDelay)
  const [notice, say] = useNotice()
  const { colors } = useTheme()
  const ready = payload?.chapter.id === chapterId
  const official = payload?.origin === 'official'

  const open = useCallback((id: string, page?: number) => navigation.replace({ page: 'reader', chapterId: id, ...(page === undefined ? {} : { at: page }) }), [])
  const leave = () => {
    if (navigation.canGoBack()) navigation.back()
    else navigation.replace(payload ? { page: 'manga', id: payload.manga.id } : { page: 'home' })
  }

  useShortcuts({
    exit: () => (isFullscreen() ? setFullscreen(false) : leave()),
    back: leave,
    fullscreen: toggleFullscreen,
    library: () => navigation.go({ page: 'library' }),
    settings: () => navigation.go({ page: 'settings', section: 'reader' }),
    importManga: () => openDialog({ kind: 'import', tab: 'url' })
  })

  // The controls introduce the first chapter. Later ones say their name and leave the page alone.
  const { show } = controls
  const introduced = useRef<string | null>(null)
  const openId = payload?.chapter.id
  useEffect(() => {
    if (!payload || introduced.current === payload.chapter.id) return
    if (introduced.current === null) show()
    // Above the website of a publisher, the name of the chapter is there all the time.
    else if (payload.origin !== 'official') say(chapterName(payload.chapter), undefined, 2200)
    introduced.current = payload.chapter.id
    // Opening the same chapter once more is not worth an announcement.
    // eslint-disable-next-line react/exhaustive-deps
  }, [openId, show, say])

  // The window's own buttons float over the page and come and go with the controls.
  const bare = ready && !official && !controls.visible
  useEffect(() => setTitleBarSymbols(bare ? '#00000000' : colors.textMuted), [bare, colors.textMuted])

  // Fullscreen that was only meant for reading ends with it.
  const [wasFullscreen] = useState(isFullscreen)
  useEffect(
    () => () => {
      if (isFullscreen() && !wasFullscreen) setFullscreen(false)
    },
    [wasFullscreen]
  )

  const saver = useRef(async (): Promise<void> => undefined)
  const { flush } = options
  useEffect(
    () =>
      listen('app:beforeQuit', () => {
        flushSettings()
        flush()
        session.report()
        // The app closes once the session is saved, so the place in the chapter has to be safe first.
        void saver.current().then(() => saveSession(true))
      }),
    [session, flush]
  )

  const found = usePagesFound(chapterId)
  const coming = payload?.chapters.find((chapter) => chapter.id === chapterId)
  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      {opened &&
        (official ? (
          // Goes on showing the website while the next chapter is looked up, if that will be there too.
          <Official payload={opened.payload} session={session} hidden={!ready && (error !== null || !coming || !isOfficial(coming))} onOpen={open} onLeave={leave} />
        ) : (
          <div key={opened.payload.chapter.id} className="absolute inset-0 animate-fade-in">
            <ChapterView {...opened} session={session} options={options} controls={controls} say={say} leaving={!ready} onOpen={open} onLeave={leave} saverRef={saver} />
          </div>
        ))}
      <Notice notice={notice} raised={controls.visible} />

      {!ready && error === null && (
        <Curtain onLeave={leave} className="animate-[fade-in_200ms_250ms_both]" style={{ background, color: readableOn(background) }}>
          <div className="flex flex-col items-center gap-5">
            <Drops size={34} className="text-accent" />
            <p role="status" className="text-sm opacity-60">
              {coming ? `Opening ${chapterName(coming)}` : 'Opening'}
            </p>
            {found > 1 && (
              <p className="max-w-80 text-center text-sm leading-relaxed text-pretty opacity-60">
                <span className="tabular-nums">{found}</span> pages found so far. This website shows them one at a time, so opening a chapter for the first time takes a while.
              </p>
            )}
          </div>
        </Curtain>
      )}
      {!ready && error !== null && (
        <Curtain onLeave={leave} className="bg-bg text-ink">
          <EmptyState
            icon={error instanceof AppError && error.code === 'offline' ? CloudOff : TriangleAlert}
            title={coming ? `${chapterName(coming)} didn’t open` : 'This chapter didn’t open'}
            actions={
              <>
                <Button variant="primary" icon={RotateCw} onClick={retry}>
                  Try again
                </Button>
                {payload ? (
                  <Button icon={Undo2} onClick={() => open(payload.chapter.id)}>
                    Back to {chapterName(payload.chapter)}
                  </Button>
                ) : (
                  <Button icon={ArrowLeft} onClick={leave}>
                    Go back
                  </Button>
                )}
              </>
            }
          >
            {messageOf(error)}
          </EmptyState>
        </Curtain>
      )}
    </div>
  )
}

/** Covers the pages while a chapter opens, or says why it didn’t. There is always a way out. */
function Curtain({ onLeave, className, style, children }: { onLeave: () => void; className: string; style?: { background: string; color: string }; children: ReactNode }) {
  return (
    <div className={`absolute inset-0 z-40 grid place-items-center ${className}`} style={style}>
      <div className="drag absolute inset-x-0 top-0 flex h-(--k-topbar) items-center px-3">
        <IconButton icon={ArrowLeft} label="Leave the reader" onClick={onLeave} className="text-inherit" />
      </div>
      {children}
    </div>
  )
}
