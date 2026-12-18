// Only the input path knows who asked. A prompt hook can also be the echo of a scheduled
// message, a restart or another session's words, including an unprefixed first message.
import { sessionReportOf } from './sessionSend.ts'
import type { SessionStatus } from './status.ts'

export type TurnSource = 'composer' | 'terminal' | 'phone' | 'answer' |
  'mail' | 'session-new' | 'schedule' | 'bot' | 'restart' | 'background'

export class DelegatedTurns {
  private readonly pending = new Map<string, symbol | 'restored'>()
  // Retain the previous marker for older builds. It never decides whether a reply is personal.
  private readonly agents = new Set<string>()

  asked(id: string): void {
    this.agents.add(id)
  }

  /** A person's input can join a running turn. Automatic input never claims one. */
  submitted(id: string, source: unknown): false | (() => boolean) {
    if (source !== 'composer' && source !== 'terminal' && source !== 'phone' && source !== 'answer') return false
    const previous = this.pending.get(id)
    const token = Symbol()
    const agent = this.agents.delete(id)
    this.pending.set(id, token)
    // A server can reject a request after the write. Only undo this submission, never a later one.
    return () => {
      if (this.pending.get(id) !== token) return false
      if (previous) this.pending.set(id, previous)
      else this.pending.delete(id)
      if (agent) this.agents.add(id)
      return true
    }
  }

  restore(id: string, pending: boolean, agent: boolean): void {
    if (pending) this.pending.set(id, 'restored')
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
    const completedAway = before === 'not-started' && (after === 'waiting' || after === 'quiet') && this.pending.get(id) === 'restored'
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
