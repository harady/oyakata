// The session host runs from a copy of what it needs, outside the app's installation folder, on a
// Node runtime the app ships for it (`oyakata-host.exe`, made by scripts/host-runtime.cjs). An
// update's installer then finds none of the app's files held, and can replace them while the host
// runs on with its sessions. Uninstalling the app leaves the copy in place (at most one runtime and
// the host's code, as old ones are removed), as the updater leaves its cache: the uninstaller is
// also run, quietly, by each update, while the host runs on from this copy.
//
// Each copy is made once, in a folder named after what it holds, written under another name first
// and renamed when whole: `runtime-<Node's version>-<hash>` holds the runtime, and `<the host's
// mark>` (see hostFingerprint.ts) its script, the files it loads beside it and the terminal library.
// Copies no host uses any more are removed later (`pruneHostFiles`).

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, cp, link, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { hostScriptFiles } from '../shared/hostFingerprint'

/** The runtime the app ships, as its runtime.json says. */
export interface HostRuntime {
  dir: string
  node: string
  file: string
  sha256: string
  /** Node's licence, shipped beside it and copied with it. */
  license?: string
}

/** Where a copy of the host is: the program to run, its script and its folder. */
export interface HostFiles {
  exe: string
  script: string
  dir: string
}

/** The runtime the app ships for this system, or null: a development build without it, or a system it has none for. */
export function shippedRuntime(dir: string): HostRuntime | null {
  try {
    const m = JSON.parse(readFileSync(join(dir, 'runtime.json'), 'utf8')) as Record<string, unknown>
    if (m.platform !== process.platform || m.arch !== process.arch) return null
    if (typeof m.node !== 'string' || typeof m.file !== 'string' || typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) return null
    if (basename(m.file) !== m.file || !existsSync(join(dir, m.file))) return null
    const license = typeof m.license === 'string' && basename(m.license) === m.license && existsSync(join(dir, m.license)) ? m.license : undefined
    return { dir, node: m.node, file: m.file, sha256: m.sha256, ...(license ? { license } : {}) }
  } catch {
    return null
  }
}

/** The folder of the runtime's copy. */
export function runtimeFolder(runtime: HostRuntime): string {
  return `runtime-${runtime.node}-${runtime.sha256.slice(0, 12)}`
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
 * links the runtime rather than copying it (it is not replaced by an installer).
 */
export async function copyHostFiles(o: { home: string; runtime: HostRuntime; script: string; ptyDir: string; fingerprint: string; linkRuntime: boolean }): Promise<HostFiles> {
  await mkdir(o.home, { recursive: true })
  const runtimeDir = await made(join(o.home, runtimeFolder(o.runtime)), async (to) => {
    if (o.runtime.license) await copyFile(join(o.runtime.dir, o.runtime.license), join(to, o.runtime.license))
    const from = join(o.runtime.dir, o.runtime.file)
    const target = join(to, o.runtime.file)
    if (o.linkRuntime) {
      try {
        await link(from, target)
        return
      } catch {
        // Another drive, say: copied.
      }
    }
    await copyFile(from, target)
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
  return { exe: join(runtimeDir, o.runtime.file), script: join(codeDir, basename(o.script)), dir: codeDir }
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
