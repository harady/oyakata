// A project made of several folders: the project's own, where its sessions start, and others beside it
// (another repository, a folder of documents) that its agents may read and change too.
//
// The others are kept with the project's preferences (see repositoryPreferences.ts) and given to an agent
// each time it starts, by the option its CLI has for it. One nobody trusted, or that is not there, is not
// given; the pane says so.

import type { Session, VendorId } from './index.ts'
import { cleanProjectFolders } from './repositoryPreferences.ts'
import { folderTrustedHere, projectPreference, type AppSettings } from './settings.ts'
import { isFolderIn, projectFolder } from './worktrees.ts'

/** The other folders of the project a session belongs to, but for those it runs in already. */
export function otherProjectFolders(settings: AppSettings | undefined, session: Pick<Session, 'cwd' | 'worktree'>): string[] {
  return (projectPreference(settings, projectFolder(session))?.folders ?? []).filter((folder) => !isFolderIn(folder, session.cwd))
}

/** Every project's other folders that the user trusted: the app shows their files and changes, as it does a session's own. */
export function trustedProjectFolders(settings: AppSettings | undefined): string[] {
  return (settings?.repositoryPreferences ?? []).flatMap((project) => project.folders ?? []).filter((folder) => folderTrustedHere(settings, folder))
}

/** The folders whose files and changes a session's side panel can show: its own, then its project's others. */
export function viewableFolders(settings: AppSettings | undefined, session: Pick<Session, 'cwd' | 'worktree'>): string[] {
  return [session.cwd, ...otherProjectFolders(settings, session).filter((folder) => folderTrustedHere(settings, folder))]
}

/** A message for an agent about files of `folder`, which says where they are when that is not where it works. */
export function aboutFolder(session: Pick<Session, 'cwd'>, folder: string, message: string): string {
  return isFolderIn(session.cwd, folder) || isFolderIn(folder, session.cwd) ? message : `This is about the folder ${JSON.stringify(folder)}.\n\n${message}`
}

/** Why a folder of the project was not given to an agent. */
export type FolderLeftOutWhy = 'missing' | 'untrusted' | 'unsupported'

/** What an agent was started with of its project's other folders. */
export interface GivenFolders {
  given: string[]
  leftOut: { path: string; why: FolderLeftOutWhy }[]
}

/** Sorts the folders asked for into those an agent is given and those it is not. */
export function foldersToGive(asked: readonly unknown[], is: { trusted: (folder: string) => boolean; there: (folder: string) => boolean }): GivenFolders {
  const out: GivenFolders = { given: [], leftOut: [] }
  for (const path of cleanProjectFolders(asked) ?? []) {
    if (!is.there(path)) out.leftOut.push({ path, why: 'missing' })
    else if (!is.trusted(path)) out.leftOut.push({ path, why: 'untrusted' })
    else out.given.push(path)
  }
  return out
}

/** The same, for an agent that takes no more folders. */
export function withoutFolders(folders: GivenFolders): GivenFolders {
  return { given: [], leftOut: [...folders.leftOut, ...folders.given.map((path) => ({ path, why: 'unsupported' as const }))] }
}

/**
 * Whether an agent run in a terminal can be given more folders: its command takes `--add-dir` (Claude
 * Code 2.1.355, Codex 0.177.3, Antigravity 1.6.2, Grok Build 1.0.112).
 */
export function terminalTakesFolders(vendor: VendorId): boolean {
  return vendor === 'claude' || vendor === 'codex' || vendor === 'antigravity' || vendor === 'grok'
}

/**
 * Whether an agent started as a chat can be given more folders. One run over ACP says so itself as it
 * starts; Grok Build (1.0.112) says it takes none.
 */
export function chatTakesFolders(vendor: VendorId): boolean {
  return vendor !== 'grok'
}

/**
 * The words that give an agent more folders. Each folder is one word with its option: Claude Code's
 * `--add-dir` takes every word after it as one more folder, up to the next option.
 */
export function folderArgs(vendor: VendorId, folders: readonly string[]): string[] {
  return terminalTakesFolders(vendor) ? folders.map((folder) => `--add-dir=${folder}`) : []
}

/** Has Claude Code read the instructions (CLAUDE.md) of the folders it is given, which it leaves out by itself. */
export const CLAUDE_FOLDERS_MEMORY_ENV = { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } as const
