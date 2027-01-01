import { PUBLICATION_LABELS } from '@shared/library-query'
import type { MangaStatus, MetadataEdit } from '@shared/types'
import { Select } from '@/ui/Controls'
import { Field, TextArea, TextInput } from '@/ui/Field'

/** Everything as text, the way it is typed. */
export interface MetadataForm {
  title: string
  originalTitle: string
  description: string
  authors: string
  artists: string
  year: string
  status: MangaStatus
  tags: string
}

interface Described {
  title: string
  originalTitle: string | null
  description: string
  authors: string[]
  artists: string[]
  year: number | null
  status: MangaStatus
  tags: string[]
}

export const toForm = (manga: Described): MetadataForm => ({
  title: manga.title,
  originalTitle: manga.originalTitle ?? '',
  description: manga.description,
  authors: manga.authors.join(', '),
  artists: manga.artists.join(', '),
  year: manga.year ? String(manga.year) : '',
  status: manga.status,
  tags: manga.tags.join(', ')
})

const list = (text: string) => [...new Set(text.split(/[,;\n]/).map((entry) => entry.trim()).filter(Boolean))]

export const formProblem = (form: MetadataForm): string | null => {
  if (!form.title.trim()) return 'A title is needed.'
  if (form.year.trim() && !/^(?:1[6-9]|20)\d{2}$/.test(form.year.trim())) return 'The year should have four digits.'
  return null
}

/** Only what was changed, or null when nothing was. */
export function toEdit(form: MetadataForm, original: MetadataForm): MetadataEdit | null {
  const edit: MetadataEdit = {}
  if (form.title !== original.title && form.title.trim()) edit.title = form.title.trim()
  if (form.originalTitle !== original.originalTitle) edit.originalTitle = form.originalTitle.trim() || null
  if (form.description !== original.description) edit.description = form.description.trim()
  if (form.authors !== original.authors) edit.authors = list(form.authors)
  if (form.artists !== original.artists) edit.artists = list(form.artists)
  if (form.year !== original.year) edit.year = Number.parseInt(form.year, 10) || null
  if (form.status !== original.status) edit.status = form.status
  if (form.tags !== original.tags) edit.tags = list(form.tags)
  return Object.keys(edit).length ? edit : null
}

const STATUSES = (Object.keys(PUBLICATION_LABELS) as MangaStatus[]).map((value) => ({ value, label: PUBLICATION_LABELS[value] }))

export function MetadataFields({ value, onChange }: { value: MetadataForm; onChange: (value: MetadataForm) => void }) {
  const text = (key: keyof MetadataForm) => ({
    value: value[key],
    onChange: (event: { target: { value: string } }) => onChange({ ...value, [key]: event.target.value })
  })
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Title" className="sm:col-span-2">
        {(id) => <TextInput id={id} maxLength={500} {...text('title')} />}
      </Field>
      <Field label="Original title" className="sm:col-span-2">
        {(id) => <TextInput id={id} lang="ja" maxLength={500} {...text('originalTitle')} />}
      </Field>
      <Field label="Story by" hint="Separate several names with commas">
        {(id) => <TextInput id={id} {...text('authors')} />}
      </Field>
      <Field label="Art by">{(id) => <TextInput id={id} {...text('artists')} />}</Field>
      <Field label="Year">{(id) => <TextInput id={id} inputMode="numeric" maxLength={4} {...text('year')} />}</Field>
      <Field label="Publication">
        {(id) => <Select id={id} label="Publication" value={value.status} options={STATUSES} onChange={(status) => onChange({ ...value, status })} className="w-full" />}
      </Field>
      <Field label="Genres and themes" hint="Separate with commas" className="sm:col-span-2">
        {(id) => <TextInput id={id} {...text('tags')} />}
      </Field>
      <Field label="Description" className="sm:col-span-2">
        {(id) => <TextArea id={id} rows={6} maxLength={20_000} {...text('description')} />}
      </Field>
    </div>
  )
}
