// Worktrees for sessions: made with git when a session starts in one, and
// taken away again with its branch when the session is removed.
//
// A worktree goes where Claude Code puts its own, `.claude/worktrees/<name>`
// in the repository's main folder, on the branch `worktree-<name>`, made from
// the remote's default branch (fetched first) as Claude Code makes its own,
// or from the current commit when there is no remote. Files the repository's
// `.worktreeinclude` names, of those git ignores (`.env` and the like), are
// copied in, as Claude Code does.

import { execFile } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { WORKTREES_DIR, worktreeBranch, worktreeName } from '@oyakata/core'
import type { CreateWorktreeResult, RemoveWorktreeResult } from '../shared/api'

interface GitResult {
  ok: boolean
  out: string
  err: string
}

/** Runs git in a folder. Never asks for a password: a remote that wants one is skipped. */
function git(cwd: string, args: string[], timeout = 20_000): Promise<GitResult> {
  return new Promise((done) =>
    execFile(
      'git',
      args,
      {
        cwd,
        windowsHide: true,
        timeout,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      },
      (err, stdout, stderr) => done({ ok: !err, out: String(stdout), err: String(stderr || err?.message || '') }),
    ),
  )
}

/**
 * The main folder of the repository a folder is in, or null when it is in none. From inside
 * another worktree it is still the main one, so worktrees are never made inside worktrees.
 */
export async function repositoryRoot(folder: string): Promise<string | null> {
  if (!folder || !existsSync(folder)) return null
  const common = await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'], 10_000)
  if (!common.ok) return null
  const gitDir = normalize(common.out.trim())
  // A bare repository has no folder to work in.
  return gitDir.endsWith('.git') ? dirname(gitDir) : null
}

/** The commit a new worktree starts from: the remote's default branch, fetched first, or the current one. */
async function startingPoint(root: string): Promise<string> {
  const head = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
  const ref = head.out.trim()
  if (!head.ok || !ref.startsWith('origin/')) return 'HEAD'
  // Best effort: offline, or a remote that wants a password, starts from what is already here.
  await git(root, ['fetch', '--quiet', 'origin', ref.slice('origin/'.length)], 30_000)
  return ref
}

/** Keeps the worktrees out of the repository's own `git status`, in its local exclude file (never committed). */
async function excludeWorktrees(root: string, sample: string): Promise<void> {
  const ignored = await git(root, ['check-ignore', '--quiet', '--no-index', sample], 10_000)
  if (ignored.ok) return
  const common = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'], 10_000)
  if (!common.ok) return
  const file = join(normalize(common.out.trim()), 'info', 'exclude')
  try {
    mkdirSync(dirname(file), { recursive: true })
    const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
    appendFileSync(file, `${before && !before.endsWith('\n') ? '\n' : ''}# Sessions' worktrees (Oyakata)\n/${WORKTREES_DIR}/\n`)
  } catch {
    // Not being able to write it changes nothing else.
  }
}

/** Copies what `.worktreeinclude` names, of the files git ignores, into a new worktree. */
async function copyIncluded(root: string, worktree: string): Promise<string[]> {
  const list = join(root, '.worktreeinclude')
  if (!existsSync(list)) return []
  const ignored = await git(root, ['ls-files', '--others', '--ignored', '--exclude-standard'], 30_000)
  const named = await git(root, ['ls-files', '--others', '--ignored', '--exclude-from=.worktreeinclude'], 30_000)
  if (!ignored.ok || !named.ok) return []
  const ignoredSet = new Set(ignored.out.split('\n').filter(Boolean))
  const copied: string[] = []
  for (const file of named.out.split('\n').filter(Boolean)) {
    // Only ignored files (the rest is in the branch already), and never another worktree's.
    if (!ignoredSet.has(file) || file.startsWith(`${WORKTREES_DIR}/`)) continue
    const to = resolve(worktree, file)
    if (relative(worktree, to).startsWith('..')) continue
    try {
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(join(root, file), to)
      copied.push(file)
    } catch {
      // A file that cannot be copied is left out.
    }
  }
  return copied
}

/**
 * Makes a worktree for a new session started in `folder`. The session runs in the same
 * folder of the worktree as it was chosen in the repository (its root, or a folder in it).
 */
export async function createWorktree(folder: string): Promise<CreateWorktreeResult> {
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  const dir = join(root, ...WORKTREES_DIR.split('/'))
  const taken = existsSync(dir) ? readdirSync(dir) : []
  const name = worktreeName(taken)
  const path = join(dir, name)
  const branch = worktreeBranch(name)
  const base = await startingPoint(root)
  const made = await git(root, ['worktree', 'add', '-b', branch, path, base], 120_000)
  if (!made.ok) return { ok: false, error: made.err.trim() || 'git worktree add failed.' }
  await excludeWorktrees(root, `${WORKTREES_DIR}/${name}`)
  const copied = await copyIncluded(root, path)
  const inside = relative(root, resolve(folder))
  const cwd = inside && !inside.startsWith('..') && !isAbsolute(inside) && existsSync(join(path, inside)) ? join(path, inside) : path
  return { ok: true, root, path, branch, cwd, copied }
}

/**
 * Takes a session's worktree away, and its branch. A worktree with changes not committed is
 * kept unless `discardChanges`; a branch with commits not merged elsewhere is kept unless
 * `dropUnmergedBranch`, so nothing is lost without being asked.
 */
export async function removeWorktree(
  root: string,
  path: string,
  branch: string,
  options: { discardChanges?: boolean; dropUnmergedBranch?: boolean } = {},
): Promise<RemoveWorktreeResult> {
  if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
  if (existsSync(path)) {
    const removed = await git(root, ['worktree', 'remove', ...(options.discardChanges ? ['--force'] : []), path], 60_000)
    if (!removed.ok) {
      if (/modified or untracked files|contains modified|is dirty|use --force/i.test(removed.err)) return { ok: false, reason: 'changes' }
      return { ok: false, reason: 'error', error: removed.err.trim() }
    }
  } else {
    // Taken away outside the app: forget it.
    await git(root, ['worktree', 'prune'], 30_000)
  }
  const dropped = await git(root, ['branch', options.dropUnmergedBranch ? '-D' : '-d', branch], 30_000)
  if (dropped.ok) return { ok: true, branch: 'deleted' }
  if (/not fully merged/i.test(dropped.err)) return { ok: true, branch: 'kept-unmerged' }
  return { ok: true, branch: 'gone' }
}
