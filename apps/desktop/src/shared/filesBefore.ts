/** What files held before the app put them back is kept this long (see main/filesBefore.ts). */
export const FILES_KEPT_DAYS = 7
export const FILES_KEPT_MS = FILES_KEPT_DAYS * 24 * 60 * 60_000

/** Whose the files discarded from a folder's changes are. */
export const changesOwner = (folder: string): string => `changes:${folder}`

/** Files put back for a session or a folder that can still be brought back to how they were. */
export interface FilesBefore {
  id: string
  files: string[]
}

/**
 * How bringing them back went: `changed` names those changed again since, with nothing done;
 * `left` those that could not be brought back; `gone`, that they are kept no longer.
 */
export type FilesBroughtBack = { changed: string[] } | { left: string[] } | { gone: true }

/** Nothing was done yet: these files could not be kept first, and the person is to be asked. */
export type Unkept = { unkept: string[] }
