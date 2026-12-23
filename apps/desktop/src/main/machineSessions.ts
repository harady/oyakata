// A session's terminal on another machine (WSL, or a computer reached over SSH): started by that
// machine's session host, in the user's own login shell there, as a terminal opened there would be.

import { claudeSettingsArg, parsePlace, terminalEnv, withUserClaudeSettings } from '@oyakata/core'
import type { HostSpawn } from '../shared/hostProtocol'
import type { StatusSource } from '../shared/api'
import type { Machine } from './machineStart'

/**
 * What starts a session there. The host gives a terminal only the variables it is sent, and none of
 * that machine's own, so this finds the user's home and shell as logging in would (from the
 * machine's list of users), goes to the folder, and starts that shell as a login one: its profile
 * sets the rest (PATH, the version managers' setups). `$1` is the folder; `$2`, when not empty, a
 * command for that shell to run (an agent), in place of a shell to type in.
 */
export const LOGIN_SHELL = [
  'entry=$(getent passwd "$(id -u)" 2>/dev/null)',
  'HOME=$(printf %s "$entry" | cut -d: -f6)',
  'SHELL=$(printf %s "$entry" | cut -d: -f7)',
  '[ -d "$HOME" ] || HOME=/',
  '[ -x "$SHELL" ] || SHELL=/bin/sh',
  'USER=$(id -un)',
  'LOGNAME=$USER',
  'export HOME SHELL USER LOGNAME',
  'cd -- "$1" 2>/dev/null || { printf "The folder is not there: %s\\n" "$1"; exit 1; }',
  'if [ -n "$2" ]; then exec "$SHELL" -lic "$2"; fi',
  'exec "$SHELL" -l',
].join('\n')

/** Where the programs it needs before the profile has run are, on any Linux. */
const PLAIN_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

/** A place's machine and its path there; null for a folder of this computer, or one not named well. */
export function machinePlace(place: string): { machine: Machine; path: string } | null {
  const parsed = parsePlace(place)
  return parsed?.machine ? { machine: parsed.machine, path: parsed.path } : null
}

/**
 * How the host there starts a session's terminal in `path`: `command` in the user's login shell
 * there, or that shell alone when it is empty. After an agent ends by itself, a shell is left in
 * its terminal, as here (a host that cannot, of an earlier version, ends the terminal instead).
 */
export function machineTerminal(path: string, command: string, size: { cols: number; rows: number }, appVersion: string): HostSpawn {
  const login = (run: string) => ({ file: '/bin/sh', args: ['-c', LOGIN_SHELL, 'sh', path, run] })
  const statusSource: StatusSource = command.trim() ? 'activity' : 'none'
  return {
    ...login(command.trim()),
    cwd: '/',
    env: { PATH: PLAIN_PATH, LANG: 'C.UTF-8', ...terminalEnv(appVersion) },
    cols: Math.max(size.cols, 2),
    rows: Math.max(size.rows, 2),
    statusSource,
    ...(command.trim() ? { then: login('') } : {}),
  }
}

/**
 * The settings a Claude Code session on another machine is given with `--settings`: `ours` (its
 * hooks, say), joined with the settings its command gives with `--settings` as Oyakata joins them
 * here, since only the last `--settings` holds. Those given as a file are of that machine, and not
 * read from here: null then, and the session is given none of ours, its command's holding.
 */
export function farClaudeSettings(words: readonly string[], ours: Record<string, unknown>): Record<string, unknown> | null {
  const given = claudeSettingsArg(words)
  if (given === undefined) return ours
  if (!given.trim().startsWith('{')) return null
  try {
    return withUserClaudeSettings(JSON.parse(given), ours)
  } catch {
    return null
  }
}
