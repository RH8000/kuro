import { useQuery } from '@tanstack/react-query'
import { Copy, Ticket, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatRelative } from '@shared/format'
import type { Invite } from '@shared/web-api'
import { copyText } from '@/lib/actions'
import { queryClient } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Select } from '@/ui/Controls'
import { Loading } from '@/ui/Drops'
import { Badge, EmptyState, ErrorState } from '@/ui/Feedback'
import { TextInput } from '@/ui/Field'
import { ask } from '../requests'
import { useSite } from '../site'

const KEY = ['admin', 'invites']
const DAYS = [
  { value: '1', label: 'For a day' },
  { value: '7', label: 'For a week' },
  { value: '30', label: 'For a month' },
  { value: '365', label: 'For a year' }
] as const
type Days = (typeof DAYS)[number]['value']

const linkTo = ({ code }: Invite): string => `${window.location.origin}/join/${code}`

export function Invitations() {
  const access = useSite((state) => state.access)
  const { data, dataUpdatedAt: now, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => ask('admin.invites'), staleTime: 10_000 })
  const [note, setNote] = useState('')
  const [days, setDays] = useState<Days>('7')

  const invite = async () => {
    const list = await attempt(ask('admin.invite', { note, days: Number(days) }))
    if (!list) return
    queryClient.setQueryData(KEY, list)
    setNote('')
    if (list[0]) void copyText(linkTo(list[0]), 'Invitation')
  }
  const withdraw = async ({ code }: Invite) => {
    const list = await attempt(ask('admin.withdrawInvite', { code }))
    if (list) queryClient.setQueryData(KEY, list)
  }

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data) return <Loading />
  return (
    <>
      <p className="mb-5 max-w-2xl text-sm leading-relaxed text-muted">
        {access === 'open'
          ? 'Everybody can come in at the moment, so nobody needs an invitation. To let in only people you know, start the server with KURO_ACCESS=invite.'
          : 'Only people with an invitation can come in. Each of them works once.'}
      </p>
      <form
        className="mb-6 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void invite()
        }}
      >
        <TextInput value={note} maxLength={100} onChange={(event) => setNote(event.target.value)} placeholder="Who it is for" aria-label="Who the invitation is for" className="grow basis-52 sm:max-w-80" />
        <Select label="How long it works" value={days} options={DAYS} onChange={setDays} className="w-40" />
        <Button submit variant="primary" icon={Ticket}>
          Make an invitation
        </Button>
      </form>
      {data.length === 0 ? (
        <EmptyState icon={Ticket} title="No invitations" className="rounded-card border border-line bg-surface py-14">
          Make one, and send the link to whoever you would like to have here.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {data.map((entry) => {
            const isOver = entry.usedBy === null && entry.expiresAt < now
            return (
              <li key={entry.code} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium">
                    <span className="selectable font-mono text-[0.8125rem]">{entry.code}</span>
                    {entry.usedBy ? <Badge tone="success">Used by {entry.usedBy}</Badge> : isOver && <Badge>Too late</Badge>}
                  </p>
                  <p className="truncate text-xs text-faint">
                    {[entry.note, entry.usedAt ? `used ${formatRelative(entry.usedAt)}` : isOver ? null : `works until ${new Date(entry.expiresAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                {!entry.usedBy && !isOver && (
                  <Button size="sm" icon={Copy} onClick={() => void copyText(linkTo(entry))}>
                    Copy link
                  </Button>
                )}
                <IconButton icon={Trash2} label={entry.usedBy || isOver ? 'Remove from this list' : 'Withdraw'} size="sm" onClick={() => void withdraw(entry)} />
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
