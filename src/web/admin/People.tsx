import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Ellipsis, UserRoundX, UsersRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatRelative, plural } from '@shared/format'
import type { Person } from '@shared/web-api'
import { useSession } from '@/lib/account'
import { confirm } from '@/lib/dialogs'
import { queryClient } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { Loading } from '@/ui/Drops'
import { Badge, EmptyState, ErrorState } from '@/ui/Feedback'
import { SearchInput } from '@/ui/Field'
import { openMenu } from '@/ui/Menu'
import { ask } from '../requests'

const PAGE = 50

/** Everybody with an account. Guests have no name, so there is nothing to list. */
export function People() {
  const [text, setText] = useState('')
  const [offset, setOffset] = useState(0)
  useEffect(() => setOffset(0), [text])
  const own = useSession(({ account }) => account?.id)
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'people', text, offset], queryFn: () => ask('admin.people', { text, offset }), placeholderData: keepPreviousData, staleTime: 10_000 })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'people'] })
  const setRole = async ({ id, name }: Person, role: Person['role']) => {
    if (!(await attempt(ask('admin.setRole', { id, role }).then(() => true)))) return
    toast.success(role === 'admin' ? `${name} helps run this website now` : `${name} doesn’t run this website any more`)
    await refresh()
  }
  const remove = async ({ id, name }: Person) => {
    const answer = await confirm({ title: `Delete ${name}’s account?`, body: 'The whole library goes with it. This can’t be undone.', confirmLabel: 'Delete', danger: true })
    if (!answer || !(await attempt(ask('admin.deletePerson', { id }).then(() => true)))) return
    toast.info(`${name}’s account is deleted`)
    await refresh()
  }

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data) return <Loading />
  const { items, total } = data
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={text} onChange={setText} placeholder="Find somebody" aria-label="Find somebody" className="w-full max-w-72" />
        <span className="text-[0.8125rem] text-muted">{plural(total, 'account')}</span>
      </div>
      {items.length === 0 ? (
        <EmptyState icon={UsersRound} title={text ? 'Nobody by that name' : 'Nobody has an account yet'} />
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {items.map((person) => (
            <li key={person.id} className="flex items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium">
                  <span className="truncate">{person.name}</span>
                  {person.role === 'admin' && <Badge tone="accent">Runs this website</Badge>}
                  {person.id === own && <Badge>You</Badge>}
                </p>
                <p className="text-xs text-faint">
                  Here {formatRelative(person.seenAt)}, since {formatRelative(person.createdAt)}
                </p>
              </div>
              <IconButton
                icon={Ellipsis}
                label={`More for ${person.name}`}
                size="sm"
                onClick={(event) =>
                  openMenu(event, () => [
                    person.role === 'admin'
                      ? { label: 'Stop running this website', onSelect: () => void setRole(person, 'reader') }
                      : { label: 'Let them run this website too', onSelect: () => void setRole(person, 'admin') },
                    { type: 'separator' },
                    { label: 'Delete account…', icon: UserRoundX, danger: true, disabled: person.id === own, onSelect: () => void remove(person) }
                  ])
                }
              />
            </li>
          ))}
        </ul>
      )}
      {total > PAGE && (
        <div className="mt-4 flex items-center justify-center gap-3 text-[0.8125rem] text-muted">
          <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Back
          </Button>
          {offset + 1}–{Math.min(total, offset + PAGE)} of {total.toLocaleString('en')}
          <Button size="sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
            Next
          </Button>
        </div>
      )}
    </>
  )
}
