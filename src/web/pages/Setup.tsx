/** Makes somebody the one who runs the website, once, with the code that only the server's own output has. */

import { ShieldCheck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Page } from '@/components/Page'
import { useIsAdmin, useIsGuest } from '@/lib/account'
import { navigation } from '@/lib/navigation'
import { toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { EmptyState } from '@/ui/Feedback'
import { ClaimForm, CodeField, Form, RecoveryCode } from '../account/forms'
import { ask } from '../requests'
import { setAccount, useSite } from '../site'

export default function Setup() {
  const needsAdmin = useSite((state) => state.needsAdmin)
  const isAdmin = useIsAdmin()
  const isGuest = useIsGuest()
  const [recovery, setRecovery] = useState<string | null>(null)
  const [code, setCode] = useState('')

  if (isAdmin || !needsAdmin) {
    return (
      <EmptyState
        className="pt-60"
        icon={ShieldCheck}
        title={isAdmin ? 'You run this website' : 'This website is set up already'}
        actions={
          <Button variant="primary" onClick={() => navigation.replace(isAdmin ? { page: 'admin', section: 'sources' } : { page: 'home' })}>
            {isAdmin ? 'Open the administration' : 'Go to Home'}
          </Button>
        }
      >
        {isAdmin ? 'Sources, people and everything else are looked after from there.' : 'Somebody runs it. They can let others help them, in the administration.'}
      </EmptyState>
    )
  }

  const step = recovery ? 2 : isGuest ? 1 : 3
  const content: Record<number, { title: string; body: ReactNode }> = {
    1: { title: 'Make your account', body: <ClaimForm label="Go on" onClaimed={setRecovery} /> },
    2: { title: 'Keep the recovery code', body: <RecoveryCode code={recovery ?? ''} onDone={() => setRecovery(null)} /> },
    3: {
      title: 'Show that the server is yours',
      body: (
        <Form
          label="Run this website"
          disabled={!code.trim()}
          onSend={async () => {
            setAccount(await ask('account.becomeAdmin', { code }))
            useSite.setState({ needsAdmin: false })
            toast.success('You run this website now')
            navigation.replace({ page: 'admin', section: 'sources' })
          }}
        >
          <p className="text-sm leading-relaxed text-muted">The server has written a code into its output when it started. It makes a new one each time, for as long as nobody runs the website.</p>
          <CodeField value={code} onChange={setCode} autoFocus />
        </Form>
      )
    }
  }
  const { title, body } = content[step]!

  return (
    <Page title="Set up this website" ja="初期設定" description="Nobody runs it yet. Three steps, and it is you." className="max-w-160">
      <section className="rounded-2xl border border-line bg-surface p-6 max-sm:p-5">
        <p className="text-xs font-medium text-faint">Step {step} of 3</p>
        <h2 className="mt-0.5 mb-4 text-lg font-semibold tracking-tight">{title}</h2>
        {body}
      </section>
    </Page>
  )
}
