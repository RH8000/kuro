import { Plus } from 'lucide-react'
import { create } from 'zustand'
import { SUGGESTIONS, type Suggestion } from '@shared/suggestions'
import type { SourceInfo } from '@shared/types'
import { HiddenNote } from '@/components/HiddenNote'
import { SectionTitle } from '@/components/Row'
import { call } from '@/lib/api'
import { navigation } from '@/lib/navigation'
import { queryClient } from '@/lib/query'
import { useSection } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { useWindow } from '@/lib/window'
import { Button } from '@/ui/Button'

/** The one that is being added. Kept outside the page, because that goes on when someone leaves it. */
const useAdding = create<{ name: string | null }>()(() => ({ name: null }))

const hostOf = (address: string | null): string | null => URL.parse(address ?? '')?.hostname.replace(/^www\./, '') ?? null

async function add({ name, address }: Suggestion): Promise<void> {
  const problem = `${name} could not be added`
  useAdding.setState({ name })
  try {
    const draft = await attempt(call('sources.look', { text: address }), problem)
    if (!draft) return
    if (!draft.sample?.pages) {
      void call('sources.stopLooking', { keep: false }).catch(() => undefined)
      toast.error(new Error('Kuro found no pages on its website this time. Try again later.'), problem)
      return
    }
    const added = await attempt(call('sources.add', { token: draft.token, name: draft.name }), problem)
    if (!added) return
    queryClient.setQueryData(['sources'], added.sources)
    const { id, mangaId } = added
    toast.success(`${name} added to your sources`, {
      action: { label: 'Open it', run: () => (mangaId ? navigation.openManga(mangaId) : navigation.go({ page: 'source', sourceId: id, text: '' })) }
    })
  } finally {
    useAdding.setState({ name: null })
  }
}

/** Webcomics that Kuro can read already, for people who have no address at hand. */
export function Suggestions({ own }: { own: SourceInfo[] }) {
  const { contentFilter } = useSection('sources')
  const adding = useAdding((state) => state.name)
  const progress = useWindow((state) => state.tasks.source)
  const hosts = new Set(own.map(({ homepage }) => hostOf(homepage)))
  const missing = SUGGESTIONS.filter(({ address }) => !hosts.has(hostOf(address)))
  const shown = missing.filter(({ rating }) => rating === 'everyone' || contentFilter === 'teen')
  const hidden = missing.length - shown.length
  if (missing.length === 0) return null
  return (
    <section>
      <SectionTitle title="Ready to add" ja="おすすめ" subtitle="Webcomics that their creators put online for free, in English. One click, and Kuro works out how to read them." />
      {shown.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((suggestion) => {
            const { name, by, description } = suggestion
            const busy = adding === name
            return (
              <li key={name} className="flex items-start gap-4 rounded-card border border-line bg-surface p-4">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold">{name}</h3>
                  <p className="truncate text-xs text-faint">{by}</p>
                  <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted">{description}</p>
                  {busy && (
                    <p role="status" className="mt-2 truncate text-xs text-accent-text">
                      {progress?.label || 'Looking around on its website'}
                    </p>
                  )}
                </div>
                <Button size="sm" icon={Plus} busy={busy} disabled={adding !== null} aria-label={`Add ${name}`} onClick={() => void add(suggestion)}>
                  Add
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <HiddenNote hidden={hidden > 0 ? { count: hidden, titles: [] } : null} className={shown.length > 0 ? 'mt-3' : undefined} />
    </section>
  )
}
