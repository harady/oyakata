// A setup command a repository carries for its new worktrees: `scripts.setup` in an
// `oyakata.yaml` at the repository's top. It runs commands the person did not type, so it only
// runs once they have seen it: the command is shown, and allowed for that text (a changed
// command is asked again). What was allowed is kept in a small file beside the other app data.

import { app } from 'electron'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileInPlaceSync } from './fileInPlace'
import { projectKey } from '@oyakata/core'
import { readFileSync } from 'node:fs'

export const REPO_SETUP_FILE = 'oyakata.yaml'
const FILE_MAX = 64 * 1024

export interface RepoSetup {
  command: string
  /** A fingerprint of the command text, which allowing it is kept for. */
  hash: string
  /** The person allowed exactly this command for this repository before. */
  allowed: boolean
}

const hashOf = (command: string) => createHash('sha256').update(command).digest('hex')
const allowedFile = () => join(app.getPath('userData'), 'repo-setups-allowed.json')

function allowedMap(): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(allowedFile(), 'utf8')) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** The repository's setup command, and whether it was allowed as it is now; null when it has none. */
export async function readRepoSetup(root: string): Promise<RepoSetup | null> {
  let text: string
  try {
    text = (await readFile(join(root, REPO_SETUP_FILE), 'utf8')).slice(0, FILE_MAX)
  } catch {
    return null
  }
  const { repoSetupCommand } = await import('./repoSetupText')
  const command = repoSetupCommand(text)
  if (!command) return null
  const hash = hashOf(command)
  return { command, hash, allowed: allowedMap()[projectKey(root, process.platform)] === hash }
}

/** Keeps that this command was allowed for the repository, if the file still says it. */
export async function allowRepoSetup(root: string, hash: string): Promise<boolean> {
  const found = await readRepoSetup(root)
  if (!found || found.hash !== hash) return false
  writeFileInPlaceSync(allowedFile(), JSON.stringify({ ...allowedMap(), [projectKey(root, process.platform)]: hash }))
  return true
}
