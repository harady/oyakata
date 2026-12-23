// The files that tell an agent how to work in a folder, and what Claude Code has learned there, so
// they can be opened from one place. Only the well-known names below are listed or created, never a
// path the page makes up. Each agent's own docs say where it reads them.

import { lstat, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { repositoryRoot } from './worktrees'
import { claudeHome, codexHome } from './vendorHome'
import { PROJECT_FILES, instructionCandidates } from './instructionFilePaths'
import { isNetworkPath } from '@oyakata/core'
import { folderOk } from './changes'
import { realPlace } from './drivePath'
import type { InstructionFile } from '../shared/api'

/** A file, or a link that leads to one. */
async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false
}

/** Whether anything has this name, a link that leads nowhere included. */
async function taken(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null)) !== null
}

async function localRoot(folder: unknown): Promise<string | null> {
  if (!folderOk(folder)) return null
  const root = await realPlace(folder).catch(() => null)
  return root && !isNetworkPath(root) ? root : null
}

/** The files above for a session's folder: those there, and the project's own that can be made. */
export async function instructionFiles(folder: unknown): Promise<InstructionFile[] | null> {
  const root = await localRoot(folder)
  if (!root) return null
  // Claude Code keeps one memory for a repository, whatever worktree or subfolder a session is in.
  const memoryRoot = (await repositoryRoot(root)) ?? root
  const found = await Promise.all(instructionCandidates(root, homedir(), claudeHome(), codexHome(), memoryRoot).map(async ({ create, ...file }) => ({ ...file, exists: await isFile(file.path), create: create && !(await taken(file.path)) })))
  return found.filter((file) => file.exists || (file.scope === 'project' && file.create)).map(({ create: _create, ...file }) => file)
}

/** Makes an empty AGENTS.md or CLAUDE.md in the folder; never writes over a file that is there. */
export async function createInstructionFile(folder: unknown, name: unknown): Promise<boolean> {
  const root = await localRoot(folder)
  const entry = PROJECT_FILES.find((file) => file.create && file.name === name)
  if (!root || !entry) return false
  const path = join(root, entry.name)
  try {
    await writeFile(path, '', { flag: 'wx' })
    return true
  } catch {
    return false
  }
}
