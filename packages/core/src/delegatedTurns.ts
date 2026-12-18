// Only the input path knows who asked. A prompt hook can also be the echo of a scheduled
// message, a restart or another session's words, including an unprefixed first message.
import { sessionReportOf } from './sessionSend.ts'
import type { SessionStatus } from './status.ts'

export type TurnSource = 'composer' | 'terminal' | 'phone' | 'answer' |
  'mail' | 'session-new' | 'schedule' | 'bot' | 'restart' | 'background'

export class DelegatedTurns {
  private readonly pending = new Set<string>()
  // Retain the previous marker for older builds. It never decides whether a reply is personal.
  private readonly agents = new Set<string>()

  asked(id: string): void {
    this.agents.add(id)
  }

  /** A person's input can join a running turn. Automatic input never claims one. */
  submitted(id: string, source: unknown): boolean {
    if (source !== 'composer' && source !== 'terminal' && source !== 'phone' && source !== 'answer') return false
    this.agents.delete(id)
    this.pending.add(id)
    return true
  }

  restore(id: string, pending: boolean, agent: boolean): void {
    if (pending) this.pending.add(id)
    if (agent) this.agents.add(id)
  }

  /** One request covers the turn through questions and background work, never a later wake. */
  finished(id: string, before: SessionStatus, after: SessionStatus): boolean {
    if (after === 'exited') {
      this.pending.delete(id)
      return false
    }
    return sessionReportOf(before, after) === 'finished' && this.pending.delete(id)
  }

  pendingIds(): string[] {
    return [...this.pending]
  }

  kept(): string[] {
    return [...this.agents]
  }

  forget(id: string): void {
    this.pending.delete(id)
    this.agents.delete(id)
  }
}
