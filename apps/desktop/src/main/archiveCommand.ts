// The command a project has for its worktrees that are about to be deleted ("Archive command" in the
// settings, or `scripts.archive` in the repository's oyakata.yaml): to stop what was started for
// one, or keep a copy of something in it. The page asks for it by the session, and only the
// worktree the app made for that session, and that goes with it, gets it.

import { parseState, projectFolder, shellLaunch, worktreeArchive, worktreeLabel, worktreeToDelete, type SessionWorktree } from '@oyakata/core'
import type { ArchiveCommand, ArchiveCommandResult } from '../shared/api'
import { appState } from './appState'
import { ARCHIVE_TIMEOUT_MS, runArchive, type ArchiveRunning } from './archiveRun'
import type { MarkedTree } from './farCalls/worktrees'
import { madeFarWorktree, runFarArchive } from './farWorktrees'
import { takeLoginShellEnv } from './loginShellEnv'
import { allowRepoSetup, readRepoSetup } from './repoSetup'
import { worktreeForSetup } from './worktrees'

interface Found {
  tree: SessionWorktree
  /** It is on another machine, where the command runs. */
  far?: MarkedTree
  command: string
  /** From the repository's file: what allowing it is kept for. */
  repo?: { root: string; hash: string; allowed: boolean }
}

async function find(sessionId: string): Promise<Found | null> {
  const state = parseState(appState(), { drafts: true })
  const session = state?.sessions.find((s) => s.id === sessionId)
  const tree = state && session ? worktreeToDelete(state.sessions, session) : null
  if (!state || !session || !tree) return null
  const far = madeFarWorktree(tree.root, tree.path, tree.branch) ?? undefined
  const made = far ?? (await worktreeForSetup(tree.path, tree).catch(() => null))
  if (!made) return null
  const own = worktreeArchive(state.settings, [tree.root, projectFolder(session)], process.platform)
  if (own) return { tree, far, command: own.command }
  const repo = await readRepoSetup(made.root, 'archive')
  return repo ? { tree, far, command: repo.command, repo: { root: made.root, hash: repo.hash, allowed: repo.allowed } } : null
}

/** The command to run before a session's worktree is deleted, and whether the person is asked first; null when there is none. */
export async function archiveCommandOf(sessionId: string): Promise<ArchiveCommand | null> {
  const found = await find(sessionId)
  return found && { command: found.command, ask: found.repo ? !found.repo.allowed : false }
}

const running = new Map<string, ArchiveRunning>()

/** Runs it, when it is still the one that was shown; running it allows the repository's as it is. */
export async function runArchiveCommand(sessionId: string, shown: string): Promise<ArchiveCommandResult> {
  const found = await find(sessionId)
  // Nothing to run any more (another session came into the worktree, or it is gone).
  if (!found) return { ok: true }
  if (found.command !== shown) return { ok: false, why: 'changed', output: '' }
  if (found.repo && !found.repo.allowed && !(await allowRepoSetup(found.repo.root, found.repo.hash, 'archive'))) return { ok: false, why: 'changed', output: '' }
  if (!found.far) await takeLoginShellEnv()
  const already = running.get(sessionId)
  if (already) return already.ended
  const timeoutMs = Number(process.env.OYAKATA_E2E_ARCHIVE_TIMEOUT_MS) || ARCHIVE_TIMEOUT_MS
  const run = found.far ? runFarArchive(found.far, found.command, timeoutMs) : runArchive(found.command, {
    cwd: found.tree.path,
    env: { ...process.env, OYAKATA_ROOT_PATH: found.tree.root, OYAKATA_WORKTREE_PATH: found.tree.path, OYAKATA_WORKTREE_NAME: worktreeLabel(found.tree) },
    shell: shellLaunch(parseState(appState())?.settings),
    timeoutMs,
  })
  running.set(sessionId, run)
  try {
    return await run.ended
  } finally {
    running.delete(sessionId)
  }
}

export function stopArchiveCommand(sessionId: string): void {
  running.get(sessionId)?.stop()
}

/** As the app quits: none is left running after it. */
export function stopArchiveCommands(): void {
  for (const run of running.values()) run.stop()
}
