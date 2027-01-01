import { RotateCw } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import type { PageSize, Slot } from '@shared/spreads'
import { Drops } from '@/ui/Drops'

interface PageImageProps {
  url: string
  index: number
  part?: Slot['part']
  width: number
  height: number
  filter?: string
  /** Decodes before painting, so a page that is ready never flashes. Too slow while scrolling. */
  sync?: boolean
  onSize: (index: number, size: PageSize) => void
  onFailed: (index: number) => void
  onRetry: (index: number) => void
}

/** One page. Gets its own key for every address, so trying again starts over. */
export const PageImage = memo(function PageImage({ url, index, part = 'whole', width, height, filter, sync, onSize, onFailed, onRetry }: PageImageProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  /** The same picture fetched a second time, when the first attempt broke off. */
  const [rescued, setRescued] = useState<string | null>(null)
  const investigation = useRef<AbortController | null>(null)
  useEffect(() => () => {
    investigation.current?.abort()
    if (rescued) URL.revokeObjectURL(rescued)
  }, [rescued])

  // An image element can't say why it failed, so the address is asked once more for its answer.
  const investigate = async () => {
    let reason = 'This page arrived damaged.'
    if (!rescued) {
      const controller = new AbortController()
      investigation.current = controller
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (response.ok) {
          const blob = await response.blob()
          if (!controller.signal.aborted) setRescued(URL.createObjectURL(blob))
          return
        }
        reason = await response.text()
      } catch {
        reason = 'This page could not be loaded.'
      }
      if (controller.signal.aborted) return
    }
    setMessage(reason)
    setStatus('failed')
    onFailed(index)
  }

  const split = part !== 'whole'
  return (
    <div data-page={index} data-status={status} className="relative shrink-0 overflow-hidden" style={{ width, height }}>
      {status !== 'failed' && (
        <img
          src={rescued ?? url}
          alt={`Page ${index + 1}`}
          decoding={sync ? 'sync' : 'async'}
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            setStatus('ready')
            onSize(index, { width: naturalWidth, height: naturalHeight })
          }}
          onError={() => void investigate()}
          className="absolute top-0 h-full max-w-none"
          style={{ width: split ? width * 2 : width, left: part === 'right' ? -width : 0, filter }}
        />
      )}
      {status === 'loading' && (
        // Appears after a moment, so pages that are already here don't flicker.
        <div className="absolute inset-0 grid animate-[fade-in_250ms_200ms_both] place-items-center bg-current/4">
          <div className="flex flex-col items-center gap-3">
            <Drops size={26} className="text-accent" />
            <span className="text-xs tabular-nums opacity-50">{index + 1}</span>
          </div>
        </div>
      )}
      {status === 'failed' && (
        <div className="absolute inset-0 grid place-items-center bg-current/5 p-8 text-center">
          <div className="max-w-sm">
            <p className="font-medium">Page {index + 1} didn’t load</p>
            <p className="mt-1.5 text-sm leading-relaxed opacity-65">{message}</p>
            <button
              type="button"
              onClick={() => onRetry(index)}
              className="mt-5 inline-flex h-9 items-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              <RotateCw size={15} /> Try again
            </button>
          </div>
        </div>
      )}
    </div>
  )
})
