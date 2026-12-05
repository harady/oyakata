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

/** The sessions in the order given, each one that was started by another in the list right under that one. */
export function nestStartedSessions<S extends Pick<Session, 'id' | 'startedById' | 'vendorSessionId' | 'launchedFrom'>>(sessions: readonly S[]): NestedSession<S>[] {
  const ids = new Set(sessions.map((s) => s.id))
  const byVendorId = new Map(sessions.filter((s) => s.vendorSessionId).map((s) => [s.vendorSessionId!, s.id]))
  const parentOf = (s: S) => {
    if (s.startedById && s.startedById !== s.id && ids.has(s.startedById)) return s.startedById
    const launcher = s.launchedFrom ? byVendorId.get(s.launchedFrom) : undefined
    return launcher && launcher !== s.id ? launcher : undefined
  }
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
