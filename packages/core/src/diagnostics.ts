// The diagnostic bundle: what is gathered to look into a fault, with the names a person gave and
// the places on their computer hidden. The person sees what goes in before it is saved.
//
// - `makeRedactor` hides what only the person's own computer knows: folder paths, the user
//   name, the names of sessions, workbenches and folders, mail addresses, repositories on
//   GitHub, and (through logLine) anything shaped like a key or a token. A name is replaced by
//   the same stand-in everywhere ("session-1"), so a trace can still be followed.
// - A log also holds what is no longer in the state (a session since closed or renamed, a
//   folder only an error names), so every path loses the names the person gave its parts.
// - `makeZip` puts the files in one archive (stored, not compressed: a few text files).

import { logLine } from './logLine.ts'

export interface RedactNames {
  /** Titles of sessions, in the order they are shown (the stand-ins are numbered by it). */
  sessions: string[]
  workbenches: string[]
  /** The folders sessions run in (their last parts are hidden as names, the whole as paths). */
  folders: string[]
  /** The user's name on the computer. */
  user: string
  /** Other places to hide as paths: the home folder, the app's data folder. */
  places: string[]
}

/** Names shorter than this are left alone: they would mask ordinary words. */
const NAME_MIN = 3

/**
 * Words that are not hidden even when a person gave one as a name: the app's own name and the
 * agents' companies are what a report needs to read, and common words would mask the log.
 */
const KEEP = new Set(['oyakata', 'claude', 'codex', 'grok', 'gemini', 'anthropic', 'openai', 'google', 'xai', 'main', 'chat', 'terminal', 'shell', 'session', 'sessions', 'workbench', 'default', 'new', 'untitled', 'home', 'test', 'app', 'error', 'warn', 'info', 'electron', 'node'])

/** A name found whole: one made of letters and digits is not found inside a longer word. */
function nameRe(name: string, flags: string): RegExp {
  const lead = /^[\p{L}\p{N}_]/u.test(name) ? '(?<![\\p{L}\\p{N}_])' : ''
  const tail = /[\p{L}\p{N}_]$/u.test(name) ? '(?![\\p{L}\\p{N}_])' : ''
  return new RegExp(lead + escape(name) + tail, flags + 'u')
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A path in either slash style, the way it may be written in a log. */
function pathPattern(path: string): string {
  return escape(path.replace(/[\\/]+$/, '')).replace(/\\\\|\//g, '[\\\\/]+')
}

/** Folders and files whose names say nothing of the person: the system's, the app's and the agents'. */
const PLAIN = new Set(['users', 'home', 'mnt', 'c', 'appdata', 'roaming', 'local', 'temp', 'tmp', 'programs', 'program files', 'windows', 'system32', 'oyakata', 'resources', 'logs', 'main.log', 'state.json', 'node_modules', '.claude', '.codex', '.config', '.local', 'bin', 'worktrees', 'opt', 'workspace', 'workspaces', 'var', 'root', 'npm', 'nodejs', 'windowspowershell', 'v1.0', 'powershell', 'cmd', 'usr', 'homebrew', '.nvm', 'versions', 'node', 'lib'])
/** A folder named for a version, as a version manager makes one (v22.12.0). */
const VERSION = /^v\d+(\.\d+)*$/
/** Programs the app starts, by their own names: which one was not found is what a report needs. */
const PROGRAM = /^(claude|codex|grok|agy|gemini|node|npm|npx|pnpm|git|gh|powershell|pwsh|cmd|wsl|bash|zsh|sh|oyakata)(\.(exe|cmd|bat|ps1))?$/i
/** From here on a path is the app's own files, which a stack trace needs. */
const APP_FILES = new Set(['app.asar', 'app.asar.unpacked', 'electron.asar'])

/** Where a path begins: a stand-in, `~`, a drive, or (nothing of it taken) a Unix home or a share. */
const ROOT = String.raw`<place>|<folder-\d+>|~(?=[\\/])|\b[A-Za-z]:(?=[\\/])|(?<![\p{L}\p{N}_.>…~-])(?=/(?:home|Users|mnt|media|srv|Volumes|opt|workspaces?|var|root)/)|(?<![\p{L}\p{N}_.>…:\\])(?=\\\\[\p{L}\p{N}_.$-]+\\)`
/** One part of a path: it may hold spaces (not at its end) when another part follows. */
const PART = String.raw`[\\/]+(?:[^\\/\n"'<>|:*?]*[^\\/\s"'<>|:*?](?=[\\/])|[^\\/\s"'<>|:*?),;\]]+)`
const PATHS = new RegExp(`(${ROOT})((?:${PART})+)`, 'gu')
/** A path in quotes, as errors often write one: it ends at the quote, so every part may hold spaces. */
const QUOTED_PATHS = new RegExp(String.raw`(?<=(["']))(${ROOT})((?:[\\/]+[^\\/\n"'<>|:*?]+)+)(?=[\\/]*\1)`, 'gu')

/** The parts of a path after its root, those the person may have named written as "…". */
function maskParts(tail: string): string {
  const pieces = tail.split(/([\\/]+)/)
  let out = ''
  let masked = false
  let before = ''
  let beforePlain = false
  let earlierPlain = false
  for (let i = 1; i + 1 < pieces.length; i += 2) {
    const part = pieces[i + 1]!
    const name = part.toLowerCase()
    // Packages installed for the whole computer (an agent's CLI) are public. Those of a person's
    // own project may not be, so they are hidden like any folder: a project may have a "lib" of
    // its own, so what holds that "lib" (or "npm") must be a folder that is not hidden either.
    const installed = name === 'node_modules' && (before === 'npm' || before === 'lib') && earlierPlain
    if (APP_FILES.has(name) || installed) return out + pieces.slice(i).join('')
    before = name
    const plain = !part || PLAIN.has(name) || PROGRAM.test(part) || VERSION.test(part)
    earlierPlain = beforePlain
    beforePlain = plain
    // Several in a row are one "…": how deep a folder lies is the person's own too.
    if (plain || !masked) out += pieces[i]! + (plain ? part : '…')
    masked = !plain
  }
  return out
}

export function makeRedactor(names: RedactNames): (text: string) => string {
  const placeSteps: [RegExp, string][] = []
  const steps: [RegExp, string][] = []
  // Longest first: a folder inside the home folder is hidden whole, before the home folder is.
  const places = [...names.folders.map((f, i): [string, string] => [f, `<folder-${i + 1}>`]), ...names.places.map((p): [string, string] => [p, '<place>'])]
    .filter(([p]) => p.length >= NAME_MIN)
    .sort((a, b) => b[0].length - a[0].length)
  for (const [path, stand] of places) placeSteps.push([new RegExp(pathPattern(path), 'gi'), stand])
  const named = (list: string[], kind: string): void => {
    const seen = new Set<string>()
    list.forEach((name) => {
      const n = name.trim()
      if (n.length < NAME_MIN || seen.has(n) || KEEP.has(n.toLowerCase())) return
      seen.add(n)
      steps.push([nameRe(n, 'g'), `<${kind}-${seen.size}>`])
    })
  }
  // A name that holds another is hidden first.
  const byLength = (list: string[]): string[] => [...list].sort((a, b) => b.length - a.length)
  named(byLength(names.sessions), 'session')
  named(byLength(names.workbenches), 'workbench')
  named(byLength(names.folders.map((f) => f.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '')), 'name')
  if (names.user.trim().length >= NAME_MIN) steps.push([nameRe(names.user.trim(), 'gi'), '<user>'])
  const mail = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
  return (text: string): string => {
    let out = text
      .split('\n')
      // What looks like a key or a token goes first, so a name inside one cannot leave a part of it.
      .map((line) => logLine(line))
      .join('\n')
    // A long path written with "/" reads as one run to the rule for tokens, which stops at the
    // first dot or "@" and would leave the names after it: what is stuck to a mask goes too.
    out = out.replace(/(?<=\[hidden\])(?![\s"'()<>,;:&\]…]|\.(?:\s|$))[^\s"'()<>]+/g, '…')
    // Before mail addresses: an address of git's (git@github.com:owner/name) reads as one.
    out = out
      .replace(/(github\.com[/:](?:repos\/)?|githubusercontent\.com\/)[\w.-]+\/[\w.-]+/gi, '$1<repo>')
      // What `gh` says of a repository it cannot find.
      .replace(/(with the name ')[\w.-]+\/[\w.-]+(?=')/g, '$1<repo>')
    out = out.replace(mail, '<mail>')
    for (const [re, stand] of placeSteps) out = out.replace(re, stand)
    // Before the names: a stand-in in the middle of a path would end it, and leave the rest.
    out = out.replace(QUOTED_PATHS, (_m, _quote: string, root: string, tail: string) => root + maskParts(tail))
    out = out.replace(PATHS, (_m, root: string, tail: string) => root + maskParts(tail))
    for (const [re, stand] of steps) out = out.replace(re, stand)
    // Versions before this one wrote a session's title here.
    return out.replace(/(Messages held for )"(?!<session-\d+>")[^\n]*?"(?= \d+ minutes)/g, '$1"<session>"')
  }
}

export interface ZipEntry {
  name: string
  data: string
}

let table: Uint32Array | null = null
export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const b of bytes) crc = table[(crc ^ b) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** A zip archive of the files, stored without compression, names in UTF-8. */
export function makeZip(entries: ZipEntry[], now: Date = new Date()): Uint8Array {
  const enc = new TextEncoder()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((Math.max(now.getFullYear(), 1980) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const e of entries) {
    const name = enc.encode(e.name)
    const data = enc.encode(e.data)
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true)
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, data)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, 20, true)
    dir.setUint16(6, 20, true)
    dir.setUint16(8, 0x0800, true)
    dir.setUint16(12, time, true)
    dir.setUint16(14, date, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, data.length, true)
    dir.setUint32(24, data.length, true)
    dir.setUint16(28, name.length, true)
    dir.setUint32(42, offset, true)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + data.length
  }
  const size = central.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of all) {
    out.set(p, at)
    at += p.length
  }
  return out
}
