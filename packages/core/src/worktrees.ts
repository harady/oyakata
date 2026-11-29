// Sessions in a worktree of their own: a git worktree made for the session,
// on a branch of its own, so several agents can work on one repository side
// by side without stepping on each other's files.
//
// The worktree goes in the same place, and gets the same kind of name and
// branch, as the Claude Code CLI's own (`claude --worktree`):
// `<repository>/.claude/worktrees/<name>`, on the branch `worktree-<name>`.
// The git work itself is the main process's; this is what it is named and
// how a session keeps it.

import type { Session } from './index.ts'

/** Where in a repository its worktrees go: where `claude --worktree` puts its own. */
export const WORKTREES_DIR = '.claude/worktrees'

/** The worktree a session runs in. Its folder is the session's `cwd`. */
export interface SessionWorktree {
  /** The repository's main folder, which the worktree was made from. */
  root: string
  /** The worktree's own folder (the session runs in it, or in a folder of it). */
  path: string
  /** The branch made for it. */
  branch: string
}

// Three words for a name, as `claude --worktree` names one it is not given a name for.
const ADJECTIVES = 'bright calm clever eager gentle happy keen lively merry nimble proud quick quiet steady swift tidy vivid warm wise brave'.split(' ')
const VERBS = 'running jumping flying singing dancing climbing drifting gliding hopping humming roaming rolling sailing skating sliding soaring spinning swimming wandering whistling'.split(' ')
const NOUNS = 'fox otter heron badger falcon lynx marten owl panda puffin raven robin salmon seal sparrow swan tiger turtle walrus wren'.split(' ')

/** A new worktree's name: three words, none of `taken`. */
export function worktreeName(taken: readonly string[] = [], random: () => number = Math.random): string {
  const pick = (words: readonly string[]) => words[Math.floor(random() * words.length)]!
  for (let i = 0; i < 50; i++) {
    const name = `${pick(ADJECTIVES)}-${pick(VERBS)}-${pick(NOUNS)}`
    if (!taken.includes(name)) return name
  }
  return `${pick(ADJECTIVES)}-${pick(VERBS)}-${pick(NOUNS)}-${Math.floor(random() * 10000)}`
}

/**
 * The names a new worktree must not take: those of the worktree folder's folders, and those of
 * `worktree-*` branches (one kept when its worktree went is taken all the same).
 */
export function takenWorktreeNames(folders: readonly string[], branches: readonly string[]): string[] {
  const prefix = worktreeBranch('')
  return [...folders, ...branches.map((b) => b.trim()).filter((b) => b.startsWith(prefix)).map((b) => b.slice(prefix.length))]
}

/** The branch a worktree gets, named as `claude --worktree` names its own. */
export function worktreeBranch(name: string): string {
  return `worktree-${name}`
}

/** A worktree name is plain: letters, digits and hyphens, so it is safe as a folder and a branch name. */
export function isWorktreeName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name)
}

/** A session's worktree as stored, or undefined when it is not a usable one. */
export function cleanWorktree(raw: unknown): SessionWorktree | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { root, path, branch } = raw as { root?: unknown; path?: unknown; branch?: unknown }
  const folder = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1024 && !/[\0\r\n]/.test(v)
  if (!folder(root) || !folder(path)) return undefined
  if (typeof branch !== 'string' || !/^[\w./-]{1,200}$/.test(branch)) return undefined
  return { root, path, branch }
}

/**
 * A folder's path to compare: one kind of slash, no slash at the end, in one case. In one case
 * always, so that when in doubt (a case-sensitive disk) two folders read as one: what this decides
 * is whether a worktree is kept for a session in it, and keeping is the safe side.
 */
function comparable(folder: string): string {
  return folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Whether `folder` is `parent` or a folder in it (leaning to yes; see comparable). */
export function isFolderIn(folder: string, parent: string): boolean {
  const f = comparable(folder)
  const p = comparable(parent)
  return f === p || f.startsWith(`${p}/`)
}

/**
 * The worktree that removing `session` deletes with it: the one made for it, unless another
 * session (handed off from it, or started in its folder) still works in it. Null when none.
 */
export function worktreeToDelete(sessions: readonly Pick<Session, 'id' | 'cwd' | 'worktree'>[], session: Pick<Session, 'id' | 'cwd' | 'worktree'>): SessionWorktree | null {
  const tree = session.worktree
  if (!tree) return null
  const shared = sessions.some((s) => s.id !== session.id && isFolderIn(s.cwd, tree.path))
  return shared ? null : tree
}

/** The folder a session belongs to as a project: its repository for one in a worktree, else its own. */
export function projectFolder(session: Pick<Session, 'cwd' | 'worktree'>): string {
  return session.worktree?.root ?? session.cwd
}
