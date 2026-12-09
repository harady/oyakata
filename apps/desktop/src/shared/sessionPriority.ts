// A session's program, and everything it starts in turn (an agent's builds, tests and installs),
// runs below normal priority and, on Windows, on three quarters of the processors. Agents work for
// minutes at a time, many at once; at the usual priority on every processor they could take the
// computer from the person using it: windows stopped answering and the mouse lagged. Below normal,
// they still use all the time the person leaves unused; the processors left over (a quarter) are
// the person's whatever the agents do, at the cost of work spread over every processor taking up
// to a third longer.
//
// Nothing has to follow the processes a program starts: each gets the priority and the processors
// of the one that starts it.
// - Priority. Windows passes it on only from below normal (or idle), so the process that starts a
//   session's program lowers its own for the moment the program is made, and puts it back. The
//   terminal's console made with it is below normal too. Elsewhere the program's own is lowered as
//   soon as it is made, and what it starts copies it.
// - Processors (Windows). The session host keeps to them itself (see coresForSessions), so what it
//   starts copies them. Node has no way to set them: PowerShell sets them, once, as the host starts.
//   Programs started before that are set the same way just after.
//
// The app's own windows keep the usual priority and every processor, and the session host the usual
// priority (on the sessions' processors, plenty for its light work): the screen, and what the person
// types into a session, are not held up behind an agent's build.

import { constants, getPriority, setPriority } from 'node:os'
import { execFileHidden } from './hiddenChild.ts'

const BELOW_NORMAL = constants.priority.PRIORITY_BELOW_NORMAL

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
 * Keeps the processes `pids` to the processors `mask` names (Windows). Resolves true once set for
 * every one still running, false when PowerShell could not; never rejects.
 */
export function keepToCores(pids: number[], mask: number): Promise<boolean> {
  const ids = pids.filter((pid) => Number.isInteger(pid) && pid > 0)
  if (ids.length === 0) return Promise.resolve(true)
  // A process that has ended meanwhile is passed over.
  const script = `$ErrorActionPreference = 'Stop'; foreach ($id in @(${ids.join(',')})) { try { (Get-Process -Id $id).ProcessorAffinity = [IntPtr]${mask} } catch [Microsoft.PowerShell.Commands.ProcessCommandException] { } }`
  return new Promise((resolve) => {
    // Itself below normal: on a busy computer it waits its turn rather than adding to it.
    startBelowNormal(() =>
      execFileHidden('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { timeout: 120_000 }, (error) => resolve(!error)),
    )
  })
}
