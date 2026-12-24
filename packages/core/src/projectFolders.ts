// A project made of several folders: the project's own, where its sessions start, and others beside it
// (another repository, a folder of documents) that its agents may read and change too.
//
// The others are kept with the project's preferences (see repositoryPreferences.ts) and given to an agent
// each time it starts, by the option its CLI has for it. One nobody trusted, or that is not there, is not
// given; the pane says so.

import { folderName, type AppState, type Session, type VendorId } from './index.ts'
import { cleanProjectFolders } from './repositoryPreferences.ts'
import { folderTrustedHere, projectPreference, type AppSettings } from './settings.ts'
import { isFolderIn, projectFolder, sameFolderIn } from './worktrees.ts'
import { machineKey } from './place.ts'

type Place = Pick<Session, 'cwd' | 'worktree' | 'addedFolders'>

/**
 * Where a session works on a folder of its project: in the worktree made for the session in that
 * folder's repository, or with the one it was started in, when there is one; else where the folder is. A repository within another counts first.
 */
function whereItWorks(session: Place, folder: string): string {
  const tree = session.worktree
  if (!tree) return folder
  const trees = [...(tree.existing ? [] : [tree]), ...(tree.others ?? [])]
  for (const { root, path, links } of trees) {
    const link = links?.find((l) => isFolderIn(folder, l.folder) && isFolderIn(l.folder, folder))
    if (link) return sameFolderIn(link.place, root, path)
  }
  const [found] = trees.filter((o) => isFolderIn(folder, o.root)).sort((a, b) => b.root.length - a.root.length)
  return found && !isFolderIn(folder, found.path) ? sameFolderIn(folder, found.root, found.path) : folder
}

/** What a folder a session works in is shown as: in a worktree made for it, by the folder of the repository, as all of them have the worktree's name. */
export function placeName(session: Place, folder: string): string {
  const tree = session.worktree
  const found = tree && [tree, ...(tree.others ?? [])].find((o) => isFolderIn(folder, o.path))
  return folderName(found ? sameFolderIn(folder, found.path, found.root) : folder)
}

/** The other folders of its project and those added to the session, but for those it runs in already. */
export function otherProjectFolders(settings: AppSettings | undefined, session: Place): string[] {
  return foldersOf(settings, session, () => true)
}

function foldersOf(settings: AppSettings | undefined, session: Place, wanted: (folder: string) => boolean): string[] {
  const { openedAt } = session.worktree ?? {}
  // As the page it was started from had them: by the path the project was opened at.
  const set = (openedAt ? projectPreference(settings, openedAt) : undefined) ?? projectPreference(settings, projectFolder(session))
  const project = (set?.folders ?? []).filter(wanted).map((folder) => whereItWorks(session, folder))
  // One added to the session is the folder that was picked, wherever the session's own worktree is.
  const added = (session.addedFolders ?? []).filter(wanted)
  return [...new Set([...project, ...added])].filter((folder) => !isFolderIn(folder, session.cwd))
}

/**
 * How one more folder reaches a session that has started: at once (a Claude Code chat with no
 * terminal), or with a restart that resumes its conversation, once the turn under way has ended.
 * null when the agent cannot be given it, or a restart would lose the conversation. A Claude Code
 * terminal takes `/add-dir` itself, so it is not asked about here.
 */
export function howFolderIsAdded(
  vendor: VendorId,
  chat: 'stream' | 'codex' | 'acp' | 'terminal',
  /** `acpSays`: the running ACP agent says it takes more folders and can load its conversation again. */
  now: { acpSays?: boolean; hasConversation: boolean },
): 'live' | 'restart' | null {
  if (chat === 'stream') return 'live'
  if (chat === 'codex') return 'restart'
  if (chat === 'acp') return chatTakesFolders(vendor) && now.acpSays ? 'restart' : null
  return vendor !== 'claude' && terminalTakesFolders(vendor) && now.hasConversation ? 'restart' : null
}

/**
 * Whether a session does not already work in a folder: not within its own, nor among the others it is
 * given. Adding one it has would start its agent again for nothing, and leave a line to remove that
 * takes nothing away.
 */
export function isNewSessionFolder(settings: AppSettings | undefined, session: Place, folder: string): boolean {
  if (isFolderIn(folder, session.cwd)) return false
  return !otherProjectFolders(settings, session).some((f) => isFolderIn(f, folder) && isFolderIn(folder, f))
}

/** Keeps one more folder with a session, which its agent is given every time it starts. */
export function addSessionFolder(state: AppState, id: string, folder: string): AppState {
  return changeSessionFolders(state, id, (folders) => [...folders, folder])
}

export function removeSessionFolder(state: AppState, id: string, folder: string): AppState {
  return changeSessionFolders(state, id, (folders) => folders.filter((f) => f !== folder))
}

function changeSessionFolders(state: AppState, id: string, change: (folders: string[]) => string[]): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id) return s
      const { addedFolders, ...rest } = s
      const next = cleanProjectFolders(change(addedFolders ?? []), s.cwd)
      return next ? { ...rest, addedFolders: next } : rest
    }),
  }
}

/**
 * The folders whose files and changes a session's side panel can show: its own, then its project's
 * others. Only those on the machine the session is on (see place.ts).
 */
export function viewableFolders(settings: AppSettings | undefined, session: Place): string[] {
  return [session.cwd, ...foldersOf(settings, session, (folder) => folderTrustedHere(settings, folder))].filter((folder) => machineKey(folder) !== null && machineKey(folder) === machineKey(session.cwd))
}

/** A message for an agent about files of `folder`, which says where they are when that is not where it works. */
export function aboutFolder(session: Pick<Session, 'cwd'>, folder: string, message: string): string {
  return isFolderIn(session.cwd, folder) ? message : `This is about the folder ${JSON.stringify(folder)}.\n\n${message}`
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
