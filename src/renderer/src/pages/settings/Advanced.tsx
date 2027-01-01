import { RotateCcw } from 'lucide-react'
import { call } from '@/lib/api'
import { confirm } from '@/lib/dialogs'
import { isWeb } from '@/lib/platform'
import { usePreferences } from '@/lib/settings'
import { attempt, toast } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Group, Row, SliderRow } from './parts'

export function Advanced() {
  const reset = async () => {
    const answer = await confirm({
      title: 'Put every setting back?',
      body: `Appearance, reader, shortcuts${isWeb ? '' : ', integrations'} and everything else return to how they were when Kuro was new. Your library, progress and custom themes stay.`,
      confirmLabel: 'Reset settings',
      danger: true
    })
    if (!answer) return
    const settings = await attempt(call('settings.reset', { section: null }))
    if (!settings) return
    usePreferences.setState({ settings })
    toast.success('Settings are back to normal')
  }

  return (
    <>
      <Group title="Reading time">
        <SliderRow
          section="advanced"
          name="idleMinutes"
          label="Stop counting after"
          hint="Without a page turn, a scroll or a movement of the mouse. Time spent in other windows is never counted."
          min={0.5}
          max={30}
          step={0.5}
          format={(value) => `${value} min`}
          keywords="idle inactive statistics"
        />
      </Group>
      {!isWeb && (
        <Group title="Network">
          <SliderRow section="advanced" name="requestTimeoutSeconds" label="Give up on a request after" hint="Longer helps on slow connections" min={5} max={180} step={5} format={(value) => `${value} s`} keywords="timeout connection" />
        </Group>
      )}
      <Group title="Start again">
        <Row label="Reset all settings" keywords="default restore">
          <Button size="sm" variant="danger" icon={RotateCcw} onClick={() => void reset()}>
            Reset
          </Button>
        </Row>
      </Group>
    </>
  )
}
