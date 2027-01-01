/** Works out which files belong together as a series, from names and folder structure alone. */

import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isArchivePath, isImagePath, isJunkPath, naturalCompare, parseChapterName, titleKey } from '@shared/filenames'

export interface ScanItem {
  path: string
  /** Set when only the images directly inside a folder count, not those in its subfolders. */
  innerPath: string | null
  /** Name the chapter details are read from. */
  name: string
}

export interface ScanGroup {
  title: string
  /** Identifies the series between scans, so later additions join it. */
  root: string
  items: ScanItem[]
}

const MAX_DEPTH = 5

interface FolderListing {
  images: number
  archives: string[]
  folders: string[]
}

async function listFolder(path: string): Promise<FolderListing> {
  const listing: FolderListing = { images: 0, archives: [], folders: [] }
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (isJunkPath(entry.name) || entry.name.startsWith('.')) continue
    if (entry.isDirectory()) listing.folders.push(join(path, entry.name))
    else if (entry.isFile() && isImagePath(entry.name)) listing.images += 1
    else if (entry.isFile() && isArchivePath(entry.name)) listing.archives.push(join(path, entry.name))
  }
  listing.folders.sort(naturalCompare)
  listing.archives.sort(naturalCompare)
  return listing
}

const looksLikeChapter = (name: string): boolean => {
  const { number, volume } = parseChapterName(name)
  return number !== null || volume !== null
}

/**
 * Finds the series inside a folder. Handles a folder of archives, a folder of chapter folders,
 * a folder of images, and a library folder holding many series.
 */
export async function exploreFolder(path: string, depth = 0): Promise<ScanGroup[]> {
  const listing = await listFolder(path)
  const name = basename(path) || path
  const groups = listing.archives.length ? groupFiles(listing.archives, name, path) : []

  const children = await Promise.all(
    listing.folders.map(async (folder) => ({ folder, contents: await listFolder(folder) }))
  )
  const holdsPages = (contents: FolderListing) =>
    contents.images > 0 && contents.archives.length === 0 && contents.folders.length === 0
  const isSeries =
    listing.images > 0 || children.some(({ folder, contents }) => holdsPages(contents) && looksLikeChapter(basename(folder)))

  const chapters: ScanItem[] = []
  if (listing.images > 0) chapters.push({ path, innerPath: listing.folders.length ? '' : null, name })
  for (const { folder, contents } of children) {
    if (isSeries && holdsPages(contents)) chapters.push({ path: folder, innerPath: null, name: basename(folder) })
    else if (depth < MAX_DEPTH) groups.push(...(await exploreFolder(folder, depth + 1)))
  }
  if (chapters.length === 0) return groups

  // A single chapter folder is named after its chapter, so the series name is one level up.
  const own = parseChapterName(name)
  const single = chapters.length === 1 && chapters[0]!.path === path && looksLikeChapter(name)
  const title = single ? own.series || basename(dirname(path)) || name : seriesTitle(name)
  groups.push({ title, root: single ? `${dirname(path)}|${titleKey(title)}` : path, items: chapters })
  return groups
}

/** Files dropped together, or sharing a folder, are split by the series named in each. */
export function groupFiles(files: string[], folderName: string | null, folder: string | null): ScanGroup[] {
  const groups = new Map<string, ScanGroup>()
  for (const path of [...files].sort(naturalCompare)) {
    const parent = folder ?? dirname(path)
    const parsed = parseChapterName(basename(path))
    const title = parsed.series || seriesTitle(folderName ?? basename(parent)) || basename(path)
    const key = titleKey(title) || title
    const group = groups.get(key) ?? { title, root: `${parent}|${key}`, items: [] }
    group.items.push({ path, innerPath: null, name: basename(path) })
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Strips volume ranges and release notes from a folder name such as `Title v01-10 (Digital)`. */
function seriesTitle(name: string): string {
  return parseChapterName(name).series || name
}
