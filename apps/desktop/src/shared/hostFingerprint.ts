// What the session host's code is, as a short mark: the app compares the mark of the host it finds
// running with the mark of the host it would start, so a host left running by an earlier version
// is used on only when its code is the same (see sessionHost.ts). The app also names its copy of the
// host's files by it (see hostFiles.ts).

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Files a built script loads next to it (`require("./chunks/…")`), by their paths. */
const LOCAL_REQUIRE = /require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g

/** The host's script and the files it loads next to it, with their text: the script first. */
export function hostScriptFiles(script: string): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = []
  const seen = new Set<string>()
  const add = (file: string): void => {
    const path = resolve(file)
    if (seen.has(path)) return
    seen.add(path)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      // Not a file (the words of a comment that look like a require, say).
      return
    }
    files.push({ path, text })
    for (const m of text.matchAll(LOCAL_REQUIRE)) {
      const target = join(dirname(path), m[1]!)
      add(target.endsWith('.js') ? target : `${target}.js`)
    }
  }
  add(script)
  return files
}

/** The runtime a host runs on, as its mark names it: Node of a version, or Electron's run as Node. */
export function runtimeLabel(versions: { node: string; electron?: string }): string {
  return versions.electron ? `electron ${versions.electron}` : `node ${versions.node}`
}

/**
 * The mark of the host's code: its script and the files it loads next to it, the terminal
 * library's version and the runtime's (see runtimeLabel). Empty when the script cannot be read.
 */
export function hostFingerprint(script: string, ptyVersion: string, runtime: string): string {
  const files = hostScriptFiles(script)
  if (!files.length) return ''
  const hash = createHash('sha256')
  files.forEach((f, i) => hash.update(`${i + 1}\n${f.text}\n`))
  hash.update(`pty ${ptyVersion}\n${runtime}\n`)
  return hash.digest('hex').slice(0, 16)
}

/**
 * The terminal library as the host's mark names it: its version, from its package file next to the
 * script that loads it, and marks of its scripts and of its compiled parts (as the host's copy
 * holds them: see hostFiles.ts). Its version alone would stay the same under a patch applied at
 * install (patches/, scripts/pty-windows-part.mjs), and a host left running would go on without it.
 */
export function ptyVersion(): string {
  try {
    const pkg = require.resolve('node-pty/package.json')
    const version = (JSON.parse(readFileSync(pkg, 'utf8')) as { version?: string }).version ?? ''
    return `${version} ${ptyScriptsMark(join(dirname(pkg), 'lib'))} ${ptyPartsMark(dirname(pkg))}`
  } catch {
    return ''
  }
}

/** A mark of the compiled parts this system would load: built on this computer, or ready-made for it. */
export function ptyPartsMark(dir: string): string {
  const hash = createHash('sha256')
  for (const folder of ['build/Release', `prebuilds/${process.platform}-${process.arch}`]) {
    let names: string[]
    try {
      names = readdirSync(join(dir, folder)).filter((name) => name.endsWith('.node')).sort()
    } catch {
      continue // Only one of the two is there, as a rule.
    }
    for (const name of names) hash.update(`${folder}/${name}\n`).update(readFileSync(join(dir, folder, name)))
  }
  return hash.digest('hex').slice(0, 16)
}

/** A mark of the scripts in a folder and the folders in it, by their paths there and their text. */
export function ptyScriptsMark(lib: string): string {
  const hash = createHash('sha256')
  const walk = (dir: string, at: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (e.isDirectory()) walk(join(dir, e.name), `${at}${e.name}/`)
      else if (e.name.endsWith('.js') && !e.name.endsWith('.test.js')) hash.update(`${at}${e.name}\n${readFileSync(join(dir, e.name), 'utf8')}\n`)
    }
  }
  walk(lib, '')
  return hash.digest('hex').slice(0, 16)
}
