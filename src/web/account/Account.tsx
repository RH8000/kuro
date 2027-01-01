/** The account behind a library: who can open it, from where, and how it can be taken along. */

import { useQuery } from '@tanstack/react-query'
import { KeyRound, LogIn, LogOut, MonitorSmartphone, Smartphone, UserRoundPlus } from 'lucide-react'
import { useState } from 'react'
import { formatRelative } from '@shared/format'
import type { Account as AccountFacts, SignedInDevice } from '@shared/web-api'
import { useSession } from '@/lib/account'
import { confirm } from '@/lib/dialogs'
import { queryClient, useCollections, useLibrary } from '@/lib/query'
import { attempt, toast } from '@/lib/toast'
import { Group, Row, Searchable } from '@/pages/settings/parts'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Badge } from '@/ui/Feedback'
import { install, isApple, useInstall } from '../install'
import { ask } from '../requests'
import { setAccount, startOver } from '../site'
import { ClaimForm, Form, NameField, PasswordField, RecoverForm, RecoveryCode, SignInForm } from './forms'

export default function Account() {
  const account = useSession((state) => state.account)
  // Kept here, because a guest who has just become somebody is shown another page below.
  const [code, setCode] = useState<string | null>(null)
  if (!account) return null
  return (
    <>
      {account.name === null ? <Guest onClaimed={setCode} /> : <Named account={account} name={account.name} />}
      <Install isGuest={account.name === null} />
      <Dialog open={code !== null} onClose={() => setCode(null)} title="Keep this code" sticky className="max-w-md">
        {code && <RecoveryCode code={code} onDone={() => setCode(null)} />}
      </Dialog>
    </>
  )
}

// ─── Guests ─────────────────────────────────────────────────────────────────

function Guest({ onClaimed }: { onClaimed: (code: string) => void }) {
  const { data: library = [] } = useLibrary()
  const { data: collections = [] } = useCollections()
  const [open, setOpen] = useState<'claim' | 'signIn' | 'recover' | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const canBring = library.length + collections.length > 0

  const close = () => {
    setOpen(null)
    // Somebody has been let in to another library, and this page still shows the old one.
    if (recovery) startOver('/')
    setRecovery(null)
  }
  const forget = async () => {
    const answer = await confirm({
      title: 'Delete this library?',
      body: 'Everything in it goes: series, places in chapters, collections, history and settings. This can’t be undone.',
      confirmLabel: 'Delete it',
      danger: true
    })
    if (answer && (await attempt(ask('account.signOut').then(() => true)))) startOver('/', 'The library is gone. This is a new one.')
  }

  return (
    <>
      <Group title="Your library">
        <Row label="You are reading as a guest" hint="This library can only be opened in this browser, and it is deleted once nobody has done so for half a year. With a name and a password it stays, and you can open it anywhere." keywords="account register sign up password name keep sync">
          <Button size="sm" variant="primary" icon={UserRoundPlus} onClick={() => setOpen('claim')}>
            Keep this library
          </Button>
        </Row>
        <Row label="You have an account already" hint="Your library opens here as well." keywords="sign in log in login">
          <Button size="sm" icon={LogIn} onClick={() => setOpen('signIn')}>
            Sign in
          </Button>
        </Row>
        <Row label="Delete this library" hint="For a browser that isn’t yours." keywords="sign out remove erase">
          <Button size="sm" variant="danger" onClick={() => void forget()}>
            Delete
          </Button>
        </Row>
      </Group>

      <Dialog open={recovery !== null} onClose={close} title="Keep this code" sticky className="max-w-md">
        {recovery && <RecoveryCode code={recovery} onDone={close} />}
      </Dialog>
      <Dialog open={open === 'claim'} onClose={close} title="Keep this library" description="Everything stays as it is. From then on, you can sign in from anywhere." className="max-w-md">
        <ClaimForm onClaimed={onClaimed} />
      </Dialog>
      <Dialog open={open === 'signIn'} onClose={close} title="Sign in" className="max-w-md">
        <SignInForm canBring={canBring} onForgotten={() => setOpen('recover')} />
      </Dialog>
      <Dialog open={open === 'recover' && !recovery} onClose={close} title="Set a new password" className="max-w-md">
        <RecoverForm onBack={() => setOpen('signIn')} onRecovered={setRecovery} />
      </Dialog>
    </>
  )
}

// ─── Accounts ───────────────────────────────────────────────────────────────

type Change = 'name' | 'password' | 'recovery' | 'delete'

function Named({ account, name }: { account: AccountFacts; name: string }) {
  const [change, setChange] = useState<Change | null>(null)
  const [recovery, setRecovery] = useState<string | null>(null)
  const close = () => {
    setChange(null)
    setRecovery(null)
  }
  const signOut = async () => {
    if (await attempt(ask('account.signOut').then(() => true))) startOver('/')
  }

  return (
    <>
      <Group title="Your account">
        <Row
          label={name}
          hint={`Since ${new Date(account.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}${account.role === 'admin' ? '. You run this website.' : ''}`}
          keywords="account name rename"
        >
          <Button size="sm" onClick={() => setChange('name')}>
            Change name
          </Button>
          <Button size="sm" icon={LogOut} onClick={() => void signOut()}>
            Sign out
          </Button>
        </Row>
        <Row label="Password" hint="Every other device is signed out when you change it." keywords="security">
          <Button size="sm" onClick={() => setChange('password')}>
            Change password
          </Button>
        </Row>
        <Row label="Recovery code" hint="Lets you set a new password when you have lost yours. A new code takes the place of the old one." keywords="forgotten password security">
          <Button size="sm" icon={KeyRound} onClick={() => setChange('recovery')}>
            New code
          </Button>
        </Row>
      </Group>

      <Devices />

      <Group title="Deleting it">
        <Row label="Delete your account" hint="Your library, history, statistics and settings go with it. Export your library first if you want to keep it." keywords="remove erase close">
          <Button size="sm" variant="danger" onClick={() => setChange('delete')}>
            Delete
          </Button>
        </Row>
      </Group>

      <Dialog open={change === 'name'} onClose={close} title="Change your name" className="max-w-md">
        <Rename name={name} onDone={close} />
      </Dialog>
      <Dialog open={change === 'password'} onClose={close} title="Change your password" className="max-w-md">
        <ChangePassword onDone={close} />
      </Dialog>
      <Dialog open={change === 'recovery'} onClose={close} title={recovery ? 'Keep this code' : 'New recovery code'} sticky={recovery !== null} className="max-w-md">
        {recovery ? <RecoveryCode code={recovery} onDone={close} /> : <NewRecovery onMade={setRecovery} />}
      </Dialog>
      <Dialog open={change === 'delete'} onClose={close} title="Delete your account?" description="Everything in your library goes with it. This can’t be undone." className="max-w-md">
        <DeleteAccount />
      </Dialog>
    </>
  )
}

function Rename({ name, onDone }: { name: string; onDone: () => void }) {
  const [next, setNext] = useState(name)
  const [password, setPassword] = useState('')
  return (
    <Form
      label="Change name"
      disabled={!password || !next.trim() || next.trim() === name}
      onSend={async () => {
        setAccount(await ask('account.rename', { name: next, password }))
        toast.success('You have a new name')
        onDone()
      }}
    >
      <NameField label="New name" value={next} onChange={setNext} autoFocus />
      <PasswordField value={password} onChange={setPassword} />
    </Form>
  )
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [next, setNext] = useState('')
  return (
    <Form
      label="Change password"
      disabled={!password || !next}
      onSend={async () => {
        await ask('account.changePassword', { password, next })
        void queryClient.invalidateQueries({ queryKey: ['devices'] })
        toast.success('You have a new password')
        onDone()
      }}
    >
      <PasswordField label="Current password" value={password} onChange={setPassword} autoFocus />
      <PasswordField isNew label="New password" value={next} onChange={setNext} hint="At least 8 characters." />
    </Form>
  )
}

function NewRecovery({ onMade }: { onMade: (code: string) => void }) {
  const [password, setPassword] = useState('')
  return (
    <Form label="Make a new code" disabled={!password} onSend={async () => onMade((await ask('account.newRecovery', { password })).recovery)}>
      <PasswordField value={password} onChange={setPassword} autoFocus hint="The code you have now stops working." />
    </Form>
  )
}

function DeleteAccount() {
  const [password, setPassword] = useState('')
  return (
    <Form
      label="Delete everything"
      disabled={!password}
      onSend={async () => {
        await ask('account.delete', { password })
        startOver('/', 'Your account is deleted.')
      }}
    >
      <PasswordField value={password} onChange={setPassword} autoFocus />
    </Form>
  )
}

function Devices() {
  const { data: devices = [] } = useQuery({ queryKey: ['devices'], queryFn: () => ask('account.devices'), staleTime: 60_000 })
  const end = async (device: SignedInDevice | null) => {
    const left = await attempt(ask('account.endDevice', { id: device?.id ?? null }))
    if (!left) return
    queryClient.setQueryData(['devices'], left)
    toast.success(device ? `${device.device} is signed out` : 'Everywhere else is signed out')
  }
  return (
    <Group
      title="Where you are signed in"
      actions={
        devices.length > 1 && (
          <Button size="sm" onClick={() => void end(null)}>
            Sign out everywhere else
          </Button>
        )
      }
    >
      {devices.map((device) => {
        const Icon = /Android|iPhone|iPad/.test(device.device) ? Smartphone : MonitorSmartphone
        return (
          <Searchable key={device.id} text={`device sign out session ${device.device}`} className="flex min-h-15 items-center gap-4 px-5 py-3">
            <Icon size={19} className="shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {device.device}
                {device.isCurrent && <Badge tone="success">This one</Badge>}
              </p>
              <p className="text-xs text-faint">
                {device.isCurrent ? 'Signed in' : `Last seen ${formatRelative(device.seenAt)}, signed in`} {formatRelative(device.createdAt)}
              </p>
            </div>
            {!device.isCurrent && (
              <Button size="sm" variant="ghost" onClick={() => void end(device)}>
                Sign out
              </Button>
            )}
          </Searchable>
        )
      })}
    </Group>
  )
}

// ─── As an app ──────────────────────────────────────────────────────────────

/** Some browsers can show a website without anything around it, like an app. iPhones only fill the whole screen that way. */
function Install({ isGuest }: { isGuest: boolean }) {
  const { prompt, isInstalled } = useInstall()
  const apple = isApple()
  if (isInstalled || (!prompt && !apple)) return null
  const own = isGuest ? ' It can’t see what is in this browser, so give your library a name first.' : ''
  return (
    <Group title="On this device">
      {apple ? (
        <Row
          label="Put Kuro on your Home Screen"
          hint={`Open the share menu of your browser and choose “Add to Home Screen”. Kuro then opens like an app, and the reader can fill the whole screen.${own}`}
          keywords="install app pwa fullscreen iphone ipad"
        />
      ) : (
        <Row label="Install Kuro" hint="It gets a window and an icon of its own. Nothing else changes." keywords="app pwa home screen shortcut">
          <Button size="sm" onClick={() => void install()}>
            Install
          </Button>
        </Row>
      )}
    </Group>
  )
}
