// File paths in a line of terminal output, so they can be opened with a click.
//
// A path counts when it is absolute (`C:\work\app.ts`, `/home/me/app.ts`) or names a folder
// and a file with an extension (`src/app.ts`, `./app.ts`, `..\docs\a.md`), optionally followed
// by a line and column (`src/app.ts:12`, `src/app.ts:12:5`). The app shows a link only for
// those that are there on disk, so words that merely look like paths stay plain text.
// Web addresses are left to the URL links.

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
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  const ext = name.slice(dot + 1).toLowerCase()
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
}

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi
// One name in a path: letters, digits and the punctuation file names commonly use.
const NAME = String.raw`[\w.@~+-]+`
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
const PATH_PATTERN = new RegExp(String.raw`(?<path>${PATH})(?::(?<line>\d+)(?::(?<column>\d+))?)?`, 'g')

/** The file paths a line of terminal text names, left to right. */
export function findPathsInLine(text: string): PathInLine[] {
  // Web addresses are blanked out (same length), so their paths are not taken for files.
  const masked = text.replace(URL_PATTERN, (url) => ' '.repeat(url.length))
  const found: PathInLine[] = []
  for (const m of masked.matchAll(PATH_PATTERN)) {
    const start = m.index ?? 0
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
    found.push({
      start,
      end,
      path,
      ...(groups.line !== undefined ? { line: Number(groups.line) } : {}),
      ...(groups.column !== undefined ? { column: Number(groups.column) } : {}),
    })
  }
  return found
}

/**
 * Whether a path names a place on another computer (`//host/share`, `\\host\share`,
 * `\\?\UNC\…`). Looking at one makes Windows connect to that computer, and may hand it the
 * user's sign-in; it can also hang for a long while when the computer does not answer.
 */
export function isNetworkPath(path: string): boolean {
  return /^[\\/]{2}/.test(path.trim())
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
      pieces.push({ text: line.slice(found.start, found.end), path: found.path })
      at = found.end
    }
    plain(line.slice(at))
  })
  return pieces
}
