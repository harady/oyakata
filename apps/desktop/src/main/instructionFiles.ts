// The files that tell an agent how to work in a folder, and what Claude Code has learned there, so
// they can be opened from one place. Only the well-known names below are listed or created, never a
// path the page makes up. Each agent's own docs say where it reads them.

import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PROJECT_FILES, instructionCandidates } from './instructionFilePaths'
import { isNetworkPath } from '@oyakata/core'
import { folderOk } from './changes'
import type { InstructionFile } from '../shared/api'

async function isFile(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null))?.isFile() ?? false
}

async function localRoot(folder: unknown): Promise<string | null> {
  if (!folderOk(folder)) return null
  const root = await realpath(folder).catch(() => null)
  return root && !isNetworkPath(root) ? root : null
}

function homes(): { home: string; codexHome: string } {
  const home = homedir()
  return { home, codexHome: process.env.CODEX_HOME || join(home, '.codex') }
}

/** The files above for a session's folder: those there, and the project's own that can be made. */
export async function instructionFiles(folder: unknown): Promise<InstructionFile[] | null> {
  const root = await localRoot(folder)
  if (!root) return null
  const { home, codexHome } = homes()
  const found = await Promise.all(instructionCandidates(root, home, codexHome, folder as string).map(async ({ create, ...file }) => ({ ...file, exists: await isFile(file.path), create })))
  return found.filter((file) => file.exists || (file.scope === 'project' && file.create)).map(({ create: _create, ...file }) => file)
}

/** Makes an empty AGENTS.md or CLAUDE.md in the folder; never writes over a file that is there. */
export async function createInstructionFile(folder: unknown, name: unknown): Promise<boolean> {
  const root = await localRoot(folder)
  const entry = PROJECT_FILES.find((file) => file.create && file.name === name)
  if (!root || !entry) return false
  const path = join(root, entry.name)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, '', { flag: 'wx' })
    return true
  } catch {
    return false
  }
}
