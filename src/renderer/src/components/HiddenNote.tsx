import { ShieldCheck } from 'lucide-react'
import type { HiddenTitles } from '@shared/types'
import { showTeenTitles } from '@/lib/actions'
import { cn } from '@/lib/cn'
import { Button } from '@/ui/Button'

/** Says what the content filter keeps out where someone may be looking for it, and lets them change that on the spot. */
export function HiddenNote({ hidden, className }: { hidden: HiddenTitles | null | undefined; className?: string }) {
  if (!hidden) return null
  const { count, titles } = hidden
  const others = count - titles.length
  const more = others === 1 ? 'one more title' : `${others.toLocaleString('en')} more${titles.length ? '' : ' titles'}`
  const names = others > 0 ? [...titles, more] : titles
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!
  return (
    <div role="note" className={cn('flex items-center gap-3.5 rounded-xl border border-line bg-surface py-2 pr-2.5 pl-4 text-[0.8125rem] max-sm:flex-wrap max-sm:gap-3 max-sm:px-3.5 max-sm:py-3', className)}>
      <ShieldCheck size={16} className="shrink-0 text-accent-text" />
      <p className="min-w-0 flex-1 basis-0 leading-snug text-pretty text-muted">
        {list[0]!.toUpperCase() + list.slice(1)} {count === 1 ? 'is' : 'are'} rated Teen, and your content filter only shows titles for all ages.
      </p>
      <Button size="sm" onClick={() => void showTeenTitles()} className="max-sm:h-9 max-sm:w-full">
        Show Teen titles
      </Button>
    </div>
  )
}
