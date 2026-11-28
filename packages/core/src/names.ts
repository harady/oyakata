// Session and workbench names. No imports, so every module can use it.

/** Longest session or workbench name kept, so a runaway name cannot fill the tab bar. */
export const NAME_MAX = 200

/**
 * A session or workbench name as shown: one line, without control characters,
 * trimmed and cut at NAME_MAX. Used for every way a name is given (the
 * sidebar, the `oyakata` command, Claude Code's `/rename`). Empty when nothing is left.
 */
export function cleanName(raw: string): string {
  const one = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...one].slice(0, NAME_MAX).join('').trim()
}
