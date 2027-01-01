import { Plug, Plus, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { isWeb } from '@/lib/platform'
import { updateSettings, useSection } from '@/lib/settings'
import { Button } from '@/ui/Button'
import { Chip } from '@/ui/Controls'
import { TextInput } from '@/ui/Field'
import { ChoiceRow, Group, Row, ToggleRow } from './parts'

export function Sources() {
  return (
    <>
      <Group title="Suitable for you" ja="年齢制限">
        <ChoiceRow
          section="sources"
          name="contentFilter"
          label="Titles shown"
          hint="Applies to Home, Discover, Search and imports. Series already in your library stay."
          options={[
            { value: 'safe', label: 'All ages' },
            { value: 'teen', label: 'All ages and teen' }
          ]}
          keywords="content filter age rating suggestive safe"
        />
        <ToggleRow section="sources" name="hideGore" label="Leave out graphic violence" hint="Hides titles tagged Gore" />
        <Row
          label="Adult titles are never shown"
          hint="Kuro always leaves them out, along with a few themes that have no place here. This can’t be switched off."
          keywords="content filter nsfw"
        >
          <ShieldCheck size={20} className="text-success" />
        </Row>
      </Group>

      <Group title={isWeb ? 'Where it comes from' : 'Connections'}>
        {isWeb ? (
          <Row label="Sources" hint="Which websites Kuro reads from, why it may, and how much of each can be read" keywords="mangadex websites">
            <Button size="sm" icon={Plug} onClick={() => navigation.go({ page: 'sources' })}>
              See them
            </Button>
          </Row>
        ) : (
          <>
            <Row label="Manage sources" hint="Switch sources on and off, choose their languages, and connect your own catalogues" keywords="mangadex opds komga">
              <Button size="sm" icon={Plug} onClick={() => navigation.go({ page: 'sources' })}>
                Open Sources
              </Button>
            </Row>
            <Row label="Add your own" hint="Read from a website, a source file, a comic server or a folder" keywords="import custom website extension json">
              <Button size="sm" icon={Plus} onClick={() => openDialog({ kind: 'source' })}>
                Add a source
              </Button>
            </Row>
            <ToggleRow section="sources" name="bannerArtwork" label="Wide artwork for the banner" hint="Looks up popular titles at AniList. Nothing about you or your library is sent." keywords="anilist home" />
          </>
        )}
        <BlockedGroups />
      </Group>
    </>
  )
}

/** MangaDex asks apps to respect groups that don't want their work shown, and readers may have their own list. */
function BlockedGroups() {
  const { blockedGroups } = useSection('sources')
  const [draft, setDraft] = useState('')
  const change = (groups: string[]) => void updateSettings({ sources: { blockedGroups: groups } })
  const add = () => {
    const name = draft.trim()
    if (name && !blockedGroups.some((group) => group.toLowerCase() === name.toLowerCase())) change([...blockedGroups, name])
    setDraft('')
  }
  return (
    <Row label="Hidden scanlation groups" hint="Their chapters are left out of every list the next time it is refreshed. Use the group’s name or its MangaDex id." keywords="block translation" stacked>
      <form
        className="flex w-full max-w-md gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <TextInput aria-label="Group to hide" placeholder="Group name" maxLength={200} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <Button disabled={!draft.trim()} onClick={add}>
          Hide
        </Button>
        <button type="submit" hidden />
      </form>
      {blockedGroups.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {blockedGroups.map((group) => (
            <Chip key={group} selected title="Show again" onClick={() => change(blockedGroups.filter((entry) => entry !== group))}>
              {group} <X size={13} />
            </Chip>
          ))}
        </div>
      )}
    </Row>
  )
}
