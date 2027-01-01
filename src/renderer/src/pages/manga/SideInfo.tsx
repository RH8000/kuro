import { Compass, FolderPlus, LibraryBig, Plus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { languageName } from '@shared/format'
import type { MangaDetails, TagGroup } from '@shared/types'
import { collectionItems } from '@/components/mangaMenu'
import { openWebsite } from '@/lib/actions'
import { call } from '@/lib/api'
import { openDialog } from '@/lib/dialogs'
import { navigation } from '@/lib/navigation'
import { useCollections, useSources } from '@/lib/query'
import { attempt } from '@/lib/toast'
import { TextArea } from '@/ui/Field'
import { openMenu } from '@/ui/Menu'

const GROUPS: { id: TagGroup; label: string }[] = [
  { id: 'genre', label: 'Genres' },
  { id: 'theme', label: 'Themes' },
  { id: 'format', label: 'Format' },
  { id: 'content', label: 'Content notes' }
]

const TAG = 'inline-flex h-7 items-center rounded-lg border border-line bg-card/60 px-2.5 text-[0.8125rem] text-muted'

export function SideInfo({ manga }: { manga: MangaDetails }) {
  const { data: collections = [] } = useCollections()
  const member = collections.filter((collection) => manga.collectionIds.includes(collection.id))
  const others = manga.altTitles.filter((entry) => entry.title !== manga.title && entry.title !== manga.originalTitle)
  const links = [
    manga.externalIds.anilist && { label: 'AniList', url: `https://anilist.co/manga/${manga.externalIds.anilist}` },
    manga.externalIds.mal && { label: 'MyAnimeList', url: `https://myanimelist.net/manga/${manga.externalIds.mal}` }
  ].filter((link) => !!link)
  const { data: sources = [] } = useSources()
  const browsable = sources.some((source) => source.id === manga.sourceId && source.enabled && source.capabilities.includes('popular'))
  // After an edit, tags are plain words without a group.
  const grouped = manga.tagDetails.length > 0

  return (
    <aside className="flex flex-col gap-7 empty:hidden">
      {grouped
        ? GROUPS.map(({ id, label }) => {
            const tags = manga.tagDetails.filter((tag) => tag.group === id)
            return (
              tags.length > 0 && (
                <Block key={id} title={label}>
                  <Tags tags={tags} browsable={browsable} />
                </Block>
              )
            )
          })
        : manga.tags.length > 0 && (
            <Block title="Genres">
              <Tags tags={manga.tags.map((name) => ({ id: name, name }))} browsable={false} />
            </Block>
          )}

      {manga.inLibrary && (
        <>
          <Block title="Collections">
            <div className="flex flex-wrap gap-1.5">
              {member.map((collection) => (
                <button key={collection.id} type="button" onClick={() => navigation.go({ page: 'collection', id: collection.id })} className={`${TAG} gap-2 hover:border-line-strong hover:text-ink`}>
                  <span className="size-2 rounded-full" style={{ background: collection.color }} />
                  {collection.name}
                </button>
              ))}
              <AddButton label="Add to a collection" icon={<FolderPlus size={14} />} onClick={(event) => openMenu(event, () => collectionItems([manga.id], (entry) => manga.collectionIds.includes(entry.id)))} />
            </div>
          </Block>
          <Block title="Your tags">
            <div className="flex flex-wrap gap-1.5">
              {manga.customTags.map((tag) => (
                <span key={tag} className={`${TAG} border-accent/40 bg-accent/10 text-accent-text`}>
                  {tag}
                </span>
              ))}
              <AddButton label="Edit tags" icon={<Plus size={14} />} onClick={() => openDialog({ kind: 'tags', ids: [manga.id] })} />
            </div>
          </Block>
          <Block title="Notes">
            <Notes manga={manga} />
          </Block>
        </>
      )}

      {others.length > 0 && (
        <Block title="Other titles">
          <AltTitles titles={others} />
        </Block>
      )}
      {links.length > 0 && (
        <Block title="Elsewhere">
          <div className="flex gap-4 text-sm">
            {links.map((link) => (
              <button key={link.label} type="button" onClick={() => void openWebsite(link.url)} className="font-medium text-accent-text hover:underline">
                {link.label}
              </button>
            ))}
          </div>
        </Block>
      )}
    </aside>
  )
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-2.5 text-[0.8125rem] font-medium text-faint">{title}</h3>
    {children}
  </section>
)

/** Leads to more of the same: in the source when it can be browsed by genre, otherwise in the library. */
const Tags = ({ tags, browsable }: { tags: { id: string; name: string }[]; browsable: boolean }) => (
  <ul className="flex flex-wrap gap-1.5">
    {tags.map((tag) => {
      const inLibrary = () => navigation.go({ page: 'library', tag: tag.name })
      const inDiscover = () => navigation.go({ page: 'discover', tag: tag.id })
      return (
        <li key={tag.id}>
          <button
            type="button"
            onClick={browsable ? inDiscover : inLibrary}
            onContextMenu={(event) =>
              openMenu(event, () => [
                ...(browsable ? [{ label: `Discover more ${tag.name}`, icon: Compass, onSelect: inDiscover }] : []),
                { label: 'Show in my library', icon: LibraryBig, onSelect: inLibrary }
              ])
            }
            className={`${TAG} transition-colors hover:border-line-strong hover:text-ink`}
          >
            {tag.name}
          </button>
        </li>
      )
    })}
  </ul>
)

const AddButton = ({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: (event: React.MouseEvent) => void }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="grid h-7 w-8 place-items-center rounded-lg border border-dashed border-line-strong text-faint transition-colors hover:border-accent-soft hover:text-accent-text">
    {icon}
  </button>
)

function AltTitles({ titles }: { titles: MangaDetails['altTitles'] }) {
  const [open, setOpen] = useState(false)
  const shown = open ? titles : titles.slice(0, 4)
  return (
    <>
      <ul className="flex flex-col gap-2">
        {shown.map((entry) => (
          <li key={`${entry.lang}${entry.title}`} className="text-sm leading-snug">
            <span lang={entry.lang.slice(0, 2)} className="selectable text-muted">
              {entry.title}
            </span>
            <span className="block text-xs text-faint">{languageName(entry.lang)}</span>
          </li>
        ))}
      </ul>
      {titles.length > 4 && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-2 text-[0.8125rem] font-medium text-accent-text hover:underline">
          {open ? 'Show fewer' : `Show ${titles.length - 4} more`}
        </button>
      )}
    </>
  )
}

/** Saves itself shortly after typing stops, and when leaving the page. */
function Notes({ manga }: { manga: MangaDetails }) {
  const [text, setText] = useState(manga.notes)
  const pending = useRef<string | null>(null)
  const { id } = manga

  const save = useCallback(() => {
    const notes = pending.current
    pending.current = null
    if (notes !== null) void attempt(call('manga.setNotes', { id, notes }))
  }, [id])
  useEffect(() => {
    const timer = setTimeout(save, 700)
    return () => clearTimeout(timer)
  }, [text, save])
  useEffect(() => save, [save])

  return (
    <TextArea
      aria-label="Notes"
      value={text}
      placeholder="Thoughts, favourite scenes, where you left off…"
      onChange={(event) => {
        setText(event.target.value)
        pending.current = event.target.value
      }}
      onBlur={save}
    />
  )
}
