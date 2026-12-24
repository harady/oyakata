// The environment variables of an agent as text in Settings: `NAME=value` lines, taken as they are
// (parseEnvLines in settings.ts). What a `.env` file writes in another way (`export`, quotes, a comment
// after a value) is turned into such lines when it is pasted, never when it is read: a value saved with
// its quotes goes on having them. And which lines are not used, to say so instead of dropping them.

/** A name an environment variable may have. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
/** The app's own names are not the user's to set. */
export const ENV_OWN_NAME = /^OYAKATA_/i
export const ENV_LINES_MAX = 64
export const ENV_VALUE_MAX = 4096
export const ENV_TEXT_MAX = 8192

/** The text as it is saved: its first lines, whole, up to the most that is kept. */
export function cleanEnvText(text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').trim()
  if (clean.length <= ENV_TEXT_MAX) return clean
  const end = clean.lastIndexOf('\n', ENV_TEXT_MAX)
  return end < 0 ? '' : clean.slice(0, end).trimEnd()
}

export interface PastedEnv {
  text: string
  /** The names left out: their value has more than one line, or spaces at an end, which a line here cannot hold. */
  leftOut: string[]
}

/**
 * What a `.env` file holds, as lines for the settings, read as the common readers of such files do:
 * `export ` before a name goes, so do quotes around a whole value, and ` #` after a value starts a
 * comment (inside quotes, or with no space before it, `#` is part of the value). In double quotes
 * `\n` is a line break. `$NAME` stays as written. Every other line stays as it is.
 */
export function envFromDotenv(pasted: string): PastedEnv {
  const lines = pasted.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  const leftOut: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const found = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!found) {
      out.push(line)
      continue
    }
    const name = found[1]!
    const rest = found[2]!
    const quote = /^["'`]/.exec(rest)?.[0]
    if (!quote) {
      out.push(`${name}=${rest.replace(/(^|\s+)#.*$/, '').trim()}`)
      continue
    }
    // To the closing quote, which may be on a later line; after it, only a comment may follow.
    let value = rest.slice(1)
    let last = i
    let end = closing(value, quote)
    while (end < 0 && last + 1 < lines.length) {
      value += '\n' + lines[++last]!
      end = closing(value, quote)
    }
    if (end < 0 || !/^\s*(#.*)?$/.test(value.slice(end + 1).split('\n')[0]!)) {
      // Not a quoted value after all: this one line, as it is.
      out.push(`${name}=${rest.trim()}`)
      continue
    }
    i = last
    value = value.slice(0, end)
    if (value.includes('\n') || (quote === '"' && /\\[nr]/.test(value)) || value !== value.trim()) leftOut.push(name)
    else out.push(`${name}=${value}`)
  }
  return { text: out.join('\n'), leftOut }
}

/** Where the quote that closes a value is, or -1: one after a backslash does not. */
function closing(value: string, quote: string): number {
  for (let at = value.indexOf(quote); at >= 0; at = value.indexOf(quote, at + 1)) if (value[at - 1] !== '\\') return at
  return -1
}

export interface UnusedEnvLines {
  /** Lines that are not a usable name and a value. */
  notPairs: number[]
  /** Lines that set a name of the app's own. */
  ownNames: number[]
  /** Lines whose value is too long. */
  longValues: number[]
  /** The first line past what is kept. */
  pastEnd?: number
}

/** The lines of a text (from 1, as in its box) that set nothing, though they are no comment. */
export function unusedEnvLines(text: string): UnusedEnvLines {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const unused: UnusedEnvLines = { notPairs: [], ownNames: [], longValues: [] }
  const first = lines.findIndex((l) => l.trim())
  if (first < 0) return unused
  const kept = Math.min(ENV_LINES_MAX, cleanEnvText(text).split('\n').length)
  lines.slice(first).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const number = first + i + 1
    if (i >= kept || !cleanEnvText(text)) {
      unused.pastEnd ??= number
      return
    }
    const at = line.indexOf('=')
    const name = at > 0 ? line.slice(0, at).trim() : ''
    if (!ENV_NAME.test(name) || line.includes('\0')) unused.notPairs.push(number)
    else if (ENV_OWN_NAME.test(name)) unused.ownNames.push(number)
    else if (line.slice(at + 1).trim().length > ENV_VALUE_MAX) unused.longValues.push(number)
  })
  return unused
}
