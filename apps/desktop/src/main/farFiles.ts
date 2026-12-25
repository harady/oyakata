// The files of a session's folder on another machine, asked for there (see farCalls/files.ts) and
// answered as those of this computer are: a path from there gets its machine back at its head (see
// place.ts in @oyakata/core). They are read and saved, and one is made, renamed
// or deleted: whatever else writes takes a full path of this computer, and refuses these. A machine is asked only while the app is connected to it, which this never does.

import type { WebContents } from 'electron'
import { isHere, parsePlace, placeText, type FolderApart, type FolderListing, type ImageFile, type Machine, type SavedFile, type TextFile } from '@oyakata/core'
import type { CreateFolderEntryReply, FileContentSearch, FolderTextSearch, RenameFolderEntryReply } from '../shared/api'
import type { FilePiece, FilePieceProblem } from '../shared/farFolderJobs'
import type { fileCalls } from './farCalls/files'
import { machineName } from './farConversations'
import { askFar } from './farFolder'
import { BOM } from './readFiles'

type FileCall = keyof typeof fileCalls

let askThere: typeof askFar = askFar
/** For a check: a stand-in for the machines. */
export function setAskThere(ask: typeof askFar): void {
  askThere = ask
}

/** Whether a folder or file is on another machine. */
export const isFar = (place: unknown): place is string => typeof place === 'string' && !isHere(place)

const APART = Symbol('apart')

/** What a machine answers of a place on it; null when that is in no session's folder, or it failed there. */
async function ask(place: unknown, call: FileCall, args: (path: string) => unknown[]): Promise<unknown> {
  if (!isFar(place)) return null
  const answer = await askThere<unknown>(place, call, args)
  if (answer.ok) return answer.value
  if (answer.why === 'apart') return APART
  // Without what was asked for: a path names what the person works on.
  console.warn(`${call} failed on another machine: ${answer.message}`)
  return null
}

/** For an answer that says nothing of the connection. */
const orNull = <T>(value: unknown): T | null => (value === APART ? null : (value as T | null))

export async function farEntries(folder: unknown, sub: unknown): Promise<FolderListing | FolderApart | null> {
  const listing = await ask(folder, 'files:list', (path) => [path, sub])
  // Reached again by this question itself: what is shown is to be followed again too, and looked at
  // again by the others that show it, such as an editor with text to save.
  if (listing !== APART && watched.has(folder as string) && !followed.has(folder as string)) void follow(folder as string).then((on) => on && farChanged(folder as string))
  return listing === APART ? { apart: true } : (listing as FolderListing | null)
}

export const farStatus = async (folder: unknown): Promise<{ out: string; under: string } | null> => orNull(await ask(folder, 'files:status', (path) => [path]))

export async function farText(place: unknown): Promise<TextFile> {
  const read = await ask(place, 'files:read', (path) => [path])
  return read === APART ? { error: 'apart' } : ((read as TextFile | null) ?? { error: 'unreadable' })
}

/**
 * Saves a file there (see writeTextFile). When the connection is lost before the answer comes, that is
 * said, and whether it was saved is not known: it is to be read again. To write over whatever is there
 * now is to write over what is read here first, so that a save on its way for long never takes the
 * place of a newer one.
 */
export async function farSave(place: unknown, text: unknown, expected: unknown, bom: unknown, anew: unknown): Promise<SavedFile> {
  if (typeof text !== 'string') return { error: 'failed' }
  const marked = (of: string, mark: boolean): string => (mark ? BOM + of : of)
  let was = typeof expected === 'string' ? marked(expected, bom === true) : null
  if (was === null && anew !== true) {
    const now = await farText(place)
    if ('error' in now && now.error === 'apart') return { error: 'apart' }
    // One that is not text any more is not what the person saw: it is not written over.
    was = 'error' in now ? '' : marked(now.text, now.bom === true)
  }
  const saved = await ask(place, 'files:write', (path) => [path, marked(text, bom === true), was, anew === true])
  return saved === APART ? { error: 'apart' } : ((saved as SavedFile | null) ?? { error: 'failed' })
}

/** One made or renamed there, by its place. */
async function entryThere(folder: unknown, call: 'files:create-entry' | 'files:rename-entry', ...given: unknown[]): Promise<CreateFolderEntryReply | RenameFolderEntryReply> {
  const reply = await ask(folder, call, (path) => [path, ...given])
  if (reply === APART) return { error: 'apart' }
  const done = reply as CreateFolderEntryReply | RenameFolderEntryReply | null
  if (!done) return { error: 'unavailable' }
  return 'path' in done ? { path: placeText(parsePlace(folder as string)!.machine, done.path) } : done
}
export const farCreate = (folder: unknown, sub: unknown, name: unknown, directory: unknown): Promise<CreateFolderEntryReply> => entryThere(folder, 'files:create-entry', sub, name, directory)
export const farRename = (folder: unknown, path: unknown, name: unknown): Promise<RenameFolderEntryReply> => entryThere(folder, 'files:rename-entry', path, name)

/** Deletes an entry there for good: no trash of that machine is known here. */
export async function farDelete(folder: unknown, path: unknown): Promise<'deleted' | 'failed' | 'apart'> {
  const gone = await ask(folder, 'files:delete-entry', (at) => [at, path])
  return gone === APART ? 'apart' : gone === true ? 'deleted' : 'failed'
}

export async function farSearch(folder: unknown, sub: unknown, query: unknown): Promise<FolderTextSearch | null> {
  const found = orNull<FolderTextSearch>(await ask(folder, 'files:find-text', (path) => [path, sub, query]))
  const machine = found && parsePlace(folder as string)!.machine
  return found && { ...found, matches: found.matches.map((m) => ({ ...m, path: placeText(machine, m.path) })) }
}

/** What was found there; thrown when it could not be looked for, as when that machine is not reached. */
async function foundThere<T>(folder: string, call: 'files:all' | 'files:find-contents', ...given: unknown[]): Promise<T> {
  const found = await ask(folder, call, (path) => [path, ...given])
  if (found === APART || found === null) throw new Error('The folder could not be read on that machine.')
  return found as T
}
/** Every file of a folder there, relative to it (see folderFiles). */
export const farAll = (folder: string): Promise<string[]> => foundThere(folder, 'files:all')
export const farFindContents = (window: number, folder: string, query: unknown, look: unknown): Promise<FileContentSearch> => foundThere(folder, 'files:find-contents', query, look, window)

/** A piece of a file there, for its download. */
export async function farPiece(place: string, at: number, word: string | null): Promise<FilePiece | { error: FilePieceProblem | 'apart' }> {
  const piece = await ask(place, 'files:piece', (path) => [path, at, word])
  return piece === APART ? { error: 'apart' } : ((piece as FilePiece | { error: FilePieceProblem } | null) ?? { error: 'unreadable' })
}

export const farDocumentImage = async (document: unknown, ref: unknown): Promise<string | null> => orNull(await ask(document, 'files:document-image', (path) => [path, ref]))

/**
 * The place of a file that a session on another machine names, or that is named by its place, when
 * it is there in the session's folder, whatever is in it; null for any other. `cwd`: the folder a
 * relative one is taken from, the session's or one inside it.
 */
export async function farNamed(path: unknown, cwd: unknown): Promise<string | null> {
  if (typeof path !== 'string') return null
  // One named by its place is asked about from the folder it is in, by its path there.
  const place = isFar(path) ? path : cwd
  const full = orNull<string>(await ask(place, 'files:named', (at) => (place === path ? [at, at.slice(0, at.lastIndexOf('/')) || '/'] : [path, at])))
  return full && (place === path ? path : placeText(parsePlace(cwd as string)!.machine, full))
}

/** An image a session names, as a data URL. */
export async function farImage(path: unknown, cwd: unknown): Promise<string | null> {
  const place = isFar(path) ? path : await farNamed(path, cwd)
  return orNull(await ask(place, 'files:image', (at) => [at]))
}

/** An image file of another machine, to show in a tab. */
export async function farImageFile(place: unknown): Promise<ImageFile> {
  const url = await ask(place, 'files:image', (path) => [path])
  if (url === APART) return { error: 'apart' }
  if (typeof url === 'string') return { url }
  // It says only that there is no picture; why is asked for as of any file.
  const read = await farText(place)
  return { error: 'error' in read && (read.error === 'large' || read.error === 'outside' || read.error === 'apart') ? read.error : 'unreadable' }
}

/** The pages that show each folder, by its place: told when it changes there, and when its machine is reached again. */
const watched = new Map<string, Set<WebContents>>()
/** Those of them that are watched there now, or about to be. */
const followed = new Set<string>()
const hooked = new WeakSet<WebContents>()

async function follow(folder: string): Promise<boolean> {
  followed.add(folder)
  const watching = (await ask(folder, 'files:watch', (path) => [path])) === true
  if (!watching) followed.delete(folder)
  return watching
}

/** Tells the page when something shown of the folder changes, until unwatchFar. */
export async function watchFar(folder: unknown, page: WebContents): Promise<boolean> {
  if (!isFar(folder) || !parsePlace(folder)?.machine) return false
  if (!hooked.has(page)) {
    hooked.add(page)
    page.once('destroyed', () => {
      for (const f of [...watched.keys()]) unwatchFar(f, page)
    })
  }
  const pages = watched.get(folder) ?? new Set()
  watched.set(folder, pages.add(page))
  return follow(folder)
}

export function unwatchFar(folder: unknown, page: WebContents): void {
  if (typeof folder !== 'string') return
  const pages = watched.get(folder)
  if (!pages?.delete(page) || pages.size) return
  watched.delete(folder)
  followed.delete(folder)
  void ask(folder, 'files:unwatch', (path) => [path])
}

/** Something shown of a folder changed there. */
export function farChanged(folder: string): void {
  for (const page of watched.get(folder) ?? []) if (!page.isDestroyed()) page.send('files:changed', folder)
}

/** Whether pages show folders of a machine. */
export const showsFar = (machine: Machine): boolean => [...watched.keys()].some((folder) => machineName(parsePlace(folder)!.machine!) === machineName(machine))

/** A machine is reached again, or was cut off: what was watched there is no longer, and what is shown may be old. */
export async function farReached(machine: Machine): Promise<void> {
  for (const folder of [...watched.keys()]) {
    if (machineName(parsePlace(folder)!.machine!) !== machineName(machine)) continue
    await follow(folder)
    farChanged(folder)
  }
}
