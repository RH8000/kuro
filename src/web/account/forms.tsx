/** Everything that is filled in with a name and a password: at the door, in the settings, and while setting up. */

import { Copy, Eye, EyeOff, FileDown } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { APP_NAME } from '@shared/app-info'
import { copyText } from '@/lib/actions'
import { messageOf } from '@/lib/api'
import { Button } from '@/ui/Button'
import { Checkbox } from '@/ui/Controls'
import { Field, TextInput } from '@/ui/Field'
import { ask } from '../requests'
import { setAccount, startOver } from '../site'

interface FormProps {
  /** What the button says. */
  label: string
  disabled?: boolean
  /** Failures are shown below the fields, in the words of the server. */
  onSend: () => Promise<void>
  /** Goes beside the button. */
  aside?: ReactNode
  children: ReactNode
}

export function Form({ label, disabled, onSend, aside, children }: FormProps) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || disabled) return
    setBusy(true)
    setProblem(null)
    try {
      await onSend()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void send(event)} noValidate className="flex flex-col gap-4">
      {children}
      {problem && (
        <p role="alert" className="rounded-[10px] bg-danger/10 px-3 py-2 text-[0.8125rem] leading-relaxed text-danger">
          {problem}
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{aside}</div>
        <Button submit variant="primary" busy={busy} disabled={disabled} className="max-sm:grow">
          {label}
        </Button>
      </div>
    </form>
  )
}

interface TextProps {
  value: string
  onChange: (value: string) => void
  label?: string
  hint?: string
  autoFocus?: boolean
}

export function NameField({ value, onChange, label = 'Name', hint, autoFocus }: TextProps) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <TextInput id={id} name="username" value={value} maxLength={60} autoComplete="username" autoCapitalize="none" autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  )
}

export function PasswordField({ value, onChange, label = 'Password', hint, autoFocus, isNew }: TextProps & { isNew?: boolean }) {
  const [shown, setShown] = useState(false)
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="relative">
          <TextInput
            id={id}
            name={isNew ? 'new-password' : 'password'}
            type={shown ? 'text' : 'password'}
            value={value}
            maxLength={200}
            autoComplete={isNew ? 'new-password' : 'current-password'}
            autoCapitalize="none"
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            className="pr-10"
          />
          <button
            type="button"
            aria-label={shown ? 'Hide the password' : 'Show the password'}
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
            className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-faint hover:text-ink"
          >
            {shown ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      )}
    </Field>
  )
}

export const CodeField = ({ value, onChange, label = 'Code', hint, autoFocus }: TextProps) => (
  <Field label={label} hint={hint}>
    {(id) => (
      <TextInput
        id={id}
        value={value}
        maxLength={80}
        autoCapitalize="characters"
        autoFocus={autoFocus}
        placeholder="XXXX-XXXX-XXXX"
        onChange={(event) => onChange(event.target.value)}
        className="font-mono tracking-wider uppercase placeholder:tracking-wider"
      />
    )}
  </Field>
)

// ─── Accounts ───────────────────────────────────────────────────────────────

/** Gives the library in this browser a name and a password. */
export function ClaimForm({ label = 'Keep this library', onClaimed }: { label?: string; onClaimed: (recovery: string) => void }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  return (
    <Form
      label={label}
      disabled={!name.trim() || !password}
      onSend={async () => {
        const { account, recovery } = await ask('account.claim', { name, password })
        setAccount(account)
        onClaimed(recovery)
      }}
    >
      <NameField value={name} onChange={setName} autoFocus hint="What you sign in with. Nobody but whoever runs this website gets to see it." />
      <PasswordField isNew value={password} onChange={setPassword} hint="At least 8 characters. A few words in a row are easy to remember and hard to guess." />
    </Form>
  )
}

interface SignInProps {
  /** There is something in this browser that could come along. */
  canBring: boolean
  onForgotten: () => void
}

export function SignInForm({ canBring, onForgotten }: SignInProps) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [bring, setBring] = useState(true)
  return (
    <Form
      label="Sign in"
      disabled={!name.trim() || !password}
      aside={
        <button type="button" onClick={onForgotten} className="text-[0.8125rem] text-muted underline-offset-3 hover:text-ink hover:underline">
          Forgotten your password?
        </button>
      }
      onSend={async () => {
        const { message } = await ask('account.signIn', { name, password, bring: canBring && bring })
        startOver('/', message)
      }}
    >
      <NameField value={name} onChange={setName} autoFocus />
      <PasswordField value={password} onChange={setPassword} />
      {canBring && (
        <div className="rounded-xl border border-line bg-bg/40 px-3.5 py-3">
          <Checkbox checked={bring} onChange={setBring} label="Bring along the library in this browser">
            Bring along what is in this browser
          </Checkbox>
          <p className="mt-1.5 pl-7 text-xs leading-relaxed text-faint">
            {bring ? 'Its series, collections and places in chapters are added to your library. The reading history isn’t.' : 'It is deleted when you sign in.'}
          </p>
        </div>
      )}
    </Form>
  )
}

/** A new password for somebody who has kept the code from when the account was made. */
export function RecoverForm({ onBack, onRecovered }: { onBack: () => void; onRecovered: (recovery: string) => void }) {
  const [name, setName] = useState('')
  const [recovery, setRecovery] = useState('')
  const [password, setPassword] = useState('')
  return (
    <Form
      label="Set the new password"
      disabled={!name.trim() || !recovery.trim() || !password}
      aside={
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
      }
      onSend={async () => {
        const answer = await ask('account.recover', { name, recovery, password })
        onRecovered(answer.recovery)
      }}
    >
      <NameField value={name} onChange={setName} autoFocus />
      <CodeField label="Recovery code" value={recovery} onChange={setRecovery} hint="You were given it together with your account." />
      <PasswordField isNew label="New password" value={password} onChange={setPassword} hint="Every device that is signed in now is signed out." />
    </Form>
  )
}

/** Shows a code that nobody can look up again, and only goes on once it has been kept. */
export function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [kept, setKept] = useState(false)
  const save = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([`Recovery code for ${APP_NAME} (${window.location.host})\n\n${code}\n`], { type: 'text/plain' }))
    link.download = `${APP_NAME} recovery code.txt`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-muted">
        Kuro doesn’t know your e-mail address, so it can’t send you a new password. If you lose yours, this code is the only way back into your library. It is shown just this once.
      </p>
      <output className="selectable rounded-xl border border-line-strong bg-bg/60 px-3 py-4 text-center font-mono text-[1.0625rem] font-medium tracking-[0.08em] break-words">{code}</output>
      <div className="flex flex-wrap gap-2">
        <Button icon={Copy} className="grow" onClick={() => void copyText(code, 'Code')}>
          Copy
        </Button>
        <Button icon={FileDown} className="grow" onClick={save}>
          Save as a file
        </Button>
      </div>
      <Checkbox checked={kept} onChange={setKept} label="I have kept the code" className="mt-1">
        I have kept it somewhere safe
      </Checkbox>
      <Button variant="primary" disabled={!kept} onClick={onDone}>
        Go on
      </Button>
    </div>
  )
}
