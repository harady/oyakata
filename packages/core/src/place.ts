// Where a folder is. A folder on this computer is a plain path, as it has always been saved. One
// on another machine, which a later version will start sessions on, has that machine at its head:
//
//   wsl://<distribution>/<path>    a Linux of WSL on this computer
//   ssh://<host>/<path>            a computer reached with the user's own ssh (a Host of ~/.ssh/config)
//
// The machine is in the place's text, not in a field of its own, so that code which does not know
// of machines fails safe: a place with a head is no folder here, its comparisons with this
// computer's folders never match, and an earlier version finds no such folder and starts nothing
// there (rather than starting it in a folder of the same name on this computer).
//
// The machine's name is written with encodeURIComponent. The path is as the machine writes it,
// with `/` between folders: `ssh://box/home/me/app`, and on a Windows machine `ssh://pc/C:/Users/me/app`.

/** The kinds of machines a place may name. */
export const MACHINE_KINDS = ['wsl', 'ssh'] as const
export type MachineKind = (typeof MACHINE_KINDS)[number]

export interface Machine {
  kind: MachineKind
  /** A WSL distribution's name, or the host as the user's ssh knows it. */
  name: string
}

export interface Place {
  /** Null: this computer. */
  machine: Machine | null
  path: string
}

/** A head of the form `scheme://`: a drive letter (`C:\`) is a single letter, and is not one. */
const HEAD = /^([a-z][a-z0-9+.-]+):\/\//i

/**
 * A machine's name that is safe to hand to `wsl.exe` or `ssh`: not empty, not read as an option
 * (`-…`), and with nothing that ends a line or a command's argument.
 */
export function usableMachineName(name: string): boolean {
  return name.length > 0 && name.length <= 253 && !name.startsWith('-') && !/[\0-\x1f\x7f\s/\\'"`$;&|<>]/.test(name)
}

/** Whether a place is on this computer: a plain path, with no machine at its head. */
export function isHere(place: string): boolean {
  return !HEAD.test(place.trim())
}

/** Whether a place is on a machine reached over ssh, whose connection can be held up while it counts as open. */
export const isOverSsh = (place: string): boolean => parsePlace(place)?.machine?.kind === 'ssh'

/**
 * What a place's text says: this computer and the path as it is, or another machine and the path
 * there. Null for a head this version does not know, or a machine's name or path it would not use.
 */
export function parsePlace(text: string): Place | null {
  const head = HEAD.exec(text)
  if (!head) return { machine: null, path: text }
  const kind = head[1]!.toLowerCase()
  if (!(MACHINE_KINDS as readonly string[]).includes(kind)) return null
  const rest = text.slice(head[0].length)
  const slash = rest.indexOf('/')
  const written = slash < 0 ? rest : rest.slice(0, slash)
  let name: string
  try {
    name = decodeURIComponent(written)
  } catch {
    return null
  }
  if (!usableMachineName(name)) return null
  const tail = slash < 0 ? '/' : rest.slice(slash)
  if (/[\0\r\n]/.test(tail)) return null
  // No `.` or `..` step: another machine's path cannot be made plain here, so one that climbs out
  // of a trusted folder (`…/me/../root`) would read as inside it.
  if (tail.split(/[\\/]/).some((step) => step === '.' || step === '..')) return null
  // A Windows machine's path keeps its drive letter first: `/C:/Users` is `C:/Users`.
  const path = /^\/[a-z]:(?:\/|$)/i.test(tail) ? tail.slice(1) : tail
  return { machine: { kind: kind as MachineKind, name }, path }
}

/** The text of a place: a plain path for this computer, else the machine's head and its path. */
export function placeText(machine: Machine | null, path: string): string {
  if (!machine) return path
  const forward = path.replace(/\\/g, '/')
  return `${machine.kind}://${encodeURIComponent(machine.name)}${forward.startsWith('/') ? '' : '/'}${forward}`
}

/**
 * The folder in WSL that a path as Windows writes it names (`\\wsl.localhost\Ubuntu\home\me`, or
 * `\\wsl$\…`): the distribution, as written there, and the path in it. Null for any other path. Only
 * the text is read: looking at such a path would start the distribution.
 */
export function wslFolderOf(path: string): Place & { machine: Machine } | null {
  const match = /^[\\/]{2}(?:\?[\\/]UNC[\\/])?wsl(?:\.localhost|\$)[\\/]([^\\/]+)(.*)$/i.exec(path.trim())
  if (!match || !usableMachineName(match[1]!)) return null
  const place = parsePlace(placeText({ kind: 'wsl', name: match[1]! }, match[2]!.replace(/[\\/]+$/, '') || '/'))
  return place?.machine ? { machine: place.machine, path: place.path } : null
}

/** The path Windows gives a folder of WSL named by its place (the way back of wslFolderOf); null for any other place. */
export function wslPathOnWindows(place: string): string | null {
  const parsed = parsePlace(place)
  return parsed?.machine?.kind === 'wsl' ? `\\\\wsl.localhost\\${parsed.machine.name}${parsed.path.replaceAll('/', '\\')}` : null
}

/**
 * The system a place's machine runs, as Node names it: `here` for this computer. Another machine's
 * is told by its paths: a drive letter, or a network folder's two slashes, is Windows.
 */
export function placePlatform(place: string, here: string): string {
  if (isHere(place)) return here
  return /^(?:[a-z]:|\/\/)/i.test(parsePlace(place)?.path ?? '') ? 'win32' : 'linux'
}

/** The same text for places on the same machine: `local`, `wsl:<name>` or `ssh:<name>`; null for a place not understood. */
export function machineKey(place: string): string | null {
  const parsed = parsePlace(place)
  if (!parsed) return null
  return parsed.machine ? `${parsed.machine.kind}:${parsed.machine.name}` : 'local'
}

/** Whether a place, or its key in a list of folders (see projectKey), is on the machine of this machineKey. */
export function isOnMachine(place: string, machine: string): boolean {
  // The key of a folder on a machine with Windows is in small letters, and a name may be typed in any.
  return machineKey(place)?.toLowerCase() === machine.toLowerCase()
}

/**
 * A path made to compare: one kind of slash, no slash at the end, in one case. In one case always,
 * so that when in doubt (a case-sensitive disk) two folders read as one: what this decides is
 * whether a worktree is kept for a session in it, and keeping is the safe side.
 */
function comparablePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * Whether `folder` is `parent` or a folder in it. Places on different machines never are, nor are
 * places not understood. On one machine the paths are compared as they always were here: case
 * aside (leaning to yes, so that a worktree is not taken for another's and deleted).
 */
export function isPlaceIn(folder: string, parent: string): boolean {
  const f = parsePlace(folder)
  const p = parsePlace(parent)
  if (!f || !p || machineKey(folder) !== machineKey(parent)) return false
  const a = comparablePath(f.path)
  const b = comparablePath(p.path)
  return a === b || a.startsWith(`${b}/`)
}
