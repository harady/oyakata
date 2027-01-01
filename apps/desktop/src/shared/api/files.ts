// The part of the bridge (see ../api.ts) that is about files and folders, and their previews.

import type { CopiedIn, FolderApart, FolderListing, ImageFile, OutsideText, RecordedPatch, SavedFile, TextFile } from '@oyakata/core'
import type { BrowserDownloadAction, FarDownload, FarDownloadProblem } from './browser'
import type { FileConflict } from './git'

export interface FileContentMatch {
  path: string
  line: number
  column: number
  text: string
  /** SHA-256 of the decoded text, without a leading BOM. */
  revision: string
  excerpt: string
}

/** How the words are looked for in a folder's files. */
export interface WordsLook {
  matchCase?: boolean
  /** Not inside a longer word. */
  wholeWord?: boolean
  /** The words are a regular expression. */
  regex?: boolean
}

export interface FileContentSearch {
  matches: FileContentMatch[]
  partial: boolean
  /** The regular expression cannot be read. */
  badPattern?: true
}

export interface ChangePatch extends RecordedPatch {
  /** A revision for the exact uncommitted text diff, when individual hunks can be staged. */
  hunkRevision?: string
  hunkTooLarge?: true
  /** Ranges between the displayed hunks, addressed by their original row indices. */
  unchanged?: { revision: string; gaps: ReadonlyArray<{ row: number; count: number }> }
  revealed?: RecordedPatch['lines']
}

/** `apart`: the folder is on another machine that is not reached, or was cut off before it said whether it was done. */
export type CreateFolderEntryReply = { path: string } | { error: 'name' | 'exists' | 'unavailable' | 'protected' | 'apart' }

export type RenameFolderEntryReply = CreateFolderEntryReply

export interface FolderTextMatch {
  path: string
  relative: string
  line: number
  column: number
  preview: string
}

export interface FolderTextSearch {
  matches: FolderTextMatch[]
  limited: boolean
}

/** A line that holds a name, relative to `SymbolSearch.folder` (forward slashes). */
export interface SymbolHitLine {
  path: string
  line: number
  column: number
  text: string
}

/** A name's definitions, and with them all its uses when they were asked for (see main/codeNavigation.ts). */
export interface SymbolSearch {
  folder: string
  definitions: SymbolHitLine[]
  references: SymbolHitLine[]
  /** More were found than are given back, or the search ran out of time. */
  limited: boolean
  /** How long the search took. */
  ms: number
}

/** What the window can ask for and is told of files and folders, and their previews. */
export interface FilesApi {
  /** A small picture of an image file, as a data URL; null when it is not one. */
  imagePreview(path: string): Promise<string | null>
  /**
   * Opens a file (relative paths from the folder given), or, as asked, shows it in its folder
   * (`reveal`) or opens it in VS Code (`editor`). An editor opens it at the line (and column) `at` names. Resolves to why it could not, or '' when it did.
   */
  openFile(path: string, cwd?: string, how?: 'open' | 'reveal' | 'editor' | `editor:${string}`, at?: { line: number; column?: number }): Promise<string>
  sessionPdfUrl(path: string, cwd?: string): Promise<string | null>
  openMedia(path: string, cwd?: string): Promise<string | null>
  closeMedia(url: string): void
  /** The code editors installed here (VS Code, Cursor, …), in the order they are offered. */
  editors(): Promise<{ id: string; label: string }[]>
  /** An image the chat names, as a data URL to show in the app; null when it cannot be shown (missing, too large). */
  imageFile(path: string, cwd?: string): Promise<string | null>
  /** A small picture and the size of a PNG or JPEG the chat names inside the session's folder, for a hover; null otherwise. */
  imagePeek(path: string, cwd?: string): Promise<{ url: string; width: number; height: number; bytes: number } | null>
  /** Of these folders, the ones that are not there. */
  missingFolders(folders: string[]): Promise<string[]>
  /** One folder of a session's folder (`sub` from its top, '' for the top); null when it cannot be read. */
  folderEntries(folder: string, sub: string): Promise<FolderListing | FolderApart | null>
  /** Copies files and folders dropped from the file manager into a folder of a session's folder, writing over nothing; null when it is not one. */
  copyIntoFolder(folder: string, sub: string, sources: string[]): Promise<CopiedIn | null>
  /** Gets a file ready to be dragged, as the button goes down on it. */
  readyDragOut(path: string): void
  /** Goes on with a drag of the page as one of the system's, of the file itself, which other programs take a copy of. False when the system was not handed it (no file of a session's folder now). */
  dragFileOut(path: string): Promise<boolean>
  /** What git says of a session's folder's files (see parseFileMarks); null outside git. */
  folderStatus(folder: string): Promise<{ out: string; under: string } | null>
  /** Tells onFolderChanged when something in a session's folder changes, until unwatchFolder. False when it cannot be watched. */
  watchFolder(folder: string): Promise<boolean>
  unwatchFolder(folder: string): void
  onFolderChanged(listener: (folder: string) => void): () => void
  /** Tells that nothing more has changed in a watched folder for a moment, after onFolderChanged told of what did. Only of folders on this computer. */
  onFolderSettled(listener: (folder: string) => void): () => void
  documentImage(document: string, ref: string): Promise<string | null>
  /** A picture a reply shows by its path, as a data address; only from inside the session's folder `cwd`, on this computer. */
  replyImage(path: string, cwd: string): Promise<string | null>
  /** A picture a sent message names by its path, as a data address; null where the path is to stay as it is (see sentImage). */
  sentImage(path: string, cwd: string): Promise<string | null>
  openHtmlPreview(path: string): Promise<{ token: string; url: string } | null>
  /** Keeps a figure's page where a preview tab can open it: the file's path, or null when it is too large. */
  saveHtmlFigure(document: string, title?: string): Promise<string | null>
  closeHtmlPreview(token: string): void
  /** Fires (after writes settle) when the file behind an open preview changed on disk. */
  onHtmlPreviewChanged(listener: (token: string) => void): () => void
  /** A file of a session's folder as text to edit (see TextFile). */
  /** Puts a dropped or pasted image beside a Markdown file; the link to it from there, or null. */
  addDocumentImage(document: string, source: { path: string } | { data: Uint8Array; mime: string }): Promise<string | null>
  readTextFile(path: string): Promise<TextFile>
  /** An image file of a session's folder, to show in a tab; without its picture when its time on disk is still `known`. */
  readImageFile(path: string, known?: number): Promise<ImageFile>
  /** One image outside the sessions' folders, once the person asked to see it. */
  readOutsideImage(path: string): Promise<ImageFile>
  /** One text file outside the sessions' folders, to read only, once the person asked to see it (see OutsideText). */
  readOutsideText(path: string, cwd?: string, known?: string, seen?: string): Promise<OutsideText>
  /** What the two sides are of a file Git still calls unmerged; null for any other file. */
  fileConflict(path: string): Promise<FileConflict | null>
  fileEditorDiff(path: string): Promise<ChangePatch | null>
  /** Who last changed each line of a file; null where it is not said (outside Git, too large, filtered). */
  fileEditorBlame(path: string): Promise<import('@oyakata/core').BlameRow[] | null>
  createFolderEntry(folder: string, sub: string, name: string, directory: boolean): Promise<CreateFolderEntryReply>
  /** Gives the entry at `path` (from the folder's top, with `/`) another name in its folder; never over one there. */
  renameFolderEntry(folder: string, path: string, name: string): Promise<RenameFolderEntryReply>
  /** Moves the entry at `path` to the trash; false when it could not. */
  trashFolderEntry(folder: string, path: string): Promise<boolean>
  /** Deletes the entry at `path` of a folder on another machine for good; `apart` as in CreateFolderEntryReply. */
  deleteFarEntry(folder: string, path: string): Promise<'deleted' | 'failed' | 'apart'>
  /** Asks the person where a file on another machine goes, and starts saving it there; why it did not start, or null. */
  downloadFar(place: string): Promise<FarDownloadProblem | null>
  farDownloads(): Promise<FarDownload[]>
  onFarDownloads(cb: (rows: FarDownload[]) => void): () => void
  actOnFarDownload(id: string, action: BrowserDownloadAction): Promise<boolean>
  searchFolderText(folder: string, sub: string, query: string): Promise<FolderTextSearch | null>
  /** Where a name in a session's file is defined, or also used; null when it cannot be looked for there. */
  /** `id`: a number of the caller's, to stop the search by with stopFindSymbol (its answer is then null or cut). */
  findSymbol(path: string, word: string, kind: 'definitions' | 'references', id?: number): Promise<SymbolSearch | null>
  stopFindSymbol(id: number): void
  /**
   * Saves it, only when its text is still `expected` (as last saved or read; null overwrites all the same).
   * A file not there is written only `anew`, and then only while nothing is there.
   */
  writeTextFile(path: string, text: string, expected: string | null, bom: boolean, anew?: boolean): Promise<SavedFile>
  /** Whether a file is there (a relative path is taken from `cwd`); folders do not count. */
  fileExists(path: string, cwd?: string): Promise<boolean>
  /** The app the system opens this link with ('' for none), or null when it is not one the app offers to open (see shared/appLinks.ts). */
  appOfLink(url: string): Promise<string | null>
  /** Opens it, once the person said so; false when it could not be. */
  openAppLink(url: string): Promise<boolean>
  /** Whether a full path is a folder of this computer. */
  isFolder(path: string): Promise<boolean>
  findFileContents(folder: string, query: string, look?: WordsLook): Promise<FileContentSearch>
  /** Unsaved file edits and writes still in progress in this window. */
  setFileEdits(dirty: boolean, saving: boolean, paths: string[]): void
}
