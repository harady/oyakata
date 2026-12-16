// Which sessions are at work for another agent: asked by its message (`oyakata session send`, a
// first message from `oyakata session new`), or told what they asked for (a report, a watch). It
// stays so until a person speaks to it: a turn no one's words start (a command it left running has
// ended) is for whoever spoke last. The end of such a turn is news for the agents, not for the person: no notification of it, though the
// session is unread like any other that finished. What needs the person (a permission prompt, a
// question) still notifies, as does a turn a person's own prompt joins.

import { runsChatOnly } from './claudeStream.ts'
import type { Session } from './index.ts'
import { sessionReportOf } from './sessionSend.ts'
import type { SessionStatus } from './status.ts'

/**
 * Whether a person's own prompt to this session can be told from the app's: from its prompt hook
 * (Claude Code, Codex), or from what is sent to a chat with no terminal. Only such a session's turns
 * are ever taken as another agent's: kept quiet wrongly, a person's own turn would go unheard.
 */
export function promptsAreTold(session: Pick<Session, 'vendor' | 'chatOnly'>): boolean {
  return session.vendor === 'claude' || session.vendor === 'codex' || runsChatOnly(session)
}

export class DelegatedTurns {
  /** The sessions, each with how many prompts that read as a person's are still the other agent's. */
  private readonly sessions = new Map<string, number>()
  /**
   * The sessions with work in the background left by a turn of the person's. Until it is all done,
   * what they finish may be that work, so it is the person's whoever spoke last.
   */
  private readonly personsWork = new Set<string>()

  /**
   * Another agent's words were typed into a session, or it was started with them. `plain`: how many
   * of its prompts to come read as a person's all the same (a first message, given as it is).
   */
  asked(sessionId: string, plain = 0): void {
    this.sessions.set(sessionId, plain)
  }

  /** A prompt that reads as a person's was submitted: what the session does from here is theirs. */
  personPrompted(sessionId: string): void {
    const plain = this.sessions.get(sessionId)
    if (plain === undefined) return
    if (plain > 0) this.sessions.set(sessionId, plain - 1)
    else this.sessions.delete(sessionId)
  }

  /** A session's status changed: whether it was at work for another agent. */
  statusChanged(sessionId: string, before: SessionStatus, after: SessionStatus): boolean {
    if (after === 'background' && !this.sessions.has(sessionId)) this.personsWork.add(sessionId)
    const was = this.forAgent(sessionId)
    if (after === 'exited' || sessionReportOf(before, after) === 'finished') {
      this.personsWork.delete(sessionId)
      // A first message that was never told of: the next prompt that reads as a person's is one.
      if (this.sessions.has(sessionId)) this.sessions.set(sessionId, 0)
    }
    return was
  }

  /** Whether what a session does now is for another agent. */
  private forAgent(sessionId: string): boolean {
    return this.sessions.has(sessionId) && !this.personsWork.has(sessionId)
  }

  /** The sessions at work for another agent, or that last were, to be kept over a restart (each given back with `asked`). */
  kept(): string[] {
    return [...this.sessions.keys()].filter((id) => this.forAgent(id))
  }

  forget(sessionId: string): void {
    this.sessions.delete(sessionId)
    this.personsWork.delete(sessionId)
  }
}
