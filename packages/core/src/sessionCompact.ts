// `oyakata session compact`: one session asking that another's conversation be compacted (made
// short, its gist kept), as a person types /compact there. Only that: a message sent with
// `oyakata session send` never runs as the other agent's command (its first line says where it came
// from), and this types no command but compacting. The app does it only while the agent is at rest
// (see sessionMail.ts in the app); this file decides what is asked and what is typed.

import { vendorById, type Session, type VendorId } from './index.ts'
import { vendorsWith } from './vendorAbilities.ts'
import type { ContextUsage } from './agentInfo.ts'
import type { SessionStatus } from './status.ts'

export interface SessionCompactRequest {
  kind: 'session-compact'
  /** The session: its name, or its ID. */
  name: string
  /** What the summary should keep, in a line; empty for the agent to choose. */
  keep: string
}

/**
 * One of the agent's own commands to type into a session (`/compact`), from the app to the window
 * that does it (with a phone's acts): only while the agent is at rest, else not done, to be tried
 * again later.
 */
export interface SessionCommandAct {
  kind: 'command'
  text: string
}

/** The agents whose conversation can be compacted from another session. */
export const SESSION_COMPACT_VENDORS = vendorsWith('compact')

/** The longest "what to keep" taken. */
export const SESSION_COMPACT_KEEP_MAX = 1000

/** Reads the words after `oyakata session compact`: the session, then what to keep (or `--to`, `--keep`). */
export function parseSessionCompact(rest: readonly string[]): SessionCompactRequest | { ok: false; message: string } {
  const usage = 'as in: oyakata session compact "Docs" "the plan and the open questions"'
  const words: string[] = []
  let name: string | undefined
  let keep: string | undefined
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    if (word === '--') {
      words.push(...rest.slice(i + 1))
      break
    }
    if (!word.startsWith('--')) {
      words.push(word)
      continue
    }
    const eq = word.indexOf('=')
    const flag = eq >= 0 ? word.slice(2, eq) : word.slice(2)
    if (flag !== 'to' && flag !== 'name' && flag !== 'keep') return { ok: false, message: `oyakata: unknown option "--${flag}" for session compact; ${usage}` }
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return { ok: false, message: `oyakata: --${flag} needs a value, ${usage}` }
    if (flag === 'keep') {
      if (keep !== undefined) return { ok: false, message: 'oyakata: give --keep once' }
      keep = value
    } else {
      if (name !== undefined) return { ok: false, message: `oyakata: give the name once, ${usage}` }
      name = value
    }
  }
  // Without --to, the first word is the session; the words after it are what to keep.
  if (name === undefined) name = words.shift()
  if (words.length) {
    if (keep !== undefined) return { ok: false, message: `oyakata: give what to keep once, as the last words or after --keep, ${usage}` }
    keep = words.join(' ')
  }
  const session = (name ?? '').trim()
  if (!session) return { ok: false, message: `oyakata: give the session to compact (its name or ID; see oyakata session list), ${usage}` }
  // One line, no control characters: it is typed after /compact, and Enter would end it early.
  const kept = (keep ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (kept.length > SESSION_COMPACT_KEEP_MAX) return { ok: false, message: `oyakata: what to keep is longer than ${SESSION_COMPACT_KEEP_MAX} characters` }
  return { kind: 'session-compact', name: session, keep: kept }
}

/** Why `caller` may not have `target` compacted now, or null when it may. */
export function sessionCompactRefusal(caller: Session, target: Session, status: SessionStatus | undefined, agentEnded: boolean): string | null {
  if (target.id === caller.id) return 'oyakata: a session cannot compact itself this way; type /compact there'
  if (target.vendor === 'shell') return `oyakata: "${target.title}" is a shell, which has no conversation to compact`
  if (!(SESSION_COMPACT_VENDORS as readonly string[]).includes(target.vendor)) {
    return `oyakata: the conversation of "${target.title}" (${vendorById(target.vendor).label}) cannot be compacted from here; only those of Claude Code and Codex can`
  }
  if (status === undefined || status === 'not-started' || status === 'exited' || agentEnded) return `oyakata: "${target.title}" is not running; start it first`
  return null
}

/**
 * What is typed into the agent: Claude Code's /compact, with who asked (so its conversation shows
 * it) and what to keep; Codex's /compact, which takes nothing more.
 */
export function sessionCompactCommand(target: Pick<Session, 'vendor'>, by: Pick<Session, 'title'>, keep: string): string {
  if (target.vendor === 'codex') return '/compact'
  return `/compact Compacted at the request of the session ${JSON.stringify(by.title)}, through Oyakata.${keep ? ` Keep above all: ${keep}` : ''}`
}

/** What is typed into a session whose compaction, held while the other worked, has begun now. */
export function sessionCompactStartedText(target: Pick<Session, 'title'>): string {
  return `[Oyakata: the session ${JSON.stringify(target.title)} is being compacted now, as you asked.]`
}

/** What is typed into a session whose compaction was not done: the other stopped first. */
export function sessionCompactLostText(target: Pick<Session, 'title'>): string {
  return `[Oyakata: the session ${JSON.stringify(target.title)} was not compacted: it stopped first.]`
}

// Compacting at a break, before what is cached of a conversation runs out: a Claude Code
// conversation at rest a long while is read again in full when it next works, unless it was
// compacted first. An established form: one setting, on by default, and fixed thresholds.

/** How large a resting Claude Code conversation must be, in tokens, to be compacted at rest. */
export const IDLE_COMPACT_TOKENS = 200_000

/**
 * How long a Claude Code conversation rests before it is compacted: a little under the hour its
 * cache is kept, so the compaction itself still reads from the cache.
 */
export const IDLE_COMPACT_AFTER_MS = 55 * 60_000

/** How full the context window must be for `session send --compact` to compact first, in percent. */
export const SEND_COMPACT_PERCENT = 20

/** What is typed into a Claude Code session compacted at rest by the app. */
export const IDLE_COMPACT_COMMAND = '/compact'

/**
 * How much longer to wait before a session resting since `since` has rested `restMs`, at `now`.
 * A timer can wake a millisecond before the clock says its time is up, and the clock can be set back:
 * what is left is waited again, never more than `restMs`.
 */
export function restLeftMs(since: number, now: number, restMs: number): number {
  return Math.min(restMs, Math.max(0, restMs - (now - since)))
}

/** Whether a session at rest this long is to be compacted now: Claude Code's, large enough. */
export function compactsAtRest(vendor: VendorId, context: ContextUsage | undefined, restingMs: number): boolean {
  return vendor === 'claude' && restingMs >= IDLE_COMPACT_AFTER_MS && (context?.used ?? 0) > IDLE_COMPACT_TOKENS
}

/** Whether `session send --compact` compacts the other session's conversation before the message. */
export function compactsBeforeMail(vendor: VendorId, context: ContextUsage | undefined): boolean {
  return (SESSION_COMPACT_VENDORS as readonly string[]).includes(vendor) && (context?.percent ?? 0) > SEND_COMPACT_PERCENT
}
