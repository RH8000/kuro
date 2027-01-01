/** Titles that are kept out of the catalogue because somebody with a say in them has asked for that. */

import { useQuery } from '@tanstack/react-query'
import { Ban, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { formatRelative } from '@shared/format'
import type { HiddenTitle } from '@shared/web-api'
import { queryClient } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { EmptyState, ErrorState } from '@/ui/Feedback'
import { Field, TextInput } from '@/ui/Field'
import { Form } from '../account/forms'
import { routeAt } from '../address'
import { ask } from '../requests'

const KEY = ['admin', 'hidden']

/** People paste the address of a title's page, as they see it. */
function idIn(text: string): string {
  const url = URL.parse(text.trim(), window.location.origin)
  const route = url && routeAt(url)
  return route?.page === 'manga' ? route.id : text.trim()
}

export function LeftOut() {
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => ask('admin.hidden'), staleTime: 10_000 })
  const [address, setAddress] = useState('')
  const [reason, setReason] = useState('')

  const show = async ({ sourceId, key, title }: HiddenTitle) => {
    const list = await attempt(ask('admin.show', { sourceId, key }))
    if (!list) return
    queryClient.setQueryData(KEY, list)
    toast.success(`${title || 'The title'} comes back`, { body: 'Kuro takes it in again with its next look at the source.' })
  }

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data) return <Loading />
  return (
    <div className="grid grid-cols-1 items-start gap-6 @min-[60rem]/shell:grid-cols-[22rem_minmax(0,1fr)]">
      <section className="rounded-card border border-line bg-surface p-5">
        <h3 className="mb-1 text-[0.9375rem] font-semibold tracking-tight">Leave something out</h3>
        <p className="mb-4 text-[0.8125rem] leading-relaxed text-muted">For when the people a comic belongs to don’t want it here. It disappears for everybody, and stays away.</p>
        <Form
          label="Leave it out"
          disabled={!address.trim()}
          onSend={async () => {
            queryClient.setQueryData(KEY, await ask('admin.hide', { id: idIn(address), reason }))
            setAddress('')
            setReason('')
            toast.success('It is left out from now on')
          }}
        >
          <Field label="Address of its page here">{(id) => <TextInput id={id} value={address} placeholder={`${window.location.origin}/manga/…`} onChange={(event) => setAddress(event.target.value)} />}</Field>
          <Field label="Reason" hint="Only people who run this website see it.">
            {(id) => <TextInput id={id} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />}
          </Field>
        </Form>
      </section>
      {data.length === 0 ? (
        <EmptyState icon={Ban} title="Nothing is left out" className="rounded-card border border-line bg-surface py-14" />
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {data.map((entry) => (
            <li key={`${entry.sourceId}/${entry.key}`} className="flex items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{entry.title || entry.key}</p>
                <p className="text-xs leading-relaxed text-faint">{[entry.sourceId, formatRelative(entry.at), entry.reason].filter(Boolean).join(' · ')}</p>
              </div>
              <Button size="sm" variant="ghost" icon={Undo2} onClick={() => void show(entry)}>
                Show again
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
