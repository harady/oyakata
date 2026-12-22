// The computers the user's own ssh knows by name: the `Host` lines of `~/.ssh/config` and of the
// files it includes, to pick one from. Only the names are taken: how each is reached (its address,
// user, key, jump host) is ssh's to read, as it does when the name is given to it.

import { globSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { usableMachineName } from '@oyakata/core'

/** Files that include one another go no deeper than ssh itself follows them. */
const DEPTH_MAX = 16

/** The words of a line as ssh reads them: a keyword, then its values; `=` may stand after the keyword, and quotes hold spaces. */
function wordsOf(line: string): string[] {
  const m = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/.exec(line)
  if (!m) return []
  const words = [m[1]!.toLowerCase()]
  for (const [, quoted, plain] of m[2]!.matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    // The rest of the line is a comment.
    if (plain?.startsWith('#')) break
    words.push(quoted ?? plain!)
  }
  return words
}

/** The names in a file's text, in its order. `include` gives the texts of the files a pattern names. */
export function sshHostNames(text: string, include: (pattern: string) => string[] = () => [], depth = 0): string[] {
  const names = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const [keyword, ...values] = wordsOf(line)
    if (keyword === 'host') {
      // A pattern (`*.example.com`, `!name`) is for many names, and is none itself.
      for (const name of values) if (!/[*?!]/.test(name) && usableMachineName(name)) names.add(name)
    } else if (keyword === 'include' && depth < DEPTH_MAX) {
      for (const pattern of values) for (const more of include(pattern)) for (const name of sshHostNames(more, include, depth + 1)) names.add(name)
    }
  }
  return [...names]
}

/** The names in the user's own settings for ssh; none when there are none. */
export function sshHosts(home = homedir()): string[] {
  const folder = join(home, '.ssh')
  const read = (file: string): string[] => {
    try {
      return [readFileSync(file, 'utf8')]
    } catch {
      return []
    }
  }
  const include = (pattern: string): string[] => {
    const path = pattern.replace(/^~(?=[\\/])/, () => home)
    const full = isAbsolute(path) ? path : join(folder, path)
    if (!/[*?[]/.test(full)) return read(full)
    try {
      return globSync(full.replaceAll('\\', '/')).sort().flatMap(read)
    } catch {
      return []
    }
  }
  return read(join(folder, 'config')).flatMap((text) => sshHostNames(text, include))
}
