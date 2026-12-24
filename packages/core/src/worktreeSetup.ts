// A project's setup command: run in each new worktree made for it (installing what it needs,
// say), beside the agent that works there, or before it. Typed by the person in the settings,
// and kept with them; nothing in a repository can set it.

import type { AppState } from './index.ts'
import type { AppSettings } from './settings.ts'
import { projectKey } from './projects.ts'

export interface WorktreeSetup {
  /** The project's folder, as shown in the settings. */
  folder: string
  command: string
  /** The agent starts once the command has succeeded; else at once, beside it. */
  wait?: true
}

const COMMAND_MAX = 2000

/** A project's folder and the command kept for it, as they may be saved; undefined when either is missing. */
export function cleanWorktreeCommand(raw: unknown): { folder: string; command: string } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const folder = typeof r.folder === 'string' ? r.folder : ''
  // One line, as typed in the field.
  const command = typeof r.command === 'string' ? r.command.replace(/[\0\r\n]+/g, ' ').trim() : ''
  if (!folder || folder.length > 1024 || !command || command.length > COMMAND_MAX) return undefined
  return { folder, command }
}

function cleanSetup(raw: unknown): WorktreeSetup | undefined {
  const clean = cleanWorktreeCommand(raw)
  return clean && { ...clean, ...((raw as { wait?: unknown }).wait === true ? { wait: true as const } : {}) }
}

/** The setups kept in saved settings, by project (see `projectKey`); undefined for none. */
export function parseWorktreeSetups(raw: unknown, platform = ''): Record<string, WorktreeSetup> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, WorktreeSetup> = {}
  for (const value of Object.values(raw as Record<string, unknown>)) {
    const setup = cleanSetup(value)
    if (setup) out[projectKey(setup.folder, platform)] = setup
  }
  return Object.keys(out).length ? out : undefined
}

/** The setup of the first of these folders that has one: a repository's, then the folder chosen in it. */
export function worktreeSetup(settings: AppSettings | undefined, folders: readonly string[], platform: string): WorktreeSetup | undefined {
  const all = Object.values(settings?.worktreeSetups ?? {})
  for (const folder of folders) {
    const key = projectKey(folder, platform)
    const found = all.find((s) => projectKey(s.folder, platform) === key)
    if (found) return found
  }
  return undefined
}

/** Sets a project's setup command and whether its agent waits for it; an empty command removes it. */
export function setWorktreeSetup(state: AppState, folder: string, command: string, wait: boolean, platform: string): AppState {
  const key = projectKey(folder, platform)
  const kept = Object.values(state.settings?.worktreeSetups ?? {}).filter((s) => projectKey(s.folder, platform) !== key)
  const setup = cleanSetup({ folder, command, wait })
  const all = Object.fromEntries([...kept, ...(setup ? [setup] : [])].map((s) => [projectKey(s.folder, platform), s]))
  const settings: AppSettings = { ...state.settings }
  if (Object.keys(all).length) settings.worktreeSetups = all
  else delete settings.worktreeSetups
  return { ...state, settings }
}

/**
 * What runs a setup command and ends with its result: in the shell chosen for shell sessions when
 * it is one known to take a command, else the system's.
 */
export function setupLaunch(command: string, platform: string, shell?: { file: string; args: string[] }): { file: string; args: string[] } {
  const name = shell?.file.replace(/\\/g, '/').split('/').pop()?.toLowerCase().replace(/\.exe$/, '')
  if (shell && (name === 'pwsh' || name === 'powershell')) return { file: shell.file, args: ['-NoLogo', '-Command', command] }
  if (shell && name === 'cmd') return { file: shell.file, args: ['/d', '/s', '/c', command] }
  if (shell && (name === 'bash' || name === 'zsh')) return { file: shell.file, args: ['-l', '-c', command] }
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo', '-Command', command] }
  return { file: '/bin/sh', args: ['-l', '-c', command] }
}
