// A session's program, and everything it starts in turn (an agent's builds, tests and installs),
// runs below normal priority and, on Windows when turned on, on three quarters of the processors.
// Agents work for minutes at a time, many at once; at the usual priority they could take the
// computer from the person using it: windows stopped answering and the mouse lagged. Below normal,
// they still use all the time the person leaves unused, and the person's work goes first: measured
// with every processor kept busy, it was done as soon as with nothing else running. Keeping to
// fewer processors leaves some idle for the person whatever the agents do, but agents then got
// about half as much done, so it is off unless turned on.
//
// Nothing has to follow the processes a program starts: each gets the priority and the processors
// of the one that starts it.
// - Priority. Windows passes it on only from below normal (or idle), so the process that starts a
//   session's program lowers its own for the moment the program is made, and puts it back. The
//   terminal's console made with it is below normal too. Elsewhere the program's own is lowered as
//   soon as it is made, and what it starts copies it.
// - Processors (Windows). The session host keeps to them itself (see coresForSessions), so what it
//   starts copies them. Node has no way to set them: PowerShell sets them, once, as the app first
//   tells the host how sessions share the computer (as it connects, not as the host starts).
//   Programs started before that are set the same way just after.
//
// Each is a setting: the priority on unless turned off (lowersAgentPriority), the processors off
// unless turned on (keepsProcessorsFree). Changed while sessions run, it is changed at once for
// them and all they have started (changeTrees): the host goes back to every processor, or keeps to
// fewer again, and so does all under it. A priority
// lowered elsewhere than Windows is not raised again (the system lets only an administrator raise
// one): there, turned off, it is the usual for what starts next.
//
// The app's own windows keep the usual priority and every processor, and the session host the usual
// priority (on the sessions' processors when they are kept to fewer, plenty for its light work): the
// screen, and what the person types into a session, are not held up behind an agent's build.

import { constants, getPriority, setPriority } from 'node:os'
import { execFileHidden } from './hiddenChild.ts'

const BELOW_NORMAL = constants.priority.PRIORITY_BELOW_NORMAL
const NORMAL = constants.priority.PRIORITY_NORMAL

/** Whether sessions start below normal (the setting, as this process was last told it). */
let lowered = true

/** The setting, for the programs this process starts from now on (see startAsSession). */
export function setSessionsBelowNormal(on: boolean): void {
  lowered = on
}

/** Starts a session's program (`start` makes it, at once): below normal, unless turned off. */
export function startAsSession<T extends { pid?: number }>(start: () => T): T {
  return lowered ? startBelowNormal(start) : start()
}

/**
 * Starts a session's program (`start` makes it, at once) below normal priority, with all it starts.
 * A process already below normal starts it as it is.
 */
export function startBelowNormal<T extends { pid?: number }>(start: () => T, platform: NodeJS.Platform = process.platform): T {
  if (platform === 'win32') {
    let before: number | null = null
    try {
      // A larger number is a lower priority.
      const own = getPriority()
      if (own < BELOW_NORMAL) {
        setPriority(BELOW_NORMAL)
        before = own
      }
    } catch {
      // Not allowed: it starts at the usual priority.
    }
    try {
      return start()
    } finally {
      if (before !== null) {
        try {
          setPriority(before)
        } catch {
          // Left below normal: slower to answer under load, nothing worse.
        }
      }
    }
  }
  const made = start()
  try {
    if (made.pid && getPriority(made.pid) < BELOW_NORMAL) setPriority(made.pid, BELOW_NORMAL)
  } catch {
    // Ended already, or not allowed: it runs at the usual priority.
  }
  return made
}

/**
 * The processors sessions may use, as an affinity mask: the first three quarters, leaving the rest
 * (at least one) to the person. Null when there is nothing to leave (one processor), or when the
 * processors are in more than one group (over 64), where a mask names only some of them.
 */
export function coresForSessions(processors: number): number | null {
  if (processors < 2 || processors > 64) return null
  const use = Math.max(1, Math.floor((processors * 3) / 4))
  return 2 ** use - 1
}

/**
 * Every processor, as an affinity mask, to put sessions back on all of them: null as for
 * coresForSessions. A bigint, as the mask PowerShell takes is a signed 64-bit number (all 64 is -1).
 */
export function everyCore(processors: number): bigint | null {
  if (processors < 2 || processors > 64) return null
  return BigInt.asIntN(64, (1n << BigInt(processors)) - 1n)
}

/**
 * Keeps the processes `pids` to the processors `mask` names (Windows). Resolves true once set for
 * every one still running, false when PowerShell could not; never rejects.
 */
export function keepToCores(pids: number[], mask: number | bigint): Promise<boolean> {
  const ids = validPids(pids)
  if (ids.length === 0) return Promise.resolve(true)
  // A process that has ended meanwhile is passed over.
  return runPowerShell(`$ErrorActionPreference = 'Stop'; foreach ($id in @(${ids.join(',')})) { try { (Get-Process -Id $id).ProcessorAffinity = [IntPtr]${mask} } catch [Microsoft.PowerShell.Commands.ProcessCommandException] { } }`)
}

/** A change to the sessions running (see changeTrees). */
export interface TreeChange {
  /** The processors, as an affinity mask (Windows). */
  mask?: number | bigint
  /** Below normal, or the usual priority. */
  belowNormal?: boolean
}

/**
 * Changes, for the setting changed while sessions run, the process `root` (the session host) and
 * every process under it that still runs: what it has started (the sessions' programs and their
 * consoles), what those have started (an agent's build, say), and so on. The processors change for
 * all of them, the priority for those under it only (the host keeps the usual). One that cannot be
 * changed (it ended, or is not ours to change, or a priority the system will not raise) is passed
 * over. On Windows a process counts as started by another only if it began after it (a process ID
 * is used again once its process ends); elsewhere a process's parent is always the one running.
 * Resolves false when the processes could not be listed; never rejects.
 */
export function changeTrees(root: number, change: TreeChange, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (!validPids([root]).length || (change.mask === undefined && change.belowNormal === undefined)) return Promise.resolve(true)
  if (platform === 'win32') return runPowerShell(treeScript(root, change))
  if (change.belowNormal === undefined) return Promise.resolve(true)
  const priority = change.belowNormal ? BELOW_NORMAL : NORMAL
  return new Promise((resolve) => {
    execFileHidden('ps', ['-A', '-o', 'pid=,ppid='], { timeout: 60_000 }, (error, stdout) => {
      if (error) return resolve(false)
      for (const pid of under(root, String(stdout))) {
        try {
          setPriority(pid, priority)
        } catch {
          // Ended, or a priority only an administrator may raise.
        }
      }
      resolve(true)
    })
  })
}

/** The processes under `root`, from `ps -o pid=,ppid=` (each line a process and its parent). */
export function under(root: number, listing: string): number[] {
  const kids = new Map<number, number[]>()
  for (const line of listing.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!pid || ppid === undefined || Number.isNaN(ppid) || pid === ppid) continue
    kids.set(ppid, [...(kids.get(ppid) ?? []), pid])
  }
  const found: number[] = []
  const seen = new Set([root])
  for (let todo = [root]; todo.length; ) {
    const next: number[] = []
    for (const pid of todo) {
      for (const kid of kids.get(pid) ?? []) {
        if (seen.has(kid)) continue
        seen.add(kid)
        found.push(kid)
        next.push(kid)
      }
    }
    todo = next
  }
  return found
}

/**
 * The PowerShell for changeTrees on Windows. The root's processors change first, before the
 * processes are listed, so that one it starts meanwhile copies the new ones.
 */
function treeScript(root: number, change: TreeChange): string {
  const affinity = change.mask === undefined ? '' : `try { (Get-Process -Id $p.ProcessId).ProcessorAffinity = $mask } catch { }; `
  const priority = change.belowNormal === undefined ? '' : `try { (Get-Process -Id $p.ProcessId).PriorityClass = '${change.belowNormal ? 'BelowNormal' : 'Normal'}' } catch { }; `
  return [
    `$ErrorActionPreference = 'Stop'`,
    ...(change.mask === undefined ? [] : [`$mask = [IntPtr]${change.mask}`, `(Get-Process -Id ${root}).ProcessorAffinity = $mask`]),
    `$all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate)`,
    `$kids = @{}`,
    `foreach ($p in $all) { $k = [string]$p.ParentProcessId; if (-not $kids.ContainsKey($k)) { $kids[$k] = [System.Collections.ArrayList]::new() }; [void]$kids[$k].Add($p) }`,
    `$todo = [System.Collections.Generic.Queue[object]]::new()`,
    `foreach ($p in $all) { if ([int]$p.ProcessId -eq ${root}) { $todo.Enqueue($p) } }`,
    `$seen = @{}`,
    `while ($todo.Count -gt 0) {`,
    `  $p = $todo.Dequeue(); $k = [string]$p.ProcessId`,
    `  if ($seen.ContainsKey($k)) { continue }`,
    `  $seen[$k] = $true`,
    `  if ($p.ProcessId -ne ${root}) { ${affinity}${priority}}`,
    `  if ($kids.ContainsKey($k)) { foreach ($c in $kids[$k]) { if ($c.CreationDate -ge $p.CreationDate) { $todo.Enqueue($c) } } }`,
    `}`,
  ].join('\n')
}

function validPids(pids: number[]): number[] {
  return pids.filter((pid) => Number.isInteger(pid) && pid > 0)
}

function runPowerShell(script: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      // Itself below normal: on a busy computer it waits its turn rather than adding to it.
      startBelowNormal(() =>
        execFileHidden('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { timeout: 120_000 }, (error) => resolve(!error)),
      )
    } catch {
      // Not started (the system refused a new process, short of memory, say): a rejection here
      // would end the session host, which ends itself on anything left uncaught.
      resolve(false)
    }
  })
}
