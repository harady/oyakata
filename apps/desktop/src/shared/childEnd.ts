// How the app ends a program it started that is taking too long, or is no longer wanted: with what
// that program started in turn (a wrapper's own programs, the binary an npm shim runs), which ending
// the program alone leaves behind.
//
// On Windows a program's children are not ended with it: `taskkill /T` ends the whole tree. It
// cannot ask a program to finish (`/F`, as `kill()` there does anyway), so the signal says nothing
// there. Elsewhere a program started `detached` leads a process group of its own, and the group is
// ended as one (`-pid`); one that is not detached shares the app's group, so only it is signalled.
// The signal is the caller's: SIGTERM lets a CLI write what it keeps before it ends, SIGKILL does not.
import type { ChildProcess } from 'node:child_process'
import { spawnHidden, spawnSyncHidden } from './hiddenChild.ts'

export interface KillTreeOptions {
  /** Default SIGKILL. */
  signal?: NodeJS.Signals
  /** It was started `detached` (elsewhere than Windows: it leads a process group of its own). */
  group?: boolean
}

/** Ends a program the app started, and what it started. Does not wait for it to end. */
export function killTree(child: ChildProcess, options: KillTreeOptions = {}): void {
  const signal = options.signal ?? 'SIGKILL'
  if (process.platform === 'win32') {
    // A program that has ended is not looked for by its number, which may be another's by now.
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    // Not waited for: the main process must not stop for it.
    const taskkill = spawnHidden('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
    // taskkill could not start or end it: the program itself, as kill() ends one there.
    taskkill.on('error', () => child.kill(signal))
    taskkill.on('exit', (code) => code !== 0 && child.kill(signal))
    return
  }
  if (!options.group || !child.pid) {
    child.kill(signal)
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {
    // Its group has ended: the program itself, if it is still there.
    child.kill(signal)
  }
}

/**
 * Ends the programs with these numbers and everything they started, waiting for it (up to 30
 * seconds on Windows). Only for the session host, a process of its own: in the main process the
 * wait would hold the app up.
 */
export function killTreesSync(pids: readonly number[]): void {
  if (!pids.length) return
  if (process.platform === 'win32') {
    // Given time to finish: cut short, it would leave an agent running with no app (a busy
    // computer can take long to end a whole tree).
    spawnSyncHidden('taskkill', ['/F', '/T', ...pids.flatMap((pid) => ['/PID', String(pid)])], { stdio: 'ignore', timeout: 30_000 })
    return
  }
  for (const pid of pids) {
    // Each leads a group of its own (a terminal's process does).
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, 'SIGKILL')
      } catch {
        // Ended already.
      }
    }
  }
}

export interface Deadline {
  /** The time ran out (and `stop` was called). */
  timedOut(): boolean
  /** It ended in time: nothing is stopped. */
  cancel(): void
}

/** Calls `stop` once `ms` have passed, unless cancelled first. */
export function withDeadline(ms: number, stop: () => void): Deadline {
  let out = false
  const timer = setTimeout(() => {
    out = true
    stop()
  }, ms)
  return { timedOut: () => out, cancel: () => clearTimeout(timer) }
}
