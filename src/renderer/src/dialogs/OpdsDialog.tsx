import { useState } from 'react'
import { catalogueAddress, KEY_PLACE, OPDS_SERVERS, separateKey, serverOf, withScheme, type OpdsServerId } from '@shared/opds-servers'
import type { SourceStatus } from '@shared/types'
import { call } from '@/lib/api'
import { closeDialog } from '@/lib/dialogs'
import { queryClient, useSources } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Chip } from '@/ui/Controls'
import { Dialog } from '@/ui/Dialog'
import { Field, TextInput } from '@/ui/Field'

export function OpdsDialog({ open, sourceId }: { open: boolean; sourceId: string | null }) {
  const { data: sources = [] } = useSources()
  const existing = sources.find((source) => source.id === sourceId)
  const { config } = existing ?? {}
  const [kind, setKind] = useState<OpdsServerId>(config?.url ? serverOf(config.url) : 'komga')
  const [name, setName] = useState(existing?.name ?? '')
  const [url, setUrl] = useState(config?.url ?? '')
  const [username, setUsername] = useState(config?.username ?? '')
  const [password, setPassword] = useState('')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<SourceStatus | null>(null)
  /** Saving again after a failed check should change the same entry, not add another. */
  const [savedId, setSavedId] = useState(sourceId)

  const server = OPDS_SERVERS.find((entry) => entry.id === kind)!
  const address = url.trim() ? catalogueAddress(kind, url) : ''
  const pastedKey = separateKey(withScheme(address)).key
  const wantsKey = server.signIn === 'key' || pastedKey !== null || address.includes(KEY_PLACE)
  const complete = address !== '' && (!wantsKey || !!key.trim() || pastedKey !== null || !!config?.hasKey)
  const exposed = /^http:/i.test(withScheme(address)) && address !== ''

  const changeAddress = (next: string) => {
    setUrl(next)
    const found = serverOf(next)
    if (found !== 'other') setKind(found)
  }
  /** A pasted address may hold the key, which is easier to check in a field of its own. */
  const separate = () => {
    const parts = separateKey(withScheme(url.trim()))
    if (!parts.key) return
    setUrl(parts.address)
    setKey(parts.key)
  }

  const save = async () => {
    setSaving(true)
    const known = new Set(sources.map((source) => source.id))
    const called = name.trim() || (kind === 'other' ? '' : server.name)
    const result = await attempt(
      call('sources.saveOpds', {
        id: savedId,
        name: called,
        url: address,
        username: wantsKey ? '' : username.trim(),
        // Leaving a field empty keeps what is stored.
        password: wantsKey ? '' : password || (config?.hasPassword && username.trim() ? null : ''),
        key: key.trim() || null
      })
    )
    setSaving(false)
    if (!result) return
    queryClient.setQueryData(['sources'], result.sources)
    setSavedId((id) => id ?? result.sources.find((source) => !known.has(source.id))?.id ?? null)
    if (result.status.ok) {
      closeDialog()
      toast.success(`Connected to ${called || 'your catalogue'}`)
    } else setStatus(result.status)
  }

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title={existing ? 'Edit catalogue' : 'Add a catalogue'}
      ja="カタログ"
      description="Read from a comic server that you run yourself, or that someone has given you access to."
      footer={
        <>
          <Button variant="ghost" onClick={closeDialog}>
            {status ? 'Keep anyway' : 'Cancel'}
          </Button>
          <Button variant="primary" busy={saving} disabled={!complete} onClick={() => void save()}>
            {status ? 'Try again' : 'Connect'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (complete) void save()
        }}
      >
        <div className="flex flex-col gap-2 sm:col-span-2">
          <div role="group" aria-label="Kind of server" className="flex flex-wrap gap-1.5">
            {OPDS_SERVERS.map(({ id, name: label }) => (
              <Chip key={id} selected={id === kind} onClick={() => setKind(id)}>
                {label}
              </Chip>
            ))}
          </div>
          <p className="min-h-10 text-xs leading-relaxed text-faint">{server.hint}</p>
        </div>
        <Field
          label="Address"
          className="sm:col-span-2"
          error={status && !status.ok ? status.message : null}
          hint={
            address && (
              <>
                {address !== url.trim() && <span className="block break-all">Kuro will open {address}</span>}
                {exposed && 'This connection isn’t encrypted. That is fine at home, but use https:// over the internet.'}
              </>
            )
          }
        >
          {(id) => (
            <TextInput
              id={id}
              autoFocus
              placeholder={kind === 'other' ? 'https://example.com/opds' : 'For example 192.168.1.20'}
              value={url}
              onChange={(event) => changeAddress(event.target.value)}
              onBlur={separate}
            />
          )}
        </Field>
        <Field label="Name" className="sm:col-span-2">
          {(id) => <TextInput id={id} maxLength={80} placeholder={kind === 'other' ? 'Home server' : server.name} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
        {wantsKey ? (
          <Field label="API key" className="sm:col-span-2" hint="Stored encrypted by Windows, for this account only.">
            {(id) => <TextInput id={id} type="password" placeholder={config?.hasKey ? 'Unchanged' : ''} value={key} onChange={(event) => setKey(event.target.value)} />}
          </Field>
        ) : (
          <>
            <Field label="Username">{(id) => <TextInput id={id} value={username} onChange={(event) => setUsername(event.target.value)} />}</Field>
            <Field label="Password" hint="Stored encrypted by Windows, for this account only.">
              {(id) => (
                <TextInput id={id} type="password" placeholder={config?.hasPassword ? 'Unchanged' : ''} value={password} onChange={(event) => setPassword(event.target.value)} />
              )}
            </Field>
          </>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
