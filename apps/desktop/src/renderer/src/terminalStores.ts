import { mergeAgentInfo, type AgentChild, type AgentInfo } from '@oyakata/core'
import { createListeners } from './listeners'

// --- Subagents ----------------------------------------------------------------------
// The subagents each session's agent runs now (see core's subagents), for the sidebar.

export const NO_CHILDREN: readonly AgentChild[] = []
const children = new Map<string, readonly AgentChild[]>()
const childListeners = createListeners()
let childrenChanges = 0

export function setChildren(id: string, list: readonly AgentChild[]): void {
  if (list === (children.get(id) ?? NO_CHILDREN)) return
  if (list.length) children.set(id, list)
  else children.delete(id)
  childrenChanges += 1
  childListeners.tell()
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
  return childListeners.subscribe(listener)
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
  stoppedSkipping.delete(sessionId)
  forgetInfo(sessionId)
}

/** The agent or its process ended: what it said of itself goes, why it was stopped stays (see below). */
export function forgetInfo(sessionId: string): void {
  if (infos.has(sessionId)) setInfo(sessionId, undefined)
}

/**
 * Sessions stopped because their agent said it runs in the mode that never asks while the settings
 * forbid it (see AppSettings.allowSkippingPermissions). Forgotten when the session starts again.
 */
const stoppedSkipping = new Set<string>()

export function noteStoppedSkipping(sessionId: string): void {
  if (stoppedSkipping.has(sessionId)) return
  stoppedSkipping.add(sessionId)
  // A copy, so that what shows it draws again.
  const info = infos.get(sessionId)
  for (const l of infoListeners) l(sessionId, { ...info }, info)
}

export function stoppedForSkipping(sessionId: string): boolean {
  return stoppedSkipping.has(sessionId)
}

export function infoOf(sessionId: string): AgentInfo | undefined {
  return infos.get(sessionId)
}

/** Called with what a session says about itself each time it changes, and what it said before. */
export function onInfo(listener: InfoListener): () => void {
  infoListeners.add(listener)
  return () => infoListeners.delete(listener)
}
