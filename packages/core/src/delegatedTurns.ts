// Only the input path knows who asked. A prompt hook can also be the echo of a scheduled
// message, a restart or another session's words, including an unprefixed first message.
import { sessionReportOf } from './sessionSend.ts'
import type { SessionStatus } from './status.ts'

export type TurnSource = 'composer' | 'terminal' | 'phone' | 'answer' |
  'mail' | 'session-new' | 'schedule' | 'bot' | 'restart' | 'background'

/**
 * Who has spoken in a session's conversation, as far as `session send --clear` needs: the sessions
 * whose messages came after anything a person typed, and whether a person has typed in it at all
 * (known only for one seen from its start). Nothing known of one: a person may have.
 */
export interface ConversationTalk {
  after: string[]
  agentsOnly?: true
}

const PERSONS = new Set<unknown>(['composer', 'terminal', 'phone', 'answer'])

export class ConversationTalks {
  private readonly talks = new Map<string, ConversationTalk>()

  /** Something was typed in by `source`: only what a person typed counts here. */
  submitted(id: string, source: unknown): boolean {
    if (!PERSONS.has(source)) return false
    const was = this.talks.get(id)
    if (was && !was.after.length && !was.agentsOnly) return false
    this.talks.set(id, { after: [] })
    return true
  }

  /** A message of the session `from` went in. */
  sent(id: string, from: string): void {
    const was = this.talks.get(id)
    if (was?.after.includes(from)) return
    this.talks.set(id, { ...was, after: [...(was?.after ?? []), from].slice(-50) })
  }

  /** Its conversation is a new one, with nothing said in it. */
  fresh(id: string): void {
    this.talks.set(id, { after: [], agentsOnly: true })
  }

  /** Whether nothing a person typed would be lost that `from` has not already written after. */
  mayClear(id: string, from: string): boolean {
    const talk = this.talks.get(id)
    return !!talk && (talk.agentsOnly === true || talk.after.includes(from))
  }

  /** As saved. What is known already is newer. */
  restore(id: string, talk: ConversationTalk): void {
    if (!this.talks.has(id)) this.talks.set(id, talk)
  }

  kept(): Record<string, ConversationTalk> {
    return Object.fromEntries(this.talks)
  }

  forget(id: string): void {
    this.talks.delete(id)
  }
}

/** A talk as read from a saved state, or nothing when it is not one. */
export function savedTalk(value: unknown): ConversationTalk | undefined {
  const t = value as Partial<ConversationTalk> | null
  if (!t || !Array.isArray(t.after)) return
  return { after: t.after.filter((x): x is string => typeof x === 'string' && x.length <= 200).slice(-50), ...(t.agentsOnly === true ? { agentsOnly: true as const } : {}) }
}

export class DelegatedTurns {
  private readonly pending = new Map<string, { count: number; restored: boolean; wasAgent: boolean }>()
  // Retain the previous marker for older builds. It never decides whether a reply is personal.
  private readonly agents = new Set<string>()

  asked(id: string): void {
    this.agents.add(id)
  }

  /** A person's input can join a running turn. Automatic input never claims one. */
  submitted(id: string, source: unknown): false | (() => boolean) {
    if (source !== 'composer' && source !== 'terminal' && source !== 'phone' && source !== 'answer') return false
    const turn = this.pending.get(id) ?? { count: 0, restored: false, wasAgent: false }
    if (this.agents.delete(id)) turn.wasAgent = true
    turn.count++
    this.pending.set(id, turn)
    // Steering requests can be rejected in either order. Each rollback removes just its own
    // contribution, and only while the same turn is pending.
    let rejected = false
    return () => {
      if (rejected || this.pending.get(id) !== turn) return false
      rejected = true
      if (--turn.count > 0) return false
      this.pending.delete(id)
      if (turn.wasAgent) this.agents.add(id)
      return true
    }
  }

  restore(id: string, pending: boolean, agent: boolean): void {
    if (pending) this.pending.set(id, { count: 1, restored: true, wasAgent: false })
    if (agent) this.agents.add(id)
  }

  /** One request covers the turn through questions and background work, never a later wake. */
  finished(id: string, before: SessionStatus, after: SessionStatus): boolean {
    if (after === 'exited') {
      this.pending.delete(id)
      return false
    }
    // A retained host may have finished while the app was closed. Its initial idle snapshot
    // only completes a request already saved on disk, never one submitted during startup.
    const completedAway = before === 'not-started' && (after === 'waiting' || after === 'quiet') && this.pending.get(id)?.restored
    return (completedAway || sessionReportOf(before, after) === 'finished') && this.pending.delete(id)
  }

  pendingIds(): string[] {
    return [...this.pending.keys()]
  }

  kept(): string[] {
    return [...this.agents]
  }

  forget(id: string): void {
    this.pending.delete(id)
    this.agents.delete(id)
  }
}
