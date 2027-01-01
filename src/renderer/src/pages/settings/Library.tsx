import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { STATUS_LABELS } from '@shared/library-query'
import type { LibraryStatus } from '@shared/types'
import { checkForUpdates } from '@/lib/actions'
import { isWeb } from '@/lib/platform'
import { useStorage } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { useWindow } from '@/lib/window'
import { Button } from '@/ui/Button'
import { Chip, Select } from '@/ui/Controls'
import { FolderRow, Group, Row, SliderRow, ToggleRow } from './parts'

const STATUSES = Object.keys(STATUS_LABELS) as LibraryStatus[]
const NONE = 'none'

export function Library() {
  const { addStatus } = useSection('library')
  const { automatic, statuses } = useSection('updates')
  const checking = useWindow((state) => state.tasks.updates !== undefined)
  const [asking, setAsking] = useState(false)

  const check = async () => {
    setAsking(true)
    await checkForUpdates(null)
    setAsking(false)
  }

  return (
    <>
      <Group title="Adding series">
        <Row label="New series go to" hint="You can always choose another category while importing" keywords="category status default">
          <Select
            label="New series go to"
            value={addStatus ?? NONE}
            options={[...STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })), { value: NONE, label: 'No category' }]}
            onChange={(next) => void updateSettings({ library: { addStatus: next === NONE ? null : (next as LibraryStatus) } })}
          />
        </Row>
        <ToggleRow section="library" name="addOnRead" label="Add a series when I start reading it" />
        <ToggleRow section="library" name="completeWhenFinished" label="Mark finished series as Completed" hint="When the last chapter of a series that has ended is read" />
      </Group>

      <Group title="On the covers">
        <ToggleRow section="library" name="showUnread" label="Unread chapters" keywords="badge count" />
        <ToggleRow section="library" name="showProgress" label="Reading progress" />
        {!isWeb && <ToggleRow section="library" name="showSource" label="Source" />}
      </Group>

      <Group
        title="New chapters"
        ja="更新"
        actions={
          <Button size="sm" icon={RefreshCw} busy={asking || checking} onClick={() => void check()}>
            Check now
          </Button>
        }
      >
        <ToggleRow
          section="updates"
          name="automatic"
          label="Look for new chapters automatically"
          hint={isWeb ? 'When you come here, and every hour while you stay' : 'One small request covers up to a hundred series, and only those with news are looked at further'}
          keywords="update interval"
        />
        {!isWeb && <SliderRow section="updates" name="intervalHours" label="How often" min={1} max={48} format={(value) => (value === 1 ? '1 hour' : `${value} hours`)} disabled={!automatic} keywords="update interval" />}
        <Row label="Which categories" hint="Series without a category are always checked" keywords="update status" disabled={!automatic} stacked>
          <div className="flex flex-wrap gap-1.5">
            {STATUSES.map((status) => (
              <Chip
                key={status}
                selected={statuses.includes(status)}
                onClick={() => void updateSettings({ updates: { statuses: statuses.includes(status) ? statuses.filter((entry) => entry !== status) : [...statuses, status] } })}
              >
                {STATUS_LABELS[status]}
              </Chip>
            ))}
          </div>
        </Row>
        <ToggleRow section="updates" name="skipFinishedSeries" label="Skip series that have ended" hint="Finished stories rarely change. You can still check one from its own page." disabled={!automatic} />
      </Group>

      {!isWeb && <YourFiles />}
    </>
  )
}

function YourFiles() {
  const { directory } = useSection('local')
  const { data: storage } = useStorage()
  return (
    <Group title="Your files" ja="ローカル">
      <ToggleRow section="local" name="copyFiles" label="Copy imported files into Kuro’s folder" hint="Otherwise they are read from where they are" keywords="local cbz pdf" />
      <FolderRow label="Library folder" hint="Where copies are kept" folder="library" path={storage?.libraryDirectory} chosen={directory} onChange={(next) => void updateSettings({ local: { directory: next } })} />
    </Group>
  )
}
