/** Who is behind this website, and where its comics come from. */

import { ExternalLink, Plug } from 'lucide-react'
import { openWebsite } from '@/lib/actions'
import { navigation } from '@/lib/navigation'
import { Group, Row } from '@/pages/settings/parts'
import { Button } from '@/ui/Button'
import { useSite } from '../site'

const PROJECT = 'https://github.com/RH8000/kuro'

export default function ThisWebsite() {
  const { operator, contact } = useSite()
  return (
    <>
      <Group title="This website">
        <Row
          label={operator ? `Run by ${operator}` : 'Who runs it'}
          hint={contact ? `You can reach them at ${contact}, also to have a comic of yours taken out.` : 'They haven’t said how to reach them.'}
          keywords="contact operator owner imprint removal copyright"
        />
        <Row label="Where the manga comes from" hint="Kuro is independent and not run by, or endorsed by, any of its sources. Each of them is credited there, with the reason why its comics may be shown." keywords="credit source mangadex">
          <Button size="sm" icon={Plug} onClick={() => navigation.go({ page: 'sources' })}>
            Sources
          </Button>
        </Row>
      </Group>
      <Group title="On your computer">
        <Row label="Kuro for Windows" hint="Reads comic files of your own, works without a connection, and keeps everything on your computer." keywords="app desktop download github code">
          <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void openWebsite(PROJECT)}>
            See it on GitHub
          </Button>
        </Row>
      </Group>
    </>
  )
}
