// Keeps a distribution of WSL running for as long as the session host in it does.
//
// Windows stops a distribution some fifteen seconds after the last `wsl.exe` that runs something
// in it has gone, with all that still runs there: what was started apart from it, as the session
// host is, does not count for sure. The app's own connection goes when the app does, and the
// sessions left to run on would go with the whole distribution. So one more `wsl.exe` waits there
// until the host has ended. After that the distribution stops as it always would.
//
// That `wsl.exe` has to outlive the app, and two plain ways to start it do not do. Not detached,
// Windows ends it with the app. Detached, it has no console and makes one of its own, whose window
// shows. So `start /b` of a hidden cmd.exe starts it: it takes that one's console, which has no
// window, and goes on when cmd.exe and the app have gone. As anything that outlives the app, it
// keeps the app's output open where that is a pipe (the checks start the app so).

import type { ChildProcess } from 'node:child_process'
import { homedir } from 'node:os'
import { spawnHidden } from '../shared/hiddenChild'
import type { Machine } from './machineStart'

/**
 * Waits until the process $1 has ended. One at a time for each: the app asks for this each time it
 * comes to the host, and an earlier one may still wait. Without `flock` there, a second one waits too.
 * With no double quote and no `%`: cmd.exe reads it first, in double quotes.
 */
export const WAIT_FOR_HOST =
  'cd || exit 1; f=.oyakata/waiting-$1; exec 9>$f || exit 1; ' +
  'if command -v flock >/dev/null; then flock -n 9 || exit 0; fi; ' +
  'while kill -0 $1 2>/dev/null; do sleep 5; done; rm -f $f'

/** What cmd.exe is given to start it. The name is one WSL takes (letters, digits, `.`, `_`, `-`): no other needs holding. */
export function holdCommand(name: string, pid: number): string | null {
  if (!/^[a-z0-9_.][a-z0-9_.-]*$/i.test(name) || !Number.isInteger(pid) || pid <= 1) return null
  return `/d /s /c "start "" /b "%SystemRoot%\\System32\\wsl.exe" -d ${name} --exec sh -c "${WAIT_FOR_HOST}" sh ${pid}"`
}

type Start = (command: string) => Pick<ChildProcess, 'on' | 'unref'>
/** In a folder that is none of the app's: an update replaces those. */
const startHidden: Start = (command) =>
  spawnHidden(process.env.ComSpec || 'cmd.exe', [command], { stdio: 'ignore', cwd: homedir(), windowsVerbatimArguments: true })

/** Keeps `machine` running while the host there does (`pid`, as its greeting says it). Nothing for one reached over SSH. */
export function holdOpen(machine: Machine, pid: number, start: Start = startHidden): void {
  const command = machine.kind === 'wsl' ? holdCommand(machine.name, pid) : null
  if (!command) return
  const child = start(command)
  // Sessions go on without it while the app is open: nothing to stop for.
  child.on('error', (err: Error) => console.warn(`${machine.name} may stop once the app closes: ${err.message}`))
  child.unref()
}
