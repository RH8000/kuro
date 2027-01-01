import { IMAGE_QUALITIES } from '@/lib/reader-options'
import { useStorage } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { ChoiceRow, FolderRow, Group, SliderRow, ToggleRow } from './parts'

export function Downloads() {
  const { directory } = useSection('downloads')
  const { data: storage } = useStorage()
  return (
    <>
      <Group title="Saving chapters">
        <FolderRow
          label="Download folder"
          hint="Chapters you already have stay where they are"
          folder="downloads"
          path={storage?.downloadsDirectory}
          chosen={directory}
          onChange={(next) => void updateSettings({ downloads: { directory: next } })}
        />
        <SliderRow section="downloads" name="simultaneous" label="Chapters at the same time" hint="Sources limit how quickly pages may be fetched, so more is not always faster" min={1} max={5} format={String} keywords="concurrency speed" />
        <ChoiceRow section="downloads" name="quality" label="Image quality" options={IMAGE_QUALITIES} keywords="data saver" />
      </Group>
      <Group title="Automatic">
        <ToggleRow section="downloads" name="downloadNewChapters" label="Download new chapters" hint="As soon as a check finds them, for every series that is checked" />
        <ToggleRow section="downloads" name="removeAfterReading" label="Delete chapters after reading" hint="Once a chapter is finished and you have moved on" keywords="remove completed" />
      </Group>
    </>
  )
}
