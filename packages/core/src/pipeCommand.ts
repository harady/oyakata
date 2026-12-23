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

/**
 * What an npm `.cmd` file runs, relative to the file's folder: a script for Node, or a program.
 * Null when the file is not one npm writes (it is then not run without a shell).
 */
export function cmdShimTarget(content: string): { script: string } | { program: string } | null {
  // The npm launcher bundled with Node names its CLI in a variable.
  if (/^\s*SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli\.js"\s*$/im.test(content) &&
      /^\s*"%NODE_EXE%" "%NPM_CLI_JS%" %\*\s*$/im.test(content)) {
    return { script: 'node_modules\\npm\\bin\\npm-cli.js' }
  }
  // npm's files name their target as "%dp0%\…" (or "%~dp0\…" in older ones); node.exe beside
  // the file is where Node may be, not the target.
  const targets = [...content.matchAll(/"%~?dp0%?\\([^"%]+)"/g)].map((m) => m[1]!).filter((p) => !/^node(\.exe)?$/i.test(p))
  const target = targets[targets.length - 1]
  if (!target || target.includes('..')) return null
  if (/\.(c|m)?js$/i.test(target)) return { script: target }
  if (/\.exe$/i.test(target)) return { program: target }
  return null
}

/**
 * A command line for Windows PowerShell to run as it is typed in the settings. One that starts with
 * a quoted program (a path with a space in it) is only a text to PowerShell, and what follows it an
 * error, unless `&` comes first. Left as it is when the text is passed on (`"text" | program`).
 */
export function powershellLine(command: string): string {
  return /^\s*(?:"[^"]+"|'(?:[^']|'')+')(?:\s+[^\s|]|\s*$)/.test(command) ? `& ${command.trimStart()}` : command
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
