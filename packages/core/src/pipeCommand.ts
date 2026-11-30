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
  // npm's files name their target as "%dp0%\…" (or "%~dp0\…" in older ones); node.exe beside
  // the file is where Node may be, not the target.
  const targets = [...content.matchAll(/"%~?dp0%?\\([^"%]+)"/g)].map((m) => m[1]!).filter((p) => !/^node(\.exe)?$/i.test(p))
  const target = targets[targets.length - 1]
  if (!target || target.includes('..')) return null
  if (/\.(c|m)?js$/i.test(target)) return { script: target }
  if (/\.exe$/i.test(target)) return { program: target }
  return null
}
