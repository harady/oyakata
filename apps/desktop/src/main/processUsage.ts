// How much memory and processor time each session takes, with everything it has started: what the
// Resource manager shows while it is open. Read only when it asks, by a program of its own at low
// priority, so that neither the app nor a busy computer is held up by the asking.
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { performance } from 'node:perf_hooks'
import { execFileHidden } from '../shared/hiddenChild.ts'
import { startBelowNormal } from '../shared/sessionPriority.ts'
import type { SessionUsage } from '../shared/api'

/** A process as listed: `began` (Windows, ms) tells a number used again from the process that had it. */
export interface ListedProcess {
  pid: number
  parent: number
  began?: number
  bytes: number
  /** Processor time it has used so far, in ms. */
  cpuMs: number
}

/** The processor time is what is used between two readings this far apart. */
const APART_MS = 1000
const LIST_LIMIT_MS = 30_000

/**
 * What each of `roots` (a session's own process) takes, with all under it. `before`: the processor
 * time of the processes a moment earlier. A process that began since counts all it has used.
 */
export function usageOf(roots: readonly number[], before: ReadonlyMap<string, number>, now: readonly ListedProcess[], elapsedMs: number, processors: number): Record<number, SessionUsage> {
  const byPid = new Map(now.map((p) => [p.pid, p]))
  const children = new Map<number, ListedProcess[]>()
  for (const p of now) {
    const kin = children.get(p.parent)
    if (kin) kin.push(p)
    else children.set(p.parent, [p])
  }
  const used: Record<number, SessionUsage> = {}
  for (const root of roots) {
    const first = byPid.get(root)
    if (!first) continue
    let bytes = 0
    let cpuMs = 0
    const seen = new Set<number>()
    for (const todo = [first]; todo.length; ) {
      const p = todo.pop()!
      if (seen.has(p.pid)) continue
      seen.add(p.pid)
      bytes += p.bytes
      cpuMs += Math.max(0, p.cpuMs - (before.get(keyOf(p)) ?? 0))
      // One that began before its parent was started by an earlier process with that number.
      for (const child of children.get(p.pid) ?? []) if ((child.began ?? 0) >= (p.began ?? 0)) todo.push(child)
    }
    used[root] = { bytes, cpu: elapsedMs > 0 ? Math.min(1, cpuMs / elapsedMs / processors) : 0 }
  }
  return used
}

export const keyOf = (p: { pid: number; began?: number }): string => `${p.pid}@${p.began ?? ''}`

/** What the roots take now, or null when the processes could not be listed. Takes a second or two. */
export async function readProcessUsage(roots: readonly number[], platform: NodeJS.Platform = process.platform): Promise<Record<number, SessionUsage> | null> {
  if (!roots.length) return {}
  try {
    if (platform === 'win32') {
      const read = parseWindows(await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT]))
      return read && usageOf(roots, read.before, read.now, read.elapsedMs, availableParallelism())
    }
    const list = platform === 'linux' ? listLinux : listPs
    const from = performance.now()
    const before = new Map((await list()).map((p) => [keyOf(p), p.cpuMs]))
    await new Promise((done) => setTimeout(done, APART_MS))
    const elapsedMs = performance.now() - from
    return usageOf(roots, before, await list(), elapsedMs, availableParallelism())
  } catch {
    return null
  }
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    startBelowNormal(() => execFileHidden(file, args, { timeout: LIST_LIMIT_MS, maxBuffer: 16 * 2 ** 20 }, (error, stdout) => (error ? reject(error) : resolve(stdout))))
  })
}

/** Both readings in one run: starting PowerShell takes longer than the time between them. */
const WINDOWS_SCRIPT = [
  `$ErrorActionPreference = 'Stop'`,
  `$query = 'SELECT ProcessId, ParentProcessId, CreationDate, WorkingSetSize, KernelModeTime, UserModeTime FROM Win32_Process'`,
  `function Read-All { foreach ($p in Get-CimInstance -Query $query) { $began = if ($p.CreationDate) { [long]($p.CreationDate.ToUniversalTime().Ticks / 10000) } else { 0 }; '{0} {1} {2} {3} {4}' -f $p.ProcessId, $p.ParentProcessId, $began, $p.WorkingSetSize, [long](($p.KernelModeTime + $p.UserModeTime) / 10000) } }`,
  `$clock = [System.Diagnostics.Stopwatch]::StartNew()`,
  `$before = @(Read-All)`,
  `$first = $clock.ElapsedMilliseconds`,
  `Start-Sleep -Milliseconds ${APART_MS}`,
  `$start = $clock.ElapsedMilliseconds`,
  `$now = @(Read-All)`,
  // From the middle of one reading to the middle of the other.
  `$elapsed = [long](($start + $clock.ElapsedMilliseconds) / 2 - $first / 2)`,
  `[Console]::Out.Write(($before -join [char]10) + [char]10 + "= $elapsed" + [char]10 + ($now -join [char]10))`,
].join('\n')

export function parseWindows(text: string): { before: Map<string, number>; now: ListedProcess[]; elapsedMs: number } | null {
  const lines = text.split(/\r?\n/)
  const middle = lines.findIndex((line) => line.startsWith('= '))
  const elapsedMs = Number(lines[middle]?.slice(2))
  if (middle < 0 || !(elapsedMs > 0)) return null
  const read = (some: string[]): ListedProcess[] => some.flatMap((line) => {
    const [pid, parent, began, bytes, cpuMs] = line.split(' ').map(Number)
    return pid && parent !== undefined && began !== undefined && bytes !== undefined && cpuMs !== undefined ? [{ pid, parent, began, bytes, cpuMs }] : []
  })
  return { before: new Map(read(lines.slice(0, middle)).map((p) => [keyOf(p), p.cpuMs])), now: read(lines.slice(middle + 1)), elapsedMs }
}

const listPs = async (): Promise<ListedProcess[]> => parsePs(await run('ps', ['-A', '-o', 'pid=,ppid=,rss=,time=']))

/** Of `ps -o pid=,ppid=,rss=,time=`: the memory in KiB, the time as [[dd-]hh:]mm:ss[.cc]. */
export function parsePs(text: string): ListedProcess[] {
  return text.split('\n').flatMap((line) => {
    const [, pid, parent, kib, days, clock] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:(\d+)-)?([\d:.]+)\s*$/.exec(line) ?? []
    if (!clock) return []
    const seconds = clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days ?? 0) * 86_400
    return [{ pid: Number(pid), parent: Number(parent), bytes: Number(kib) * 1024, cpuMs: seconds * 1000 }]
  })
}

/** On Linux `ps` tells processor time in whole seconds: the time itself is read from /proc, in hundredths. */
async function listLinux(): Promise<ListedProcess[]> {
  const listed = await listPs()
  return Promise.all(listed.map(async (p) => {
    const ticks = cpuTicks(await readFile(`/proc/${p.pid}/stat`, 'utf8').catch(() => ''))
    return ticks === null ? p : { ...p, cpuMs: ticks * 10 }
  }))
}

/** The time used in user and system mode, of /proc/<pid>/stat. The name, in brackets, may hold spaces and brackets. */
export function cpuTicks(stat: string): number | null {
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  const ticks = Number(fields[11]) + Number(fields[12])
  return stat && Number.isFinite(ticks) ? ticks : null
}
