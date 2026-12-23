import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { lstat, readlink, realpath } from 'node:fs/promises'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { isDrivePath, isNetworkPath } from '@oyakata/core'

/** `found`, on the share of `drive`, named by the drive; null when it is not on it. */
function byDrive(drive: string, share: string | null, found: string): string | null {
  if (!share || !isNetworkPath(share)) return null
  const inside = relative(share, found)
  return inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside) ? null : join(drive, inside)
}

/**
 * A place found from `given` (by git, or by following links), named by the drive it was reached
 * from. Windows names what is on a network drive by its share (`Y:\app` is `\\server\share\app`),
 * and the app looks at no path of another computer (see isNetworkPath): a project on such a drive
 * would be left out of everything that asks where a folder really is. The user connected the drive,
 * so its own share is as good as a local folder. A link from it, or from a local folder, to any
 * other share keeps that share's name, and stays refused.
 */
export async function onItsDrive(given: string, found: string, real: (path: string) => Promise<string> = realpath): Promise<string> {
  if (!isNetworkPath(found) || !isDrivePath(given)) return found
  const drive = parse(given).root
  return byDrive(drive, await real(drive).catch(() => null), found) ?? found
}

/** A link on the way leads to another computer. It was not followed. */
export class LeadsElsewhere extends Error {
  constructor() {
    super('A link leads to another computer.')
  }
}

/** As many links as are followed on one way, as systems have it: more are taken to go round. */
const LINKS_MAX = 40

/** What the walk below asks of the disk: where a link leads (null: it is no link), or a place's real path. */
type Ask = { link: string } | { real: string }

/**
 * Goes along `path` a part at a time and reads where each link leads before anything is looked at
 * through it. Throws LeadsElsewhere for one that leads to another computer: only looking there
 * connects to it. A share is no other computer when it is that of the drive the path is on (see
 * onItsDrive), or of `top`, the real path of a folder that was chosen as it is and `path` is in.
 */
function* walk(path: string, top: { given: string; real: string } | null): Generator<Ask, void, string | null> {
  const inside = (folder: string, at: string) => {
    const rel = relative(folder, at)
    return rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) ? null : rel
  }
  const drive = isDrivePath(path) ? parse(path).root : null
  let share: string | null | undefined
  let at = ''
  let left: string[] = []
  const goOn = (to: string, rest: readonly string[]) => {
    const under = top && (inside(top.real, to) ?? inside(top.given, to))
    at = top && under !== null ? top.real : parse(to).root
    left = [...(under ?? relative(parse(to).root, to)).split(sep), ...rest].filter(Boolean)
  }
  goOn(resolve(path), [])
  for (let links = 0; left.length; ) {
    const next = join(at, left.shift()!)
    const to = yield { link: next }
    // A disk of this computer connected in a folder is gone through as a folder.
    if (to === null || /^\\\\\?\\Volume\{[0-9a-f-]{36}\}\\?$/i.test(to)) {
      at = next
      continue
    }
    if (++links > LINKS_MAX) throw Object.assign(new Error('Too many links'), { code: 'ELOOP' })
    let full = resolve(at, to.replace(/^\\\\\?\\(?=[a-z]:\\)/i, ''))
    if (isNetworkPath(full) && !(top && inside(top.real, full) !== null)) {
      if (drive && share === undefined) share = yield { real: drive }
      const own = drive && byDrive(drive, share ?? null, full)
      if (!own) throw new LeadsElsewhere()
      full = own
    }
    goOn(full, left)
  }
}

/** The disk as the walk asks of it; another in the tests. */
export interface Disk {
  link: (path: string) => Promise<string | null>
  real: (path: string) => Promise<string>
}
const disk: Disk = {
  link: async (path) => ((await lstat(path)).isSymbolicLink() ? readlink(path) : null),
  real: realpath,
}

/** The disk for a look at many files of one folder at a time: each place on their ways is asked about once. */
export function diskOnce(): Disk {
  const links = new Map<string, Promise<string | null>>()
  return {
    link: (path) => {
      const known = links.get(path) ?? disk.link(path)
      links.set(path, known)
      return known
    },
    real: disk.real,
  }
}

/** Throws LeadsElsewhere where a link on the way of `path` leads to another computer (see walk). Elsewhere than on Windows none is looked for. */
export async function checkLinks(path: string, top: { given: string; real: string } | null = null, from: Disk = disk): Promise<void> {
  if (!linksReach) return
  const way = walk(path, top)
  for (let step = way.next(); !step.done; ) {
    const ask = step.value
    step = way.next('link' in ask ? await from.link(ask.link) : await from.real(ask.real).catch(() => null))
  }
}

/** Only Windows reaches another computer by a path: elsewhere one is mounted in a folder of this computer. */
const linksReach = process.platform === 'win32'

/**
 * The real path of a file or folder, as `realpath` gives it, with a network drive's own named by
 * the drive. Throws where a link on the way leads to another computer, with nothing asked of it.
 */
export async function realPlace(path: string): Promise<string> {
  if (!isNetworkPath(path)) await checkLinks(path)
  return onItsDrive(path, await realpath(path))
}

/** The same, for a start that cannot wait. */
export function realPlaceSync(path: string): string {
  const real = (at: string) => realpathSync.native(at)
  const orNull = (at: string) => {
    try {
      return real(at)
    } catch {
      return null
    }
  }
  if (linksReach && !isNetworkPath(path)) {
    const way = walk(path, null)
    for (let step = way.next(); !step.done; ) {
      const ask = step.value
      step = way.next('link' in ask ? (lstatSync(ask.link).isSymbolicLink() ? readlinkSync(ask.link) : null) : orNull(ask.real))
    }
  }
  const found = real(path)
  if (!isNetworkPath(found) || !isDrivePath(path)) return found
  const drive = parse(path).root
  return byDrive(drive, orNull(drive), found) ?? found
}

/** The real path of a folder the person chose, or git keeps for it: it may be a link to another computer's. */
export async function realChosenPlace(folder: string): Promise<string> {
  return onItsDrive(folder, await realpath(folder))
}

/**
 * The real paths of a folder the person chose, wherever that is, and of `path` in it, to compare.
 * Throws where a link inside the folder leads to another computer, with nothing asked of it.
 */
export async function realInside(folder: string, path: string): Promise<[root: string, real: string]> {
  const root = await realpath(folder)
  await checkLinks(path, { given: resolve(folder), real: root })
  return [root, await realpath(path)]
}
