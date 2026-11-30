// The session host runs on the app's own Electron, run as Node (ELECTRON_RUN_AS_NODE), as other
// Electron apps run their background processes. It runs from a copy of what it needs, outside the
// app's installation folder: an update's installer then finds none of the app's files held, and
// can replace them while the host runs on with its sessions. The copy of the program has another
// name (`oyakata-host.exe`), so an installer that ends the app's running program by its name
// leaves the host alone. Uninstalling the app leaves the copy in place (at most one runtime and
// the host's code, as old ones are removed), as the updater leaves its cache: the uninstaller is
// also run, quietly, by each update, while the host runs on from this copy.
//
// Each copy is made once, in a folder named after what it holds, written under another name first
// and renamed when whole: `runtime-electron-<version>-<size>` holds the Electron files it runs on
// (not the app's own), and `<the host's mark>` (see hostFingerprint.ts) its script, the files it loads
// beside it and the terminal library. Copies no host uses any more are removed later
// (`pruneHostFiles`).
//
// Only on Windows: elsewhere a running program's files can be replaced, so the host runs on the
// app's own files.

import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { copyFile, cp, link, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { hostScriptFiles } from '../shared/hostFingerprint'

/** The Electron the app runs on, as the host's copy is made of it. */
export interface HostRuntime {
  /** The folder copied: the program's own. */
  dir: string
  /** The program in that folder. */
  exe: string
  /** The program's name in the copy. */
  copyName: string
  /** Electron's version. */
  electron: string
  /** The program's size: a build of the same version with other parts is copied apart. */
  size: number
}

/** Where a copy of the host is: the program to run, its script and its folder. */
export interface HostFiles {
  exe: string
  script: string
  dir: string
}

/** The Electron this app runs on, to copy for the host; null where none is copied (see above) or it cannot be read. */
export function electronRuntime(execPath: string, electron: string, platform: NodeJS.Platform = process.platform): HostRuntime | null {
  if (platform !== 'win32') return null
  try {
    return { dir: dirname(execPath), exe: basename(execPath), copyName: 'oyakata-host.exe', electron, size: statSync(execPath).size }
  } catch {
    return null
  }
}

/**
 * Of the program's folder, what Electron needs to run as Node: the program, its language data and
 * the start of its JavaScript engine (it cannot start without these), two small parts it may load,
 * and its licences. Not the app (its resources), nor what draws windows.
 */
const RUNTIME_FILES = ['icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin', 'ffmpeg.dll']
function runtimeFiles(runtime: HostRuntime): string[] {
  const licences = readdirSync(runtime.dir).filter((name) => /^LICENSE/i.test(name))
  return [runtime.exe, ...RUNTIME_FILES.filter((name) => existsSync(join(runtime.dir, name))), ...licences]
}

/** The folder of the runtime's copy. */
export function runtimeFolder(runtime: HostRuntime): string {
  return `runtime-electron-${runtime.electron}-${runtime.size}`
}

/** A folder made whole, once: filled under another name, then renamed. */
async function made(dir: string, fill: (to: string) => Promise<void>): Promise<string> {
  if (existsSync(dir)) return dir
  const part = `${dir}.part-${randomBytes(4).toString('hex')}`
  try {
    await mkdir(part, { recursive: true })
    await fill(part)
    await rename(part, dir)
  } catch (err) {
    await rm(part, { recursive: true, force: true }).catch(() => {})
    // Made meanwhile by another start of the app: that one is used.
    if (!existsSync(dir)) throw err
  }
  return dir
}

/**
 * What of the terminal library the host needs on this system: its code and its parts built for
 * this system (not its sources, tests, debugging symbols, or other systems' parts).
 */
function ptyFilter(from: string): (src: string) => boolean {
  const own = `${process.platform}-${process.arch}`
  return (src) => {
    const parts = relative(from, src).split(sep)
    if (parts[0] === '') return true
    if (src.endsWith('.pdb') || src.endsWith('.map')) return false
    switch (parts[0]) {
      case 'package.json':
        return parts.length === 1
      case 'lib':
        return !src.endsWith('.test.js')
      case 'prebuilds':
        return parts.length === 1 || parts[1] === own
      // Built on this computer, where there was no part ready-made for it.
      case 'build':
        return true
      default:
        return false
    }
  }
}

/**
 * Copies the host into `home`, once for each runtime and each host's code. A development build
 * links the runtime's files rather than copying them (they are not replaced by an installer).
 */
export async function copyHostFiles(o: { home: string; runtime: HostRuntime; script: string; ptyDir: string; fingerprint: string; linkRuntime: boolean }): Promise<HostFiles> {
  await mkdir(o.home, { recursive: true })
  const runtimeDir = await made(join(o.home, runtimeFolder(o.runtime)), async (to) => {
    for (const name of runtimeFiles(o.runtime)) {
      const from = join(o.runtime.dir, name)
      const target = join(to, name === o.runtime.exe ? o.runtime.copyName : name)
      if (o.linkRuntime) await link(from, target).catch(() => copyFile(from, target))
      else await copyFile(from, target)
    }
  })
  const codeDir = await made(join(o.home, o.fingerprint), async (to) => {
    const base = dirname(o.script)
    for (const file of hostScriptFiles(o.script)) {
      const path = relative(base, file.path)
      if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error(`The host loads a file outside its folder: ${file.path}`)
      await mkdir(dirname(join(to, path)), { recursive: true })
      await writeFile(join(to, path), file.text)
    }
    // Where the host's script finds it (require('node-pty')).
    await cp(o.ptyDir, join(to, 'node_modules', 'node-pty'), { recursive: true, filter: ptyFilter(o.ptyDir) })
  })
  return { exe: join(runtimeDir, o.runtime.copyName), script: join(codeDir, basename(o.script)), dir: codeDir }
}

/**
 * Removes the copies in `home` that `keep` does not name, and any left half made. The copy a
 * running host uses must be in `keep`: its files can be removed while it runs (only its program
 * and the parts it loaded are held), and it would be left without what it loads later.
 */
export async function pruneHostFiles(home: string, keep: string[]): Promise<void> {
  let names: string[]
  try {
    names = await readdir(home)
  } catch {
    return
  }
  for (const name of names) {
    if (keep.includes(name)) continue
    // A runtime a host still runs on is held by the system, and stays.
    await rm(join(home, name), { recursive: true, force: true, maxRetries: 0 }).catch(() => {})
  }
}
