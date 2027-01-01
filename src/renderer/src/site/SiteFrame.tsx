import { ArrowLeft, CircleAlert, CircleCheck, CloudOff, ExternalLink, EyeOff, Info, Maximize, Minimize, RotateCw, TriangleAlert, X } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import type { Publisher } from '@shared/publishers'
import { openWebsite } from '@/lib/actions'
import { call } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useSection } from '@/lib/settings'
import { useShortcutLabel } from '@/lib/shortcuts'
import { attempt, dismissToast, useToasts } from '@/lib/toast'
import { BESIDE_WINDOW_BUTTONS, toggleFullscreen, useWindow } from '@/lib/window'
import { Button, IconButton } from '@/ui/Button'
import { Drops } from '@/ui/Drops'
import { EmptyState } from '@/ui/Feedback'
import { giveKeyboard, type Site } from './site'

/** After a click on Kuro's bar, the keys belong to the website again. Someone using the keyboard keeps their place. */
export function backToSite(event: MouseEvent): void {
  if (event.detail > 0) giveKeyboard('site')
}

interface SiteFrameProps {
  site: Site
  publisher: Publisher
  /** What was asked for, until the website says where it is. */
  address: string
  heading: ReactNode
  leaveLabel: string
  onLeave: () => void
  /** One line about what is open, above the website. */
  note?: ReactNode
  /** Takes some of the website's room, on its left. */
  panel?: ReactNode
  /** Buttons between the heading and the ones that every website has. */
  children?: ReactNode
}

/**
 * A publisher's website with Kuro's bar above it. The website lies on top of everything else in its
 * place, so whatever Kuro has to say or offer goes into the bar, a line under it or a panel beside it.
 */
export function SiteFrame({ site, publisher, address, heading, leaveLabel, onLeave, note, panel, children }: SiteFrameProps) {
  const { state, area, covered } = site
  const fullscreen = useWindow((window) => window.fullscreen)
  const { privateMode } = useSection('privacy')
  const keys = { exit: useShortcutLabel('exit', true), fullscreen: useShortcutLabel('fullscreen', true) }
  const failure = state?.failure ?? null
  const reload = () => void attempt(call('site.reload'))
  const inBrowser = () => void openWebsite(state?.address ?? address)

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden bg-bg text-ink">
      <header className="drag flex h-(--k-topbar) shrink-0 items-center gap-1 border-b border-line bg-surface pl-3" style={{ paddingRight: BESIDE_WINDOW_BUTTONS }}>
        <IconButton plainTooltip icon={ArrowLeft} label={leaveLabel} shortcut={fullscreen ? undefined : keys.exit} onClick={onLeave} />
        <div className="ml-1.5 flex min-w-0 flex-1 items-center gap-5">
          <div className="min-w-0">{heading}</div>
          <LastMessage />
        </div>
        {privateMode && (
          <span title="Private reading is on: nothing you read is recorded." className="no-drag mx-1 flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-ink/8 px-2 text-xs">
            <EyeOff size={14} /> Private
          </span>
        )}
        {children}
        {children && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line" />}
        <IconButton
          plainTooltip
          icon={RotateCw}
          label="Load this page again"
          iconClassName={cn(state?.loading && 'animate-spin')}
          onClick={(event) => {
            reload()
            backToSite(event)
          }}
        />
        <IconButton plainTooltip icon={ExternalLink} label="Open in your browser" onClick={inBrowser} />
        <IconButton
          plainTooltip
          icon={fullscreen ? Minimize : Maximize}
          label={fullscreen ? 'Leave fullscreen' : 'Fullscreen'}
          shortcut={keys.fullscreen}
          onClick={(event) => {
            toggleFullscreen()
            backToSite(event)
          }}
        />
      </header>

      {note}

      <div className="flex min-h-0 flex-1">
        {panel}
        <div ref={area} className="grid min-w-0 flex-1 place-items-center overflow-y-auto">
          {failure ? (
            <EmptyState
              icon={failure === 'offline' ? CloudOff : TriangleAlert}
              title={failure === 'offline' ? 'You’re offline' : failure === 'stopped' ? `${publisher.name} stopped working` : `${publisher.name} didn’t open`}
              actions={
                <>
                  <Button variant="primary" icon={RotateCw} onClick={reload}>
                    Try again
                  </Button>
                  <Button icon={ExternalLink} onClick={inBrowser}>
                    Open in your browser
                  </Button>
                </>
              }
            >
              {failure === 'offline'
                ? `${publisher.name} is a website, so it needs an internet connection.`
                : failure === 'stopped'
                  ? 'The website ran into a problem. Open it again to go on.'
                  : 'The website isn’t answering at the moment. That usually passes quickly.'}
            </EmptyState>
          ) : (
            !covered &&
            !state?.ready && (
              <div className="flex flex-col items-center gap-5">
                <Drops size={34} className="text-accent" />
                <p role="status" className="text-sm text-muted">
                  Opening {publisher.name}
                </p>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}

const ICONS = { info: Info, success: CircleCheck, error: CircleAlert }
const TONES = { info: 'text-accent-text', success: 'text-success', error: 'text-danger' }

/** Messages usually appear in a corner of the window, where the website would cover them. */
function LastMessage() {
  const message = useToasts(({ items }) => items.at(-1))
  if (!message) return null
  const { id, kind, title, body, action } = message
  const Icon = ICONS[kind]
  return (
    <div key={id} className="mr-2 ml-auto flex h-8 min-w-0 shrink-3 animate-fade-in items-center gap-2.5 rounded-lg bg-ink/6 px-3 text-[0.8125rem]">
      <Icon size={16} className={cn('shrink-0', TONES[kind])} />
      <p className="min-w-0 truncate" title={body}>
        <span className="font-medium">{title}</span>
        {body && <span className="text-muted"> · {body}</span>}
      </p>
      {action && (
        <button
          type="button"
          onClick={() => {
            action.run()
            dismissToast(id)
          }}
          className="no-drag shrink-0 font-medium text-accent-text hover:underline"
        >
          {action.label}
        </button>
      )}
    </div>
  )
}

/** Something Kuro has to say about what the website shows. */
export function SiteNote({ onDismiss, actions, children }: { onDismiss?: () => void; actions?: ReactNode; children: ReactNode }) {
  return (
    <div role="status" className="flex min-h-12 shrink-0 items-center gap-4 border-b border-line bg-raised py-2 pr-3 pl-5 text-[0.8125rem]">
      <Info size={16} className="shrink-0 text-accent-text" />
      <p className="min-w-0 flex-1 leading-snug text-pretty text-muted">{children}</p>
      {actions}
      {onDismiss && <IconButton plainTooltip icon={X} label="Hide this" size="sm" onClick={onDismiss} />}
    </div>
  )
}
