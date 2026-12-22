// Keeps a distribution of WSL running for as long as the session host in it does.
//
// Windows stops a distribution some fifteen seconds after the last `wsl.exe` that runs something
// in it has gone, with all that still runs there: what was started apart from it, as the session
// host is, mostly does not count (it does or not by how its `wsl.exe` ended). The app's own
// connection goes when the app closes, and the sessions left to run on would go with the whole
// distribution. So one more `wsl.exe` is left on this computer, apart from the app, that does nothing
// but wait there until the host ends. After that the distribution stops as it always would.

import type { ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { spawnHidden } from '../shared/hiddenChild'
import { machineArgs, type Machine } from './machineStart'

/**
 * Waits until the process $1 has ended. One at a time for each: the app asks for this each time it
 * comes to the host, and an earlier one may still wait. Without `flock` there, a second one waits too.
 */
export const WAIT_FOR_HOST =
  'f="$HOME/.oyakata/waiting-$1"; exec 9>"$f" || exit 1; ' +
  'if command -v flock >/dev/null; then flock -n 9 || exit 0; fi; ' +
  'while kill -0 "$1" 2>/dev/null; do sleep 5; done; rm -f "$f"'

/** Starts a program apart from the app, in a folder that is none of the app's: an update replaces those. */
type Start = (file: string, args: readonly string[]) => Pick<ChildProcess, 'on' | 'unref'>
const startApart: Start = (file, args) => spawnHidden(file, args, { stdio: 'ignore', detached: true, cwd: homedir() })

/** Keeps `machine` running while the host there does (`pid`, as its greeting says it). Nothing for one reached over SSH. */
export function holdOpen(machine: Machine, pid: number, start: Start = startApart): void {
  if (machine.kind !== 'wsl' || !Number.isInteger(pid) || pid <= 1) return
  const { file, args } = machineArgs(machine, ['sh', '-c', WAIT_FOR_HOST, 'sh', String(pid)])
  const child = start(file, args)
  // Sessions go on without it while the app is open: nothing to stop for.
  child.on('error', (err: Error) => console.warn(`${machine.name} may stop once the app closes: ${err.message}`))
  child.unref()
}
