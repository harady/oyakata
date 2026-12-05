// The diagnostic bundle: what is gathered to look into a fault, with the names a person gave and
// the places on their computer hidden. The person sees what goes in before it is saved.
//
// - `makeRedactor` hides what only the person's own computer knows: folder paths, the user
//   name, the names of sessions, workbenches and folders, mail addresses, and (through
//   logLine) anything shaped like a key or a token. A name is replaced by the same stand-in
//   everywhere ("session-1"), so a trace can still be followed.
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

export function makeRedactor(names: RedactNames): (text: string) => string {
  const steps: [RegExp, string][] = []
  // Longest first: a folder inside the home folder is hidden whole, before the home folder is.
  const places = [...names.folders.map((f, i): [string, string] => [f, `<folder-${i + 1}>`]), ...names.places.map((p): [string, string] => [p, '<place>'])]
    .filter(([p]) => p.length >= NAME_MIN)
    .sort((a, b) => b[0].length - a[0].length)
  for (const [path, stand] of places) steps.push([new RegExp(pathPattern(path), 'gi'), stand])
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
    out = out.replace(mail, '<mail>')
    for (const [re, stand] of steps) out = out.replace(re, stand)
    return out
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
