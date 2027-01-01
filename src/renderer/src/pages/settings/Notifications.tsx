import { useSection } from '@/lib/settings'
import { Group, ToggleRow } from './parts'

export function Notifications() {
  const { desktop } = useSection('notifications')
  return (
    <>
      <Group title="Where">
        <ToggleRow section="notifications" name="desktop" label="Windows notifications" hint="Otherwise everything waits quietly under the bell" keywords="desktop toast" />
        <ToggleRow section="notifications" name="quietWhileReading" label="Not while I’m reading" hint="While the reader is open, news only appears under the bell" disabled={!desktop} />
      </Group>
      <Group title="What about" ja="通知">
        <ToggleRow section="notifications" name="newChapters" label="New chapters" />
        <ToggleRow section="notifications" name="mangaUpdates" label="Changes to a series" hint="For example when it ends or goes on hiatus" />
        <ToggleRow section="notifications" name="downloadsCompleted" label="Finished downloads" />
        <ToggleRow section="notifications" name="downloadsFailed" label="Failed downloads" />
        <ToggleRow section="notifications" name="goals" label="Reading goals" />
        <ToggleRow section="notifications" name="appUpdates" label="New versions of Kuro" />
      </Group>
    </>
  )
}
