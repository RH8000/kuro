/** Checks a library export before any of it reaches the database. */

import { z } from 'zod'
import { readerOverridesSchema } from '@shared/settings-schema'
import type { LibraryExport } from '../db/repos/portable'

const id = z.string().min(3).max(2000).regex(/^[a-z0-9-]+:/i)
const text = (max: number) => z.string().max(max)
const names = z.array(text(300)).max(300)
const time = z.number().int().nullable()
const webAddress = text(2000).regex(/^https?:\/\//i).nullable()
/** Covers from a person's own catalogue are stored without the name of the server, and those of the website by what they belong to. */
const coverAddress = text(2000).regex(/^(?:https?:\/\/|\{server\}\/|cover:[\w-]+\/)/i).nullable()

const mangaStatus = z.enum(['ongoing', 'completed', 'hiatus', 'cancelled', 'unknown'])
const libraryStatus = z.enum(['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'])

export const metadataEditSchema = z.object({
  title: text(500).optional(),
  originalTitle: text(500).nullable().optional(),
  description: text(20_000).optional(),
  authors: names.optional(),
  artists: names.optional(),
  year: z.number().int().min(1000).max(3000).nullable().optional(),
  status: mangaStatus.optional(),
  tags: names.optional()
})

const chapter = z.object({
  id,
  number: text(40).nullable(),
  volume: text(40).nullable(),
  title: text(1000).nullable(),
  language: text(20),
  groups: names,
  pageCount: z.number().int().min(0).max(100_000).nullable(),
  externalUrl: webAddress,
  unavailable: z.boolean().optional(),
  uploadedAt: time,
  read: z.boolean(),
  readAt: time,
  page: z.number().int().min(0).max(100_000),
  bookmarked: z.boolean(),
  bookmarkedPages: z.array(z.number().int().min(0).max(100_000)).max(5000),
  file: z
    .object({
      path: text(4000),
      innerPath: text(4000).nullable(),
      format: z.enum(['zip', 'rar', 'pdf', 'folder']),
      size: z.number().int().min(0),
      fingerprint: text(100)
    })
    .nullable()
})

const collection = z.object({
  name: z.string().trim().min(1).max(80),
  description: text(500),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  manga: z.array(z.object({ id, title: text(500), url: text(2000).nullable() })).max(20_000)
})

export const libraryExportSchema: z.ZodType<LibraryExport> = z.object({
  kind: z.literal('kuro-library'),
  version: z.literal(1),
  exportedAt: z.number(),
  manga: z
    .array(
      z.object({
        id,
        manga: z.object({
          title: text(500),
          altTitles: z.array(z.object({ lang: text(20), title: text(500) })).max(500),
          originalTitle: text(500).nullable(),
          description: text(50_000),
          authors: names,
          artists: names,
          year: z.number().int().nullable(),
          status: mangaStatus,
          demographic: z.enum(['shounen', 'shoujo', 'seinen', 'josei']).nullable(),
          contentRating: z.enum(['safe', 'suggestive', 'erotica', 'pornographic', 'unknown']),
          originalLanguage: text(20).nullable(),
          availableLanguages: names,
          tags: z.array(z.object({ id: text(200), name: text(200), group: z.enum(['genre', 'theme', 'format', 'content']) })).max(300),
          coverUrl: coverAddress,
          url: webAddress,
          externalIds: z.object({ anilist: z.number().int().optional(), mal: z.number().int().optional() }),
          rating: z.number().nullable(),
          follows: z.number().nullable(),
          latestKey: text(500).nullable(),
          volumeOrder: z.boolean(),
          longStrip: z.boolean()
        }),
        library: z.object({
          status: libraryStatus.nullable(),
          favourite: z.boolean(),
          rating: z.number().min(0).max(10).nullable(),
          notes: text(50_000),
          customTags: names,
          languages: names,
          addedAt: time,
          lastReadAt: time,
          completedAt: time,
          edits: metadataEditSchema.nullable(),
          readerSettings: readerOverridesSchema.nullable(),
          localPath: text(4000).nullable()
        }),
        chapters: z.array(chapter).max(50_000)
      })
    )
    .max(50_000),
  collections: z.array(collection).max(2000)
}) as z.ZodType<LibraryExport>
