/** What whoever runs the website looks after. */

import { ShieldCheck } from 'lucide-react'
import type { ComponentType } from 'react'
import { Page } from '@/components/Page'
import { useIsAdmin } from '@/lib/account'
import { navigation } from '@/lib/navigation'
import { Button } from '@/ui/Button'
import { Segmented } from '@/ui/Controls'
import { EmptyState } from '@/ui/Feedback'
import { Invitations } from './Invitations'
import { LeftOut } from './LeftOut'
import { People } from './People'
import { Sources } from './Sources'

const SECTIONS: { value: string; label: string; content: ComponentType }[] = [
  { value: 'sources', label: 'Sources', content: Sources },
  { value: 'titles', label: 'Left out', content: LeftOut },
  { value: 'people', label: 'People', content: People },
  { value: 'invitations', label: 'Invitations', content: Invitations }
]

export default function Admin({ section }: { section: string }) {
  const isAdmin = useIsAdmin()
  if (!isAdmin) {
    return (
      <EmptyState className="pt-60" icon={ShieldCheck} title="This is for whoever runs the website" actions={<Button onClick={() => navigation.replace({ page: 'home' })}>Go to Home</Button>}>
        Sign in with an account that may look after it.
      </EmptyState>
    )
  }
  const open = SECTIONS.find(({ value }) => value === section) ?? SECTIONS[0]!
  const Content = open.content
  return (
    <Page title="Administration" ja="管理" className="max-w-300">
      <div className="-mx-(--k-gutter) mb-7 overflow-x-auto px-(--k-gutter) no-scrollbar">
        <Segmented label="Section" value={open.value} options={SECTIONS} onChange={(value) => navigation.replace({ page: 'admin', section: value })} />
      </div>
      <Content />
    </Page>
  )
}
