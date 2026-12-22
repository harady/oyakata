// Only the input path knows who asked. A prompt hook can also be the echo of a scheduled
// message, a restart or another session's words, including an unprefixed first message.
import { sessionReportOf } from './sessionSend.ts'
import type { SessionStatus } from './status.ts'

export type TurnSource = 'composer' | 'terminal' | 'phone' | 'answer' |
  'mail' | 'session-new' | 'schedule' | 'bot' | 'restart' | 'background'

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
