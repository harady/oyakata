// The name other Claude Code sessions use to send a message to a session.
//
// Claude Code writes a small file for each running session
// (`~/.claude/sessions/<pid>.json`) with the conversation's ID and the name
// that cross-session messages are addressed to, such as `my-project-ca`. That
// name comes from the working folder, so it does not say which Oyakata tab it
// is; Oyakata matches the conversation ID to its own sessions to show it.
//
// The format is Claude Code's own and is not documented, so a file that cannot
// be understood is skipped.

import type { AppState } from './index.ts'
import { cleanName } from './names.ts'

export interface ClaudePeer {
  /** Claude Code's conversation ID, the same as a session's vendorSessionId. */
  sessionId: string
  /** The name messages are addressed to. */
  name: string
  /** When Claude Code last updated the file, in milliseconds, or 0 when unknown. */
  updatedAt: number
}

/** Reads one session file. Null when it is not one, or has no name. */
export function parseClaudePeer(text: string): ClaudePeer | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const sessionId = typeof o.sessionId === 'string' ? o.sessionId : ''
  const name = typeof o.name === 'string' ? o.name.trim() : ''
  if (!sessionId || !name) return null
  const updatedAt = typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : 0
  return { sessionId, name, updatedAt }
}

/**
 * The name for a conversation. A conversation resumed after a restart can
 * have files from earlier runs; the most recently updated one is current.
 */
export function peerNameFor(peers: readonly ClaudePeer[], sessionId: string): string | null {
  let best: ClaudePeer | null = null
  for (const p of peers) {
    if (p.sessionId === sessionId && (!best || p.updatedAt >= best.updatedAt)) best = p
  }
  return best?.name ?? null
}

/** A name the person gave a conversation (Claude Code's `/rename`), and when. */
export interface ChosenName {
  /** Claude Code's conversation ID. */
  sessionId: string
  name: string
  /** When the name was given, in milliseconds. */
  since: number
}

/**
 * The names people gave conversations with `/rename`, one per conversation,
 * from its most recently updated file. Names Claude Code made up itself (from
 * the folder, as in `api-3c`) are left out, so they never replace a tab's name.
 */
export function chosenNames(texts: readonly string[]): ChosenName[] {
  return claudeNames(texts).chosen
}

/** A conversation's name in Claude Code now, however it was given (by `/rename`, or made up from the folder). */
export interface CurrentName {
  /** Claude Code's conversation ID. */
  sessionId: string
  name: string
}

/** What Claude Code's session files say about names (see `chosenNames`), and each conversation's name now. */
export interface ClaudeNames {
  chosen: ChosenName[]
  current: CurrentName[]
}

/**
 * Reads Claude Code's session files once for both: the names people gave conversations with
 * `/rename`, and the name each conversation has now. A conversation resumed after a restart
 * starts again with the name Claude Code makes up from the folder, so its name now can differ
 * from the last one given. Each conversation is read from its most recently updated file,
 * matched by its conversation ID, never by its folder (several sessions run in one folder).
 */
export function claudeNames(texts: readonly string[]): ClaudeNames {
  const latest = new Map<string, { updatedAt: number; name: string; chosen: ChosenName | null }>()
  for (const text of texts) {
    const peer = parseClaudePeer(text)
    if (!peer) continue
    const seen = latest.get(peer.sessionId)
    if (seen && seen.updatedAt > peer.updatedAt) continue
    const o = JSON.parse(text) as Record<string, unknown>
    const since = typeof o.nameSince === 'number' && Number.isFinite(o.nameSince) ? o.nameSince : 0
    const name = cleanName(peer.name)
    const chosen = o.nameSource === 'user' && since > 0 && name ? { sessionId: peer.sessionId, name, since } : null
    latest.set(peer.sessionId, { updatedAt: peer.updatedAt, name, chosen })
  }
  const all = [...latest.entries()]
  return {
    chosen: all.flatMap(([, v]) => (v.chosen ? [v.chosen] : [])),
    current: all.flatMap(([sessionId, v]) => (v.name ? [{ sessionId, name: v.name }] : [])),
  }
}

/**
 * Shows each name given with `/rename` on the session's tab, unless the tab
 * was named later (with the `oyakata` command). Returns the same state when
 * nothing changes.
 */
export function applyChosenNames(state: AppState, names: readonly ChosenName[]): AppState {
  if (!names.length) return state
  const byId = new Map(names.map((n) => [n.sessionId, n]))
  let changed = false
  const sessions = state.sessions.map((s) => {
    const n = s.vendor === 'claude' && s.vendorSessionId ? byId.get(s.vendorSessionId) : undefined
    // A name already seen is not a new choice: Claude Code may stamp it again when the
    // conversation is resumed, which must not undo a later rename in the app.
    if (!n || n.name === s.chosenName) return s
    changed = true
    if (n.since <= (s.titleSince ?? 0)) return { ...s, chosenName: n.name }
    return { ...s, title: n.name, titleSince: n.since, chosenName: n.name }
  })
  return changed ? { ...state, sessions } : state
}

/**
 * Claude Code sessions named in the app (with the `oyakata` command or from the
 * tab) whose conversation still has another name: the name other sessions
 * address messages to. The app types `/rename <name>` into each, so the two agree.
 */
export function namesToSendToAgent(state: AppState, current: readonly CurrentName[]): { sessionId: string; name: string }[] {
  const now = new Map(current.map((c) => [c.sessionId, c.name]))
  return state.sessions.flatMap((s) => {
    if (s.vendor !== 'claude' || s.draft || !s.titleSince || !s.vendorSessionId) return []
    // Compared with the conversation's name now, not the last /rename seen: a conversation
    // resumed after a restart is back to the name Claude Code makes up. No file, no running
    // conversation to tell.
    const theirs = now.get(s.vendorSessionId)
    return theirs !== undefined && theirs !== s.title ? [{ sessionId: s.id, name: s.title }] : []
  })
}

/** The command that gives a Claude Code conversation a name. */
export const renameCommand = (name: string): string => `/rename ${name}`
