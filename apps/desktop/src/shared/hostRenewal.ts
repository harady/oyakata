// Whether a session host that an earlier version of the app left running runs on with its sessions
// once the app is updated, or is replaced, which starts every session again.
//
// Replaced, each session's conversation goes on, but all it had running in the background is gone
// (a build, a test, a watcher), and a plain terminal ends. So a host is kept as long as the app can
// work with it, and replaced only by a version that says it must be: one that raises HOST_RENEWAL.
//
// Raise HOST_RENEWAL (and record it: `node scripts/host-changes.mjs --decided "<why>"`; a change that
// leaves the number records nothing, see scripts/host-changes.mjs) when
// - what was fixed in the host must reach the sessions running: it ends by itself, loses what a
//   session holds, lets in what it should not, or harms other programs;
// - the app comes to rely on something the hosts running do not do, and cannot tell or make up for
//   it: a new field of a hook (a host passes on only those it knows), a new protocol of a pipe (a
//   host reads one it does not know as Claude Code's), a new field of HostSpawn. A host says in its
//   greeting what it can do where the app can do without (`keepsStatus`, `shellAfter`, `reads`).
//   Sessions started after the update run on the host that was kept, too.
// What counts is all the host runs: its script, the terminal library with its built parts, and
// Electron. In doubt, raise it, and say in the release notes that the update starts every session
// again and ends plain terminals.

/** The number a host of this version says in its greeting, and the lowest one the app goes on with. */
export const HOST_RENEWAL = 2

/**
 * The hosts of 0.1.11, the first that may run on: they say no number, so they are known by the
 * marks of their code (see hostFingerprint.ts), taken from its packages. Those before it can end by
 * themselves on Windows, when two terminals end at once. A system whose mark is not here has its
 * 0.1.11 host replaced once, as before. (With the number at 2 they are all replaced: 0.1.28 raised it.)
 */
export const FIRST_KEPT_HOSTS: readonly string[] = [
  '151e5a3842673d1b', // Windows, x64 and Arm
  'd31880c0bf0dcf5d', // Linux; macOS's is built from the same files, but was not there to be read
]

/** What a host found running says of itself in its greeting, as far as this goes. */
export interface FoundHost {
  fingerprint?: unknown
  renewal?: unknown
  terminals?: readonly unknown[]
  /** What it was asked to end and has not: it stays, so that this is still told of and can be asked again. */
  ending?: readonly unknown[]
}

/**
 * Why a host found running is replaced, or null when the app goes on with it. `fingerprint`: the
 * mark of the host the app itself would start. `installed`: an installed app, not a development
 * build, whose host's code changes with no number raised and is to be the one just built.
 */
export function whyReplaced(found: FoundHost, own: { fingerprint: string; installed: boolean }): string | null {
  const mark = typeof found.fingerprint === 'string' ? found.fingerprint : ''
  // The same code; or one of the two cannot tell what its code is.
  if (!mark || !own.fingerprint || mark === own.fingerprint) return null
  if (!own.installed) return 'a development build runs the host it was built with'
  const number = typeof found.renewal === 'number' ? found.renewal : FIRST_KEPT_HOSTS.includes(mark) ? 1 : 0
  if (number < HOST_RENEWAL) return `its sessions cannot go on with this version (${number} < ${HOST_RENEWAL})`
  if (!found.terminals?.length && !found.ending?.length) return 'it runs nothing'
  return null
}
