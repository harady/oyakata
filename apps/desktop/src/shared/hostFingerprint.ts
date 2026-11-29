// What the session host's code is, as a short mark: the app compares the mark of the host it finds
// running with the mark of the host it would start, so a host left running by an earlier version
// is used on only when its code is the same (see sessionHost.ts).

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Files a built script loads next to it (`require("./chunks/…")`), by their paths. */
const LOCAL_REQUIRE = /require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g

/**
 * The mark of the host's code: its script and the files it loads next to it, the terminal
 * library's version and the runtime's. Empty when the script cannot be read.
 */
export function hostFingerprint(script: string, ptyVersion: string): string {
  const hash = createHash('sha256')
  const seen = new Set<string>()
  const add = (file: string): boolean => {
    const path = resolve(file)
    if (seen.has(path)) return true
    seen.add(path)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      return false
    }
    hash.update(`${seen.size}\n${text}\n`)
    for (const m of text.matchAll(LOCAL_REQUIRE)) {
      const target = join(dirname(path), m[1]!)
      add(target.endsWith('.js') ? target : `${target}.js`)
    }
    return true
  }
  if (!add(script)) return ''
  hash.update(`pty ${ptyVersion}\nnode ${process.versions.node}\nelectron ${process.versions.electron ?? ''}\n`)
  return hash.digest('hex').slice(0, 16)
}

/** The terminal library's version, from its package file next to the script that loads it. */
export function ptyVersion(): string {
  try {
    return (JSON.parse(readFileSync(require.resolve('node-pty/package.json'), 'utf8')) as { version?: string }).version ?? ''
  } catch {
    return ''
  }
}
