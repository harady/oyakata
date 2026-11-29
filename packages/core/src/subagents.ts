// Subagents: agents an agent runs for part of its work, in the foreground or in the background.
// While one runs, it is listed under its session, so a session that reads as done is not taken
// for idle while its subagents are still at work. Claude Code says when each starts and stops
// (its SubagentStart and SubagentStop hooks); what it was asked to do is in its record, read
// once it has started.

import type { AgentHookEvent } from './status.ts'

export interface AgentChild {
  id: string
  /** Its kind, such as `general-purpose` or `Explore`. */
  type: string
  /** What it was asked to do, in a few words; empty until read from its record. */
  description: string
}

/** The subagents still running after a hook event. */
export function childrenAfter(list: readonly AgentChild[], event: AgentHookEvent): readonly AgentChild[] {
  if (event.name === 'SubagentStart' && event.agentId) {
    if (list.some((c) => c.id === event.agentId)) return list
    return [...list, { id: event.agentId, type: event.agentType ?? '', description: '' }]
  }
  if (event.name === 'SubagentStop' && event.agentId) {
    return list.some((c) => c.id === event.agentId) ? list.filter((c) => c.id !== event.agentId) : list
  }
  // The conversation ended (or was cleared): nothing of it runs on.
  if (event.name === 'SessionEnd') return list.length ? [] : list
  return list
}

/** A subagent's description, once read; one that stopped meanwhile stays gone. */
export function describeChild(list: readonly AgentChild[], id: string, description: string): readonly AgentChild[] {
  return list.some((c) => c.id === id && c.description !== description) ? list.map((c) => (c.id === id ? { ...c, description } : c)) : list
}

/**
 * Where Claude Code keeps a subagent's record: beside the conversation, in a folder named
 * after it. Null for anything else.
 */
export function subagentMetaPath(transcriptPath: string, agentId: string): string | null {
  if (!transcriptPath.endsWith('.jsonl') || !/^[A-Za-z0-9_-]{1,80}$/.test(agentId)) return null
  return `${transcriptPath.slice(0, -'.jsonl'.length)}/subagents/agent-${agentId}.meta.json`
}

/** What a subagent was asked to do, from its record; empty when it says nothing usable. */
export function subagentDescription(metaText: string): string {
  try {
    const meta: unknown = JSON.parse(metaText)
    const d = meta && typeof meta === 'object' ? (meta as { description?: unknown }).description : undefined
    return typeof d === 'string' ? d.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  } catch {
    return ''
  }
}
