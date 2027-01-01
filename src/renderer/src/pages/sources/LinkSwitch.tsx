import { updateSettings, useSection } from '@/lib/settings'
import { Switch } from '@/ui/Controls'

/** Whether a website is among the links in Search and on the pages of series. */
export function LinkSwitch({ id, name }: { id: string; name: string }) {
  const { hiddenWebsites } = useSection('sources')
  return (
    <Switch
      label={`Show ${name} links`}
      checked={!hiddenWebsites.includes(id)}
      onChange={(show) => void updateSettings({ sources: { hiddenWebsites: show ? hiddenWebsites.filter((entry) => entry !== id) : [...hiddenWebsites, id] } })}
    />
  )
}
