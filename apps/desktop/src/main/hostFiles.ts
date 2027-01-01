// The session host runs on the app's own Electron, run as Node (ELECTRON_RUN_AS_NODE), as other
// Electron apps run their background processes. It runs from a copy of what it needs, outside the
// app's installation folder, so that an update can replace the app's files while the host runs on
// with its sessions.
//
// On Windows, an update's installer then finds none of the app's files held. The copy of the
// program has another name (`oyakata-host.exe`), so an installer that ends the app's running
// program by its name leaves the host alone. Each update runs the old uninstaller quietly and keeps
// the copy in place while the host runs on from it. A normal uninstall stops the host and removes
// the copy.
//
// On Linux, the AppImage runs from a folder the system mounts for it, which goes when the app's
// process ends: a host running from there would lose its program's files with it. The copy holds
// the program, renamed (`oyakata-host`), and what it cannot start without.
//
// On macOS, the program loads Electron's framework from inside its app bundle, and the bundle's
// signature covers every file in it, the program's name included. So the copy is of the whole
// bundle, unchanged, in a folder Spotlight leaves out (`app.noindex`), so that it is not listed
// as a second app. Where the disk can (APFS), it is a clone, which takes no room of its own until
// an update replaces the app.
//
// Each copy is made once, in a folder named after what it holds, written under another name first
// and renamed when whole: `runtime-electron-<version>-<size>` holds the Electron it runs on, and
// `<the host's mark>` (see hostFingerprint.ts) its script, the files it loads beside it and the
// terminal library. Copies no host uses any more are removed later (`pruneHostFiles`).

import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { copyFile, cp, link, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { execFileHidden } from '../shared/hiddenChild.ts'
import { hostScriptFiles } from '../shared/hostFingerprint.ts'

/** The Electron the app runs on, as the host's copy is made of it. */
export interface HostRuntime {
  /** The folder copied: the program's own, or on macOS the app bundle it is in. */
  dir: string
  /** The program, in that folder. */
  exe: string
  /** The program in the copy, in the copy's folder. */
  copyName: string
  /** Electron's version. */
  electron: string
  /** The program's size: a build of the same version with other parts is copied apart. */
  size: number
  /** The folder is an app bundle, copied whole and unchanged (see above). */
  bundle?: boolean
}

/** Where a copy of the host is: the program to run, its script and its folder. */
export interface HostFiles {
  exe: string
  script: string
  dir: string
}

/** The folder of the runtime's copy that the app bundle goes in, on macOS. */
const BUNDLE_FOLDER = 'app.noindex'

/** The Electron this app runs on, to copy for the host; null on another system, or when it cannot be read. */
export function electronRuntime(execPath: string, electron: string, platform: NodeJS.Platform = process.platform): HostRuntime | null {
  try {
    const name = basename(execPath)
    if (platform === 'win32') return { dir: dirname(execPath), exe: name, copyName: 'oyakata-host.exe', electron, size: statSync(execPath).size }
    if (platform === 'linux') return { dir: dirname(execPath), exe: name, copyName: 'oyakata-host', electron, size: statSync(execPath).size }
    if (platform !== 'darwin') return null
    // <name>.app/Contents/MacOS/<program>
    const macos = dirname(execPath)
    const contents = dirname(macos)
    const bundle = dirname(contents)
    if (basename(macos) !== 'MacOS' || basename(contents) !== 'Contents' || !bundle.endsWith('.app')) return null
    const exe = join('Contents', 'MacOS', name)
    return { dir: bundle, exe, copyName: join(BUNDLE_FOLDER, basename(bundle), exe), electron, size: statSync(execPath).size, bundle: true }
  } catch {
    return null
  }
}

/**
 * Of the program's folder, what Electron needs to run as Node: the program, its language data and
 * the start of its JavaScript engine (it cannot start without these), its media library (the
 * Linux program does not start without it either), and its licences. Not the app (its
 * resources), nor what draws windows.
 */
const RUNTIME_FILES = ['icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin', 'ffmpeg.dll', 'libffmpeg.so']
function runtimeFiles(runtime: HostRuntime): string[] {
  const licences = readdirSync(runtime.dir).filter((name) => /^LICENSE/i.test(name))
  return [runtime.exe, ...RUNTIME_FILES.filter((name) => existsSync(join(runtime.dir, name))), ...licences]
}

/** The folder of the runtime's copy. */
export function runtimeFolder(runtime: HostRuntime): string {
  return `runtime-electron-${runtime.electron}-${runtime.size}`
}

/** Runs one of the system's commands, and says what went wrong if it fails. */
function run(file: string, args: string[]): Promise<void> {
  return new Promise((done, fail) => {
    execFileHidden(file, args, {}, (error, _out, err) => (error ? fail(new Error(`${basename(file)} ${args[0]}: ${err.trim() || error.message}`)) : done()))
  })
}

/**
 * Removes a folder with all it holds. On macOS with the system's command: a copy of the app bundle
 * holds the app's archive (`app.asar`), which Electron's own file functions take for a folder.
 */
function removeTree(path: string): Promise<void> {
  if (process.platform === 'darwin') return run('/bin/rm', ['-rf', path])
  return rm(path, { recursive: true, force: true, maxRetries: 0 })
}

/** Copies a folder whole into another (`into`), as it is. */
export type CopyBundle = (from: string, into: string) => Promise<void>

/**
 * Copies an app bundle with the system's command (not Electron's file functions, see removeTree):
 * a clone where the disk can make one, else a copy. Links stay links, and every file keeps its
 * permissions and attributes.
 */
const copyBundle: CopyBundle = async (from, into) => {
  try {
    await run('/bin/cp', ['-cR', from, into])
  } catch {
    await removeTree(join(into, basename(from)))
    await run('/bin/cp', ['-pR', from, into])
  }
}

/** Beside a copy that was made again, when: it is not made again within this long. */
const REMADE = '.remade'
const REMAKE_AFTER_MS = 24 * 60 * 60 * 1000

/** Whether a copy that lost its program may be made again now, noting that it is. */
async function remakeNow(dir: string): Promise<boolean> {
  try {
    const last = await stat(`${dir}${REMADE}`).then((s) => s.mtimeMs, () => 0)
    if (Date.now() - last < REMAKE_AFTER_MS) return false
    await writeFile(`${dir}${REMADE}`, '')
    return true
  } catch {
    return false
  }
}

/**
 * A folder made whole: filled under another name, then renamed. Made once; but one whose `program`
 * is gone (a security program took it, say) is made again, at most once a day.
 */
async function made(dir: string, fill: (to: string) => Promise<void>, program?: string): Promise<string> {
  const whole = () => existsSync(dir) && (!program || existsSync(join(dir, program)))
  if (whole() || (existsSync(dir) && !(await remakeNow(dir)))) return dir
  const part = `${dir}.part-${randomBytes(4).toString('hex')}`
  try {
    await mkdir(part, { recursive: true })
    await fill(part)
    // What is left of the one before goes aside, to be removed with the copies no host uses.
    if (existsSync(dir) && !whole()) await rename(dir, `${dir}.old-${randomBytes(4).toString('hex')}`)
    await rename(part, dir)
  } catch (err) {
    await removeTree(part).catch(() => {})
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
 * Waits until a program just copied is on the disk. Windows starts none before that, and the call
 * that starts it waits meanwhile: started at once, this large one held the whole app still for up to
 * a second or more, its first window drawn and empty. Waited for here, nothing else is held.
 */
async function writtenOut(program: string): Promise<void> {
  try {
    const file = await open(program, 'r+')
    try {
      await file.sync()
    } finally {
      await file.close()
    }
  } catch {
    // It only starts as it would have.
  }
}

/**
 * Copies the host into `home`, once for each runtime and each host's code. A development build
 * links the runtime's files rather than copying them (they are not replaced by an installer); an
 * app bundle is cloned where it can be anyway.
 */
export async function copyHostFiles(o: { home: string; runtime: HostRuntime; script: string; ptyDir: string; fingerprint: string; linkRuntime: boolean; copyBundle?: CopyBundle }): Promise<HostFiles> {
  await mkdir(o.home, { recursive: true })
  const runtimeDir = await made(join(o.home, runtimeFolder(o.runtime)), async (to) => {
    if (o.runtime.bundle) {
      await mkdir(join(to, BUNDLE_FOLDER))
      await (o.copyBundle ?? copyBundle)(o.runtime.dir, join(to, BUNDLE_FOLDER))
      return
    }
    for (const name of runtimeFiles(o.runtime)) {
      const from = join(o.runtime.dir, name)
      const target = join(to, name === o.runtime.exe ? o.runtime.copyName : name)
      if (o.linkRuntime) await link(from, target).catch(() => copyFile(from, target))
      else await copyFile(from, target)
    }
    if (!o.linkRuntime) await writtenOut(join(to, o.runtime.copyName))
  }, o.runtime.copyName)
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

/** The copy in `home` a program runs from (its first folder there), or '' when it is not in `home`. */
export function copyOf(home: string, exe: string): string {
  if (!home || !exe) return ''
  const path = relative(home, exe)
  if (!path || path.startsWith('..') || isAbsolute(path)) return ''
  return path.split(sep)[0] ?? ''
}

/**
 * Removes the copies in `home` that `keep` does not name, and any left half made. The copies a
 * running host uses must be in `keep`: on Windows the system holds its program, but elsewhere its
 * files can all be removed while it runs, and it would be left without what it loads later.
 */
export async function pruneHostFiles(home: string, keep: string[]): Promise<void> {
  let names: string[]
  try {
    names = await readdir(home)
  } catch {
    return
  }
  for (const name of names) {
    if (keep.includes(name) || (name.endsWith(REMADE) && keep.includes(name.slice(0, -REMADE.length)))) continue
    // On Windows, a runtime a host still runs on is held by the system, and stays.
    await removeTree(join(home, name)).catch(() => {})
  }
}

/**
 * Where a host listens: on Windows a named pipe; elsewhere a socket in the app's data folder,
 * beside the note that says where the host is. Not in the system's folder for temporary files:
 * macOS removes from there what has not been used for three days, a socket a host still listens
 * on too. Only where that path is too long for a socket (104 bytes on macOS and 108 on Linux,
 * with the zero that ends it) is it there after all.
 */
export function hostPipePath(name: string, dataDir: string, platform: NodeJS.Platform = process.platform, temp: string = tmpdir()): string {
  if (platform === 'win32') return `\\\\.\\pipe\\${name}`
  const inData = join(dataDir, `${name}.sock`)
  return Buffer.byteLength(inData) < (platform === 'darwin' ? 104 : 108) ? inData : join(temp, `${name}.sock`)
}

const PIPES = '\\\\.\\pipe\\'

/**
 * Whether some session host may still listen, for when the note that says where cannot be read. By what
 * is open now, not by any time: a clock set right meanwhile would make a host that runs look long gone.
 * On Windows another data folder's host counts too, as the names do not tell them apart. True when it cannot be told.
 */
export async function hostMayListen(dataDir: string, platform: NodeJS.Platform = process.platform, temp: string = tmpdir(), pipes: () => Promise<string[]> = () => readdir(PIPES)): Promise<boolean> {
  try {
    if (platform === 'win32') return (await pipes()).some((name) => name.startsWith('oyakata-host-'))
    for (const folder of new Set([dataDir, temp])) {
      for (const name of await readdir(folder)) {
        if (/^oyakata-host-[0-9a-f]{16}\.sock$/.test(name) && (await listensAt(join(folder, name)))) return true
      }
    }
    return false
  } catch {
    return true
  }
}

/** Whether anything listens on a socket: the file stays behind a program that was ended. */
function listensAt(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(path)
    socket.once('connect', () => {
      socket.destroy()
      done(true)
    })
    socket.once('error', (err: NodeJS.ErrnoException) => done(err.code !== 'ECONNREFUSED' && err.code !== 'ENOENT'))
  })
}

/**
 * Removes the sockets that hosts no longer running left in the app's data folder (one the system
 * ended as it shut down, say), all but the one in use.
 */
export async function pruneHostSockets(dataDir: string, inUse: string): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dataDir)
  } catch {
    return
  }
  for (const name of names) {
    if (!/^oyakata-host-[0-9a-f]{16}\.sock$/.test(name) || join(dataDir, name) === inUse) continue
    await rm(join(dataDir, name), { force: true }).catch(() => {})
  }
}
