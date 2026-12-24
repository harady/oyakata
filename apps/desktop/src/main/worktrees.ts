// Worktrees for sessions: made with git when a session starts in one, and
// taken away again with its branch when the session is removed.
//
// A worktree goes where the Claude Code CLI's `--worktree` puts its own,
// `.claude/worktrees/<name>` in the repository's main folder, on the branch
// `worktree-<name>` (or in a folder the user chose, `<folder>/<repository>/<name>`,
// and with the branch prefix the user chose), made as `--worktree` makes its own by default: from the
// remote's default branch, fetched first, or from the current commit when
// there is no remote. Files the repository's `.worktreeinclude` names, of
// those git ignores (`.env` and the like), are copied in: the same file, read
// the same way, as Claude Code's.
//
// A session can also start in a worktree that is there already: those of a
// repository are listed for the New session page, made by git, by another
// tool or for another session.

import { killTree, killTreesSync } from '../shared/childEnd'
import { execFileHidden, spawnHidden } from '../shared/hiddenChild'
import { BASE_FETCH_MS } from '../shared/worktreeWaits'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { access, copyFile, lstat, mkdir, opendir, readdir, rm, rmdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { cleanBranchPrefix, cleanCommitId, cleanStartingPoint, isFolderIn, isHere, isNetworkPath, isWorktreeName, projectFolder, sameFolderIn, worktreeNameFrom, DEFAULT_BRANCH_PREFIX, takenWorktreeNames, WORKTREES_DIR, worktreeBranch, worktreeName, type FolderLink, type PullRequestToWorkOn, type Session, type SessionWorktree } from '@oyakata/core'
import type { WorkLocation, WorkLocationPlan, CreateWorktreeResult, EmptySubmodule, MakeWorktreeAgainResult, GitHead, RemoveWorktreeResult, WorktreeList, WorktreeState } from '../shared/api'
import { onItsDrive, realChosenPlace, realPlace } from './drivePath'
import { TRUST_FIRST } from './folderTrust'
import { renameSyncInTime, writeWholeSync } from './fileInPlace'
import { ignoredOnlyHere } from './ignoredFiles'
import { LinkHeld, outsideLinks, putLinksBack, takeLinksAway, type OutsideLink } from './outsideLinks'
import { gitOnlyOffersTools } from './macGit'
import { isInRealDirectory } from './realDirectory'
import { readingBeforeTrust, readsFiles } from './repoFilters'
import { submodulesOf, submoduleWork, type Submodule } from './submodules'
import { fillSubmodules, submodulesEnd } from './worktreeSubmodules'

export interface GitResult {
  ok: boolean
  out: string
  err: string
  /** Git's exit status, when it ended by itself with one that is not 0 (none for a time-out or a git that did not start). */
  code?: number
  /** Files of a submodule were left out, as the folder is not trusted yet (see repoFilters.ts). */
  partial?: true
  /** It was stopped (see GitRun.started), or ran out of time, before it ended by itself. */
  stopped?: true
}

/**
 * What every git the app runs starts with. A repository's own configuration can name commands
 * for git to run (a file system monitor), which the app disables. Turn off optional locks and
 * diff's separate index refresh so background reads do not race with staging or committing.
 * Long paths are turned on for these runs only: git for Windows stops at 260 characters unless
 * told otherwise, and then leaves such files out of the changes and cannot make a worktree.
 * The user's own configuration is not written.
 */
export const SAFE_GIT = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false', '-c', 'core.longpaths=true']

/**
 * The git the app has running, by the folder each is about. On Windows a folder a process works
 * in, or has a file of open, is not deleted, so a worktree is taken away only once none is
 * running about it (see `removeWorktree`), and reads that can wait are not started meanwhile.
 */
const running = new Map<string, number>()
const closing = new Set<string>()
const folderKey = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
const within = (p: string, folder: string) => {
  const inside = relative(folderKey(folder), folderKey(p))
  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))
}

/**
 * What `git worktree add` starts with so that it checks files out on every core. Git's own default
 * is one worker, and on a large repository that is nearly all the time a worktree takes (a hundred
 * thousand files: about 26 seconds on a hosted Windows machine, about 15 with every core). A user
 * who set `checkout.workers` for themselves, in any configuration git reads, keeps their value.
 * The user's own configuration is not written.
 */
export async function checkoutWorkersFlags(root: string): Promise<string[]> {
  const set = await git(root, ['config', '--get', 'checkout.workers'], 10_000)
  return set.ok && set.out.trim() !== '' ? [] : ['-c', 'checkout.workers=0']
}

/** Waits until no git the app runs is about a folder or one in it (at most `ms`). */
async function gitIdle(folder: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (![...running.keys()].some((k) => within(k, folder))) return
  }
}

/** Disable optional locks and the repository's file system monitor for git spawned by gh. */
export const SAFE_GIT_ENV: Record<string, string> = { GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.longpaths', GIT_CONFIG_VALUE_1: 'true' }

/** The error of a read left out because its folder is being taken away. */
export const GIT_LEFT_OUT = 'Its folder is being taken away'

/** How a git is run: the folder it is about (its working folder unless said), and whether it may be left out. */
export interface GitRun {
  about?: string
  /** A read that can be left out: not run while the folder it is about is being taken away. */
  optional?: boolean
  /** Read a bounded image blob without decoding its bytes as text. */
  base64Limit?: number
  /** Use the object store on disk without fetching missing objects. */
  localObjectsOnly?: boolean
  /** More variables for this one command. */
  env?: NodeJS.ProcessEnv
  /**
   * Given a way to stop it as it starts: a git the person may stop (a push, whose hooks can run long).
   * Stopped, or out of time, it ends with what it started, its hooks among them.
   */
  started?: (stop: () => void) => void
  /** What a stoppable git writes, as it comes (its hooks' output among it). */
  output?: (text: string) => void
}

/**
 * Runs git in a folder. Never asks for a password: a remote that wants one is skipped. Until the
 * folder is trusted, files are read without the filters of its repository's own (see repoFilters.ts).
 */
export async function git(cwd: string, args: string[], timeout = 20_000, input?: string, run: GitRun = {}): Promise<GitResult> {
  const about = folderKey(run.about ?? cwd)
  if (run.optional && [...closing].some((c) => within(about, c))) return { ok: false, out: '', err: GIT_LEFT_OUT }
  running.set(about, (running.get(about) ?? 0) + 1)
  const finished = () => {
    const left = (running.get(about) ?? 1) - 1
    if (left > 0) running.set(about, left)
    else running.delete(about)
  }
  try {
    const as = readsFiles(args) ? await readingBeforeTrust(cwd, args, run) : { args }
    if ('ok' in as) return as
    const result = await runGit(cwd, as.args, timeout, input, 'env' in as ? { ...run, env: { ...run.env, ...as.env } } : run)
    return 'partial' in as ? { ...result, partial: true } : result
  } finally {
    finished()
  }
}

function runGit(cwd: string, args: string[], timeout: number, input: string | undefined, run: GitRun): Promise<GitResult> {
  if (gitOnlyOffersTools()) return Promise.resolve({ ok: false, out: '', err: 'Git was not found' })
  if (run.started) return runStoppableGit(cwd, args, timeout, input, run, run.started)
  return new Promise<GitResult>((done) => {
    const child = execFileHidden(
      'git',
      [...SAFE_GIT, ...args],
      {
        cwd,
        timeout,
        maxBuffer: run.base64Limit ?? 64 * 1024 * 1024,
        encoding: run.base64Limit ? 'base64' : 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never',
          ...(run.localObjectsOnly ? { GIT_NO_LAZY_FETCH: '1' } : {}), ...run.env },
      },
      (err, stdout, stderr) => done({ ok: !err, out: String(stdout), err: String(stderr || err?.message || ''), ...(typeof err?.code === 'number' ? { code: err.code } : {}) }),
    )
    child.stdin?.end(input ?? '')
  })
}

/** What is kept of a stoppable git's output, from its end. */
const STOPPABLE_OUTPUT_MAX = 1024 * 1024
/**
 * Ends those still running when the app ends, so that neither git nor its hooks go on with no one
 * to see them: elsewhere than Windows each leads a group of its own, which does not end with the app.
 * On Windows they are ended together, waited for: taskkill started and not waited for may come too
 * late, after a hook has gone on.
 */
const stoppableGits = new Map<() => void, number | undefined>()
let endsWithApp = false

/**
 * Git with a way to stop it. Elsewhere than Windows it leads a process group of its own, so that
 * the hooks it runs end with it: ending git alone leaves a hook (tests that take minutes) running.
 */
function runStoppableGit(cwd: string, args: string[], timeout: number, input: string | undefined, run: GitRun, started: (stop: () => void) => void): Promise<GitResult> {
  return new Promise<GitResult>((done) => {
    const group = process.platform !== 'win32'
    const child = spawnHidden('git', [...SAFE_GIT, ...args], {
      cwd,
      detached: group,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...run.env },
    })
    let out = ''
    let err = ''
    let stopped = false
    let ended = false
    child.stdout?.setEncoding('utf8').on('data', (d: string) => {
      out = (out + d).slice(-STOPPABLE_OUTPUT_MAX)
      run.output?.(d)
    })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => {
      err = (err + d).slice(-STOPPABLE_OUTPUT_MAX)
      run.output?.(d)
    })
    const stop = () => {
      if (stopped || ended) return
      stopped = true
      killTree(child, { group })
    }
    const timer = setTimeout(stop, timeout)
    stoppableGits.set(stop, child.pid)
    if (!endsWithApp) {
      endsWithApp = true
      process.once('exit', () => {
        if (process.platform === 'win32') killTreesSync([...stoppableGits.values()].filter((pid): pid is number => !!pid))
        else for (const end of stoppableGits.keys()) end()
      })
    }
    const finish = (result: GitResult) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      stoppableGits.delete(stop)
      done(result)
    }
    child.on('error', (e) => finish({ ok: false, out, err: e.message }))
    child.on('close', (code) => finish(stopped
      ? { ok: false, out, err, stopped: true }
      : { ok: code === 0, out, err, ...(typeof code === 'number' && code !== 0 ? { code } : {}) }))
    started(stop)
    child.stdin?.end(input ?? '')
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Whether two paths are the same folder (Windows' in any case). */
export function sameFolder(a: string, b: string): boolean {
  const x = normalize(a).replace(/[\\/]+$/, '')
  const y = normalize(b).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** Accept an alias above the repository, but never a link substituted in the checkout's own path. */
export function matchesCheckoutLocation(root: string, path: string, realRoot: string, realPath: string): boolean {
  if (sameFolder(realPath, path)) return true
  const inside = relative(root, path)
  return !!inside && inside !== '..' && !inside.startsWith('..' + sep) && !isAbsolute(inside) &&
    sameFolder(realPath, resolve(realRoot, inside))
}

/**
 * The main folder of the repository a folder is in, or null when it is in none. From inside
 * another worktree it is still the main one, so worktrees are never made inside worktrees.
 */
export async function repositoryRoot(folder: string): Promise<string | null> {
  if (!folder || !existsSync(folder)) return null
  const gitDir = await commonGitDir(folder)
  // A bare repository (or a submodule's) has no main folder to work in.
  return gitDir && basename(gitDir) === '.git' ? dirname(gitDir) : null
}

/**
 * The main folder of the repository that has the checkout `folder` is in as its own: its main one,
 * or a worktree on its list. Null for a folder in none, and for one not on the list.
 */
export async function repositoryWithCheckout(folder: string): Promise<string | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  // The checkout's own folder on disk, to compare with those on the list.
  let top = await realChosenPlace(folder).catch(() => null)
  while (top && !(await lstat(join(top, '.git')).catch(() => null))) top = dirname(top) === top ? null : dirname(top)
  if (!top) return null
  const checkout = top
  const has = async (path: string) => {
    const place = await realChosenPlace(path).catch(() => null)
    return place !== null && sameFolder(place, checkout)
  }
  if (await has(root)) return root
  return (await Promise.all((await registeredWorktrees(root)).map((entry) => has(entry.path)))).includes(true) ? root : null
}

async function commonGitDir(folder: string): Promise<string | null> {
  const common = await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'], 10_000)
  return common.ok ? onItsDrive(folder, normalize(common.out.replace(/\r?\n$/, ''))) : null
}

interface RegisteredWorktree {
  path: string
  branch: string
  bare: boolean
  prunable: boolean
}

async function registeredWorktrees(folder: string): Promise<RegisteredWorktree[]> {
  const args = ['worktree', 'list', '--porcelain']
  const terminated = await git(folder, [...args, '-z'], 15_000)
  // Git versions that predate -z can still list worktrees in the original porcelain format.
  const listed = terminated.ok ? terminated : await git(folder, args, 15_000)
  if (!listed.ok) return []
  const entries: RegisteredWorktree[] = []
  const blocks = listed.out.split(terminated.ok ? /\0\0/ : /\r?\n\r?\n/)
  for (const block of blocks) {
    const lines = block.split(terminated.ok ? /\0/ : /\r?\n/)
    const path = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length)
    if (!path) continue
    const branch = lines.find((l) => l.startsWith('branch '))?.slice('branch '.length).replace(/^refs\/heads\//, '') ?? ''
    entries.push({ path: await onItsDrive(folder, normalize(path)), branch, bare: lines.includes('bare'), prunable: lines.some((l) => l.startsWith('prunable')) })
  }
  return entries
}

/** The existing worktree choices for a new session exclude the repository's main folder. */
export async function listWorktrees(folder: string): Promise<WorktreeList | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  // Git lists the main checkout first, even when the caller reached it through an alias.
  const worktrees = (await registeredWorktrees(root)).slice(1)
    .filter((entry) => !entry.bare && !entry.prunable && existsSync(entry.path))
    .map(({ path, branch }) => ({ path, branch, ...named(path) }))
  return { root, worktrees }
}

/** For inspection, work from the caller's checkout, including those backed by a bare repository. */
export async function listRepositoryCheckouts(folder: string): Promise<WorktreeList | null> {
  if (isNetworkPath(folder)) return null
  const common = await commonGitDir(folder)
  if (!common || isNetworkPath(common)) return null
  const entries = await registeredWorktrees(folder)
  const root = entries[0]?.path
  if (!root || isNetworkPath(root)) return null
  const worktrees = entries
    .filter((entry) => !entry.bare && !entry.prunable && !isNetworkPath(entry.path) && existsSync(entry.path))
    .map(({ path, branch }) => ({ path, branch, ...named(path) }))
  return { root, worktrees }
}

/**
 * The worktree a folder is in, when it is one of a repository's other worktrees (not its main
 * folder): a session started there keeps which repository and branch it is, and never deletes it.
 */
export async function worktreeOf(folder: string): Promise<SessionWorktree | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  const top = await git(folder, ['rev-parse', '--show-toplevel'], 10_000)
  if (!top.ok) return null
  const path = await onItsDrive(folder, normalize(top.out.trim()))
  if (sameFolder(path, root)) return null
  const head = await git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 10_000)
  return { root, path, branch: head.ok ? head.out.trim() : '', existing: true, ...named(path) }
}

async function handoffLocation(path: string, cwd: string): Promise<WorkLocation | null> {
  if (!within(cwd, path)) return null
  const [top, status] = await Promise.all([
    git(cwd, ['rev-parse', '--show-toplevel'], 5000),
    git(cwd, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--ignore-submodules=none'], 5000),
  ])
  if (!top.ok || !sameFolder(await onItsDrive(cwd, normalize(top.out.trim())), path) || !status.ok) return null
  const lines = status.out.trimEnd().split(/\r?\n/)
  const commit = lines.find((line) => line.startsWith('# branch.oid '))?.slice(13)
  const branch = lines.find((line) => line.startsWith('# branch.head '))?.slice(14)
  if (!commit || !/^[a-f0-9]{40,64}$/.test(commit) || !branch) return null
  return { path, cwd, branch: branch === '(detached)' ? null : branch, commit, dirty: lines.some((line) => !line.startsWith('# ')) }
}

/** Where a folder is, with what it has checked out when it is in a repository; also one opened through a link, which git tells by its real place. */
export async function placeNow(cwd: string): Promise<WorkLocation> {
  const real = await realChosenPlace(cwd).catch(() => cwd)
  const top = await git(real, ['rev-parse', '--show-toplevel'], 5000)
  const found = top.ok ? await handoffLocation(await onItsDrive(real, normalize(top.out.trim())), real) : null
  return { ...(found ?? { branch: null, commit: null, dirty: false }), path: cwd, cwd }
}

/**
 * A move to a folder of another project. Its files are others, so neither side's changes stop it:
 * they stay where they are, and only the folders themselves are looked at again before the move.
 */
async function otherProjectPlan(cwd: string, target: string): Promise<WorkLocationPlan | null> {
  if (!statSync(target).isDirectory() || isNetworkPath(await realPlace(target)) || sameFolder(cwd, target)) return null
  const [tree, from, to] = await Promise.all([worktreeOf(target), placeNow(cwd), placeNow(target)])
  const path = tree?.path ?? target
  return { root: tree?.root ?? target, from, to: { ...to, path }, blocked: null, elsewhere: true, revision: JSON.stringify([cwd, target, tree?.root ?? null, path]) }
}

/**
 * A read-only check of a move: within one repository, of the two registered work areas and the same
 * relative folder in each; else of the other project's folder.
 */
export async function workLocationPlan(cwd: string, target: string): Promise<WorkLocationPlan | null> {
  try {
    const sourceCwd = await realChosenPlace(cwd)
    const listed = await listWorktrees(sourceCwd)
    if (!listed) return await otherProjectPlan(cwd, target)
    const top = await git(sourceCwd, ['rev-parse', '--show-toplevel'], 5000)
    if (!top.ok) return null
    const sourcePath = await onItsDrive(sourceCwd, normalize(top.out.trim()))
    const local = sameFolder(sourcePath, listed.root)
    const targetPath = local
      ? listed.worktrees.find((tree) => sameFolder(tree.path, target))?.path
      : sameFolder(target, listed.root) && listed.worktrees.some((tree) => sameFolder(tree.path, sourcePath)) ? listed.root : undefined
    if (!targetPath) {
      const root = await repositoryRoot(target)
      // Another checkout of this repository is only gone to as its own choice above says.
      if (root && sameFolder(root, listed.root)) {
        const there = await git(target, ['rev-parse', '--show-toplevel'], 5000)
        if (!there.ok || !sameFolder(await onItsDrive(target, normalize(there.out.trim())), sourcePath)) return null
      }
      return await otherProjectPlan(cwd, target)
    }
    const targetCwd = await realChosenPlace(join(targetPath, relative(sourcePath, sourceCwd)))
    const [from, to] = await Promise.all([handoffLocation(sourcePath, sourceCwd), handoffLocation(targetPath, targetCwd)])
    if (!from || !to) return null
    const blocked = from.dirty || to.dirty ? 'changes' : from.commit !== to.commit ? 'different-commit' : null
    return { root: listed.root, from, to, blocked, revision: JSON.stringify([from, to]) }
  } catch {
    return null
  }
}

/**
 * The folder a session's project was opened at, when that leads into the repository by a link: what
 * was set for the project is kept by that path.
 */
export function openedByLink(session: Pick<Session, 'cwd' | 'worktree'>, root: string): string | undefined {
  const opened = session.worktree?.openedAt ?? projectFolder(session)
  return isFolderIn(opened, root) ? undefined : opened
}

/** The plan of a move back to the repository's main folder, to the path the project was opened at when that is the same folder. */
export async function toWhereOpened(session: Pick<Session, 'cwd' | 'worktree'>, plan: WorkLocationPlan): Promise<WorkLocationPlan> {
  const opened = plan.elsewhere || !sameFolder(plan.root, plan.to.path) ? undefined : openedByLink(session, plan.root)
  const leadsTo = opened && await realChosenPlace(opened).catch(() => null)
  return opened && leadsTo && sameFolder(leadsTo, plan.to.cwd) ? { ...plan, to: { ...plan.to, cwd: opened } } : plan
}

/**
 * What a folder has checked out now: its branch, or, with none (a detached HEAD), the branches
 * that point at its commit, local ones first (`origin/main` for a folder left at main). Null
 * outside git.
 */
export async function gitHead(folder: string): Promise<GitHead | null> {
  const branch = await git(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 5_000, undefined, { optional: true })
  if (branch.ok && branch.out.trim()) return { branch: branch.out.trim() }
  const commit = await git(folder, ['rev-parse', '--short', 'HEAD'], 5_000, undefined, { optional: true })
  if (!commit.ok) return null
  const refs = await git(folder, ['for-each-ref', '--points-at', 'HEAD', '--format=%(refname)', 'refs/heads', 'refs/remotes'], 5_000, undefined, { optional: true })
  const names = (refs.ok ? refs.out.split('\n') : [])
    .map((r) => r.trim())
    .filter((r) => r && !r.endsWith('/HEAD'))
    .map((r) => r.replace(/^refs\/(heads|remotes)\//, ''))
    .sort((a, b) => headRank(refs.out, a) - headRank(refs.out, b))
  return { detached: true, commit: commit.out.trim(), at: names[0] ?? null }
}

/**
 * Which branch names a commit best: the main line first (a folder left at main is waiting
 * there), local branches before the remote's.
 */
function headRank(listed: string, name: string): number {
  const local = listed.includes(`refs/heads/${name}\n`) || listed.endsWith(`refs/heads/${name}`)
  const main = /^(?:[^/]+\/)?(?:main|master)$/.test(name)
  return (main ? 0 : 2) + (local ? 0 : 1)
}

/** Of these folders, the ones that are not there (taken away outside the app). */
export async function missingFolders(folders: readonly string[]): Promise<string[]> {
  const gone = await Promise.all(folders.map(async (f) => ((await folderThere(f)) ? null : f)))
  return gone.filter((f): f is string => f !== null)
}

/** How long a folder is waited for (a network drive gone away can take long) before it is taken to be there. */
const FOLDER_LOOK_MS = 3000

/**
 * Whether a folder is there, without blocking (as existsSync would, on a drive that does not
 * answer). Not known in time, it is taken to be there: a session is never said to be gone on a guess.
 */
function folderThere(folder: string): Promise<boolean> {
  // Another machine's: that machine says, when its session starts there.
  if (!isHere(folder)) return Promise.resolve(true)
  return new Promise((done) => {
    const timer = setTimeout(() => done(true), FOLDER_LOOK_MS)
    void access(folder).then(
      () => {
        clearTimeout(timer)
        done(true)
      },
      (e: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        done(e.code !== 'ENOENT' && e.code !== 'ENOTDIR')
      },
    )
  })
}

/** Whether git has a worktree at `path` on its list; null when git could not say. */
async function registered(root: string, path: string): Promise<boolean | null> {
  const listed = await git(root, ['worktree', 'list', '--porcelain'], 15_000)
  if (!listed.ok) return null
  const paths = await Promise.all(listed.out.split(/\r?\n/).filter((line) => line.startsWith('worktree ')).map((line) => onItsDrive(root, normalize(line.slice('worktree '.length)))))
  if (paths.some((entry) => sameFolder(entry, path))) return true
  if (isNetworkPath(root) || isNetworkPath(path)) return false
  const [realRoot, realPath] = await Promise.all([realChosenPlace(root).catch(() => null), realChosenPlace(path).catch(() => null)])
  if (!realRoot || !realPath || !paths.some((entry) => sameFolder(entry, realPath))) return false
  return matchesCheckoutLocation(root, path, realRoot, realPath)
}

/**
 * Has git forget a worktree whose folder is gone, and only that one. `git worktree prune` forgets
 * all whose folder it does not find: one on a drive that is not connected, or of a repository that
 * was moved, would be no worktree any more once it is back, and `git worktree repair` could not help.
 */
async function forgetWorktree(root: string, path: string): Promise<void> {
  // Only with its folder gone: by force, git would delete one that is there.
  if (!existsSync(path) && (await git(root, ['worktree', 'remove', '--force', '--', path], 30_000)).ok) return
  // Forgotten already, or a folder left there without git's part of it, which only this forgets: when it would take no other.
  const would = await git(root, ['worktree', 'prune', '--dry-run', '--verbose'], 30_000)
  if (would.ok && `${would.out}\n${would.err}`.split('\n').filter((line) => line.trim()).length === 1 && (await registered(root, path)) === true) await git(root, ['worktree', 'prune'], 30_000)
}

/**
 * Where a new worktree starts. `olderBase` names a remote's branch that could not be fetched, so
 * that the copy of it fetched earlier is what the worktree starts from.
 */
interface StartingPoint {
  base: string
  olderBase?: string
}

/**
 * The commit a new worktree starts from: the remote's default branch, fetched first, or the
 * current commit when there is no remote, or it cannot be told or reached.
 */
async function startingPoint(root: string): Promise<StartingPoint> {
  if (!(await git(root, ['remote', 'get-url', 'origin'], 10_000)).ok) return { base: 'HEAD' }
  const noted = async () => {
    const head = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
    const ref = head.out.trim()
    return head.ok && ref.startsWith('origin/') ? ref.slice('origin/'.length) : null
  }
  // A remote added by hand has no default branch noted yet: the remote is asked for it.
  let branch = await noted()
  if (!branch && (await git(root, ['remote', 'set-head', 'origin', '--auto'], BASE_FETCH_MS)).ok) branch = await noted()
  // Out of reach: the usual names, when the remote is known to have one of them.
  for (const usual of ['main', 'master']) {
    if (branch) break
    if ((await git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${usual}`], 10_000)).ok) branch = usual
  }
  if (!branch) return { base: 'HEAD' }
  // Best effort: offline, or a remote that wants a password, starts from what is already here.
  const fetched = await git(root, ['fetch', '--quiet', 'origin', branch], BASE_FETCH_MS)
  if (!(await git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], 10_000)).ok) return { base: 'HEAD' }
  return { base: `origin/${branch}`, ...(fetched.ok ? {} : { olderBase: `origin/${branch}` }) }
}

/** Finds the exact branch ref independently of the picker's recent list. */
async function resolveStartingBranch(root: string, ref: string): Promise<{ full: string; remote?: { name: string; branch: string } } | null> {
  const clean = cleanStartingPoint(ref)
  if (!clean || clean !== ref) return null
  const local = `refs/heads/${ref}`
  if ((await git(root, ['show-ref', '--verify', '--quiet', local], 10_000)).ok) return { full: local }
  const remote = /^([\w.-]+)\/(.+)$/.exec(ref)
  if (!remote || remote[2] === 'HEAD') return null
  const full = `refs/remotes/${ref}`
  return (await git(root, ['show-ref', '--verify', '--quiet', full], 10_000)).ok
    ? { full, remote: { name: remote[1]!, branch: remote[2]! } }
    : null
}

/** Resolves the chosen branch to a commit, fetching a remote branch first when reachable. */
async function chosenStartingPoint(root: string, ref: string): Promise<StartingPoint | null> {
  const branch = await resolveStartingBranch(root, ref)
  if (!branch) return null
  const fetched = branch.remote
    ? await git(root, ['fetch', '--quiet', '--end-of-options', branch.remote.name, branch.remote.branch], BASE_FETCH_MS)
    : null
  // Pass the qualified revision through to worktree add: a bare commit ID could be a branch name.
  const revision = `${branch.full}^{commit}`
  const commit = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', revision], 10_000)
  return commit.ok ? { base: revision, ...(fetched && !fetched.ok ? { olderBase: ref } : {}) } : null
}

/** Resolve the object ID independently of any branch or tag with the same name. */
async function chosenCommit(root: string, value: string): Promise<string | null> {
  const id = cleanCommitId(value)
  if (!id) return null
  const match = await git(root, ['rev-parse', `--disambiguate=${id}`], 10_000)
  const object = match.out.trim()
  if (!match.ok || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(object)) return null
  const type = await git(root, ['cat-file', '-t', object], 10_000)
  // With a bare ID, worktree add can use a branch of that name instead of the resolved object.
  return type.ok && type.out.trim() === 'commit' ? `${object}^{commit}` : null
}

/**
 * The branches a new worktree of the repository may start from, newest first (the local ones and
 * the remotes'), and the one it starts from unless another is picked. Nothing is fetched.
 */
export async function startingPoints(
  folder: string,
  preferredBase?: (root: string) => string | undefined,
): Promise<{ root: string; default: string | null; branches: string[]; inUse: string[] } | null> {
  const root = await repositoryRoot(folder)
  if (!root) return null
  const listed = await git(root, ['for-each-ref', '--sort=-committerdate', '--count=500', '--format=%(refname)', 'refs/heads', 'refs/remotes'], 20_000)
  const branches = listed.out
    .split(/\r?\n/)
    .map((b) => b.trim())
    // A remote's HEAD only points at one of its branches.
    .filter((b) => b && !b.endsWith('/HEAD'))
    .map((b) => b.replace(/^refs\/(heads|remotes)\//, ''))
  const head = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], 10_000)
  const noted = head.ok ? head.out.trim() : ''
  const fallback = ['origin/main', 'origin/master'].find((b) => branches.includes(b)) ?? null
  // The branches checked out in a worktree (the repository's own folder too): git works on each in one place only.
  const trees = await git(root, ['worktree', 'list', '--porcelain'], 20_000)
  const inUse = trees.out
    .split(/\r?\n/)
    .flatMap((line) => (line.startsWith('branch refs/heads/') ? [line.slice('branch refs/heads/'.length).trim()] : []))
  const preferred = preferredBase?.(root)
  if (preferred && await resolveStartingBranch(root, preferred)) {
    // Keep the picker bounded, but still show the saved base, even if it is much older.
    if (!branches.includes(preferred)) branches.unshift(preferred)
    return { root, default: preferred, branches, inUse }
  }
  return { root, default: noted.startsWith('origin/') ? noted : fallback, branches, inUse }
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

/** What `.worktreeinclude` names, of the files git ignores: a new worktree gets a copy of each. */
export async function includedFiles(root: string): Promise<string[]> {
  if (!existsSync(join(root, '.worktreeinclude'))) return []
  // The files it names that are not in git; then, of those, the ones git ignores (only those are copied).
  const named = await git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-from=.worktreeinclude'], 30_000)
  if (!named.ok) return []
  const candidates = named.out.split('\0').filter((f) => f && !f.startsWith(`${WORKTREES_DIR}/`))
  if (!candidates.length) return []
  const ignored = await git(root, ['check-ignore', '-z', '--stdin'], 30_000, `${candidates.join('\0')}\0`)
  return ignored.out.split('\0').filter(Boolean)
}

/** Copies those into a new worktree. */
async function copyIncluded(root: string, worktree: string): Promise<string[]> {
  const copied: string[] = []
  for (const file of await includedFiles(root)) {
    const to = resolve(worktree, file)
    if (relative(worktree, to).startsWith('..')) continue
    // Taken away meanwhile (removed right after it was made): the copy would make its folder again.
    if (!existsSync(worktree)) break
    try {
      if (dirname(to) !== resolve(worktree)) await mkdir(dirname(to), { recursive: true })
      await copyFile(join(root, file), to)
      copied.push(file)
    } catch {
      // A file that cannot be copied is left out.
    }
  }
  return copied
}

/** Where a new worktree goes and what its branch starts with (the settings); unset, the defaults. */
export interface WorktreeOptions {
  /** A folder of the user's own; the worktree goes in `<folder>/<repository>/<name>`. */
  folder?: string
  branchPrefix?: string
  /** Its name, as the user chose it (made plain); unset, one is chosen. */
  name?: string
  /** `name` was chosen by the app, for every repository of a session (never from the page). */
  nameFromApp?: true
  /** The branch it starts from, as the user chose it. */
  from?: string
  /** A commit ID to start from, in place of a branch. */
  commit?: string
  /**
   * A branch that is there (a local one, or a remote's) to work on as it is, in place of a new
   * one: new commits go on it, and it is never deleted with the worktree.
   */
  branch?: string
  /** A GitHub pull request, as the user named it (its number, its page): the worktree is on its branch. */
  pullRequest?: string
  /** Only the session's own: none in the repositories of its project's other folders. */
  ownOnly?: true
  /** The folder for its repository in `folder`, when not of the repository's name (never from the page). */
  repositoryFolder?: string
}

/**
 * The worktrees the app made, wherever the settings put them and whatever their branch is
 * called: the ones it may take away again when their session goes. A worktree the page names
 * is taken away only when it is one of these (or where and as the app has always made them,
 * see isMadeHere): the page's word alone is not enough to delete a folder. Kept in a file of
 * the app's data, a worktree's entry going when it is taken away.
 */
interface Made {
  root: string
  path: string
  branch: string
  /** Its branch was there already: it is never deleted with the worktree. */
  keepBranch?: true
  /** Its name, when its folder is called as its repository is (made side by side, see besidePlace). */
  name?: string
  /**
   * The folder of its name that it was made in with the others (see besidePlace): taken away, once
   * empty, after the last of them. Never anything in it but theirs.
   */
  container?: string
}
let madeFile = ''
let made: Made[] = []

/** Where the list is kept; read once the app knows its data folder. */
export function startMadeWorktrees(file: string): void {
  madeFile = file
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    made = Array.isArray(raw)
      ? raw.filter((m): m is Made => !!m && typeof m.root === 'string' && typeof m.path === 'string' && typeof m.branch === 'string' && isAbsolute(m.root) && isAbsolute(m.path))
      : []
  } catch {
    made = []
  }
}

function saveMade(): void {
  if (!madeFile) return
  try {
    const tmp = `${madeFile}.tmp`
    writeWholeSync(tmp, JSON.stringify(made, null, 2))
    renameSyncInTime(tmp, madeFile)
  } catch {
    // Kept in memory; written with the next change.
  }
}

function rememberMade(m: Made): void {
  made = [...made.filter((x) => folderKey(x.path) !== folderKey(m.path)), m]
  saveMade()
}

function forgetMade(path: string): void {
  const before = made.length
  made = made.filter((x) => folderKey(x.path) !== folderKey(path))
  if (made.length !== before) saveMade()
}

/** The name of a worktree the app made side by side, whose folder is called as its repository is (see Made). */
function named(path: string): { name?: string } {
  const name = made.find((x) => folderKey(x.path) === folderKey(path))?.name
  return name && isWorktreeName(name) ? { name } : {}
}

/** The folder a worktree was made in with the others, when it is one (see Made). */
function containerOf(path: string): string | null {
  const container = made.find((x) => folderKey(x.path) === folderKey(path))?.container
  return container && isAbsolute(container) && isFolderIn(path, container) && !sameFolder(path, container) ? container : null
}

/**
 * Takes away the folders between a worktree that went and the folder of its name, and that one,
 * each only when empty: never one with anything in it, never the folder they are all in (`.worktrees`).
 */
async function dropEmptyFolders(from: string, container: string): Promise<void> {
  for (let folder = from; isFolderIn(folder, container); folder = dirname(folder)) {
    try {
      await rmdir(folder)
    } catch {
      return
    }
    if (sameFolder(folder, container)) return
  }
}

/** A worktree the app made went: off the list, and the folder of its name too once it is empty. */
async function forgetGone(path: string): Promise<void> {
  const container = containerOf(path)
  forgetMade(path)
  if (container) await dropEmptyFolders(dirname(path), container)
}

/** Where and as the app has always made them: in the repository's worktree folder, on a worktree-* branch. */
function isMadeHere(root: string, path: string, branch: string): boolean {
  const inPlace = relative(join(root, ...WORKTREES_DIR.split('/')), path)
  return !!inPlace && !inPlace.startsWith('..') && !isAbsolute(inPlace) && /^worktree-[\w./-]{1,190}$/.test(branch) && !branch.includes('..')
}

/**
 * The worktree the page names, when it is one the app made (see Made): with its folder and branch
 * as the app knows them. Null for any other.
 */
export function madeWorktree(root: unknown, path: unknown, branch: unknown): Made | null {
  if (typeof root !== 'string' || typeof path !== 'string' || typeof branch !== 'string' || !isAbsolute(root) || !isAbsolute(path)) return null
  const known = made.find((m) => folderKey(m.root) === folderKey(root) && folderKey(m.path) === folderKey(path) && m.branch === branch)
  if (known) return known
  return isMadeHere(root, path, branch) ? { root, path, branch } : null
}

/** The folder of the repository that a folder of a worktree the app made is a copy of; null for any other. */
export function madeFrom(folder: string): string | null {
  const tree = made.find((m) => isFolderIn(folder, m.path))
  return tree ? sameFolderIn(folder, tree.path, tree.root) : null
}

/** Setup gets checkout paths only when its shell runs in that registered worktree. */
export async function worktreeForSetup(cwd: string, { root, path, branch }: SessionWorktree): Promise<Made | null> {
  const tree = madeWorktree(root, path, branch)
  if (!tree || !(await registered(tree.root, tree.path))) return null
  return (await isInRealDirectory(cwd, tree.path)) ? tree : null
}

/** The options as the page sent them, keeping only what is usable. */
export function worktreeOptionsFrom(value: unknown): WorktreeOptions {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const out: WorktreeOptions = {}
  if (typeof o.folder === 'string' && isAbsolute(o.folder) && !/[\0\r\n]/.test(o.folder)) out.folder = o.folder
  const prefix = cleanBranchPrefix(o.branchPrefix)
  if (prefix !== undefined) out.branchPrefix = prefix
  const name = worktreeNameFrom(o.name)
  if (name) out.name = name
  // Kept as it came when it is no branch's name, so it is refused by name, not left out: that would start from another.
  const branchNamed = (name: unknown) => cleanStartingPoint(name) ?? (typeof name === 'string' && name.trim() ? name.slice(0, 250) : undefined)
  const from = branchNamed(o.from)
  if (from) out.from = from
  if (o.commit !== undefined) out.commit = cleanCommitId(o.commit) ?? ''
  const branch = branchNamed(o.branch)
  if (branch) out.branch = branch
  if (typeof o.pullRequest === 'string' && o.pullRequest.length <= 300) out.pullRequest = o.pullRequest
  if (o.ownOnly === true) out.ownOnly = true
  return out
}

/**
 * Makes a worktree for a new session started in `folder`. The session runs in the same
 * folder of the worktree as it was chosen in the repository (its root, or a folder in it).
 */
/**
 * The branch to work on as it is: a local one by its name, a remote's as the local branch of the
 * same name (the one there, or one made from the remote's, fetched first). Only a branch of this
 * repository, as the starting points list them.
 */
async function branchToWorkOn(root: string, ref: string): Promise<{ branch: string; from?: string } | null> {
  const clean = cleanStartingPoint(ref)
  if (!clean || clean !== ref) return null
  const listed = await startingPoints(root)
  if (!listed?.branches.includes(ref)) return null
  const local = async (name: string) => (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${name}`], 10_000)).ok
  if (await local(ref)) return { branch: ref }
  const remote = /^([\w.-]+)\/(.+)$/.exec(ref)
  if (!remote || !(await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/remotes/${ref}`], 10_000)).ok) return null
  if (await local(remote[2]!)) return { branch: remote[2]! }
  await git(root, ['fetch', '--quiet', '--end-of-options', remote[1]!, remote[2]!], 30_000)
  return { branch: remote[2]!, from: ref }
}

/** Git accepts an empty directory. Only the request that creates it may clean it up on failure. */
async function reserveWorktreeFolder(path: string): Promise<string | null> {
  try {
    await mkdir(dirname(path), { recursive: true })
    await mkdir(path)
    return null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return `The name ${basename(path)} is taken. Please try again.`
    return error instanceof Error ? error.message : String(error)
  }
}

/** Where a new worktree of a repository goes, and the names it cannot have. */
async function placeForWorktree(root: string, options: WorktreeOptions): Promise<{ outside: string | null; dir: string; prefix: string; taken: string[] }> {
  // A folder of the user's own holds a folder for each repository, so two of them never meet.
  const outside = typeof options.folder === 'string' && isAbsolute(options.folder) ? normalize(options.folder) : null
  const dir = outside ? join(outside, options.repositoryFolder ?? basename(root)) : join(root, ...WORKTREES_DIR.split('/'))
  const prefix = cleanBranchPrefix(options.branchPrefix) ?? DEFAULT_BRANCH_PREFIX
  // A name taken by a folder, or by a branch alone (one kept when its worktree went), is not used.
  const branches = await git(root, ['branch', '--list', `${prefix}*`, '--format=%(refname:short)'], 10_000)
  return { outside, dir, prefix, taken: takenWorktreeNames(existsSync(dir) ? readdirSync(dir) : [], branches.out.split(/\r?\n/), prefix) }
}

/**
 * Where in a repository a folder is, as the path from its main folder ('' for that one); null when it
 * is not in it. Also one opened through a link: git tells the main folder by its real place.
 */
async function insideRepository(root: string, folder: string): Promise<string | null> {
  if (isFolderIn(folder, root)) return relative(root, resolve(folder))
  const [at, real] = await Promise.all([root, folder].map((path) => realChosenPlace(path).catch(() => null)))
  return at && real && isFolderIn(real, at) ? relative(at, real) : null
}

/** A worktree just made, with the folders that lead into its repositories by a link: the session finds them by it. */
export async function withLinks(made: CreateWorktreeResult, folder: string, others: readonly string[]): Promise<CreateWorktreeResult> {
  if (!made.ok) return made
  const linksTo = async (root: string) => {
    const links: FolderLink[] = []
    for (const other of others) {
      const inside = isFolderIn(other, root) ? null : await insideRepository(root, other)
      if (inside !== null) links.push({ folder: other, place: join(root, inside) })
    }
    return links.length ? { links } : {}
  }
  const beside = made.others && (await Promise.all(made.others.map(async (o) => ({ ...o, ...(await linksTo(o.root)) }))))
  return { ...made, ...(isFolderIn(folder, made.root) ? {} : { openedAt: folder }), ...(await linksTo(made.root)), ...(beside ? { others: beside } : {}) }
}

/**
 * The repositories of a project's other folders that get a worktree with the session's own: each once,
 * and only one with a commit to start from. A folder in none of them is worked on where it is.
 */
async function otherRepositories(root: string, folders: readonly string[]): Promise<string[]> {
  const roots: string[] = []
  for (const folder of folders) {
    const found = await repositoryRoot(folder)
    // A folder in a worktree is one already: it is not in its repository's main folder.
    if (!found || [root, ...roots].some((r) => sameFolder(r, found)) || (await insideRepository(found, folder)) === null) continue
    if ((await git(found, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], 10_000)).ok) roots.push(found)
  }
  return roots
}

/** Where one of a session's worktrees goes, made side by side with the others (see besidePlace). */
interface Together {
  path: string
  name: string
  container: string
}

/**
 * Where a session's worktrees go side by side, laid out as their repositories are, so that from
 * one of them `../api` finds the other as it does from the repositories: in a folder of their
 * name in `.worktrees` in the folder the repositories are in (`parent`), or with a folder of the
 * user's own for worktrees (`chosen`), in that, under the session's repository's name. Only when
 * every other repository is in that folder too, and none is in another. In the repositories'
 * folder, only when that is not the top of a drive and is in no repository itself: `.worktrees`
 * must be in none, or tools that look in the folders above would find that repository's files.
 * Null when they cannot be: each goes where it would alone.
 */
export async function besidePlace(root: string, roots: readonly string[], chosen: string | null): Promise<{ parent: string; base: string } | null> {
  const parent = dirname(root)
  if (!roots.length || sameFolder(parent, root)) return null
  const all = [root, ...roots]
  if (roots.some((r) => !isFolderIn(r, parent) || sameFolder(r, parent))) return null
  if (all.some((a, i) => all.some((b, j) => i !== j && isFolderIn(a, b)))) return null
  // A file of its name there: not a place for them.
  const usable = (base: string) => !existsSync(base) || statSync(base).isDirectory()
  if (chosen) {
    const base = join(chosen, basename(root))
    return usable(base) ? { parent, base } : null
  }
  // In any repository, its submodules' and a bare one's too.
  if (sameFolder(dirname(parent), parent) || (await commonGitDir(parent)) !== null) return null
  const base = join(parent, '.worktrees')
  return usable(base) ? { parent, base } : null
}

/**
 * What the new session page says of a project's other folders before its worktrees are made, of
 * those `../` from the worktrees does not reach: where the worktrees go side by side (`base`, null
 * when they cannot), the folders whose worktrees are not side by side with it (`apart`), and those
 * that get none, in no repository with a commit (`noTree`).
 */
export async function worktreesTogether(folder: string, others: readonly string[], chosen: string | null): Promise<{ base: string | null; apart: string[]; noTree: string[] }> {
  const root = await repositoryRoot(folder)
  if (!root) return { base: null, apart: [], noTree: [] }
  const roots = await otherRepositories(root, others)
  const place = await besidePlace(root, roots, chosen)
  const apart: string[] = []
  const noTree: string[] = []
  // A folder in the session's own repository is in its worktree.
  for (const other of others) {
    if ((await insideRepository(root, other)) !== null) continue
    const found = await repositoryRoot(other)
    if (found && roots.some((r) => sameFolder(r, found))) {
      if (!place) apart.push(other)
    } else noTree.push(other)
  }
  return { base: place?.base ?? null, apart, noTree }
}

/**
 * A worktree for a new session started in `folder`, and one of the same name and branch in each
 * repository of its project's other folders. All of them, or none: when one cannot be made, those
 * made before it go again, and the answer says which repository it was.
 */
export async function createWorktrees(folder: string, others: readonly string[], options: WorktreeOptions = {}, preferredBase?: (root: string) => string | undefined, end = submodulesEnd()): Promise<CreateWorktreeResult> {
  return withLinks(await createEach(folder, others, options, end, preferredBase), folder, others)
}

async function createEach(folder: string, others: readonly string[], options: WorktreeOptions, end: number, preferredBase?: (root: string) => string | undefined): Promise<CreateWorktreeResult> {
  const root = await repositoryRoot(folder)
  const roots = root && !options.branch && !options.ownOnly ? await otherRepositories(root, others) : []
  if (!root || !roots.length) return createWorktree(folder, options, preferredBase, undefined, end)
  const chosen = typeof options.folder === 'string' && isAbsolute(options.folder) ? normalize(options.folder) : null
  if (chosen && !existsSync(chosen)) return { ok: false, error: `The folder for worktrees is not there: ${chosen}` }
  const place = await besidePlace(root, roots, chosen)
  if (place) {
    const together = await createTogether(folder, root, roots, place, options, end, preferredBase)
    if (together) return together
  }
  const { folder: placeOf, branchPrefix } = options
  // Two repositories may have one name: the second gets a folder of its own beside the first's.
  const names = [basename(root).toLowerCase()]
  const planned = roots.map((r) => {
    let repositoryFolder = basename(r)
    for (let n = 2; names.includes(repositoryFolder.toLowerCase()); n++) repositoryFolder = `${basename(r)}-${n}`
    names.push(repositoryFolder.toLowerCase())
    return { root: r, options: { ...(placeOf !== undefined ? { folder: placeOf } : {}), ...(branchPrefix !== undefined ? { branchPrefix } : {}), repositoryFolder } }
  })
  // One name for all of them, free in each.
  const taken = await Promise.all([{ root, options }, ...planned].map((p) => placeForWorktree(p.root, p.options)))
  const name = options.name ?? worktreeName(taken.flatMap((p) => p.taken))
  const held = planned.find((_, i) => taken[i + 1]!.taken.includes(name))
  if (held) return { ok: false, error: `The name ${name} is taken in ${basename(held.root)}. Please choose another.` }
  const named = { name, ...(options.name ? {} : { nameFromApp: true as const }) }
  const own = await createWorktree(folder, { ...options, ...named }, preferredBase, undefined, end)
  if (!own.ok) return own
  const made: { root: string; path: string; branch: string }[] = []
  let olderBase = own.olderBase
  const empty = [...(own.emptySubmodules ?? [])]
  for (const other of planned) {
    const next = await createWorktree(other.root, { ...other.options, ...named }, preferredBase, undefined, end)
    if (!next.ok) {
      for (const tree of [...made, own]) await removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: true, dropBranch: true })
      return { ok: false, error: `${basename(other.root)}: ${next.error}` }
    }
    made.push({ root: next.root, path: next.path, branch: next.branch })
    olderBase ??= next.olderBase
    empty.push(...inRepository(next.root, next.emptySubmodules))
  }
  return { ...own, others: made, ...(olderBase ? { olderBase } : {}), ...(empty.length ? { emptySubmodules: empty } : {}) }
}

/** The submodules left empty in another repository's worktree, told apart by its name. */
export function inRepository(root: string, empty: readonly EmptySubmodule[] = []): EmptySubmodule[] {
  return empty.map((s) => ({ ...s, path: `${basename(root)}/${s.path}` }))
}

/**
 * The worktrees of createWorktrees, side by side in a folder of their name (see besidePlace). That
 * folder is made first, and only when nothing of that name is there (an empty folder too): what
 * is in `.worktrees` already is never read, listed or taken away. Null when it cannot be made
 * there (a folder the user cannot write in): they go where they would alone.
 */
async function createTogether(
  folder: string, root: string, roots: readonly string[], place: { parent: string; base: string },
  options: WorktreeOptions, end: number, preferredBase?: (root: string) => string | undefined,
): Promise<CreateWorktreeResult | null> {
  const prefix = { ...(options.branchPrefix !== undefined ? { branchPrefix: options.branchPrefix } : {}) }
  // A name whose branch is in any of them is not used.
  const each = await Promise.all([root, ...roots].map((r) => placeForWorktree(r, prefix)))
  if (options.name) {
    const held = each.findIndex((p) => p.taken.includes(options.name!))
    if (held === 0) return { ok: false, error: `The name ${options.name} is taken. Please choose another.` }
    if (held > 0) return { ok: false, error: `The name ${options.name} is taken in ${basename(roots[held - 1]!)}. Please choose another.` }
  }
  const taken = each.flatMap((p) => p.taken)
  let name = options.name ?? worktreeName(taken)
  let container = join(place.base, name)
  try {
    await mkdir(place.base, { recursive: true })
  } catch {
    // Not a folder that can be made (or a file of its name there): they go where they would alone.
    return null
  }
  for (let tries = 1; ; tries++) {
    try {
      await mkdir(container)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return null
      if (options.name || tries >= 10) return { ok: false, error: `The name ${name} is taken. Please choose another.` }
      taken.push(name)
      name = worktreeName(taken)
      container = join(place.base, name)
    }
  }
  const at = (r: string): Together => ({ path: join(container, relative(place.parent, r)), name, container })
  const named = { name, ...(options.name ? {} : { nameFromApp: true as const }) }
  const own = await createWorktree(folder, { ...options, ...named }, preferredBase, at(root), end)
  if (!own.ok) {
    await dropEmptyFolders(dirname(at(root).path), container)
    return own
  }
  const made: { root: string; path: string; branch: string }[] = []
  let olderBase = own.olderBase
  const empty = [...(own.emptySubmodules ?? [])]
  for (const other of roots) {
    const next = await createWorktree(other, { ...prefix, ...named }, preferredBase, at(other), end)
    if (!next.ok) {
      // Nothing is left: those made go, then the folders made for them, each only when empty.
      await dropEmptyFolders(dirname(at(other).path), container)
      for (const tree of [...made, own]) await removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: true, dropBranch: true })
      await dropEmptyFolders(container, container)
      return { ok: false, error: `${basename(other)}: ${next.error}` }
    }
    made.push({ root: next.root, path: next.path, branch: next.branch })
    olderBase ??= next.olderBase
    empty.push(...inRepository(next.root, next.emptySubmodules))
  }
  return { ...own, others: made, ...(olderBase ? { olderBase } : {}), ...(empty.length ? { emptySubmodules: empty } : {}) }
}

/**
 * `at`: where it goes, made side by side with others (see besidePlace), in place of where it would go
 * alone. Only createWorktrees says so, never the page.
 */
export async function createWorktree(folder: string, options: WorktreeOptions = {}, preferredBase?: (root: string) => string | undefined, at?: Together, end = submodulesEnd()): Promise<CreateWorktreeResult> {
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  if (options.branch) return createWorktreeOnBranch(root, folder, options.branch, options, end)
  const { outside, dir, prefix, taken } = at
    ? { outside: at.container, dir: '', prefix: cleanBranchPrefix(options.branchPrefix) ?? DEFAULT_BRANCH_PREFIX, taken: [] }
    : await placeForWorktree(root, options)
  if (!at && outside && !existsSync(outside)) return { ok: false, error: `The folder for worktrees is not there: ${outside}` }
  // A name the user chose is used as it is, or refused when it is taken; else one is chosen.
  if (options.name && taken.includes(options.name)) return { ok: false, error: `The name ${options.name} is taken. Please choose another.` }
  const name = at?.name ?? options.name ?? worktreeName(taken)
  const path = at ? at.path : join(dir, name)
  const branch = worktreeBranch(name, prefix)
  if (existsSync(path) || (await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], 10_000)).ok) {
    // A name typed can get here too (a folder of other case, a branch): trying it again would say the same.
    if (options.name && !options.nameFromApp) return { ok: false, error: `The name ${name} is taken. Please choose another.` }
    return { ok: false, error: `The name ${name} is taken. Please try again.` }
  }
  const preferred = !options.from && options.commit === undefined ? preferredBase?.(root) : undefined
  let from: StartingPoint | null
  if (options.commit !== undefined) {
    const commit = await chosenCommit(root, options.commit)
    from = commit ? { base: commit } : null
  } else if (options.from) from = await chosenStartingPoint(root, options.from)
  else from = (preferred && (await chosenStartingPoint(root, preferred))) || (await startingPoint(root))
  if (!from) {
    const error = options.commit !== undefined
      ? 'Enter a commit ID that uniquely identifies a commit in this repository.'
      : `There is no branch ${options.from} to start from.`
    return { ok: false, error }
  }
  // A repository with no commit yet has nothing to start from (git's own message, "invalid reference: HEAD", does not say so).
  if (!(await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${from.base}^{commit}`], 10_000)).ok) {
    return { ok: false, error: 'This repository has no commits yet, so a worktree has nothing to start from. Make a first commit, then try again.' }
  }
  const error = await reserveWorktreeFolder(path)
  if (error !== null) return { ok: false, error }
  // Not tracking the remote's branch: a plain `git push` in the worktree pushes a branch of its own.
  // What follows the options is never read as one: the starting point may be the user's choice.
  const made = await git(root, [...(await checkoutWorkersFlags(root)), 'worktree', 'add', '--no-track', '-b', branch, '--end-of-options', path, from.base], 120_000)
  if (!made.ok) {
    // Nothing half made is left behind; a branch that was there already (made meanwhile) is left alone.
    await discardNew(root, path, /already exists/i.test(made.err) ? null : branch)
    return { ok: false, error: made.err.trim() || 'git worktree add failed.' }
  }
  // Inside the repository, git is told to leave the worktrees out of its status.
  if (!outside) await excludeWorktrees(root, `${WORKTREES_DIR}/${name}`)
  // Before the files copied in: git fetches a submodule only into an empty folder.
  const empty = await fillSubmodules(root, path, end)
  const copied = await copyIncluded(root, path)
  const inside = await insideRepository(root, folder)
  const cwd = inside && existsSync(join(path, inside)) ? join(path, inside) : path
  rememberMade({ root, path, branch, ...(at ? { name, container: at.container } : {}) })
  return { ok: true, root, path, branch, cwd, copied, ...(at ? { name } : {}), ...(from.olderBase ? { olderBase: from.olderBase } : {}), ...(empty.length ? { emptySubmodules: empty } : {}) }
}

/**
 * A worktree for a pull request, on its branch, worked on as it is: one of this repository's
 * remote, fetched first; one from a fork, fetched from the pull request's own ref into a local
 * branch of its number (`pr-42`), at the commit GitHub said it was at (`head`), which the person was
 * asked about. Its branch is never deleted with the worktree.
 */
export async function createWorktreeForPullRequest(folder: string, pr: PullRequestToWorkOn, options: WorktreeOptions = {}): Promise<CreateWorktreeResult> {
  const root = await repositoryRoot(folder)
  if (!root) return { ok: false, error: 'The folder is not in a git repository.' }
  const remote = await remoteOf(root, pr.repo)
  if (!remote) return { ok: false, error: 'This repository has no remote to fetch the pull request from.' }
  const local = async (name: string) => (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${name}`], 10_000)).ok
  if (!pr.fork) {
    // Its branch is on the remote: fetched, and worked on as the local branch of its name.
    const fetched = await git(root, ['fetch', '--quiet', '--end-of-options', remote, pr.branch], 60_000)
    if (await local(pr.branch)) return makeOnBranch(root, folder, { branch: pr.branch }, options)
    const there = (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/remotes/${remote}/${pr.branch}`], 10_000)).ok
    if (!there) return { ok: false, error: `The branch ${pr.branch} could not be fetched: ${fetched.err.trim() || 'it is not on the remote.'}` }
    return makeOnBranch(root, folder, { branch: pr.branch, from: `${remote}/${pr.branch}` }, options)
  }
  // From a fork: its commits, as the remote keeps them for the pull request, on a local branch of its number.
  const branch = `pr-${pr.number}`
  if (!pr.head) return { ok: false, error: 'The pull request could not be read.' }
  // Under a name of the app's own first: what is there now may not be the commit the person was asked about.
  const seen = `refs/oyakata/pull/${pr.number}`
  const fetched = await git(root, ['fetch', '--quiet', '--end-of-options', remote, `+pull/${pr.number}/head:${seen}`], 60_000)
  try {
    if (!fetched.ok) return { ok: false, error: `The pull request could not be fetched: ${fetched.err.trim()}` }
    const tip = (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${seen}^{commit}`], 10_000)).out.trim()
    if (tip !== pr.head) return { ok: false, error: 'The pull request changed while it was fetched. Try again.' }
    const holds = async (ancestor: string, of: string) => (await git(root, ['merge-base', '--is-ancestor', '--end-of-options', ancestor, of], 10_000)).ok
    const was = (await local(branch)) ? (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${branch}`], 10_000)).out.trim() : null
    // Worked on here before: kept with the commits made on it, or moved on to those that came since.
    if (was === null || !(await holds(tip, was))) {
      if (was !== null && !(await holds(was, tip))) return { ok: false, error: `The branch ${branch} here and the pull request have gone separate ways. Rename or delete that branch, then try again.` }
      // Refuses a branch another worktree has checked out, and any commit but the one looked at.
      const moved = await git(root, was === null ? ['branch', '--no-track', '--end-of-options', branch, tip] : ['branch', '--force', '--no-track', '--end-of-options', branch, tip], 10_000)
      if (!moved.ok) return { ok: false, error: /checked out|used by worktree/i.test(moved.err) ? `The branch ${branch} is checked out in another worktree.` : moved.err.trim() }
    }
  } finally {
    await git(root, ['update-ref', '-d', seen], 10_000)
  }
  return makeOnBranch(root, folder, { branch }, options)
}

/**
 * The remote of a GitHub repository (`owner/name`): the one whose address names it, else `origin`
 * (the one gh looks at first), else the only one there is.
 */
async function remoteOf(root: string, repo: string): Promise<string | null> {
  const listed = await git(root, ['remote', '-v'], 10_000)
  const remotes = new Map<string, string>()
  for (const line of listed.out.split(/\r?\n/)) {
    const m = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim())
    if (m) remotes.set(m[1]!, m[2]!)
  }
  for (const [name, url] of remotes) {
    const named = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)
    if (named && named[1]!.toLowerCase() === repo) return name
  }
  if (remotes.has('origin')) return 'origin'
  return remotes.size === 1 ? [...remotes.keys()][0]! : null
}

/**
 * A worktree for a branch that is there, worked on as it is: in a folder named after the branch
 * (or as chosen), the branch checked out in it. A branch checked out in another worktree is
 * refused, as git refuses it. The branch is never deleted with the worktree.
 */
async function createWorktreeOnBranch(root: string, folder: string, ref: string, options: WorktreeOptions, end: number): Promise<CreateWorktreeResult> {
  const chosen = await branchToWorkOn(root, ref)
  if (!chosen) return { ok: false, error: `There is no branch ${ref}.` }
  return makeOnBranch(root, folder, chosen, options, end)
}

/** The worktree on a branch that is there (or on a local one made from a remote's, `from`). */
export async function makeOnBranch(root: string, folder: string, chosen: { branch: string; from?: string }, options: WorktreeOptions, end = submodulesEnd()): Promise<CreateWorktreeResult> {
  const outside = typeof options.folder === 'string' && isAbsolute(options.folder) ? normalize(options.folder) : null
  if (outside && !existsSync(outside)) return { ok: false, error: `The folder for worktrees is not there: ${outside}` }
  const dir = outside ? join(outside, basename(root)) : join(root, ...WORKTREES_DIR.split('/'))
  const taken = existsSync(dir) ? readdirSync(dir) : []
  if (options.name && taken.includes(options.name)) return { ok: false, error: `The name ${options.name} is taken. Please choose another.` }
  // Named after the branch, with a number after it when that is taken.
  const plain = options.name ?? worktreeNameFrom(chosen.branch) ?? worktreeName(taken)
  let name = plain
  for (let n = 2; taken.includes(name) || existsSync(join(dir, name)); n++) name = `${plain.slice(0, 58)}-${n}`
  const path = join(dir, name)
  const error = await reserveWorktreeFolder(path)
  if (error !== null) return { ok: false, error }
  // A remote's branch with no local one of its name: made, following the remote's.
  const made = chosen.from
    ? await git(root, [...(await checkoutWorkersFlags(root)), 'worktree', 'add', '--track', '-b', chosen.branch, '--end-of-options', path, chosen.from], 120_000)
    : await git(root, [...(await checkoutWorkersFlags(root)), 'worktree', 'add', '--end-of-options', path, chosen.branch], 120_000)
  if (!made.ok) {
    await discardNew(root, path, chosen.from && !/already exists/i.test(made.err) ? chosen.branch : null)
    if (/already (checked out|used by worktree)/i.test(made.err)) return { ok: false, error: `The branch ${chosen.branch} is checked out in another worktree.` }
    return { ok: false, error: made.err.trim() || 'git worktree add failed.' }
  }
  if (!outside) await excludeWorktrees(root, `${WORKTREES_DIR}/${name}`)
  // Before the files copied in: git fetches a submodule only into an empty folder.
  const empty = await fillSubmodules(root, path, end)
  const copied = await copyIncluded(root, path)
  const inside = await insideRepository(root, folder)
  const cwd = inside && existsSync(join(path, inside)) ? join(path, inside) : path
  rememberMade({ root, path, branch: chosen.branch, keepBranch: true })
  return { ok: true, root, path, branch: chosen.branch, cwd, copied, keepsBranch: true, ...(empty.length ? { emptySubmodules: empty } : {}) }
}

/**
 * Takes away what making a worktree left of itself: its folder (new: nothing of the user's is in
 * it yet) and its branch, when that was made by it (`branch`; null leaves branches alone).
 */
async function discardNew(root: string, path: string, branch: string | null): Promise<void> {
  if ((await registered(root, path)) !== false) await removeByGit(root, path, true)
  try {
    if (existsSync(path)) await deleteFolder(path, 3, 300)
  } catch {
    // A folder still in use is left; it holds nothing yet.
  }
  await forgetWorktree(root, path)
  if (branch) await git(root, ['branch', '-D', branch], 30_000)
}

/** Up to this many names of files are given in a question about losing them. */
const NAMED_FILES = 200

/**
 * What removing a session's worktree would lose, to ask about first: changes not committed
 * (files changed, or not in git, or that git does not tell of: see unseenWork), what git ignores that is not as in the main folder (a `.env`
 * changed in it, a folder with notes only it has: see ignoredFiles.ts), the same of its submodules with their commits and
 * stashes that are nowhere else, and commits of its branch that are in no other branch (null when
 * that could not be found out: then the branch is kept unless merged).
 */
export async function worktreeState(root: string, path: string, branch: string): Promise<WorktreeState> {
  const state: WorktreeState = { changes: [], ignored: [], unmerged: null }
  const exists = existsSync(path)
  if (!existsSync(root)) return { ...state, repositoryGone: { folderLeft: exists } }
  if (exists && (await registered(root, path)) === false) {
    // Git would report the parent repository here. Name what is actually left, including ignored files.
    try {
      for await (const entry of await opendir(path)) {
        state.changes.push(entry.name + (entry.isDirectory() ? '/' : ''))
        if (state.changes.length >= NAMED_FILES) break
      }
    } catch {
      // An unreadable folder must never get partial consent. Only an empty folder can go without it.
      state.changes = []
    }
  } else if (exists) {
    // New files are asked for by name: a setting of the user's can have git leave them out.
    const status = await git(path, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'], 30_000)
    // Nothing listed would read as nothing to lose, and what git ignores goes without a word.
    if (!status.ok) state.unread = true
    const entries = status.out.split('\0')
    const ignored: string[] = []
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!
      if (entry.length < 4) continue
      const code = entry.slice(0, 2)
      const file = entry.slice(3)
      // A rename or copy is followed by the name it had.
      if (code[0] === 'R' || code[0] === 'C') i++
      if (code === '!!') ignored.push(file)
      else if (state.changes.length < NAMED_FILES) state.changes.push(file)
    }
    try {
      const work = await submoduleWork(path, await submodulesOf(path))
      // The files say more than the submodule's folder, which git's status names for them.
      const changes = [...state.changes, ...work.changes]
      state.changes = changes.filter((file) => !work.changes.some((c) => c.startsWith(`${file}/`))).slice(0, NAMED_FILES)
      if (work.onlyHere.length) state.submodules = work.onlyHere
      const unseen = await unseenWork(root, path)
      for (const file of unseen.changes) if (state.changes.length < NAMED_FILES && !state.changes.includes(file)) state.changes.push(file)
      if (unseen.detached) state.detached = unseen.detached
      // Worktrees in it are named already, though git may ignore the folder they are in.
      state.ignored = (await ignoredOnlyHere(root, path, [...ignored, ...work.ignored], unseen.changes)).slice(0, NAMED_FILES)
    } catch {
      state.unread = true
    }
  }
  const unique = await git(root, ['rev-list', '-n', '1', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches', '--remotes'], 30_000)
  if (unique.ok) state.unmerged = unique.out.trim() !== ''
  return state
}

/**
 * What git deletes with a worktree without a word, neither its status nor its branch telling of it:
 * other worktrees in its folder, files git was told not to look at (`git update-index
 * --skip-worktree` or `--assume-unchanged`) that were changed, and commits made on no branch.
 * Throws when it cannot be found out.
 */
async function unseenWork(root: string, path: string): Promise<{ changes: string[]; detached?: string }> {
  const read = async (args: string[]) => {
    const out = await git(path, args, 30_000)
    if (!out.ok) throw new Error(out.err.trim() || 'Git could not read the worktree.')
    return out.out
  }
  const changes: string[] = []
  const real = isNetworkPath(path) ? path : await realChosenPlace(path).catch(() => path)
  const listed = await registeredWorktrees(root)
  // Nothing is listed when git could not say: this one is on the list, so without it the others are not known.
  if (!listed.some((o) => sameFolder(o.path, path) || sameFolder(o.path, real))) throw new Error('Git could not list the worktrees.')
  for (const { path: other } of listed) {
    const from = [path, real].find((folder) => isFolderIn(other, folder) && !sameFolder(other, folder))
    if (from && existsSync(other)) changes.push(`${relative(from, other).replaceAll('\\', '/')}/`)
  }
  // "S" or a small letter before the file: not looked at. One a sparse checkout left out is not there.
  const passed = new Map<string, string>()
  for (const entry of (await read(['ls-files', '-v', '-s', '-z'])).split('\0')) {
    const found = /^[a-zS] (\d+) ([0-9a-f]+) \d\t([^]+)$/.exec(entry)
    if (!found || found[1] === '160000') continue
    const there = await lstat(join(path, found[3]!)).catch(() => null)
    if (there?.isFile()) passed.set(found[3]!, found[2]!)
    // A folder or a link in the file's place: changed, and not one git can read as the file.
    else if (there) changes.push(found[3]!)
  }
  const files = [...passed.keys()]
  for (let at = 0; at < files.length; at += 50) {
    const some = files.slice(at, at + 50)
    const now = (await read(['hash-object', '--', ...some])).trim().split(/\r?\n/)
    changes.push(...some.filter((file, i) => now[i] !== passed.get(file)))
  }
  // On a branch, its commits stay with it (or are asked about with it).
  const onBranch = (await git(path, ['symbolic-ref', '-q', 'HEAD'], 5_000)).ok
  const detached = onBranch ? '' : (await read(['rev-list', '-n', '1', 'HEAD', '--not', '--branches', '--remotes', '--tags'])).trim()
  return { changes, ...(detached ? { detached } : {}) }
}

/** The links in a worktree to folders outside it, from its own folder on. They go with it; what they lead to stays. */
export async function worktreeLinks(path: string): Promise<string[]> {
  const links = await outsideLinks(path).catch(() => [])
  return links.map((link) => relative(path, link.path).replaceAll('\\', '/')).sort()
}

/** Whether a registered linked worktree has staged, unstaged, or untracked changes. */
export async function worktreeHasChanges(root: string, path: string): Promise<boolean> {
  if (sameFolder(root, path) || !existsSync(path) || !(await registered(root, path))) return false
  const status = await git(path, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal'], 5_000, undefined, { optional: true })
  // Not told is not clean: who asks decides what to do then.
  if (!status.ok) throw new Error(status.err.trim() || 'Git could not read the changes.')
  if (status.partial && !status.out) throw new Error(TRUST_FIRST)
  return status.out.length > 0
}

/** Why an archived worktree is not offered for cleanup: what keeps it. */
export type CleanupKeptReason = 'moved' | 'unpushed' | 'changes' | 'other'

/** A clean checkout whose commits are all present in the repository's known remote refs, or what keeps it. */
export async function checkArchivedWorktree(tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'>): Promise<{ head: string; submodules?: true } | { reason: CleanupKeptReason }> {
  const { root, path, branch } = tree
  if (isNetworkPath(root) || isNetworkPath(path) || sameFolder(root, path) ||
      !sameFolder(await realChosenPlace(path).catch(() => ''), path) || !(await registered(root, path))) return { reason: 'other' }
  const ref = await git(path, ['symbolic-ref', '-q', 'HEAD'], 5_000)
  if (!ref.ok || ref.out.trim() !== `refs/heads/${branch}`) return { reason: 'moved' }
  const head = await git(path, ['rev-parse', '--verify', 'HEAD'], 5_000)
  const commit = head.ok ? cleanCommitId(head.out.trim()) : undefined
  if (!commit) return { reason: 'other' }
  const unique = await git(root, ['rev-list', '-1', commit, '--not', '--remotes'], 10_000, undefined, { localObjectsOnly: true })
  if (!unique.ok) return { reason: 'other' }
  if (unique.out.trim()) return { reason: 'unpushed' }
  const status = await git(path, ['status', '--porcelain', '--ignored', '--untracked-files=normal', '--ignore-submodules=none'], 15_000)
  if (!status.ok) return { reason: 'other' }
  if (status.out) return { reason: 'changes' }
  // A link to a folder elsewhere that git sees nothing in: git would go through it all the same.
  if (process.platform === 'win32' && (await outsideLinks(path).catch(() => null))?.length !== 0) return { reason: 'changes' }
  // Status and worktree remove can both skip tracked files marked assume-unchanged or skip-worktree.
  // Only ordinary cached entries (H) let us rely on a clean status.
  let submodules: Submodule[]
  try {
    submodules = await submodulesOf(path)
    const work = await submoduleWork(path, submodules)
    if (work.onlyHere.length) return { reason: 'unpushed' }
    if (work.changes.length || work.ignored.length) return { reason: 'changes' }
  } catch {
    return { reason: 'other' }
  }
  for (const folder of [path, ...submodules.flatMap((s) => s.folder ?? [])]) {
    const indexed = await git(folder, ['ls-files', '-v', '-z'], 15_000)
    if (!indexed.ok) return { reason: 'other' }
    if (!indexed.out.split('\0').every((entry) => !entry || entry.startsWith('H '))) return { reason: 'changes' }
  }
  return { head: commit, ...(submodules.length ? { submodules: true } : {}) }
}

export async function cleanArchivedWorktreeHead(tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'>): Promise<string | null> {
  const found = await checkArchivedWorktree(tree)
  return 'head' in found ? found.head : null
}

/** Whether the branch's pull request was merged with exactly this commit as its head (nothing newer is lost with the branch). */
async function branchWentIn(tree: Pick<SessionWorktree, 'root' | 'branch'>, head: string, mergedHeads: (tree: Pick<SessionWorktree, 'root' | 'branch'>) => Promise<string[]>): Promise<boolean> {
  return (await mergedHeads(tree).catch((): string[] => [])).includes(head)
}

/**
 * A new change after listing keeps the checkout. The branch stays available to recreate it,
 * unless its pull request was merged with this very commit: then it is deleted with the checkout.
 */
export async function cleanArchivedWorktree(
  tree: Pick<SessionWorktree, 'root' | 'path' | 'branch'> & { savedPath: string }, expectedHead: string, stillEligible: () => Promise<boolean>,
  mergedHeads: (tree: Pick<SessionWorktree, 'root' | 'branch'>) => Promise<string[]> = async () => [],
): Promise<{ removed: boolean; branchDeleted: boolean }> {
  const key = folderKey(tree.path)
  if (closing.has(key)) return { removed: false, branchDeleted: false }
  closing.add(key)
  try {
    await gitIdle(tree.path)
    if (await cleanArchivedWorktreeHead(tree) !== expectedHead || !(await stillEligible())) return { removed: false, branchDeleted: false }
    const dropping = await branchWentIn(tree, expectedHead, mergedHeads)
    // Git deletes one with submodules only by force, and then does not look for changes itself: looked at once more.
    const now = await checkArchivedWorktree(tree)
    if (!('head' in now) || now.head !== expectedHead) return { removed: false, branchDeleted: false }
    const removed = await git(tree.root, ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', ...(now.submodules ? ['--force'] : []), '--', tree.path], 60_000)
    if (!removed.ok) return { removed: false, branchDeleted: false }
    await forgetGone(tree.savedPath)
    if (!dropping) return { removed: true, branchDeleted: false }
    // Only while the branch is still at the commit that went in.
    const at = await git(tree.root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${tree.branch}`], 10_000)
    const gone = at.ok && at.out.trim() === expectedHead && (await git(tree.root, ['branch', '-D', '--', tree.branch], 30_000)).ok
    return { removed: true, branchDeleted: gone }
  } finally {
    closing.delete(key)
  }
}

/**
 * Makes a session's worktree again where it was, after it was taken away outside the app: on its
 * branch, when the branch is still there (its commits are then all there again; what was not
 * committed went with the folder). The files `.worktreeinclude` names are copied in again, as
 * when it was first made. Why it cannot be (no branch any more, a branch checked out elsewhere,
 * the folder back already) is said. With `own`, it is one of the app's, which it may take away again.
 */
export async function makeWorktreeAgain(root: string, path: string, branch: string, own?: { keepBranch: boolean; name?: string; container?: string }, end = submodulesEnd()): Promise<MakeWorktreeAgainResult> {
  if (!isAbsolute(root) || !isAbsolute(path)) return { ok: false, error: 'Not a worktree.' }
  if (!branch) return { ok: false, error: 'It was on no branch.' }
  if (existsSync(path)) return { ok: false, error: 'Its folder is there already.' }
  if ((await repositoryRoot(root)) === null) return { ok: false, error: `The repository ${root} is not there.` }
  // What git still holds of the old worktree goes first, so the branch can be checked out again.
  await forgetWorktree(root, path)
  const there = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${branch}`], 10_000)
  if (!there.ok) return { ok: false, error: `Its branch ${branch} is not there either.` }
  const made = await git(root, [...(await checkoutWorkersFlags(root)), 'worktree', 'add', '--end-of-options', path, branch], 120_000)
  if (!made.ok) {
    if (/already (checked out|used by worktree)/i.test(made.err)) return { ok: false, error: `The branch ${branch} is checked out in another worktree.` }
    return { ok: false, error: made.err.trim() || 'git worktree add failed.' }
  }
  const empty = await fillSubmodules(root, path, end)
  await copyIncluded(root, path)
  // Cleaning it up took it off the list; one taken away outside the app is on it still.
  if (own) {
    const known = madeWorktree(root, path, branch)
    const name = own.name ?? known?.name
    const container = own.container ?? known?.container
    const together = name && container && isAbsolute(container) && basename(container) === name && isFolderIn(path, container) && !sameFolder(path, container)
    rememberMade({ root, path, branch, ...(own.keepBranch || known?.keepBranch ? { keepBranch: true } : {}), ...(together ? { name, container } : {}) })
  }
  return { ok: true, ...(empty.length ? { emptySubmodules: empty } : {}) }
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
  options: { discardChanges?: boolean; dropBranch?: boolean; keepBranch?: boolean } = {},
): Promise<RemoveWorktreeResult> {
  // No read of it starts now, and those under way end first: a git working in it would keep it.
  closing.add(folderKey(path))
  try {
    await gitIdle(path)
    const removed = await removeWorktreeNow(root, path, branch, options)
    if (removed.ok) await forgetGone(path)
    return removed
  } finally {
    closing.delete(folderKey(path))
  }
}

/**
 * Deletes what is left of a worktree, and no more: links in it that lead elsewhere go first. Never with
 * `rmSync`, which deletes what they lead to (see outsideLinks.ts), and has the whole app stand still
 * while it waits between its tries.
 */
async function deleteFolder(path: string, maxRetries: number, retryDelay: number): Promise<void> {
  if (process.platform === 'win32') await takeLinksAway(await outsideLinks(path))
  await rm(path, { recursive: true, force: true, maxRetries, retryDelay })
}

/**
 * Whether git needs force to delete a worktree with nothing to lose: it does when it has submodules.
 * What git would then not look for itself, and what only the submodules have, is looked for here.
 */
async function needsForce(path: string): Promise<{ ok: true; force: boolean } | Extract<RemoveWorktreeResult, { ok: false }>> {
  try {
    const submodules = await submodulesOf(path)
    if (!submodules.length) return { ok: true, force: false }
    const work = await submoduleWork(path, submodules)
    const status = await git(path, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], 60_000)
    if (!status.ok) return { ok: false, reason: 'error', error: status.err.trim() }
    if (status.out || work.changes.length || work.onlyHere.length) return { ok: false, reason: 'changes' }
    return { ok: true, force: true }
  } catch (e) {
    return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Has git delete a worktree, the links in it that lead elsewhere taken away first: git would delete
 * what they lead to (see outsideLinks.ts). A link that cannot be taken away stops it, with nothing deleted.
 */
async function removeByGit(root: string, path: string, discardChanges: boolean): Promise<{ ok: true } | Extract<RemoveWorktreeResult, { ok: false }>> {
  let force = discardChanges
  if (!discardChanges) {
    try {
      const unseen = await unseenWork(root, path)
      if (unseen.changes.length || unseen.detached) return { ok: false, reason: 'changes' }
    } catch (e) {
      return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
    }
    const needed = await needsForce(path)
    if (!needed.ok) return needed
    force = needed.force
  }
  let links: OutsideLink[] = []
  if (process.platform === 'win32') {
    try {
      links = await outsideLinks(path)
      if (links.length && !discardChanges) {
        // Git's own look for changes, with the links still there: they may be one.
        const status = await git(path, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], 60_000)
        if (!status.ok) return { ok: false, reason: 'error', error: status.err.trim() }
        if (status.out) return { ok: false, reason: 'changes' }
      }
      await takeLinksAway(links)
    } catch (e) {
      if (e instanceof LinkHeld) return { ok: false, reason: 'link', error: e.path }
      return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) }
    }
  }
  for (let tries = 1; ; tries++) {
    // Git looks for changes itself, by the user's settings: one can leave new files out of it.
    const removed = await git(root, ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', ...(force ? ['--force'] : []), path], 60_000)
    if (removed.ok) return { ok: true }
    const changes = /modified or untracked files|contains modified|is dirty|use --force/i.test(removed.err)
    // On Windows a file a process still holds is not deleted: git may have taken the worktree
    // off its list all the same, with the rest of its files left (handled by the caller).
    if (!changes && (await registered(root, path)) === false) return { ok: true }
    if (changes || tries >= 3) {
      await putLinksBack(links)
      return changes ? { ok: false, reason: 'changes' } : { ok: false, reason: 'error', error: removed.err.trim() }
    }
    await sleep(1000)
    // With force git does not look for changes itself: something may have been written meanwhile.
    // With its folder gone already, only git's own part of it is left to delete.
    if (force && !discardChanges && existsSync(path)) {
      const still = await needsForce(path)
      if (!still.ok) {
        await putLinksBack(links)
        return still
      }
    }
  }
}

/**
 * Whether all that is left of a worktree git was deleting is files it had there before, unchanged
 * since (or folders with none): what another program held for a moment. Anything new is not.
 */
async function onlyLeftovers(path: string, had: ReadonlySet<string>, since: number, folder = ''): Promise<boolean> {
  for (const entry of await readdir(join(path, folder), { withFileTypes: true })) {
    const name = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (!(await onlyLeftovers(path, had, since, name))) return false
      continue
    }
    if (name === '.git') continue
    if (!entry.isFile() || !had.has(name)) return false
    // A program that syncs puts another version there with the time it was written elsewhere: only
    // the time of the last change to the entry itself (ctime) tells that one.
    const { mtimeMs, ctimeMs } = await lstat(join(path, name))
    if (Math.max(mtimeMs, ctimeMs) >= since) return false
  }
  return true
}

/** How long files another program holds (one that syncs, indexes or scans them) are waited for. */
const HELD_MS = 8000

/**
 * Deletes what git left of a worktree it found clean, once the programs holding it let go. Looked at
 * again before every try, so that a file that comes meanwhile stops it: false, and the rest stays.
 */
async function deleteLeftovers(path: string, had: ReadonlySet<string>, since: number): Promise<boolean> {
  for (const end = Date.now() + HELD_MS; ; await sleep(500)) {
    if (!(await onlyLeftovers(path, had, since))) return false
    try {
      await deleteFolder(path, 0, 0)
      return true
    } catch (e) {
      if (e instanceof LinkHeld || Date.now() >= end) throw e
    }
  }
}

async function removeWorktreeNow(root: string, path: string, branch: string, options: { discardChanges?: boolean; dropBranch?: boolean; keepBranch?: boolean }): Promise<RemoveWorktreeResult> {
  if (!existsSync(root)) return { ok: false, reason: 'error', error: 'The repository is not there.' }
  // A folder deleted by hand is still on git's list: forgetting it (below) is all there is to do.
  let had: Set<string> | null = null
  const since = Date.now()
  if (existsSync(path) && (await registered(root, path)) !== false) {
    // Every file there, for telling those git could not delete from ones that come later.
    const files = options.discardChanges ? null : await git(path, ['ls-files', '-z', '--cached', '--others'], 60_000)
    if (files?.ok) had = new Set(files.out.split('\0').filter(Boolean))
    const removed = await removeByGit(root, path, options.discardChanges === true)
    if (!removed.ok) return removed
  }
  // A file can arrive after the last check, even in a folder Git has already released.
  // Without confirmation, let the filesystem remove only an empty folder.
  if (existsSync(path) && (await registered(root, path)) === false) {
    try {
      if (options.discardChanges === true) await deleteFolder(path, 5, 500)
      else if (!had || !(await deleteLeftovers(path, had, since))) await rmdir(path)
    } catch (e) {
      if (!options.discardChanges && (e as NodeJS.ErrnoException).code === 'ENOTEMPTY') return { ok: false, reason: 'changes' }
      if (e instanceof LinkHeld) return { ok: false, reason: 'link', error: e.path }
      return { ok: false, reason: 'error', error: `Some of its files are in use: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  // Taken away outside the app (or only in part): git forgets it.
  await forgetWorktree(root, path)
  // A branch that was there before the worktree is the user's: it stays.
  if (options.keepBranch) return { ok: true, branch: 'kept' }
  const dropped = await git(root, ['branch', options.dropBranch ? '-D' : '-d', branch], 30_000)
  if (dropped.ok) return { ok: true, branch: 'deleted' }
  if (/not fully merged/i.test(dropped.err)) return { ok: true, branch: 'kept-unmerged' }
  return { ok: true, branch: 'gone' }
}
