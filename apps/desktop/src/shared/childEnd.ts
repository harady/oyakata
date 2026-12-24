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
import { readdirSync, readFileSync } from 'node:fs'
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

/** Set once `taskkill` was refused here: it takes five seconds to say so, each time. */
let taskkillRefused = false

/**
 * Asks ahead, on Windows, whether `taskkill` is refused to this person, so that the first program
 * to end need not wait for that. It names a number no program has: those are multiples of four.
 */
export function askWhetherTaskkillIsRefused(): void {
  if (process.platform !== 'win32') return
  const asked = spawnHidden('taskkill', ['/PID', '3'], { stdio: 'ignore' })
  asked.on('error', () => {})
  // 128: there is no such program, which is an answer.
  asked.on('exit', (code) => (taskkillRefused ||= !!code && code !== 128))
  asked.unref()
}

/**
 * Ends the programs with these numbers and everything they started, waiting for it (up to 30
 * seconds on Windows). Only for the session host, a process of its own: in the main process the
 * wait would hold the app up. False when Windows refused it.
 */
export function killTreesSync(pids: readonly number[]): boolean {
  if (!pids.length) return true
  if (process.platform === 'win32') {
    if (taskkillRefused && endTreesWithoutTaskkill(pids)) return true
    // Given time to finish: cut short, it would leave an agent running with no app (a busy
    // computer can take long to end a whole tree).
    const ended = spawnSyncHidden('taskkill', ['/F', '/T', ...pids.flatMap((pid) => ['/PID', String(pid)])], { stdio: 'ignore', timeout: 30_000 })
    return ended.status === 0 || endTreesWithoutTaskkill(pids)
  }
  // What a job control shell ran in the background leads a group of its own, and is no part of
  // the terminal's group: it is found by the session (the terminal) it belongs to.
  const members = sessionMembers(pids)
  // The shell is hung up first, as closing its terminal would: it writes its history and runs
  // its exit hooks, which a kill would skip. The rest of the session cannot wait for it.
  for (const pid of pids) signalOne(pid, 'SIGHUP')
  for (const pid of members) signalOne(pid, 'SIGKILL')
  waitUntilEnded(pids, SHELL_HANGUP_WAIT_MS)
  for (const pid of pids) {
    // Each leads a group of its own (a terminal's process does).
    for (const target of [-pid, pid]) signalOne(target, 'SIGKILL')
  }
  return true
}

/**
 * Ends the programs given and those they started. A number can be another program's by the time it
 * is used, so each program is opened first, and which one started it, and when, is read from what
 * was opened, which is also what is ended: those given were started by the program that asks, the
 * rest by one already found and not before it. It looks again until it finds no more: one that is
 * ending can have started another meanwhile. What it asks of Windows is declared without Add-Type,
 * whose compiler takes a while; one that may not be opened is another person's, and passed over.
 */
const END_TREES = `$ErrorActionPreference = 'Stop'
$type = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Windows'), 'Run').DefineDynamicModule('Windows').DefineType('Windows', 'Public,Class')
foreach ($call in @(
  @('OpenProcess', 'kernel32.dll', [IntPtr], @([int], [bool], [int])),
  @('TerminateProcess', 'kernel32.dll', [bool], @([IntPtr], [int])),
  @('GetProcessTimes', 'kernel32.dll', [bool], @([IntPtr], [long[]], [long[]], [long[]], [long[]])),
  @('NtQueryInformationProcess', 'ntdll.dll', [int], @([IntPtr], [int], [long[]], [int], [IntPtr]))
)) { $type.DefinePInvokeMethod($call[0], $call[1], 'Public,Static,PinvokeImpl', 'Standard', $call[2], [Type[]]$call[3], 'Winapi', 'Auto').SetImplementationFlags('PreserveSig') }
$windows = $type.CreateType()
$seen = @{}
function Open-Program($id, $access) {
  $held = $windows::OpenProcess($access, $false, $id)
  if ($held -eq [IntPtr]::Zero) { return }
  $at = New-Object 'long[]' 1
  $rest = New-Object 'long[]' 1
  $about = New-Object 'long[]' 6
  if ($windows::GetProcessTimes($held, $at, $rest, $rest, $rest) -and $windows::NtQueryInformationProcess($held, 0, $about, 48, [IntPtr]::Zero) -eq 0) { @{ held = $held; by = $about[5]; at = $at[0]; found = $false } }
}
$since = (Open-Program ASKS 0x1000).at
if ($null -eq $since) { throw 'The one that asks could not be read' }
$given = @(GIVEN)
do {
  $any = $false
  foreach ($id in [Diagnostics.Process]::GetProcesses().Id) { if ($id -ne ASKS -and -not $seen.ContainsKey($id)) { $seen[$id] = Open-Program $id 0x1001 } }
  do {
    $more = $false
    foreach ($id in @($seen.Keys)) {
      $one = $seen[$id]
      if (-not $one -or $one.found) { continue }
      $by = $seen[[int]$one.by]
      $after = if ($given -contains $id) { if ($one.by -eq ASKS) { $since } } elseif ($by -and $by.found) { $by.at }
      if ($null -eq $after -or $one.at -lt $after) { continue }
      $one.found = $more = $any = $true
      [void]$windows::TerminateProcess($one.held, 1)
    }
  } while ($more)
} while ($any)`

/**
 * The same where `taskkill` is refused: it asks Windows' management service, which turns away a
 * person who is no administrator and signed in over SSH. Each may still end the programs of their
 * own. Only for programs this one started. False when it could not be done.
 */
export function endTreesWithoutTaskkill(pids: readonly number[]): boolean {
  const left = pids.filter((pid) => !ended(pid))
  if (!left.length) return true
  const script = END_TREES.replaceAll('ASKS', String(process.pid)).replace('GIVEN', left.join(', '))
  const did = spawnSyncHidden('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'ignore', timeout: 30_000 })
  return did.status === 0
}

/** How long a shell is given to end after it was hung up. */
const SHELL_HANGUP_WAIT_MS = 300

function signalOne(target: number, signal: NodeJS.Signals): void {
  try {
    process.kill(target, signal)
  } catch {
    // Ended already.
  }
}

/** Ended, or only waiting to be reaped (the host's event loop, which would reap it, is not running while it waits). */
function ended(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return true
  }
  return processState(pid) === 'Z'
}

function waitUntilEnded(pids: readonly number[], ms: number): void {
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (const end = Date.now() + ms; Date.now() < end && !pids.every(ended); ) Atomics.wait(pause, 0, 0, 20)
}

function processState(pid: number): string | null {
  if (process.platform !== 'linux') return null
  const rest = linuxStatFields(pid)
  return rest ? (rest[0] ?? null) : null
}

/** What follows the name in /proc/<pid>/stat: state, parent, group, session. */
function linuxStatFields(pid: number): string[] | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The name may hold spaces and brackets: what follows is after the last one.
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  } catch {
    return null
  }
}

/**
 * Every process but these that belongs to the session one of them leads (a terminal's shell, or a
 * program started `detached`), whatever group it is in. What left the session (setsid) is not
 * theirs, and not found. On Linux by the session number; on macOS, where `ps` has none, by the
 * terminal the shell has (only a terminal's own shell has one; a program with none finds nothing).
 */
export function sessionMembers(roots: readonly number[]): number[] {
  const found = new Set<number>()
  const wanted = new Set(roots)
  if (process.platform === 'linux') {
    let names: string[]
    try {
      names = readdirSync('/proc')
    } catch {
      return []
    }
    for (const name of names) {
      if (!/^\d+$/.test(name)) continue
      const pid = Number(name)
      const session = linuxStatFields(pid)?.[3]
      if (session !== undefined && wanted.has(Number(session)) && !wanted.has(pid) && pid !== process.pid) found.add(pid)
    }
  } else if (process.platform === 'darwin') {
    const table = spawnSyncHidden('ps', ['-A', '-o', 'pid=,tty='], { encoding: 'utf8', timeout: 5_000 })
    const rows = String(table.stdout ?? '')
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((row): row is [string, string] => row.length === 2)
    const ttys = new Set(rows.filter(([pid, tty]) => wanted.has(Number(pid)) && tty !== '??' && tty !== '?').map(([, tty]) => tty))
    for (const [pid, tty] of rows) if (ttys.has(tty) && !wanted.has(Number(pid)) && Number(pid) !== process.pid) found.add(Number(pid))
  }
  return [...found]
}

/** Ends what a terminal's shell left running outside its group, as the terminal is closed (not the shell itself). */
export function killSessionMembersSync(root: number): void {
  if (process.platform === 'win32') return
  for (const pid of sessionMembers([root])) signalOne(pid, 'SIGKILL')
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
