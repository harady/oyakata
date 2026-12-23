// On Linux, closing the last window quits the app, which stops every session on this computer (there is
// no icon to fold it to). Besides the agents whose hooks say they work, it asks first about a shell
// that runs something (a command, or a job started with `&`) and an agent whose output says it works.
// An idle shell, or an agent that waits, is not counted: a question asked every time is not read.
// Elsewhere the app folds to its icon instead, and asks as before.

import { readdirSync, readFileSync } from 'node:fs'

export interface BusyInput {
  /** The terminals running on this computer. */
  terminals: readonly { id: string; pid: number; machine?: string }[]
  vendorOf(id: string): string | undefined
  statusOf(id: string): { status: string; source: string } | undefined
  /** Whether the process has a child process of its own. */
  hasChild(pid: number): boolean
}

/**
 * The sessions that would be cut off by quitting besides those whose hooks say they work (see
 * workingByHooks): a shell with a process of its own running, an agent read by its activity that
 * prints. Those on another machine go on there and are not counted.
 */
export function runningBeyondHooks({ terminals, vendorOf, statusOf, hasChild }: BusyInput): string[] {
  return terminals.flatMap(({ id, pid, machine }) => {
    if (machine) return []
    const status = statusOf(id)
    if (status?.source === 'hooks') return []
    if (vendorOf(id) === 'shell') return hasChild(pid) ? [id] : []
    return status?.source === 'activity' && status.status === 'working' ? [id] : []
  })
}

/** Linux: whether the process has a child, from /proc. False when it cannot be read. */
export function processHasChild(pid: number, proc = '/proc'): boolean {
  try {
    // Each thread's own children; the main thread's are those a shell starts.
    return readFileSync(`${proc}/${pid}/task/${pid}/children`, 'utf8').trim() !== ''
  } catch {
    // A kernel without that file: every process says whose child it is.
  }
  try {
    for (const name of readdirSync(proc)) {
      if (!/^\d+$/.test(name)) continue
      try {
        const stat = readFileSync(`${proc}/${name}/stat`, 'utf8')
        // "pid (name) state ppid …": the name may hold spaces and parentheses.
        const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
        if (parent === pid) return true
      } catch {
        // Ended meanwhile.
      }
    }
  } catch {
    // No /proc.
  }
  return false
}
