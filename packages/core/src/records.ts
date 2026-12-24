/**
 * Reading what an agent sends: its lines are JSON from another program, so every value is checked
 * before use. One copy for each reader of a stream (ACP, Claude Code's, `codex app-server`).
 */

/** A JSON object: not null, not a list. */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A string, or nothing. */
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** A finite number, or nothing. */
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** A line read as one JSON object, or null when it is not one. */
export function recordOfLine(line: string): Record<string, unknown> | null {
  let o: unknown
  try {
    o = JSON.parse(line)
  } catch {
    return null
  }
  return isRecord(o) ? o : null
}
