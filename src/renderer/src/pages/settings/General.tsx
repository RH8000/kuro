import { Plus, X } from 'lucide-react'
import { COMMON_LANGUAGES, languageName } from '@shared/format'
import type { StartPage } from '@shared/settings'
import { call } from '@/lib/api'
import { READER_MODES } from '@/lib/reader-options'
import { updateSettings, usePreferences, useSection } from '@/lib/settings'
import { isWeb } from '@/lib/platform'
import { attempt } from '@/lib/toast'
import { Button } from '@/ui/Button'
import type { Option } from '@/ui/Controls'
import { Popover, PopoverClose } from '@/ui/Popover'
import { ChoiceRow, Group, Row, SelectRow, ToggleRow } from './parts'

const START_PAGES: Option<StartPage>[] = [
  { value: 'home', label: 'Home' },
  { value: 'discover', label: 'Discover' },
  { value: 'library', label: 'My Library' },
  { value: 'history', label: 'History' },
  ...(isWeb ? [] : [{ value: 'downloads', label: 'Downloads' } as const])
]

export function General() {
  const { launchOnStartup } = useSection('general')

  return (
    <>
      <Group title="Starting up">
        {!isWeb && (
          <>
            <ToggleRow section="general" name="launchOnStartup" label="Open Kuro when Windows starts" keywords="launch startup boot sign in" />
            <ToggleRow section="general" name="startMinimized" label="Start in the tray" hint="Only when Windows opens it. The window appears when you click the tray icon." disabled={!launchOnStartup} keywords="minimised minimized" />
            <ToggleRow section="general" name="restoreSession" label="Continue where you left off" hint="Returns to the last screen, or to the exact page you were reading" keywords="restore session" />
          </>
        )}
        <SelectRow section="general" name="startPage" label="Start page" hint={isWeb ? 'What you see first when you come here' : 'Shown when there is nothing to return to'} options={START_PAGES} />
        {!isWeb && <ToggleRow section="general" name="startupAnimation" label="Startup animation" hint="Draws the logo while your library loads" />}
      </Group>

      {!isWeb && (
        <Group title="Window">
          <ToggleRow section="general" name="minimizeToTray" label="Minimise to the tray" keywords="minimize" />
          <ToggleRow section="general" name="closeToTray" label="Keep running when closed" hint="Closing the window leaves Kuro in the tray, so downloads and update checks continue" keywords="close to tray background" />
        </Group>
      )}

      <Group title="Reading">
        <SelectRow
          section="reader"
          name="mode"
          label="Default reading direction"
          hint="Each series can have its own, which you set while reading it"
          options={READER_MODES.map(({ value, label, hint }) => ({ value, label, hint }))}
        />
        <LanguagesRow />
        <ChoiceRow
          section="general"
          name="titlePreference"
          label="Show titles in"
          hint="Falls back to another language when a title has no such version"
          options={[
            { value: 'english', label: 'English' },
            { value: 'romanised', label: 'Romanised' },
            { value: 'original', label: 'Original' }
          ]}
          keywords="japanese romaji"
        />
      </Group>

      <Group title="Staying up to date">
        <ToggleRow section="updates" name="automatic" label="Look for new chapters automatically" hint={isWeb ? 'For which series is up to you in Library' : 'How often, and for which series, is up to you in Library'} keywords="update check" />
        {!isWeb && <ToggleRow section="general" name="checkForUpdates" label="Look for new versions of Kuro" hint="Only has an effect in builds that were given an update address. See About." keywords="app updates" />}
      </Group>

      {!isWeb && <Performance />}
    </>
  )
}

function Performance() {
  const { hardwareAcceleration } = useSection('general')
  const startedWith = usePreferences((state) => state.app.hardwareAcceleration)
  return (
    <Group title="Performance">
      <Row
        label="Hardware acceleration"
        hint={hardwareAcceleration === startedWith ? 'Draws the interface with your graphics card. Switch it off if you see flickering or black areas.' : 'Takes effect after a restart.'}
        keywords="gpu graphics performance"
      >
        {hardwareAcceleration !== startedWith && (
          <Button size="sm" variant="primary" onClick={() => void attempt(call('app.relaunch'))}>
            Restart now
          </Button>
        )}
        <Button size="sm" onClick={() => void updateSettings({ general: { hardwareAcceleration: !hardwareAcceleration } })}>
          Turn {hardwareAcceleration ? 'off' : 'on'}
        </Button>
      </Row>
    </Group>
  )
}

/** In order of preference: the first language a series has is the one that is used. */
function LanguagesRow() {
  const { preferredLanguages } = useSection('general')
  const change = (languages: string[]) => void updateSettings({ general: { preferredLanguages: languages } })
  const others = COMMON_LANGUAGES.filter((code) => !preferredLanguages.includes(code))
  return (
    <Row label="Languages you read" hint="Most preferred first. Click a language to move it to the front." keywords="preferred translation chapters language" stacked>
      <div className="flex flex-wrap gap-1.5">
        {preferredLanguages.map((code, index) => (
          <span key={code} className="inline-flex h-8 items-center rounded-lg border border-line bg-card text-[0.8125rem]">
            <button
              type="button"
              title={index ? 'Move to the front' : undefined}
              onClick={() => change([code, ...preferredLanguages.filter((entry) => entry !== code)])}
              className="flex h-full items-center gap-2 rounded-l-lg pr-1.5 pl-3 hover:text-accent-text"
            >
              <span className="text-xs text-faint tabular-nums">{index + 1}</span>
              {languageName(code)}
            </button>
            <button
              type="button"
              aria-label={`Remove ${languageName(code)}`}
              disabled={preferredLanguages.length === 1}
              onClick={() => change(preferredLanguages.filter((entry) => entry !== code))}
              className="grid h-full w-7 place-items-center rounded-r-lg text-faint hover:text-ink disabled:opacity-30"
            >
              <X size={13} />
            </button>
          </span>
        ))}
        {preferredLanguages.length < 12 && (
          <Popover
            title="Add a language"
            align="start"
            className="w-60"
            trigger={
              <Button size="sm" variant="ghost" icon={Plus}>
                Add
              </Button>
            }
          >
            <ul className="max-h-72 min-h-0 overflow-y-auto p-1.5 max-sm:max-h-none max-sm:px-3 max-sm:pb-4">
              {others.map((code) => (
                <li key={code}>
                  <PopoverClose>
                    <button type="button" onClick={() => change([...preferredLanguages, code])} className="w-full rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-ink/8 max-sm:py-3">
                      {languageName(code)}
                    </button>
                  </PopoverClose>
                </li>
              ))}
            </ul>
          </Popover>
        )}
      </div>
    </Row>
  )
}
