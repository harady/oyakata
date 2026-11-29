// File paths in a line of terminal output, so they can be opened with a click.
//
// A path counts when it is absolute (`C:\work\app.ts`, `/home/me/app.ts`) or names a folder
// and a file with an extension (`src/app.ts`, `./app.ts`, `..\docs\a.md`), optionally followed
// by a line and column (`src/app.ts:12`, `src/app.ts:12:5`). The app shows a link only for
// those that are there on disk, so words that merely look like paths stay plain text.
// Web addresses are left to the URL links.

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
