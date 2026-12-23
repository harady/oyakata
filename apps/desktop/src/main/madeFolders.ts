// The folders the app makes: for sessions started with no project, and for bots. The person is not asked
// whether they trust one: it held nothing but what the app put there, and is theirs from the start. Each is known by the folder itself, not
// by its place, so one deleted and made again, or put in its place, is asked about as any other.

import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { renameSyncInTime, writeWholeSync } from './fileInPlace'
import { sameFolder } from './worktrees'

/**
 * `own`: the names of what the app itself put in it (none: it was left empty). `started`: an agent
 * was started in it while it held nothing else, so what is in it now came after.
 */
type MadeFolder = { path: string; id: string; own?: string[]; started?: true }

let file: string | null = null
let made: MadeFolder[] = []

/** Where the list is kept; read once the app knows its data folder. */
export function startMadeFolders(at: string): void {
  file = at
  try {
    const raw: unknown = JSON.parse(readFileSync(at, 'utf8'))
    made = Array.isArray(raw)
      ? raw.filter((m): m is MadeFolder => !!m && typeof m.path === 'string' && isAbsolute(m.path) && typeof m.id === 'string')
        .map((m) => ({ path: m.path, id: m.id, ...(Array.isArray(m.own) ? { own: m.own.filter((name) => typeof name === 'string') } : {}), ...(m.started === true ? { started: true as const } : {}) }))
      : []
  } catch {
    made = []
  }
}

function save(): void {
  if (!file) return
  try {
    const tmp = `${file}.tmp`
    writeWholeSync(tmp, JSON.stringify(made, null, 2))
    renameSyncInTime(tmp, file)
  } catch {
    // Kept in memory; written with the next change.
  }
}

/** Which folder is there: a new one of the same name differs, though its number may be used again: where a disk does not say when it was made, it is not told apart. Null for that, a link or none. */
function idOf(path: string): string | null {
  try {
    const at = lstatSync(path, { bigint: true })
    return at.isDirectory() && at.birthtimeNs > 0n ? `${at.dev}:${at.ino}:${at.birthtimeNs}` : null
  } catch {
    return null
  }
}

const entryOf = (folder: string): MadeFolder | undefined => {
  const entry = made.find((m) => sameFolder(m.path, folder))
  return entry && entry.id === idOf(folder) ? entry : undefined
}

/** Agents also read what a repository around their folder sets, which the app did not make. */
function insideRepository(folder: string): boolean {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return true
    if (dirname(at) === at) return false
  }
}

/** Makes a new empty folder under `root`, and keeps that the app made it. */
export async function makeFolder(root: string): Promise<string> {
  await mkdir(root, { recursive: true })
  const path = join(root, `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString('hex')}`)
  // Fails when it is there already: only a folder made here counts.
  await mkdir(path)
  keepMade(path)
  return path
}

/** Keeps that the app has just made `path`, a folder that was not there. `own`: the names of what it puts in it itself. */
export function keepMade(path: string, own: readonly string[] = []): void {
  const id = idOf(path)
  if (!id) return
  made = [...made.filter((m) => !sameFolder(m.path, path) && idOf(m.path) === m.id), { path, id, ...(own.length ? { own: [...own] } : {}) }]
  save()
}

/** Whether a folder holds nothing but what the app put there: files of those names, and folders of those names with nothing in them. */
function holdsOnly(folder: string, own: readonly string[]): boolean {
  return readdirSync(folder, { withFileTypes: true }).every((entry) =>
    own.includes(entry.name) && (entry.isFile() || (entry.isDirectory() && !readdirSync(join(folder, entry.name)).length)))
}

/** Whether `folder` is one the app made and an agent was started in while it held nothing of anyone else's. Not a folder inside it. */
export function startedInMadeFolder(folder: string): boolean {
  return entryOf(folder)?.started === true
}

/** Whether an agent may start in `folder` without asking, as the app made it and it still holds nothing of anyone else's; kept from then on. */
export function startsInMadeFolder(folder: string): boolean {
  if (!mayStartInMadeFolder(folder)) return false
  const entry = entryOf(folder)
  if (entry && !entry.started) {
    entry.started = true
    save()
  }
  return true
}

/** The same, asked before anything starts: nothing is kept. */
export function mayStartInMadeFolder(folder: string): boolean {
  const entry = entryOf(folder)
  if (!entry || entry.started) return !!entry
  try {
    return holdsOnly(folder, entry.own ?? []) && !insideRepository(folder)
  } catch {
    return false
  }
}
