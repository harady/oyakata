// A session started by another (`oyakata session new`, or launched from it in another agent app) is listed
// under it, a step in, while that one is in the same list. Otherwise it is listed where it would be: nothing hides a session.

import type { Session } from './index.ts'

export interface NestedSession<S> {
  session: S
  /** Listed under the session that started it. */
  child: boolean
  /** How many sessions it is under: 0 for one listed where it is. */
  depth: number
}

type Nestable = Pick<Session, 'id' | 'startedById' | 'vendorSessionId' | 'earlierVendorSessionIds' | 'launchedFrom' | 'nestedUnder'>

/** Each session's parent in the list: the one a person chose (or none, when they took it out), else the one that started or launched it. */
export function parentsInList(sessions: readonly Nestable[]): Map<string, string> {
  const ids = new Set(sessions.map((s) => s.id))
  // The conversation a session has now wins over one that another session once had.
  const byVendorId = new Map<string, string>()
  for (const s of sessions) for (const v of s.earlierVendorSessionIds ?? []) byVendorId.set(v, s.id)
  for (const s of sessions) if (s.vendorSessionId) byVendorId.set(s.vendorSessionId, s.id)
  const out = new Map<string, string>()
  for (const s of sessions) {
    if (s.nestedUnder !== undefined) {
      if (s.nestedUnder && s.nestedUnder !== s.id && ids.has(s.nestedUnder)) out.set(s.id, s.nestedUnder)
      // Chosen by hand, but the one chosen is gone from the list: back to where it would be.
      if (s.nestedUnder === '' || ids.has(s.nestedUnder)) continue
    }
    if (s.startedById && s.startedById !== s.id && ids.has(s.startedById)) out.set(s.id, s.startedById)
    else {
      const launcher = s.launchedFrom ? byVendorId.get(s.launchedFrom) : undefined
      if (launcher && launcher !== s.id) out.set(s.id, launcher)
    }
  }
  return out
}

/** The sessions put under another by hand ('' takes them out), unless that would put one under itself or under one of its own. */
export function setSessionsParent<T extends { sessions: Session[] }>(state: T, ids: readonly string[], parent: string): T {
  const chosen = new Set(ids)
  const parents = parentsInList(state.sessions)
  const under = (id: string) => {
    for (let at: string | undefined = parent, hops = 0; at && hops < 1000; at = parents.get(at), hops++) if (at === id) return true
    return false
  }
  if (parent && !state.sessions.some((s) => s.id === parent)) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => (chosen.has(s.id) && !(parent && under(s.id)) ? { ...s, nestedUnder: parent } : s)),
  }
}

/** The sessions in the order given, each one that was started by another (or put under it) in the list right under that one. */
export function nestStartedSessions<S extends Nestable>(sessions: readonly S[]): NestedSession<S>[] {
  const parents = parentsInList(sessions)
  const parentOf = (s: S) => parents.get(s.id)
  const under = new Map<string, S[]>()
  for (const s of sessions) {
    const parent = parentOf(s)
    if (parent) under.set(parent, [...(under.get(parent) ?? []), s])
  }
  const out: NestedSession<S>[] = []
  const placed = new Set<string>()
  const place = (s: S, depth: number) => {
    if (placed.has(s.id)) return
    placed.add(s.id)
    out.push({ session: s, child: depth > 0, depth })
    for (const c of under.get(s.id) ?? []) place(c, depth + 1)
  }
  for (const s of sessions) if (!parentOf(s)) place(s, 0)
  // Started by one another in a ring: none is a root, and none is lost.
  for (const s of sessions) place(s, 0)
  return out
}
