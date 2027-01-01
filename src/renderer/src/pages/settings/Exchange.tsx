import { FileDown, FileUp } from 'lucide-react'
import { call } from '@/lib/api'
import { isWeb } from '@/lib/platform'
import { report } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Group, Row } from './parts'

/** Files that can be read elsewhere, taken along and brought back. */
export function Exchange() {
  return (
    <Group title={isWeb ? 'As files' : 'Import and export'} description="Readable files for moving things around or looking at them in other programs.">
      <Row label="Library" hint="Series, progress, categories, collections, tags, ratings and notes. Importing adds to what is already here." keywords="json">
        <Button size="sm" variant="ghost" icon={FileUp} onClick={() => void report(call('import.library'))}>
          Import
        </Button>
        <Button size="sm" icon={FileDown} onClick={() => void report(call('export.library'))}>
          Export
        </Button>
      </Row>
      <Row label="Collections" keywords="json">
        <Button size="sm" icon={FileDown} onClick={() => void report(call('export.collections', { id: null }))}>
          Export
        </Button>
      </Row>
      <Row label="Reading history" hint={isWeb ? 'As a spreadsheet' : 'As a spreadsheet or JSON'} keywords="csv excel">
        <Button size="sm" icon={FileDown} onClick={() => void report(call('export.history'))}>
          Export
        </Button>
      </Row>
      <Row label="Settings" hint="Preferences, shortcuts and custom themes" keywords="json">
        <Button size="sm" variant="ghost" icon={FileUp} onClick={() => void report(call('settings.import'))}>
          Import
        </Button>
        <Button size="sm" icon={FileDown} onClick={() => void report(call('settings.export'))}>
          Export
        </Button>
      </Row>
    </Group>
  )
}
