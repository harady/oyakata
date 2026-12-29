// The commands a repository carries for its worktrees: `scripts.setup` (a new one's) and
// `scripts.archive` (before one is deleted) in an `oyakata.yaml` at the repository's top. Each runs commands the person did not type, so it only
// runs once they have seen it: the command is shown, and allowed for that text (a changed
// command is asked again). What was allowed is kept in a small file beside the other app data.

import { app } from 'electron'
import { isFar } from './farFiles'
import { farRepoFile } from './farWorktrees'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readRepoFile, repoSetupCommand, type RepoScript } from './repoSetupText'
import { readInTime, writeFileInPlaceSync } from './fileInPlace'
import { isOnMachine, projectKey } from '@oyakata/core'


export interface RepoSetup {
  command: string
  /** A fingerprint of the command text, which allowing it is kept for. */
  hash: string
  /** The person allowed exactly this command for this repository before. */
  allowed: boolean
}

const hashOf = (command: string) => createHash('sha256').update(command).digest('hex')
// One file for each: allowing one command says nothing of the other.
const allowedFile = (script: RepoScript) => join(app.getPath('userData'), `repo-${script}s-allowed.json`)

/** `held`: called when the file is there and could not be read, so that what it allows is not known. */
function allowedMap(script: RepoScript, held?: () => void): Record<string, string> {
  try {
    const raw = JSON.parse(readInTime(allowedFile(script))) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {}
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code && code !== 'ENOENT') held?.()
    return {}
  }
}

/**
 * The repository's command, and whether it was allowed as it is now; null when it has none. For one
 * on another machine (`root` is its place) this throws while that is not connected.
 */
export async function readRepoSetup(root: string, script: RepoScript = 'setup'): Promise<RepoSetup | null> {
  const text = await (isFar(root) ? farRepoFile(root) : readRepoFile(root))
  const command = text === null ? undefined : await repoSetupCommand(text, script)
  if (!command) return null
  const hash = hashOf(command)
  return { command, hash, allowed: allowedMap(script)[projectKey(root, process.platform)] === hash }
}

/** Another machine answers to the name of this one (see machineIdentity.ts): what was allowed in its repositories is asked about again. False when a file could not be made to say so. */
export function forgetCommandsOn(machine: string): boolean {
  let done = true
  for (const script of ['setup', 'archive'] as const) {
    const allowed = Object.entries(allowedMap(script, () => { done = false }))
    const left = allowed.filter(([root]) => !isOnMachine(root, machine))
    if (left.length === allowed.length) continue
    try {
      writeFileInPlaceSync(allowedFile(script), JSON.stringify(Object.fromEntries(left)))
    } catch (e) {
      // What else is to be forgotten still is.
      console.warn('The allowed commands could not be written:', e)
      done = false
    }
  }
  return done
}

/** Keeps that this command was allowed for the repository, if the file still says it. */
export async function allowRepoSetup(root: string, hash: string, script: RepoScript = 'setup'): Promise<boolean> {
  const found = await readRepoSetup(root, script)
  if (!found || found.hash !== hash) return false
  writeFileInPlaceSync(allowedFile(script), JSON.stringify({ ...allowedMap(script), [projectKey(root, process.platform)]: hash }))
  return true
}
