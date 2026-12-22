// The rows of the file tree, built from the folders read so far. A folder whose only entry is
// another folder (not a link, nothing more behind it) is shown on one row with that folder, as
// "src/main/java", so a deep tree needs fewer presses to open. The row splits back into separate
// rows as soon as the folder holds anything else.

import type { FileMark, FolderListing } from '@oyakata/core'

/** One name of a row, with the path it stands for (a compact row has several). */
export interface RowPart {
  name: string
  path: string
}

export interface Row {
  /** The row's own path: for a compact row, its last folder. Folders opened and closed are by `parts[0]`. */
  path: string
  name: string
  depth: number
  folder: boolean
  link?: boolean
  mark: FileMark | null
  /** A row saying the folder has more than is shown. */
  more?: true
  /** The folders a compact row stands for, first to last (a plain folder has one). */
  parts: RowPart[]
  /** A folder shown open: its entries follow the row. */
  open: boolean
}

/** The only folder inside a folder, or null: more than one entry, a file, a link, or more behind it. */
export function onlyFolderIn(listing: FolderListing | null | undefined): string | null {
  if (!listing || listing.more || listing.entries.length !== 1) return null
  const e = listing.entries[0]!
  return e.folder && !e.link ? e.name : null
}

export function buildRows(
  listings: ReadonlyMap<string, FolderListing | null>,
  opened: ReadonlySet<string>,
  markOf: (path: string, folder: boolean) => FileMark | null,
  moreLabel: string,
): Row[] {
  const out: Row[] = []
  const add = (sub: string, depth: number) => {
    const listing = listings.get(sub)
    if (!listing) return
    for (const e of listing.entries) {
      const path = sub ? `${sub}/${e.name}` : e.name
      if (!e.folder || e.link) {
        out.push({ path, name: e.name, depth, folder: e.folder, link: e.link, mark: markOf(path, e.folder), parts: [{ name: e.name, path }], open: false })
        continue
      }
      const parts: RowPart[] = [{ name: e.name, path }]
      let end = path
      for (let inner = onlyFolderIn(listings.get(end)); inner !== null; inner = onlyFolderIn(listings.get(end))) {
        end = `${end}/${inner}`
        parts.push({ name: inner, path: end })
      }
      const open = opened.has(path)
      out.push({ path: end, name: parts.map((p) => p.name).join('/'), depth, folder: true, mark: markOf(path, true), parts, open })
      if (open) add(end, depth + 1)
    }
    if (listing.more) out.push({ path: `${sub}/…`, name: moreLabel, depth, folder: false, mark: null, more: true, parts: [], open: false })
  }
  add('', 0)
  return out
}
