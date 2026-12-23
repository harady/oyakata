// A project's archive command: run in a worktree made for one of its sessions, before the worktree
// is deleted (to stop a database started for it, say, or keep a copy of something). The other end of
// the setup command (worktreeSetup.ts), and kept as it is; nothing in a repository can set it.

import type { AppState } from './index.ts'
import type { AppSettings } from './settings.ts'
import { projectKey } from './projects.ts'
import { cleanWorktreeCommand } from './worktreeSetup.ts'

export interface WorktreeArchive {
  /** The project's folder, as shown in the settings. */
  folder: string
  command: string
}

function cleanArchive(raw: unknown): WorktreeArchive | undefined {
  const clean = cleanWorktreeCommand(raw)
  return clean && { folder: clean.folder, command: clean.command }
}

/** The archive commands kept in saved settings, by project (see `projectKey`); undefined for none. */
export function parseWorktreeArchives(raw: unknown, platform = ''): Record<string, WorktreeArchive> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const found = Object.values(raw as Record<string, unknown>).flatMap((value) => cleanArchive(value) ?? [])
  return found.length ? Object.fromEntries(found.map((a) => [projectKey(a.folder, platform), a])) : undefined
}

/** The archive command of the first of these folders that has one: a repository's, then the folder chosen in it. */
export function worktreeArchive(settings: AppSettings | undefined, folders: readonly string[], platform: string): WorktreeArchive | undefined {
  const all = Object.values(settings?.worktreeArchives ?? {})
  for (const folder of folders) {
    const key = projectKey(folder, platform)
    const found = all.find((a) => projectKey(a.folder, platform) === key)
    if (found) return found
  }
  return undefined
}

/** Sets a project's archive command; an empty one removes it. */
export function setWorktreeArchive(state: AppState, folder: string, command: string, platform: string): AppState {
  const key = projectKey(folder, platform)
  const kept = Object.values(state.settings?.worktreeArchives ?? {}).filter((a) => projectKey(a.folder, platform) !== key)
  const own = cleanArchive({ folder, command })
  const { worktreeArchives: _before, ...settings } = state.settings ?? {}
  const all = parseWorktreeArchives(Object.fromEntries([...kept, ...(own ? [own] : [])].map((a, i) => [i, a])), platform)
  return { ...state, settings: { ...settings, ...(all ? { worktreeArchives: all } : {}) } }
}
