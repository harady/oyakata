// Worktrees for sessions: made with git when a session starts in one, and
// taken away again with its branch when the session is removed.
//
// A worktree goes where the Claude Code CLI's `--worktree` puts its own,
// `.claude/worktrees/<name>` in the repository's main folder, on the branch
// `worktree-<name>`, made as `--worktree` makes its own by default: from the
// remote's default branch, fetched first, or from the current commit when
// there is no remote. Files the repository's `.worktreeinclude` names, of
// those git ignores (`.env` and the like), are copied in: the same file, read
// the same way, as Claude Code's.

import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { WORKTREES_DIR, worktreeBranch, worktreeName } from '@oyakata/core'
import type { CreateWorktreeResult, RemoveWorktreeResult, WorktreeState } from '../shared/api'

interface GitResult {
  ok: boolean
  out: string
  err: string
}

/** Runs git in a folder. Never asks for a password: a remote that wants one is skipped. */
function git(cwd: string, args: string[], timeout = 20_000, input?: string): Promise<GitResult> {
  return new Promise((done) => {
    const child = execFile(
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
    )
    child.stdin?.end(input ?? '')
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Whether two paths are the same folder (Windows' in any case). */
function sameFolder(a: string, b: string): boolean {
  const x = normalize(a).replace(/[\\/]+$/, '')
  const y = normalize(b).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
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
  // A bare repository (or a submodule's) has no main folder to work in.
  return basename(gitDir) === '.git' ? dirname(gitDir) : null
}

/** Whether git has a worktree at `path` on its list; null when git could not say. */
async function registered(root: string, path: string): Promise<boolean | null> {
  const listed = await git(root, ['worktree', 'list', '--porcelain'], 15_000)
  if (!listed.ok) return null
  return listed.out.split(/\r?\n/).some((l) => l.startsWith('worktree ') && sameFolder(l.slice('worktree '.length), path))
}

/**
 * The commit a new worktree starts from: the remote's default branch, fetched first, or the
 * current commit when there is no remote, or it cannot be told or reached.
 */
async function startingPoint(root: string): Promise<string> {
  if (!(await git(root, ['remote', 'get-url', 'origin'], 10_000)).ok) return 'HEAD'
  const noted = async () => {
    const head = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
    const ref = head.out.trim()
    return head.ok && ref.startsWith('origin/') ? ref.slice('origin/'.length) : null
  }
  // A remote added by hand has no default branch noted yet: the remote is asked for it.
  let branch = await noted()
  if (!branch && (await git(root, ['remote', 'set-head', 'origin', '--auto'], 30_000)).ok) branch = await noted()
  // Out of reach: the usual names, when the remote is known to have one of them.
  for (const usual of ['main', 'master']) {
    if (branch) break
    if ((await git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${usual}`], 10_000)).ok) branch = usual
  }
  if (!branch) return 'HEAD'
  // Best effort: offline, or a remote that wants a password, starts from what is already here.
  await git(root, ['fetch', '--quiet', 'origin', branch], 30_000)
  return (await git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], 10_000)).ok ? `origin/${branch}` : 'HEAD'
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
  if (!existsSync(join(root, '.worktreeinclude'))) return []
  // The files it names that are not in git; then, of those, the ones git ignores (only those are copied).
  const named = await git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-from=.worktreeinclude'], 30_000)
  if (!named.ok) return []
  const candidates = named.out.split('\0').filter((f) => f && !f.startsWith(`${WORKTREES_DIR}/`))
  if (!candidates.length) return []
  const ignored = await git(root, ['check-ignore', '-z', '--stdin'], 30_000, `${candidates.join('\0')}\0`)
  const copied: string[] = []
  for (const file of ignored.out.split('\0').filter(Boolean)) {
    const to = resolve(worktree, file)
    if (relative(worktree, to).startsWith('..')) continue
    try {
      await mkdir(dirname(to), { recursive: true })
      await copyFile(join(root, file), to)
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
  // Not tracking the remote's branch: a plain `git push` in the worktree pushes a branch of its own.
  const made = await git(root, ['worktree', 'add', '--no-track', '-b', branch, path, base], 120_000)
  if (!made.ok) {
    // Nothing half made is left behind: the folder and the branch were new.
    await discardNew(root, path, branch)
    return { ok: false, error: made.err.trim() || 'git worktree add failed.' }
  }
  await excludeWorktrees(root, `${WORKTREES_DIR}/${name}`)
  const copied = await copyIncluded(root, path)
  const inside = relative(root, resolve(folder))
  const cwd = inside && !inside.startsWith('..') && !isAbsolute(inside) && existsSync(join(path, inside)) ? join(path, inside) : path
  return { ok: true, root, path, branch, cwd, copied }
}

/** Takes away a worktree just made, and its branch, with all in it (nothing of the user's is in it yet). */
async function discardNew(root: string, path: string, branch: string): Promise<void> {
  if ((await registered(root, path)) !== false) await git(root, ['worktree', 'remove', '--force', path], 60_000)
  if (existsSync(path)) rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
  await git(root, ['worktree', 'prune'], 30_000)
  await git(root, ['branch', '-D', branch], 30_000)
}

/** Up to this many names of files are given in a question about losing them. */
const NAMED_FILES = 200

/**
 * What removing a session's worktree would lose, to ask about first: changes not committed
 * (files changed, or not in git), files git ignores that are not as in the main folder (a `.env`
 * changed in it), and commits of its branch that are in no other branch.
 */
export async function worktreeState(root: string, path: string, branch: string): Promise<WorktreeState> {
  const state: WorktreeState = { changes: [], ignored: [], unmerged: false }
  if (existsSync(path)) {
    const status = await git(path, ['status', '--porcelain', '-z', '--ignored'], 30_000)
    const entries = status.out.split('\0')
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!
      if (entry.length < 4) continue
      const code = entry.slice(0, 2)
      const file = entry.slice(3)
      // A rename or copy is followed by the name it had.
      if (code[0] === 'R' || code[0] === 'C') i++
      if (code !== '!!') {
        if (state.changes.length < NAMED_FILES) state.changes.push(file)
        continue
      }
      // An ignored folder (built files, packages) is taken to be made again; a file is compared.
      if (file.endsWith('/') || state.ignored.length >= NAMED_FILES) continue
      if (!(await sameAsIn(root, path, file))) state.ignored.push(file)
    }
  }
  const unique = await git(root, ['rev-list', '-n', '1', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches', '--remotes'], 30_000)
  state.unmerged = unique.ok && unique.out.trim() !== ''
  return state
}

/** Whether a file of a worktree is the same in the repository's main folder (as copied in). */
async function sameAsIn(root: string, worktree: string, file: string): Promise<boolean> {
  try {
    const a = join(worktree, file)
    const b = join(root, file)
    if (!existsSync(b) || statSync(a).size !== statSync(b).size) return false
    return (await readFile(a)).equals(await readFile(b))
  } catch {
    return false
  }
}

/**
 * Takes a session's worktree away, and its branch. A worktree with changes not committed is
 * kept unless `discardChanges`; the branch is deleted only when `dropBranch` (asked first when
 * it has commits in no other branch), else only if git finds it merged.
 */
export async function removeWorktree(
  root: string,
  path: string,
  branch: string,
  options: { discardChanges?: boolean; dropBranch?: boolean } = {},
): Promise<RemoveWorktreeResult> {
  if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
  if ((await registered(root, path)) !== false) {
    for (let tries = 1; ; tries++) {
      const removed = await git(root, ['worktree', 'remove', ...(options.discardChanges ? ['--force'] : []), path], 60_000)
      if (removed.ok) break
      if (/modified or untracked files|contains modified|is dirty|use --force/i.test(removed.err)) return { ok: false, reason: 'changes' }
      // On Windows a file a process still holds is not deleted: git may have taken the worktree
      // off its list all the same, the rest of its files left. What is left goes too.
      if ((await registered(root, path)) === false) {
        if (existsSync(path)) rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
        break
      }
      if (tries >= 3) return { ok: false, reason: 'error', error: removed.err.trim() }
      await sleep(1000)
    }
  }
  // Taken away outside the app (or only in part): git forgets it.
  await git(root, ['worktree', 'prune'], 30_000)
  const dropped = await git(root, ['branch', options.dropBranch ? '-D' : '-d', branch], 30_000)
  if (dropped.ok) return { ok: true, branch: 'deleted' }
  if (/not fully merged/i.test(dropped.err)) return { ok: true, branch: 'kept-unmerged' }
  return { ok: true, branch: 'gone' }
}
