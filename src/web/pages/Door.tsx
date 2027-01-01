/** What somebody sees who isn't in yet: a place for an invitation, or for a name and a password. */

import { RotateCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { APP_NAME, APP_NAME_JA, APP_TAGLINE } from '@shared/app-info'
import type { Hello } from '@shared/web-api'
import { Logo } from '@/components/Logo'
import { Button } from '@/ui/Button'
import { CodeField, Form, RecoverForm, RecoveryCode, SignInForm } from '../account/forms'
import { ask } from '../requests'
import { startOver, useSite } from '../site'

interface DoorProps {
  /** Why the way in that was tried first didn't work. */
  problem: string | null
  /** An invitation from the address. */
  invited: string | null
  onIn: (hello: Hello) => Promise<void>
}

type Way = 'invitation' | 'signIn' | 'recover'

export default function Door({ problem, invited, onIn }: DoorProps) {
  const { access, operator, contact } = useSite()
  const isInvited = access === 'invite'
  const [way, setWay] = useState<Way>(isInvited && window.location.pathname !== '/sign-in' ? 'invitation' : 'signIn')
  const [recovery, setRecovery] = useState<string | null>(null)

  const content = (): ReactNode => {
    if (recovery) return <RecoveryCode code={recovery} onDone={() => startOver('/')} />
    if (way === 'recover') return <RecoverForm onBack={() => setWay('signIn')} onRecovered={setRecovery} />
    if (way === 'invitation') return <InvitationForm invited={invited} problem={problem} onIn={onIn} />
    return <SignInForm canBring={false} onForgotten={() => setWay('recover')} />
  }

  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex min-h-full w-full max-w-104 flex-col justify-center px-5 py-12">
        <div className="mb-7 flex flex-col items-center text-center">
          <Logo size={64} />
          <h1 className="mt-4 flex items-baseline gap-2.5 text-2xl font-semibold tracking-tight">
            {APP_NAME}
            <span lang="ja" className="text-lg font-medium text-muted">
              {APP_NAME_JA}
            </span>
          </h1>
          <p className="mt-1 text-sm text-muted">{APP_TAGLINE}</p>
        </div>

        {/* Somebody who could just walk in, if only the server had let them. */}
        {problem && !isInvited && (
          <div className="mb-4 rounded-2xl border border-line-strong bg-surface p-5">
            <p role="alert" className="text-sm leading-relaxed">
              {problem}
            </p>
            <Button icon={RotateCw} className="mt-4" onClick={() => window.location.reload()}>
              Try again
            </Button>
          </div>
        )}

        <section className="rounded-2xl border border-line-strong bg-surface p-6 shadow-pop max-sm:p-5">
          <h2 className="mb-4 text-lg font-semibold tracking-tight">{recovery ? 'Your new recovery code' : way === 'recover' ? 'Set a new password' : way === 'signIn' ? 'Sign in' : 'You need an invitation'}</h2>
          {content()}
        </section>

        {!recovery && (
          <p className="mt-5 text-center text-[0.8125rem] text-muted">
            {way === 'invitation' ? (
              <TextButton onClick={() => setWay('signIn')}>I have an account already</TextButton>
            ) : isInvited ? (
              <TextButton onClick={() => setWay('invitation')}>I have an invitation</TextButton>
            ) : (
              !problem && <TextButton onClick={() => startOver('/')}>Read without an account</TextButton>
            )}
          </p>
        )}
        {(operator ?? contact) && (
          <p className="mt-8 text-center text-xs leading-relaxed text-faint">
            This website is run by {operator ?? 'somebody you can reach'}
            {contact && ` ${operator ? '(' : 'at '}${contact}${operator ? ')' : ''}`}.
          </p>
        )}
      </main>
    </div>
  )
}

const TextButton = ({ onClick, children }: { onClick: () => void; children: string }) => (
  <button type="button" onClick={onClick} className="rounded font-medium text-accent-text underline-offset-3 hover:underline">
    {children}
  </button>
)

function InvitationForm({ invited, problem, onIn }: DoorProps) {
  const [code, setCode] = useState(problem ? '' : (invited ?? ''))
  return (
    <Form
      label="Come in"
      disabled={!code.trim()}
      onSend={async () => {
        const hello = await ask('account.start', { invite: code })
        window.history.replaceState(null, '', '/')
        await onIn(hello)
      }}
    >
      <p className="text-sm leading-relaxed text-muted">
        {problem ?? 'Only people who have been invited can read here. Somebody who runs this website can give you a code or a link.'}
      </p>
      <CodeField label="Invitation" value={code} onChange={setCode} autoFocus />
    </Form>
  )
}
