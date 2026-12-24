// A session's terminal on another machine (WSL, or a computer reached over SSH): started by that
// machine's session host, in the user's own login shell there, as a terminal opened there would be.

import { CLI_BIN_VAR, CLI_RUNTIME_VAR, CLI_SCRIPT, CLI_SCRIPT_NAME, CLI_SESSION_VAR, CLI_URL_VAR, claudeSettingsArg, cliLauncherFiles, parsePlace, terminalEnv, withUserClaudeSettings } from '@oyakata/core'
import type { HostSpawn } from '../shared/hostProtocol'
import type { StatusSource } from '../shared/api'
import { FAR_ANSWER, type FarFile } from '../shared/farJobs'
import type { Machine } from './machineStart'
import { psString } from './farWindows'

/**
 * What starts a session there. The host gives a terminal only the variables it is sent, and none of
 * that machine's own, so this finds the user's home and shell as logging in would (from the
 * machine's list of users), goes to the folder, and starts that shell as a login one: its profile
 * sets the rest (PATH, the version managers' setups). `$1` is the folder; `$2`, when not empty, a
 * command for that shell to run (an agent), in place of a shell to type in.
 *
 * macOS has no `getent`: its `id -P` gives the same line, with three more parts before the home. Its
 * Terminal starts a shell with a language of the kind it always has, which `C.UTF-8` is not.
 */
export const LOGIN_SHELL = [
  'if [ "$(uname)" = Darwin ]; then entry=$(id -P | cut -d: -f1-5,9-10); export LANG=en_US.UTF-8',
  'else entry=$(getent passwd "$(id -u)" 2>/dev/null); fi',
  'HOME=$(printf %s "$entry" | cut -d: -f6)',
  'SHELL=$(printf %s "$entry" | cut -d: -f7)',
  '[ -d "$HOME" ] || HOME=/',
  '[ -x "$SHELL" ] || SHELL=/bin/sh',
  'USER=$(id -un)',
  'LOGNAME=$USER',
  'export HOME SHELL USER LOGNAME',
  'cd -- "$1" 2>/dev/null || { printf "The folder is not there: %s\\n" "$1"; exit 1; }',
  'if [ -n "$2" ]; then exec "$SHELL" -lic "$2"; fi',
  'exec "$SHELL" -l',
].join('\n')

/** The setup command of a new worktree, with the variables it is told of the worktree by. */
export interface MachineSetup {
  command: string
  env: Record<string, string>
}

/** Where the programs it needs before the profile has run are, on any Linux and on macOS. */
const PLAIN_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

/** A place's machine and its path there; null for a folder of this computer, or one not named well. */
export function machinePlace(place: string): { machine: Machine; path: string } | null {
  const parsed = parsePlace(place)
  return parsed?.machine ? { machine: parsed.machine, path: parsed.path } : null
}

/**
 * How the host there starts a session's terminal in `path`: `command` in the user's login shell
 * there, or that shell alone when it is empty. After an agent ends by itself, a shell is left in
 * its terminal, as here (a host that cannot, of an earlier version, ends the terminal instead).
 * `setup`: a command to run in their place, whose end is the terminal's.
 */
export function machineTerminal(path: string, command: string, size: { cols: number; rows: number }, appVersion: string, setup?: MachineSetup): HostSpawn {
  const login = (run: string) => ({ file: '/bin/sh', args: ['-c', LOGIN_SHELL, 'sh', path, run] })
  const statusSource: StatusSource = command.trim() ? 'activity' : 'none'
  return {
    ...login(setup?.command ?? command.trim()),
    cwd: '/',
    env: { PATH: PLAIN_PATH, LANG: 'C.UTF-8', ...setup?.env, ...terminalEnv(appVersion) },
    cols: Math.max(size.cols, 2),
    rows: Math.max(size.rows, 2),
    statusSource,
    ...(command.trim() ? { then: login('') } : {}),
  }
}

/**
 * How the host on a Windows machine starts a session's terminal in `path`: `command` in Windows
 * PowerShell, with its profile, as a terminal opened there would be, or PowerShell alone when it is
 * empty; a shell is left after an agent ends by itself, as on Linux. The host gives a terminal only
 * the variables it is sent: `env` is that machine's own (see machineEnv). The folder is gone to by
 * PowerShell, which says so when it is not there. `helper`: the app's own program there (see asProgram).
 * `setup` as for machineTerminal, run as it is written.
 */
export function machineWindowsTerminal(path: string, command: string, size: { cols: number; rows: number }, appVersion: string, env: Record<string, string>, helper?: readonly string[] | null, setup?: MachineSetup): HostSpawn {
  // By its full path, where Windows keeps it, whatever PATH says.
  const powershellExe = env.SystemRoot ? `${env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe` : 'powershell.exe'
  const go = `try { Set-Location -LiteralPath ${psString(path)} -ErrorAction Stop } catch { 'The folder is not there: ' + ${psString(path)}; exit 1 }`
  // PowerShell runs no file without an extension from PATH: the `oyakata` command is a function in it.
  const cli = env[CLI_BIN_VAR] ? `\nfunction global:oyakata { & $env:${CLI_RUNTIME_VAR} (Join-Path $env:${CLI_BIN_VAR} ${psString(CLI_SCRIPT_NAME)}) @args }` : ''
  const encoded = (script: string) => Buffer.from(script, 'utf16le').toString('base64')
  const run = command.trim()
  const shell = { file: powershellExe, args: ['-NoLogo', '-NoExit', '-EncodedCommand', encoded(go + cli)] }
  const statusSource: StatusSource = run ? 'activity' : 'none'
  return {
    ...(setup ? { file: powershellExe, args: ['-NoLogo', '-EncodedCommand', encoded(`${go}\n${setup.command}`)] } : run ? { file: powershellExe, args: ['-NoLogo', '-EncodedCommand', encoded(`${go}${cli}\n${asProgram(run, helper)}`)] } : shell),
    // Where the host there starts it, before PowerShell goes to the folder, which may be gone.
    cwd: env.USERPROFILE || env.SystemRoot || 'C:\\',
    env: { ...env, ...setup?.env, ...terminalEnv(appVersion) },
    cols: Math.max(size.cols, 2),
    rows: Math.max(size.rows, 2),
    statusSource,
    ...(run ? { then: shell } : {}),
  }
}

/**
 * A command whose first word is a program's name, run as that program: npm puts a `.ps1` beside its
 * `.cmd`, and PowerShell, which takes the `.ps1` first, does not run scripts under Windows' own
 * execution policy. That is left as it is, and the program (the `.cmd`, an `.exe`) run instead.
 * Without such a program there, the command runs as it was written. With `helper` (its words are
 * paths in the home folder, see ourPath), what npm's `.cmd` starts is run, as for a chat there:
 * asked for here, in PowerShell, so it is what the person's profile has on PATH.
 */
export function asProgram(command: string, helper?: readonly string[] | null): string {
  const named = /^([\w.-]+)(?=\s|$)/.exec(command)
  if (!named) return command
  const rest = command.slice(named[1]!.length)
  const plain = `$program = Get-Command ${psString(named[1]!)} -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1\nif ($program) { & $program.Source${rest} } else { ${command} }`
  if (!helper) return plain
  const ours = helper.map((word) => `(Join-Path $env:USERPROFILE ${psString(word)})`).join(' ')
  const answered = `Where-Object { "$_".StartsWith(${psString(FAR_ANSWER)}) } | Select-Object -Last 1`
  // Read inside the try: in strict mode, which a profile may set, what an answer does not have is an error.
  return [
    '$startedFile = $null',
    `try { $started = & ${ours} named ${psString(named[1]!)} 2>$null | ${answered} | ForEach-Object { $_.Substring(${FAR_ANSWER.length}) | ConvertFrom-Json }; $startedArgs = @($started.args); $startedFile = $started.file } catch { }`,
    `if ($startedFile) { & $startedFile @startedArgs${rest} } else {\n${plain}\n}`,
  ].join('\n')
}

/**
 * The settings a Claude Code session on another machine is given with `--settings`: `ours` (its
 * hooks, say), joined with the settings its command gives with `--settings` as Oyakata joins them
 * here, since only the last `--settings` holds. Those given as a file are of that machine, and not
 * read from here: null then, and the session is given none of ours, its command's holding.
 */
export function farClaudeSettings(words: readonly string[], ours: Record<string, unknown>): Record<string, unknown> | null {
  const given = claudeSettingsArg(words)
  if (given === undefined) return ours
  if (!given.trim().startsWith('{')) return null
  try {
    return withUserClaudeSettings(JSON.parse(given), ours)
  } catch {
    return null
  }
}

/**
 * The `oyakata` command's files, put with a session's own on another machine (see putFarFiles): the
 * launcher for POSIX shells (Git Bash on Windows too) and the script it runs. No path, no token in them.
 */
export function farCliFiles(): Record<string, FarFile> {
  const launcher = cliLauncherFiles().find((f) => f.name === 'oyakata')!
  return { oyakata: { text: launcher.content, run: true }, [CLI_SCRIPT_NAME]: { text: CLI_SCRIPT } }
}

/**
 * The variables a session on another machine runs its `oyakata` command by, as a session here is
 * given them (see withCliEnv): its address at the host there, with its token, and that host's own
 * Node to run it. The token is in a variable only, never in a file there. `folder`: the session's
 * there, holding the files (see farCliFiles); `home`: a Windows machine's home folder, which the
 * paths of the helper there start from (see ourPath).
 */
export function farCliEnv(input: { sessionId: string; url: string; folder: string; helper: readonly string[]; windows: boolean; home?: string }): Record<string, string> | null {
  const node = input.helper[0]
  if (!node || (input.windows && !input.home)) return null
  return {
    [CLI_SESSION_VAR]: input.sessionId,
    [CLI_URL_VAR]: input.url,
    [CLI_RUNTIME_VAR]: input.windows ? `${input.home!.replace(/\\+$/, '')}\\${node}` : node,
    [CLI_BIN_VAR]: input.windows ? input.folder.replace(/\//g, '\\') : input.folder,
  }
}

/**
 * A command run in a terminal on Linux with the `oyakata` command first on PATH: put there after the
 * login shell has read the profile, which may set PATH anew. In words sh, bash, zsh and fish all read.
 */
export function withFarCliCommand(command: string): string {
  return command.trim() ? `export PATH="$${CLI_BIN_VAR}:$PATH"; ${command}` : command
}

/**
 * `env`, the environment of a machine's programs there, with the folder of the `oyakata` command
 * first on its PATH (by its key as it is spelled there: Windows's is `Path`).
 */
export function withFarCliPath(env: Record<string, string>, bin: string, delimiter = ';'): Record<string, string> {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? (delimiter === ';' ? 'Path' : 'PATH')
  return { ...env, [key]: [bin, ...(env[key] ?? '').split(delimiter).filter((p) => p && p !== bin)].join(delimiter) }
}
