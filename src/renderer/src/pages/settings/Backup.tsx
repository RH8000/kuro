import { ArchiveRestore, DatabaseBackup, FileDown, FileUp, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatBytes, formatRelative, plural } from '@shared/format'
import type { BackupInfo } from '@shared/types'
import { call } from '@/lib/api'
import { confirm } from '@/lib/dialogs'
import { queryClient, useBackups } from '@/lib/query'
import { updateSettings, useSection } from '@/lib/settings'
import { attempt, report } from '@/lib/toast'
import { Button, IconButton } from '@/ui/Button'
import { FolderRow, Group, Row, Searchable, SliderRow, ToggleRow } from './parts'

const written = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

export function Backup() {
  const { automatic, directory } = useSection('backup')
  const { data: backups = [] } = useBackups()
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name)
    await work()
    setBusy(null)
    void queryClient.invalidateQueries({ queryKey: ['backups'] })
  }
  const restore = async (backup: BackupInfo | null) => {
    const answer = await confirm({
      title: backup ? `Go back to ${written.format(backup.createdAt)}?` : 'Restore a backup?',
      body: 'Your library, progress, statistics and settings are replaced with the ones in the backup, and Kuro restarts. What you have now is backed up first, so you can change your mind.',
      confirmLabel: backup ? 'Restore' : 'Choose a file'
    })
    if (answer) await run('restore', () => report(call('backup.restore', { file: backup?.file ?? null })))
  }
  const remove = async (backup: BackupInfo) => {
    const answer = await confirm({ title: 'Delete this backup?', body: written.format(backup.createdAt), confirmLabel: 'Delete', danger: true })
    if (!answer) return
    const list = await attempt(call('backup.delete', { file: backup.file }))
    if (list) queryClient.setQueryData(['backups'], list)
  }

  return (
    <>
      <Group
        title="Backups"
        description="Everything Kuro knows: library, progress, history, statistics, settings and your own pictures. Downloaded chapters and sign-ins are not included."
        actions={
          <>
            <Button size="sm" variant="ghost" icon={ArchiveRestore} disabled={busy !== null} onClick={() => void restore(null)}>
              Restore from a file
            </Button>
            <Button size="sm" variant="primary" icon={DatabaseBackup} busy={busy === 'create'} disabled={busy !== null} onClick={() => void run('create', () => report(call('backup.create', { chooseLocation: false })))}>
              Back up now
            </Button>
          </>
        }
      >
        {backups.map((backup) => (
          <Searchable key={backup.file} text="backup restore" className="flex items-center gap-4 px-5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{written.format(backup.createdAt)}</p>
              <p className="mt-0.5 text-xs text-faint">
                {kindOf(backup)}, {formatRelative(backup.createdAt)}, {formatBytes(backup.bytes)}
              </p>
            </div>
            <Button size="sm" variant="ghost" icon={RotateCcw} disabled={busy !== null} onClick={() => void restore(backup)}>
              Restore
            </Button>
            <IconButton icon={Trash2} label="Delete backup" size="sm" onClick={() => void remove(backup)} />
          </Searchable>
        ))}
        {backups.length === 0 && (
          <Searchable text="backup" className="px-5 py-7 text-center text-sm text-faint">
            No backups yet. {automatic ? 'The first one is made by itself once you have a library.' : ''}
          </Searchable>
        )}
      </Group>

      <Group title="Automatic backups">
        <ToggleRow section="backup" name="automatic" label="Back up by itself" hint="Quietly, while Kuro is open" keywords="automatic schedule" />
        <SliderRow section="backup" name="intervalDays" label="How often" min={1} max={30} format={(value) => (value === 1 ? 'Daily' : `${value} days`)} disabled={!automatic} />
        <SliderRow section="backup" name="keep" label="Number to keep" hint="Only automatic backups are tidied away" min={1} max={60} format={String} disabled={!automatic} />
        <FolderRow label="Backup folder" hint="A synced folder such as OneDrive keeps a copy off this computer" folder="backups" path={directory ?? undefined} chosen={directory} onChange={(next) => void updateSettings({ backup: { directory: next } }).then(() => queryClient.invalidateQueries({ queryKey: ['backups'] }))} />
        <Row label="Save one somewhere else" hint="For example on a USB stick">
          <Button size="sm" busy={busy === 'save'} disabled={busy !== null} onClick={() => void run('save', () => report(call('backup.create', { chooseLocation: true })))}>
            Save as…
          </Button>
        </Row>
      </Group>

      <Group title="Import and export" description="Readable files for moving things around or looking at them in other programs.">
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
        <Row label="Reading history" hint="As a spreadsheet or JSON" keywords="csv excel">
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
      <p className="-mt-4 text-xs text-faint">{backups.length > 0 && `${plural(backups.length, 'backup')} using ${formatBytes(backups.reduce((sum, backup) => sum + backup.bytes, 0))}.`}</p>
    </>
  )
}

function kindOf(backup: BackupInfo): string {
  if (backup.automatic) return 'Automatic'
  return backup.name.startsWith('kuro-before-restore-') ? 'Made before a restore' : 'Made by you'
}
