// Running git for the app: every git starts with the same safe options, at most so long, and is
// counted by the folder it is about, so that a worktree is taken away only once none runs there
// (see removeWorktree in worktrees.ts).

import { endWithConsole, endWithConsolesSync } from './consoleEnd'
import { execFileHidden, spawnHidden } from '../shared/hiddenChild'
import { isAbsolute, relative, resolve } from 'node:path'
import { gitOnlyOffersTools } from './macGit'
import { objectsRead, readingBeforeTrust, readsFiles } from './repoFilters'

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
 * A submodule that changed is told as its two commits, and a commit without a check of who signed it:
 * the forms the app reads.
 * The user's own configuration is not written.
 */
export const SAFE_GIT = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false', '-c', 'diff.submodule=short', '-c', 'log.showSignature=false', '-c', 'core.longpaths=true']

/**
 * The git the app has running, by the folder each is about. On Windows a folder a process works
 * in, or has a file of open, is not deleted, so a worktree is taken away only once none is
 * running about it (see `removeWorktree`), and reads that can wait are not started meanwhile.
 */
const running = new Map<string, number>()
export const closing = new Set<string>()
export const folderKey = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
export const within = (p: string, folder: string) => {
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
export async function gitIdle(folder: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (![...running.keys()].some((k) => within(k, folder))) return
  }
}

/** Disable optional locks and the repository's file system monitor for git spawned by gh. */
export const SAFE_GIT_ENV: Record<string, string> = { GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_COUNT: '4', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.longpaths', GIT_CONFIG_VALUE_1: 'true', GIT_CONFIG_KEY_2: 'diff.submodule', GIT_CONFIG_VALUE_2: 'short', GIT_CONFIG_KEY_3: 'log.showSignature', GIT_CONFIG_VALUE_3: 'false' }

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
  /** What a stoppable git writes to its standard output only, as it comes (all of it: `out` keeps its end). */
  stdout?: (text: string) => void
}

/**
 * Runs git in a folder. Never asks for a password: a remote that wants one is skipped. Until the
 * folder is trusted, files are read without the filters of its repository's own, and only the objects
 * that are here (see repoFilters.ts).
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
    const here = await objectsRead(cwd, args, run)
    const result = await runGit(cwd, as.args, timeout, input, { ...run, env: { ...run.env, ...here, ...('env' in as ? as.env : {}) } })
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
 * On Windows they are ended together, waited for: ending them without waiting may come too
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
      run.stdout?.(d)
    })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => {
      err = (err + d).slice(-STOPPABLE_OUTPUT_MAX)
      run.output?.(d)
    })
    const stop = () => {
      if (stopped || ended) return
      stopped = true
      endWithConsole(child, { group })
    }
    const timer = setTimeout(stop, timeout)
    stoppableGits.set(stop, child.pid)
    if (!endsWithApp) {
      endsWithApp = true
      process.once('exit', () => {
        if (process.platform === 'win32') endWithConsolesSync([...stoppableGits.values()].filter((pid): pid is number => !!pid))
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
    const finishWith = (code: number | null) => finish(stopped
      ? { ok: false, out, err, stopped: true }
      : { ok: code === 0, out, err, ...(typeof code === 'number' && code !== 0 ? { code } : {}) })
    child.on('close', finishWith)
    // Something a hook left running (a server) may hold git's output open: not waited for long. Git that
    // was stopped is waited for until its output closes, so that nothing of it runs once it is said to be stopped.
    child.on('exit', (code) => {
      if (!stopped) setTimeout(() => finishWith(code), 1000)
    })
    started(stop)
    child.stdin?.end(input ?? '')
  })
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
