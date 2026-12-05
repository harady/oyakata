import { mergeAgentInfo, type AgentChild, type AgentInfo } from '@oyakata/core'

// --- Subagents ----------------------------------------------------------------------
// The subagents each session's agent runs now (see core's subagents), for the sidebar.

export const NO_CHILDREN: readonly AgentChild[] = []
const children = new Map<string, readonly AgentChild[]>()
const childListeners = new Set<() => void>()
let childrenChanges = 0

export function setChildren(id: string, list: readonly AgentChild[]): void {
  if (list === (children.get(id) ?? NO_CHILDREN)) return
  if (list.length) children.set(id, list)
  else children.delete(id)
  childrenChanges += 1
  for (const l of childListeners) l()
}

export function childrenOf(sessionId: string): readonly AgentChild[] {
  return children.get(sessionId) ?? NO_CHILDREN
}

/** Counts the changes, for useSyncExternalStore. */
export function childrenVersion(): number {
  return childrenChanges
}

/** Called whenever any session's subagents change. */
export function onChildren(listener: () => void): () => void {
  childListeners.add(listener)
  return () => childListeners.delete(listener)
}

// --- What an agent says about itself -------------------------------------------
// Its model, effort, permission mode, fast mode and context usage, as it reports them
// (see core's agentInfo). Reset at each start, so the first reading is what it began with.

type InfoListener = (sessionId: string, info: AgentInfo | undefined, before: AgentInfo | undefined) => void
const infos = new Map<string, AgentInfo>()
const infoListeners = new Set<InfoListener>()

export function setInfo(id: string, info: AgentInfo | undefined): void {
  const before = infos.get(id)
  if (info) infos.set(id, info)
  else infos.delete(id)
  for (const l of infoListeners) l(id, info, before)
}

export function mergeInfo(id: string, next: AgentInfo): void {
  const before = infos.get(id)
  const merged = mergeAgentInfo(before, next)
  if (JSON.stringify(merged) !== JSON.stringify(before)) setInfo(id, merged)
}

/** A new process, or the session gone: what it said about itself is forgotten. */
export function clearInfo(sessionId: string): void {
  if (infos.has(sessionId)) setInfo(sessionId, undefined)
}

export function infoOf(sessionId: string): AgentInfo | undefined {
  return infos.get(sessionId)
}

/** Called with what a session says about itself each time it changes, and what it said before. */
export function onInfo(listener: InfoListener): () => void {
  infoListeners.add(listener)
  return () => infoListeners.delete(listener)
}
