// The one place the app (and its session host) starts other programs from: git, gh, taskkill, the
// agents' CLIs, the session host itself.
//
// On Windows, a console program started from a process with no console of its own (the app, the
// detached session host) gets a new console. `windowsHide` keeps its window from showing only when
// the child inherits none of the parent's standard streams: only then is CREATE_NO_WINDOW set
// (libuv). Otherwise the new console goes to the default terminal, and with Windows Terminal as
// the default its window shows, if only for a moment. So here every program is started hidden, and
// its standard streams are piped or ignored, never inherited. `fork` is not offered: its streams
// are inherited unless told otherwise.
//
// The check in noConsoleWindows.test.ts keeps node:child_process from being used anywhere else.
import {
  execFile,
  spawn,
  spawnSync,
  type ChildProcess,
  type ExecFileOptions,
  type SpawnOptions,
  type SpawnSyncOptions,
  type SpawnSyncReturns,
} from 'node:child_process'
import { lstatSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { timed } from './slowCalls.ts'

/**
 * Writing to a program that has ended (or closed its input) fails with EPIPE, as an error of its
 * input stream: with none to take it, that error ends the app, with the system's error box. What
 * the program did is said by how it ends (its exit and its output), so the error is taken here.
 */
function quietInput(child: ChildProcess): ChildProcess {
  child.stdin?.on('error', () => {})
  return child
}

type Stream = 'pipe' | 'ignore'
type Stdio = Stream | [Stream, Stream, Stream]

/** Standard streams that are only piped or ignored: anything inherited is refused. */
function ownStreams(stdio: unknown): Stdio {
  if (stdio === undefined) return 'pipe'
  const ok = (s: unknown): s is Stream => s === 'pipe' || s === 'ignore'
  if (ok(stdio) || (Array.isArray(stdio) && stdio.length === 3 && stdio.every(ok))) return stdio as Stdio
  throw new Error('A program the app starts may not inherit its standard streams (a console window would show)')
}

/**
 * A working folder on this computer: one on another machine (`wsl://…`, `ssh://…`: see place.ts in
 * core) is refused, as it is no folder here (on Linux and macOS it would be taken as one relative
 * to where the app runs). Such a session's programs start on that machine, never from here.
 */
function hereFolder<T extends { cwd?: unknown }>(options: T): T {
  if (typeof options.cwd === 'string' && /^[a-z][a-z0-9+.-]+:\/\//i.test(options.cwd.trim())) {
    throw new Error('A program the app starts here may not work in a folder of another machine')
  }
  return options
}

/**
 * The full path of a program given by its name alone (`git`), on Windows: the first on PATH, which
 * is read from the variables it is given, as an `.exe` or `.com`. A program that is not on PATH is
 * named in Windows' own folder, so starting it fails as a missing program does (ENOENT). A path is
 * left as it is, and so is a name elsewhere, where the system looks on PATH only.
 */
export function programPath(file: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || !file || /[\\/:]/.test(file)) return file
  const own = Object.keys(env).sort().find((key) => key.toUpperCase() === 'PATH')
  const folders = ((own && env[own]) ?? process.env.PATH ?? '').split(';').map((folder) => folder.replace(/^"|"$/g, ''))
  const names = [...(/\.[^.]+$/.test(file) ? [file] : []), `${file}.com`, `${file}.exe`]
  for (const folder of folders) {
    // An empty entry, or one such as `.`, would be the folder the program works in.
    if (!isAbsolute(folder)) continue
    for (const name of names) {
      try {
        // Not `stat`: it cannot follow the links of apps from the Microsoft Store.
        if (!lstatSync(join(folder, name)).isDirectory()) return join(folder, name)
      } catch {
        // Not here.
      }
    }
  }
  return join(process.env.SystemRoot || 'C:\\Windows', 'System32', file)
}

export type HiddenSpawnOptions = Omit<SpawnOptions, 'stdio' | 'windowsHide' | 'shell'> & { stdio?: Stdio }

/** Starting a program holds the thread until the system has started it (waiting for it, until it has ended): timed, by the program's name. */
const starting = <T>(file: string, start: () => T, doing = 'starting'): T => timed(`${doing} ${basename(file)}`, start)

/** spawn, hidden, its standard streams piped (or ignored). */
export function spawnHidden(file: string, args: readonly string[], options: HiddenSpawnOptions = {}): ChildProcess {
  return starting(file, () => quietInput(spawn(programPath(file, options.env), args, { ...hereFolder(options), stdio: ownStreams(options.stdio), windowsHide: true })))
}

export type HiddenSpawnSyncOptions = Omit<SpawnSyncOptions, 'stdio' | 'windowsHide' | 'shell'> & { stdio?: Stdio }

/** spawnSync, hidden, its standard streams piped (or ignored). */
export function spawnSyncHidden(file: string, args: readonly string[], options: HiddenSpawnSyncOptions = {}): SpawnSyncReturns<Buffer | string> {
  return starting(file, () => spawnSync(programPath(file, options.env), args, { ...hereFolder(options), stdio: ownStreams(options.stdio), windowsHide: true }), 'running')
}

export type HiddenExecFileOptions = Omit<ExecFileOptions, 'windowsHide' | 'shell'> & { encoding?: 'utf8' | 'base64' }

/** execFile (its output read as text), hidden. Its standard streams are always piped. */
export function execFileHidden(
  file: string,
  args: readonly string[],
  options: HiddenExecFileOptions,
  done: (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void,
): ChildProcess {
  return starting(file, () => quietInput(execFile(programPath(file, options.env), args, { ...hereFolder(options), encoding: options.encoding ?? 'utf8', windowsHide: true }, (error, stdout, stderr) => done(error, String(stdout), String(stderr)))))
}
