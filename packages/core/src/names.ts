// Session and workbench names. No imports, so every module can use it.

/** Longest session or workbench name kept, so a runaway name cannot fill the tab bar. */
export const NAME_MAX = 200

/**
 * A session or workbench name as shown: one line, without control characters,
 * trimmed and cut at NAME_MAX. Used for every way a name is given (the
 * sidebar, the `oyakata` command, Claude Code's `/rename`). Empty when nothing is left.
 */
/** The longest a session's note is (see cleanNote), and how many lines it keeps. */
export const NOTE_MAX = 300
export const NOTE_LINES = 3

/**
 * A session's note as it is kept and shown: at most a few lines, each with its spaces and control
 * characters folded as a name's are, and at most NOTE_MAX characters in all. Empty when nothing is left.
 */
export function cleanNote(raw: string): string {
  const lines = raw
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => line.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, NOTE_LINES)
  return [...lines.join('\n')].slice(0, NOTE_MAX).join('').trim()
}

export function cleanName(raw: string): string {
  const one = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...one].slice(0, NAME_MAX).join('').trim()
}
