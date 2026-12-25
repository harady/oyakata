// On macOS, an app opened from the Finder, the Dock or Spotlight is given a bare environment: its
// PATH is /usr/bin:/bin:/usr/sbin:/sbin, without what the person's shell adds (Homebrew, npm's and
// nvm's folders, ~/.local/bin). An agent CLI installed there is then not found, by the checks, the
// chats run without a terminal and the hooks' scripts alike. Linux desktops can do the same.
//
// As other editors and agent workbenches do, the app asks the person's own shell, started as a
// terminal would start it (interactive and as a login shell, so it reads the same startup files),
// for its PATH, and takes its folders first, keeping those it was started with after them. Only
// the PATH (and what version managers keep with it): the rest of the environment is the app's own. Startup files can take
// several seconds: the window waits for it a moment at most (see index.ts), and the sessions
// started after it is read find their CLIs by it. On Windows programs get the PATH the system keeps
// (see windowsPath.ts), and only the folders agents' installers use are added to it.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { killTree, withDeadline } from '../shared/childEnd.ts'
import { spawnHidden } from '../shared/hiddenChild.ts'
import { withAddedFolders } from './windowsPath.ts'

/** How long the shell may take to start before the app goes on without its environment. */
const SHELL_ENV_TIMEOUT_MS = 10_000
const MARK = '_OYAKATA_SHELL_ENV_'
const WITH_PATH = ['__MISE_DIFF', 'FNM_MULTISHELL_PATH']

/** Variables of the shell's that the app does not take: those of the shell itself, and of this asking. */
const LEAVE = new Set(['_', 'SHLVL', 'PWD', 'OLDPWD', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE'])

/** The environment from what the shell printed: the JSON between the marks (startup files may print other things around it). */
export function parseShellEnv(output: string): Record<string, string> | null {
  const start = output.indexOf(MARK)
  const end = output.lastIndexOf(MARK)
  if (start < 0 || end <= start) return null
  try {
    const env: unknown = JSON.parse(output.slice(start + MARK.length, end))
    if (!env || typeof env !== 'object' || Array.isArray(env)) return null
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && !LEAVE.has(k)) out[k] = v
    return typeof out.PATH === 'string' && out.PATH ? out : null
  } catch {
    return null
  }
}

/** The person's shell's environment, or null (it did not answer in time, or could not start). */
export function readShellEnv(shell: string, execPath: string, timeoutMs = SHELL_ENV_TIMEOUT_MS): Promise<Record<string, string> | null> {
  // The app's own program, run as Node, prints the environment it was given: no other program is needed.
  const print = `'${execPath.replace(/'/g, `'\\''`)}' -e 'process.stdout.write(${JSON.stringify(MARK)} + JSON.stringify(process.env) + ${JSON.stringify(MARK)})'`
  return new Promise((resolve) => {
    let output = ''
    let done = false
    const finish = (env: Record<string, string> | null) => {
      if (done) return
      done = true
      deadline.cancel()
      resolve(env)
    }
    let child: ReturnType<typeof spawnHidden>
    try {
      child = spawnHidden(shell, ['-i', '-l', '-c', print], {
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1' },
        detached: true,
      })
    } catch {
      return resolve(null)
    }
    const deadline = withDeadline(timeoutMs, () => {
      // The shell and what its startup files started.
      killTree(child, { group: true })
      finish(null)
    })
    child.stdout?.setEncoding('utf8').on('data', (text: string) => (output += text))
    child.on('error', () => finish(null))
    child.on('close', () => finish(parseShellEnv(output)))
  })
}

let taken: Promise<boolean> | null = null
let renewing: Promise<void> | null = null

/** The shell's folders first, then those of `current` it does not have, each once. */
export function mergePath(shell: string, current: string | undefined, delimiter = ':'): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const dir of [...shell.split(delimiter), ...(current ?? '').split(delimiter)]) {
    if (!dir || seen.has(dir)) continue
    seen.add(dir)
    out.push(dir)
  }
  return out.join(delimiter)
}

/**
 * Where agents' own installers put the program, in the home folder: most in ~/.local/bin (Claude
 * Code's, Codex's), Kilo Code's and MiMo Code's in one of their own. Some leave the shell's startup
 * file, or Windows' PATH, as it was, and only print what to add to it (Claude Code's, Kilo Code's).
 */
const INSTALLERS_FOLDERS = [['.local', 'bin'], ['.kilo', 'bin'], ['.mimocode', 'bin']]

/**
 * `path` with the installers' folders after the rest, those it does not have. On macOS and Windows
 * nothing looks in them by itself, and the agent just installed would not be found.
 */
export function withInstallersFolders(path: string | undefined, home = homedir()): string {
  const folders = INSTALLERS_FOLDERS.map((folder) => join(home, ...folder))
  return process.platform === 'win32' ? withAddedFolders(path ?? '', folders.join(';')) : mergePath(path ?? '', folders.join(':'))
}

/**
 * Takes the shell's PATH into `target`, with what version managers keep beside the PATH they made,
 * which goes with it: mise's record of the folders it added (without it, a CLI it wraps can call
 * itself again and again), fnm's.
 */
export function applyShellEnv(env: Record<string, string | undefined>, target: Record<string, string | undefined>): void {
  if (!env.PATH) return
  target.PATH = mergePath(env.PATH, target.PATH)
  for (const name of WITH_PATH) if (env[name]) target[name] = env[name]
}

/**
 * Reads the person's shell's PATH again and adds the folders it has now: a program installed since
 * the app started may be in one (an installer adds its folder to the shell's startup file). Not on
 * Windows (see windowsPath.ts), nor when the app is not to ask a shell at all (OYAKATA_SHELL_ENV). A
 * shell that did not answer the first time (slow as the computer starts, say) is asked again too.
 */
export function renewLoginShellPath(read: typeof readShellEnv = readShellEnv): Promise<void> {
  if (!taken || process.platform === 'win32' || process.env.OYAKATA_SHELL_ENV === '0') return Promise.resolve()
  renewing ??= (async () => {
    try {
      await taken
      const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
      const env = await read(shell, process.execPath)
      if (!env?.PATH) return
      applyShellEnv(env, process.env)
      taken = Promise.resolve(true)
    } finally {
      renewing = null
    }
  })()
  return renewing
}

/**
 * Takes the person's shell's PATH as the app's own, once (on Windows only the installers' folders, and not when the app was
 * started from a terminal, which gave it that PATH already). True when the PATH is known.
 */
export function takeLoginShellEnv(read: typeof readShellEnv = readShellEnv): Promise<boolean> {
  taken ??= (async () => {
    if (process.platform === 'win32') {
      process.env.PATH = withInstallersFolders(process.env.PATH)
      return true
    }
    if (process.env.OYAKATA_SHELL_ENV === '0') return false
    process.env.PATH = withInstallersFolders(process.env.PATH)
    // Started from a terminal: its environment is the shell's already.
    if (process.env.TERM && process.env.TERM !== 'dumb' && process.stdout.isTTY) return true
    const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
    const env = await read(shell, process.execPath)
    if (!env) {
      console.warn(`Oyakata could not read the environment of ${shell}: agent CLIs are looked for in ${process.env.PATH ?? ''}`)
      return false
    }
    applyShellEnv(env, process.env)
    return true
  })()
  return taken
}
