// The subagents Claude Code's hooks tell of: what each was asked to do, and those that ended unsaid.

import { readFile, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { isNetworkPath, subagentDescription, subagentMetaPath } from '@oyakata/core'
import type { AgentEvent } from '../shared/api'
import { SubagentEnds } from '../shared/subagentEnds'
import { describeApprovalAgent, forgetApprovalAgent } from './approvals'
import { send } from './mainContext'

/**
 * A subagent the agent stopped sends no `SubagentStop`: the agent is told in its record instead.
 * Per session, the subagents that started and the record where the news of them comes.
 */
export const watchedSubagents = new Map<string, { ends: SubagentEnds; running: Set<string> }>()

export function noteSubagentStarted(sessionId: string, agentId: string, transcriptPath: string): void {
  if (!isAbsolute(transcriptPath) || isNetworkPath(transcriptPath)) return
  let w = watchedSubagents.get(sessionId)
  if (!w || w.ends.path !== transcriptPath) {
    w = { ends: new SubagentEnds(transcriptPath), running: new Set() }
    watchedSubagents.set(sessionId, w)
  }
  w.running.add(agentId)
}

/** Whatever the session's hooks say next, the record may now tell of a subagent that ended. */
export function stopEndedSubagents(sessionId: string): void {
  const w = watchedSubagents.get(sessionId)
  if (!w?.running.size) return
  for (const agentId of w.ends.take()) {
    if (!w.running.delete(agentId)) continue
    forgetApprovalAgent(sessionId, agentId)
    send('agent:event', { name: 'SubagentStop', sessionId, agentId } as AgentEvent)
  }
}

/**
 * What a subagent that just started was asked to do, from its record beside the conversation.
 * The record may be written a moment after the start, so it is looked for a few times.
 */
export async function describeSubagent(sessionId: string, agentId: string, transcriptPath: string): Promise<void> {
  // Another computer's files are never looked at.
  const path = isAbsolute(transcriptPath) && !isNetworkPath(transcriptPath) ? subagentMetaPath(transcriptPath, agentId) : null
  if (!path) return
  for (const wait of [0, 500, 2000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    try {
      if ((await stat(path)).size > 64 * 1024) return
      const description = subagentDescription(await readFile(path, 'utf8'))
      if (description) {
        describeApprovalAgent(sessionId, agentId, description)
        return send('agent:child-described', sessionId, agentId, description)
      }
    } catch {
      // Not written yet.
    }
  }
}
