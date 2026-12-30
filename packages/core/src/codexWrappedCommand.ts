// Codex asks to run a command as the call of a shell (`pwsh.exe -Command '…'`, `bash -lc '…'`). An
// approval's heading says what is inside only when that is certain: anything else is said as it came.

/** The words of a command line quoted the POSIX way, as Codex joins them; null when not closed. */
function words(line: string): string[] | null {
  const out: string[] = []
  const word = /\s*((?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|[^\s'"\\])+)\s*/y
  while (word.lastIndex < line.length) {
    const found = word.exec(line)
    if (!found) return null
    out.push(found[1]!.replace(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g, (_, single, double, escaped) =>
      single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped))
  }
  return out
}

/** Where a computer keeps its shells: a program of the same name elsewhere is not taken for one. */
const USUAL_FOLDERS = /^(?:c:[\\/]Program Files(?: \(x86\))?[\\/](?:[^\\/]+[\\/])*|c:[\\/]Windows[\\/]System32[\\/](?:WindowsPowerShell[\\/]v1\.0[\\/])?|(?:\/usr|\/usr\/local|\/opt\/homebrew)?\/bin\/)$/i

/** A shell's program name and the switch that hands it the command. */
const SHELLS: readonly [RegExp, RegExp][] = [
  [/^(?:pwsh|powershell)(?:\.exe)?$/i, /^-(?:command|c)$/i],
  [/^(?:bash|zsh|sh)(?:\.exe)?$/i, /^-l?c$/],
]

/** The shell a call names, by its name alone or in one of the usual folders. */
function shellOf(program: string): (typeof SHELLS)[number] | undefined {
  const folder = program.slice(0, Math.max(program.lastIndexOf('/'), program.lastIndexOf('\\')) + 1)
  if (folder && (!USUAL_FOLDERS.test(folder) || /(?:^|[\\/])\.\.?[\\/]|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(folder))) return undefined
  const name = program.slice(folder.length)
  return SHELLS.find(([names]) => names.test(name))
}

/**
 * What can make one line more than one command, or hide a part of it: separators, pipes, brackets,
 * backquotes, and control or format characters (line breaks among them). Inside quotes too: telling
 * that apart takes the shell's own rules.
 */
const NOT_ONE = /[;|&(){}`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** The one command a shell call runs; null when the call or the command is not certain to be that. */
export function wrappedCommand(call: string | readonly string[]): string | null {
  const parts = typeof call === 'string' ? words(call.trim()) : [...call]
  if (!parts) return null
  const [program = '', ...rest] = parts
  const shell = shellOf(program)
  if (!shell) return null
  if (/^-noprofile$/i.test(rest[0] ?? '')) rest.shift()
  const [flag = '', script = '', ...more] = rest
  // A lone "-" has the shell read the command from its input: there is none to say.
  if (!shell[1].test(flag) || more.length || !script.trim() || script.trim() === '-' || NOT_ONE.test(script)) return null
  return script.trim()
}
