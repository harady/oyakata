// Starting a vendor's CLI without a shell, as a process spoken to in JSON lines is started.
//
// A terminal runs the command the user set in their shell, which finds the program on PATH and
// runs a Windows `.cmd` file. A pipe is started directly, so this does what the shell did: it
// splits the command into its program and arguments, and for the `.cmd` file npm writes for a
// package's command, it reads which program the file runs (a `.js` file run by Node, or an
// executable), so that program is started instead, with no `cmd.exe` in between.

/** A command line split into words, honouring double and single quotes. */
export function commandWords(command: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: '"' | "'" | null = null
  let any = false
  for (const ch of command.trim()) {
    if (quote) {
      if (ch === quote) quote = null
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      any = true
    } else if (/\s/.test(ch)) {
      if (word || any) words.push(word)
      word = ''
      any = false
    } else word += ch
  }
  if (word || any) words.push(word)
  return words
}

/** What a command file starts, relative to its folder: a script for Node, with Node's own options, or a program. */
export type ShimTarget = { script: string; options?: string[] } | { program: string }

/**
 * What a `.cmd` file starts, when starting that is all it does: npm's and pnpm's for a package's
 * command, or as plain a one written by hand. Null for any other. A file that does more (runs
 * something first, sets a variable, starts one of two) cannot be read for its target alone, which
 * would leave that out: another account's folder it sets, say.
 */
export function cmdShimTarget(content: string): ShimTarget | null {
  // The npm launcher bundled with Node names its CLI in a variable.
  if (/^\s*SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli\.js"\s*$/im.test(content) &&
      /^\s*"%NODE_EXE%" "%NPM_CLI_JS%" %\*\s*$/im.test(content)) {
    return { script: 'node_modules\\npm\\bin\\npm-cli.js' }
  }
  const targets = new Map<string, ShimTarget>()
  for (const raw of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^@\s*/, '').replace(/\s+/g, ' ')
    if (!line || SHIM_LINES.has(line.toLowerCase()) || SHIM_NODE_PATH.test(line) || /^(?:rem(?: |$)|::)/i.test(line)) continue
    const starts = SHIM_START.exec(line)
    if (!starts) return null
    const [, node, options = '', path = ''] = starts
    if (path.includes('..') || !(node ? /\.[cm]?js$/i : /\.exe$/i).test(path)) return null
    const target = node ? { script: path, ...(options ? { options: options.trim().split(' ') } : {}) } : { program: path }
    targets.set(JSON.stringify(target).toLowerCase(), target)
  }
  // pnpm's file starts its script on two lines, with the Node beside it or the one on PATH.
  return targets.size === 1 ? [...targets.values()][0]! : null
}

/** The lines of npm's and pnpm's command files besides those that start the target, as compared: trimmed, without `@`, spaces made one, in lower case. */
const SHIM_LINES = new Set([
  'echo off', 'goto start', ':find_dp0', 'set dp0=%~dp0', 'exit /b', ':start', 'setlocal', 'call :find_dp0',
  'if exist "%dp0%\\node.exe" (', 'if exist "%~dp0\\node.exe" (', 'set "_prog=%dp0%\\node.exe"', ') else (', 'set "_prog=node"',
  'set pathext=%pathext:;.js;=;%', ')', 'endlocal', 'exit /b %errorlevel%', 'if not defined node_path (',
])
/** Where pnpm has Node look for packages besides the script's own folders. */
const SHIM_NODE_PATH = /^set "NODE_PATH=[^"]*"$/i

/** A line that starts the target with all it was given: a script with Node and its options, or a program. */
const SHIM_START = /^(?:endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & )?(?:("%_prog%"|"%(?:dp0%|~dp0)\\node\.exe"|node(?:\.exe)?) ((?:--?[\w.:=/-]+ )*))?"%(?:dp0%\\|~dp0\\?)([^"%]+)" %\*$/i

/**
 * A command line for Windows PowerShell to run as it is typed in the settings. One that starts with
 * a quoted program (a path with a space in it) is only a text to PowerShell, and what follows it an
 * error, unless `&` comes first. Left as it is when the text is passed on (`"text" | program`).
 */
export function powershellLine(command: string): string {
  return /^\s*(?:"[^"]+"|'(?:[^']|'')+')(?:\s+[^\s|]|\s*$)/.test(command) ? `& ${command.trimStart()}` : command
}

/**
 * A line the app types in a new terminal on Windows. One that starts with a quoted program is typed
 * for Windows PowerShell and opens there, since each shell runs such a line its own way; any other
 * goes in the shell set in the settings.
 */
export function windowsTerminalLine(line: string): { line: string; windowsShell?: 'powershell' } {
  const typed = powershellLine(line)
  return typed === line ? { line } : { line: typed, windowsShell: 'powershell' }
}

/**
 * The words of a command line as Windows PowerShell passes them to the program it runs, for the
 * plain part of its language only: bare words, single-quoted strings (two quotes for one inside)
 * and double-quoted strings with nothing in them PowerShell would expand. Null for anything else:
 * variables, several commands, redirection, script blocks, arrays, a comment, the stop-parsing
 * token, typographic quotes (PowerShell takes them as quotes too), or a quoted program (PowerShell
 * runs that only after `&`). Such a line is left to PowerShell to run as written.
 */
export function powershellWords(command: string): string[] | null {
  // What ends a single-quoted string, or stands for one quote when two come together.
  const SINGLE_QUOTE = /['‘’‚‛]/
  const s = command.trim()
  const words: string[] = []
  let i = 0
  while (i < s.length) {
    if (/\s/.test(s[i]!)) {
      i++
      continue
    }
    let word = ''
    const quotedStart = s[i] === "'" || s[i] === '"'
    if (quotedStart && words.length === 0) return null
    while (i < s.length && !/\s/.test(s[i]!)) {
      const ch = s[i]!
      if (ch === "'") {
        for (i++; ; ) {
          if (i >= s.length) return null
          if (SINGLE_QUOTE.test(s[i]!)) {
            const next = s[i + 1]
            if (next !== undefined && SINGLE_QUOTE.test(next)) {
              word += next
              i += 2
              continue
            }
            i++
            break
          }
          word += s[i++]
        }
      } else if (ch === '"') {
        for (i++; ; ) {
          if (i >= s.length) return null
          const c = s[i]!
          if (c === '"') {
            i++
            break
          }
          if (c === '$' || c === '`' || /[‘-‟]/.test(c)) return null
          word += c
          i++
        }
      } else if (/[$`;|&<>(){}@#,‘-‟]/.test(ch)) {
        return null
      } else {
        word += ch
        i++
      }
    }
    if (word === '--%') return null
    words.push(word)
  }
  return words.length ? words : null
}
