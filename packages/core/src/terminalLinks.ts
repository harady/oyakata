// File paths in a line of terminal output, so they can be opened with a click.
//
// A path counts when it is absolute (`C:\work\app.ts`, `/home/me/app.ts`) or names a folder
// and a file with an extension (`src/app.ts`, `./app.ts`, `..\docs\a.md`), optionally followed
// by a line and column (`src/app.ts:12`, `src/app.ts:12:5`), or the line number of a `grep -n`
// context line (`src/app.ts-12-text`). The app shows a link only for
// those that are there on disk, so words that merely look like paths stay plain text.
// Web addresses are left to the URL links.

import { isHere } from './place.ts'

/**
 * Kinds of file that run, or open something else, when opened: these are shown in their
 * folder instead of opened. A link in a program's output must not start a program. Scripts
 * are here too: where their language is installed, opening one runs it. On Windows the list
 * covers the kinds mail programs commonly refuse to open as attachments.
 */
const RUNS_WHEN_OPENED = new Set(
  (
    'exe com bat cmd ps1 psm1 psd1 ps1xml psc1 vbs vbe js jse wsf wsh wsc hta msi msp mst msc cpl scr pif lnk url ' +
    'reg inf scf sct shb shs jar application appref-ms gadget settingcontent-ms library-ms search-ms website xll chm ' +
    'msu msix msixbundle appx appxbundle appinstaller diagcab rdp theme themepack deskthemepack searchconnector-ms ' +
    'jnlp xbap iso img vhd vhdx wsb ins isp hlp cnt hpj mde mdb accde ade adp udl ' +
    'ps2 ps2xml psc2 psdm1 msh msh1 msh2 mshxml msh1xml msh2xml vb vbp ws bas ' +
    'grp mcf prf printerexport xnk appcontent-ms vsmacros ' +
    'py pyw pyz pyzw pyc pyo rb rbw pl plx php phar ahk au3 a3x tcl ' +
    'sh bash zsh fish csh ksh command tool app pkg mpkg dmg webloc inetloc fileloc mobileconfig prefpane ' +
    'action saver osax kext desktop appimage run deb rpm flatpakref snap workflow terminal'
  ).split(' '),
)

/**
 * Whether opening a file may run it (an executable, a script, a shortcut): such a file is only
 * shown in its folder. `runnable` adds the extensions the computer itself runs (Windows' PATHEXT).
 */
export function runsWhenOpened(path: string, runnable: readonly string[] = []): boolean {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
  // A colon in a name: on Windows that names a stream of a file (`tool.exe::$DATA`), which may be
  // run as the program it holds whatever the name ends with.
  if (name.includes(':')) return true
  // Windows leaves out dots and spaces at the end of a name.
  const kept = name.replace(/[. ]+$/, '')
  const dot = kept.lastIndexOf('.')
  if (dot <= 0) return false
  const ext = kept.slice(dot + 1).toLowerCase()
  return RUNS_WHEN_OPENED.has(ext) || runnable.some((r) => r.replace(/^\./, '').toLowerCase() === ext)
}

export interface PathInLine {
  /** Where the link starts and ends in the line (end exclusive), the line number included. */
  start: number
  end: number
  /** The path as written, without the line number. */
  path: string
  line?: number
  column?: number
  /**
   * Other readings of the same text, when it has more than one, in the order to try them: the one
   * that is there on disk is the link (`/data/a-2024-b.md` is a file by that name, or line 2024 of
   * `/data/a` as `grep -n` prints a context line).
   */
  others?: Reading[]
}

/** One reading of a piece of text: the file it names and where in it. */
export type Reading = Omit<PathInLine, 'others'>

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi
// One name in a path: letters, digits and the punctuation file names commonly use. A `$` may be
// in it, a `!` before a letter (Go's module cache writes a capital so), and a word in brackets
// (`app/[id]/page.tsx`); a lone bracket or a `!` ending a sentence is not.
const NAME_CHAR = String.raw`[\w.@~+$-]`
const NAME = String.raw`(?:${NAME_CHAR}|!(?=${NAME_CHAR})|\[${NAME_CHAR}+\])+`
const SEP = String.raw`[\\/]`
const PATH = [
  // Windows: a drive letter, then names.
  String.raw`[A-Za-z]:${SEP}(?:${NAME}${SEP})*${NAME}`,
  // Absolute POSIX paths, and paths from the home folder.
  String.raw`~?/(?:${NAME}/)*${NAME}`,
  // Relative: a folder (or ./, ../) and a file with an extension.
  String.raw`(?:\.{1,2}${SEP})?(?:${NAME}${SEP})+${NAME}\.\w+`,
  String.raw`\.{1,2}${SEP}${NAME}\.\w+`,
].join('|')
const PLACE = String.raw`(?::(?<line>\d+)(?::(?<column>\d+))?)?`
const PATH_PATTERN = new RegExp(String.raw`(?<path>${PATH})${PLACE}`, 'g')

// The same with letters beyond ASCII in the names (`docs/設計.md`, `C:\Users\me\デスクトップ\a.png`).
// Such text may have no spaces, so a name can run into the sentence around it. After an extension
// one of these letters begins the sentence (`設計.mdを見て`), unless it is a number (`v1.2版.md`).
const WIDE = String.raw`(?!\w)[\p{L}\p{M}\p{N}\u30fb]`
const WIDE_IN_NAME = String.raw`(?<!\.[A-Za-z]\w*)${WIDE}`
const ANY_NAME = String.raw`(?:${NAME_CHAR}|${WIDE_IN_NAME}|!(?=${NAME_CHAR})|\[(?:${NAME_CHAR}|${WIDE})+\])+`
const ANY_PATH = [
  String.raw`[A-Za-z]:${SEP}(?:${ANY_NAME}${SEP})*${ANY_NAME}`,
  // A relative one is read from where its first name begins, not again from each letter in it.
  String.raw`(?<![\w.@~+=-]|${WIDE_IN_NAME})(?:\.{1,2}${SEP})?(?:${ANY_NAME}${SEP})+${ANY_NAME}\.\w+`,
  String.raw`~?/(?:${ANY_NAME}/)*${ANY_NAME}`,
  String.raw`\.{1,2}${SEP}${ANY_NAME}\.\w+`,
].join('|')

// Making these takes several milliseconds, in the app and in its page, so they are made for the first text that
// needs them, not as the app starts.
const wideLetter = () => (wideLetterMade ??= new RegExp(WIDE, 'u'))
let wideLetterMade: RegExp | undefined
const widePatterns = () => (widePatternsMade ??= {
  path: new RegExp(String.raw`(?<path>${ANY_PATH})${PLACE}`, 'gu'),
  start: new RegExp(String.raw`^(?:${WIDE})+`, 'u'),
  end: new RegExp(String.raw`(?:${WIDE})+$`, 'u'),
})
let widePatternsMade: { path: RegExp; start: RegExp; end: RegExp } | undefined

/** Whether a text has a letter, a mark or a number beyond ASCII. */
const hasWideLetter = (text: string) => /[^\0-\x7f]/.test(text) && wideLetter().test(text)

// A context line names its file as `grep` was given it: also a file in the folder it runs in, and
// one from `./` without an extension.
const WHOLE_PATH = new RegExp(String.raw`^(?:${PATH}|${NAME}\.\w+|\.{1,2}${SEP}${NAME})$`)

/** The file paths a line of terminal text names, left to right. */
export function findPathsInLine(text: string): PathInLine[] {
  // Web addresses are blanked out (same length), so their paths are not taken for files.
  const masked = text.replace(URL_PATTERN, (url) => ' '.repeat(url.length))
  const found = asciiPathsIn(masked)
  if (!/[\\/]/.test(masked) || !hasWideLetter(masked)) return found
  const wide = widePathsIn(masked)
  if (!wide.length) return found
  const within = (p: Reading, w: Reading) => p.start >= w.start && p.end <= w.end
  const kept = found.filter((p) => !wide.some((w) => within(p, w)))
  for (const w of wide) {
    // What the names in ASCII alone give is tried last, but not a piece out of the middle of the path.
    const cut = (p: Reading) => /[\\/]/.test(masked[p.end] ?? '') || (p.start > w.start && (/[\\/]/.test(masked[p.start - 1]!) || p.path.startsWith('/')))
    const readings: Reading[] = [w, ...(w.others ?? [])]
    for (const p of found.filter((p) => within(p, w)).flatMap(({ others, ...own }) => [own, ...(others ?? [])])) {
      if (!cut(p) && !readings.some((r) => r.start === p.start && r.path === p.path)) readings.push(p)
    }
    kept.push(readings.length > 1 ? { ...w, others: readings.slice(1) } : w)
  }
  return kept.sort((a, b) => a.start - b.start)
}

/**
 * The paths with letters beyond ASCII in them. The sentence may go on without a space on either side,
 * so each has more than one reading: as written, without the letters it begins with
 * (`変更はsrc/設計.md`), and without the ones it ends with (`C:\workを見て`).
 */
function widePathsIn(masked: string): PathInLine[] {
  const found: PathInLine[] = []
  const patterns = widePatterns()
  for (const m of masked.matchAll(patterns.path)) {
    const start = m.index ?? 0
    const groups = m.groups ?? {}
    let path = groups.path ?? ''
    if (!hasWideLetter(path)) continue
    if (start > 0 && /[\w.@~+=-]/.test(masked[start - 1]!)) continue
    let end = start + m[0].length
    const at = groups.line === undefined ? {} : { line: Number(groups.line), ...(groups.column === undefined ? {} : { column: Number(groups.column) }) }
    if (groups.line === undefined) {
      const trimmed = path.replace(/\.+$/, '')
      end -= path.length - trimmed.length
      path = trimmed
    }
    const readings: Reading[] = [{ start, end, path, ...at }]
    const lead = patterns.start.exec(path)?.[0].length ?? 0
    if (lead) readings.push({ start: start + lead, end, path: path.slice(lead), ...at })
    const short = groups.line === undefined ? path.replace(patterns.end, '') : path
    if (short !== path && !/[\\/]$/.test(short)) readings.push({ start, end: start + short.length, path: short })
    const named = readings.filter((r) => r.path.length >= 3 && (!/^~?\/[^/]+$/.test(r.path) || /\.\w+$/.test(r.path)))
    if (named.length) found.push({ ...named[0]!, ...(named.length > 1 ? { others: named.slice(1) } : {}) })
  }
  return found
}

function asciiPathsIn(masked: string): PathInLine[] {
  const found: PathInLine[] = []
  // The line starts with it: a context line (what is said after a name in a sentence is not one).
  const contexts = contextLinesAt(masked)
  const contextsEnd = Math.max(0, ...contexts.map((c) => c.end))
  const join = (readings: Reading[]): PathInLine => ({ ...readings[0]!, ...(readings.length > 1 ? { others: readings.slice(1) } : {}) })
  for (const m of masked.matchAll(PATH_PATTERN)) {
    const start = m.index ?? 0
    if (start > 0 && start < contextsEnd) continue
    // Inside a longer word (`x=abc/def`) is not where a path begins.
    if (start > 0 && /[\w.@~+=-]/.test(masked[start - 1]!)) continue
    const groups = m.groups ?? {}
    let path = groups.path ?? ''
    let end = start + m[0].length
    // A sentence's full stop after the name is not part of it.
    if (groups.line === undefined) {
      const trimmed = path.replace(/\.+$/, '')
      end -= path.length - trimmed.length
      path = trimmed
    }
    if (path.length < 3) continue
    // A lone /word is more often a command (`/compact`) than a file: it needs an extension.
    if (/^~?\/[^/]+$/.test(path) && !/\.\w+$/.test(path)) continue
    const own: Reading = {
      start,
      end,
      path,
      ...(groups.line !== undefined ? { line: Number(groups.line) } : {}),
      ...(groups.column !== undefined ? { column: Number(groups.column) } : {}),
    }
    if (start === 0 && contexts.length) {
      // The whole text as a name first (a file that is called so), then each place a line number
      // can be cut from it. The name only up to a line number is the same file as that reading.
      const same = (c: Reading) => c.path === own.path && own.line === undefined
      found.push(join([...(contexts.some(same) ? [] : [own]), ...contexts]))
      continue
    }
    found.push(own)
  }
  // Named in a way the patterns above do not take (a file without an extension): by itself.
  if (contexts.length && !found.some((p) => p.start === 0)) found.unshift(join(contexts))
  return found
}

/**
 * The readings of a `grep -n` context line (`src/app.ts-12-text`), when the line starts with one:
 * at each dash, a number and a dash after which what came before is a path. A name with a number
 * between dashes in it (`folder-1-test/a.ts-12-text`) has more than one, the longest path first.
 * A reading ends where its number does, as the text after it is the line's own.
 */
function contextLinesAt(masked: string): Reading[] {
  const token = masked.match(/^\S+/)?.[0] ?? ''
  const readings: Reading[] = []
  // A dash is also the start of the next marker: the matches may overlap.
  for (const m of token.matchAll(/(?=-(\d+)-)/g)) {
    const at = m.index ?? 0
    const path = token.slice(0, at)
    if (path.length < 3 || !WHOLE_PATH.test(path) || (/^~?\/[^/]+$/.test(path) && !/\.\w+$/.test(path))) continue
    const line = Number(m[1])
    if (!Number.isSafeInteger(line) || line < 1) continue
    readings.push({ start: 0, end: at + 1 + m[1]!.length, path, line })
  }
  // The longest path first: when the file a shorter one names is there too, it is the one read
  // from the whole name (`/d/report-2024-final.md-12-x` is the long file at line 12, not `/d/report` at 2024).
  return readings.sort((a, b) => b.path.length - a.path.length)
}
/**
 * Whether a path names a place on another computer (`//host/share`, `\\host\share`,
 * `\\?\UNC\…`). Looking at one makes Windows connect to that computer, and may hand it the
 * user's sign-in; it can also hang for a long while when the computer does not answer. A place
 * with a machine at its head (`wsl://…`, `ssh://…`: see place.ts) is another machine's too:
 * none of this computer's files, so nothing looks at it here.
 */
export function isNetworkPath(path: string): boolean {
  return /^[\\/]{2}/.test(path.trim()) || !isHere(path)
}

/** A Windows path from a drive letter (`C:\…` or `C:/…`), which looks like a web scheme. */
export function isDrivePath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path)
}

/**
 * The file a link in a chat message points to, or null when it points elsewhere (a web
 * address, another scheme, a place in the same page, another computer). A line number or a
 * place in the file (`a.ts:12`, `a.md#intro`) is left off.
 */
export function fileLinkTarget(href: string | undefined): string | null {
  if (!href || href.startsWith('#')) return null
  let decoded = href
  try {
    decoded = decodeURI(href)
  } catch {
    // Left as written.
  }
  if (!isDrivePath(decoded) && /^[a-z][a-z0-9+.-]*:/i.test(decoded)) return null
  const path = decoded.replace(/#.*$/, '').replace(/:\d+(?::\d+)?$/, '')
  return path && !isNetworkPath(path) ? path : null
}

export interface FileLinkPosition {
  line: number
  column: number
}

/** The editor position named by a chat link's #L12 or #L12C5 fragment. */
export function fileLinkPosition(href: string | undefined): FileLinkPosition | undefined {
  const match = href?.match(/#L([1-9]\d*)(?:C([1-9]\d*))?$/)
  if (!match) return
  const line = Number(match[1])
  const column = Number(match[2] ?? 1)
  if (Number.isSafeInteger(line) && Number.isSafeInteger(column)) return { line, column }
}

/** A piece of a chat message's text: plain words, or a file path the user can open. */
export interface TextPiece {
  text: string
  /** The file the piece names, without its line number. Unset for plain words. */
  path?: string
  /** The line (and column) written after the path, for opening it there. */
  position?: FileLinkPosition
  /**
   * Set when the piece can be read in more than one way, `path` (all of it) being the first: the
   * others in the order to try them, each with where in `text` it is. The one on disk is the link.
   */
  others?: Array<{ start: number; end: number; path: string }>
}

/**
 * A message's text cut into plain words and the file paths it names, in order, so the chat
 * can make each path something to open. Each line is read as the terminal reads one; a path
 * keeps its line number in its text (`src/app.ts:12`), while `path` is the file alone.
 */
export function pathPieces(text: string): TextPiece[] {
  const pieces: TextPiece[] = []
  const plain = (s: string) => {
    if (!s) return
    const last = pieces[pieces.length - 1]
    if (last && last.path === undefined) last.text += s
    else pieces.push({ text: s })
  }
  text.split('\n').forEach((line, i) => {
    if (i > 0) plain('\n')
    let at = 0
    for (const found of findPathsInLine(line)) {
      plain(line.slice(at, found.start))
      // A line number's readings (`a-2024-b.md`) are the terminal's: here only those of the names' letters.
      const others = hasWideLetter(found.path) ? found.others?.map((r) => ({ start: r.start - found.start, end: r.end - found.start, path: r.path })) : undefined
      pieces.push({ text: line.slice(found.start, found.end), path: found.path, ...(found.line ? { position: { line: found.line, column: found.column ?? 1 } } : {}), ...(others ? { others } : {}) })
      at = found.end
    }
    plain(line.slice(at))
  })
  return pieces
}
