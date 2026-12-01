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

export type HiddenSpawnOptions = Omit<SpawnOptions, 'stdio' | 'windowsHide' | 'shell'> & { stdio?: Stdio }

/** spawn, hidden, its standard streams piped (or ignored). */
export function spawnHidden(file: string, args: readonly string[], options: HiddenSpawnOptions = {}): ChildProcess {
  return quietInput(spawn(file, args, { ...options, stdio: ownStreams(options.stdio), windowsHide: true }))
}

export type HiddenSpawnSyncOptions = Omit<SpawnSyncOptions, 'stdio' | 'windowsHide' | 'shell'> & { stdio?: Stdio }

/** spawnSync, hidden, its standard streams piped (or ignored). */
export function spawnSyncHidden(file: string, args: readonly string[], options: HiddenSpawnSyncOptions = {}): SpawnSyncReturns<Buffer | string> {
  return spawnSync(file, args, { ...options, stdio: ownStreams(options.stdio), windowsHide: true })
}

export type HiddenExecFileOptions = Omit<ExecFileOptions, 'windowsHide' | 'shell'> & { encoding?: 'utf8' | 'base64' }

/** execFile (its output read as text), hidden. Its standard streams are always piped. */
export function execFileHidden(
  file: string,
  args: readonly string[],
  options: HiddenExecFileOptions,
  done: (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void,
): ChildProcess {
  return quietInput(execFile(file, args, { ...options, encoding: options.encoding ?? 'utf8', windowsHide: true }, (error, stdout, stderr) => done(error, String(stdout), String(stderr))))
}
