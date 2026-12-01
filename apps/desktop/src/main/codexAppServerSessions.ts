// Codex sessions run through `codex app-server` (see codexAppServer.ts in core), as the app's main
// process sees them: the Codex counterpart of claudeStreamSessions.ts.
//
// Such a session's process is a pipe in the session host, spoken to in JSON-RPC. The app opens
// the conversation (a new thread, or the session's own resumed), then starts a turn for each
// message (or adds it to the turn under way), and stops a turn when asked. The conversation still
// comes from the file Codex writes, its model and context from that file too (chatWatch.ts); what
// the protocol adds is read here:
//
//   - the reply as it is written and the end of a turn go to the page (\`stream:event\`, in the
//     shape Claude Code's stream gives them, so the chat follows both the same way);
//   - commands, file changes, additional permissions and questions become the chat's approvals, and the
//     user's answer goes back by the request's ID; anything else Codex asks is declined at once;
//   - the plan's limits go to the usage bar.

import { randomBytes } from 'node:crypto'
import {
  JsonLineSplitter,
  chatInput,
  codexInitializeLines,
  codexRequestLine,
  codexServerAnswerLine,
  codexServerApproval,
  codexServerDeclineLine,
  codexThreadOptions,
  codexUserInput,
  isCodexCompactCommand,
  parseCodexServerLine,
  type ChatAttachment,
  type ClaudeStreamEvent,
  type LaunchOptions,
} from '@oyakata/core'
import { holdStreamApproval, pendingApprovals, releaseSession } from './approvals'
import type { Terminal } from './sessionHost'
import type { CodexFollowUp, CodexFollowUpEdit } from '../shared/api'

interface CodexSession {
  p: Terminal
  lines: JsonLineSplitter
  nextId: number
  /** What each request the app sent does with its answer. */
  answers: Map<number | string, (result: unknown, error?: string) => void>
  /** A normal turn was sent and its start has not been acknowledged yet. */
  startingTurns: number
  /** A notification takes precedence over a start reply that was still in flight. */
  turnEvents: number
  threadId: string | null
  /** The turn under way, which a message joins and Stop ends. */
  turnId: string | null
  /** A separate operation, even before Codex identifies its turn. */
  compaction: { turnId?: string } | null
  compact: () => void
  /** Lines waiting for the thread to be open. */
  queued: string[]
  /** The reply being written, so a new one starts the page's afresh. */
  replyItem: string | null
  /**
   * A model, effort or permission chosen while it runs (see codexTurnOverrides), for the next turn
   * it starts: Codex takes them with a turn, and keeps them for the turns after.
   */
  nextTurn: Record<string, unknown>
  model?: string
  effort: string | null
  /** Unset until the user chooses a collaboration mode. */
  mode?: 'plan' | 'default'
  report: (event: ClaudeStreamEvent) => void
  followUps: CodexFollowUp[]
  nextFollowUp: number
  advanceFollowUps: boolean
  reportFollowUps: () => void
}

const sessions = new Map<string, CodexSession>()

export function isCodexServerSession(sessionId: string): boolean {
  return sessions.has(sessionId)
}

export interface CodexServerStart {
  cwd: string
  options?: LaunchOptions
  /** The session's conversation, to go on with; unset starts one. */
  resume?: string
  /** The app's version, which it gives Codex when it says who it is. */
  version: string
}

/**
 * A session's app-server started, or was taken up (`start` unset: it was opened before): returns
 * what to do with what it prints. `onThread` learns the conversation's ID; `onRateLimits` takes
 * the plan's limits.
 */
export function codexServerStarted(
  sessionId: string,
  p: Terminal,
  page: (channel: string, ...args: unknown[]) => void,
  start: CodexServerStart | null,
  onThread: (threadId: string) => void,
  onRateLimits: (rateLimits: unknown) => void,
  onFailed: (message: string) => void,
): (data: string) => void {
  const s: CodexSession = { p, lines: new JsonLineSplitter(), nextId: 1, answers: new Map(), startingTurns: 0, turnEvents: 0, threadId: null, turnId: null, compaction: null, compact, queued: [], replyItem: null, nextTurn: {}, model: start?.options?.model, effort: start?.options?.effort ?? null, report, followUps: [], nextFollowUp: 1, advanceFollowUps: false, reportFollowUps }
  sessions.set(sessionId, s)
  const write = (line: string) => p.write(line + '\n')
  const request = (method: string, params: Record<string, unknown>, then: (result: unknown, error?: string) => void) => {
    const id = s.nextId++
    s.answers.set(id, then)
    write(codexRequestLine(id, method, params))
  }
  function report(event: ClaudeStreamEvent): void {
    page('stream:event', sessionId, event)
  }
  function reportFollowUps(): void {
    page('codex:follow-ups-changed', sessionId, s.followUps)
  }
  const compactFailed = (message: string) => report({ kind: 'compaction-failed', message })
  function compact(): void {
    if (s.compaction) return
    if (!s.threadId) {
      compactFailed('Wait for Codex to open the conversation, then try again.')
      return
    }
    if (s.turnId || s.startingTurns) {
      compactFailed('Wait for the current turn to finish, then try again.')
      return
    }
    const compaction: NonNullable<CodexSession['compaction']> = {}
    s.compaction = compaction
    report({ kind: 'compaction', startedAt: Date.now() })
    request('thread/compact/start', { threadId: s.threadId }, (_result, error) => {
      if (error && s.compaction === compaction) {
        s.compaction = null
        compactFailed(error)
      }
    })
  }
  const opened = (threadId: string) => {
    s.threadId = threadId
    onThread(threadId)
    for (const line of s.queued.splice(0)) write(line.replace('"threadId":null', JSON.stringify({ threadId }).slice(1, -1)))
  }
  if (start) {
    const [hello, ready] = codexInitializeLines(s.nextId++, start.version, true)
    write(hello!)
    write(ready!)
    const thread = codexThreadOptions(start.cwd, start.options)
    const then = (result: unknown, error?: string) => {
      const openedThread = result as { thread?: { id?: unknown }; model?: unknown; reasoningEffort?: unknown } | undefined
      const id = openedThread?.thread?.id
      if (typeof openedThread?.model === 'string') s.model = openedThread.model
      if (typeof openedThread?.reasoningEffort === 'string' || openedThread?.reasoningEffort === null) s.effort = openedThread.reasoningEffort
      if (typeof id === 'string') opened(id)
      else onFailed(error ?? 'Codex did not open the conversation')
    }
    if (start.resume) request('thread/resume', { ...thread, threadId: start.resume }, then)
    else request('thread/start', thread, then)
  }
  return (data) => {
    if (sessions.get(sessionId) !== s) return
    for (const line of s.lines.push(data)) {
      for (const event of parseCodexServerLine(line)) {
        switch (event.kind) {
          case 'response': {
            const then = s.answers.get(event.id)
            s.answers.delete(event.id)
            then?.(event.result, event.error)
            break
          }
          case 'turn-start':
            if (event.threadId === s.threadId) s.turnEvents++
            s.turnId = event.turnId
            if (s.compaction && event.threadId === s.threadId) s.compaction.turnId ??= event.turnId
            break
          case 'turn-end': {
            if (event.threadId === s.threadId) s.turnEvents++
            if (s.turnId === event.turnId) s.turnId = null
            const compacted = s.compaction?.turnId === event.turnId && event.threadId === s.threadId
            if (compacted) s.compaction = null
            s.replyItem = null
            if (event.signInFailed) page('stream:event', sessionId, { kind: 'sign-in-failed' } satisfies ClaudeStreamEvent)
            const end: ClaudeStreamEvent = { kind: 'turn-end', isError: event.status === 'failed', interrupted: event.status === 'interrupted', subtype: event.status }
            page('stream:event', sessionId, end)
            if (compacted && event.status !== 'completed') {
              compactFailed(event.error ?? (event.status === 'interrupted' ? 'Compaction was interrupted.' : 'Codex could not finish compaction.'))
            }
            // What the turn asked and was not answered goes with it.
            releaseSession(sessionId)
            if (event.threadId === s.threadId && !compacted) {
              s.advanceFollowUps = event.status === 'completed'
              advanceFollowUps(sessionId, s)
            }
            break
          }
          case 'compacting':
            page('stream:event', sessionId, { kind: 'compacting', on: event.on } satisfies ClaudeStreamEvent)
            break
          case 'text-delta':
            if (s.replyItem !== event.itemId) {
              s.replyItem = event.itemId
              page('stream:event', sessionId, { kind: 'message-start', messageId: event.itemId } satisfies ClaudeStreamEvent)
            }
            page('stream:event', sessionId, { kind: 'text-delta', index: 0, text: event.text } satisfies ClaudeStreamEvent)
            break
          case 'approval':
          case 'permissions':
          case 'question': {
            const ask = event
            if (ask.kind === 'permissions' && (ask.threadId !== s.threadId || ask.turnId !== s.turnId)) {
              write(codexServerAnswerLine(ask, null))
              break
            }
            const approval = codexServerApproval(`codex-${randomBytes(8).toString('hex')}`, sessionId, ask)
            holdStreamApproval(approval, (answer) => {
              if (sessions.get(sessionId) === s) write(codexServerAnswerLine(ask, answer))
            })
            break
          }
          case 'unsupported-request':
            write(codexServerDeclineLine(event.rpcId, event.method))
            break
          case 'rate-limits':
            onRateLimits(event.rateLimits)
            break
          default:
        }
      }
    }
  }
}

/** Its process ended. What it asked is let go of. */
export function codexServerEnded(sessionId: string, p: Terminal): void {
  const s = sessions.get(sessionId)
  if (s?.p !== p) return
  sessions.delete(sessionId)
  if (s.followUps.length) {
    s.followUps = []
    s.reportFollowUps()
  }
  releaseSession(sessionId)
}

export function codexFollowUps(sessionId: string): CodexFollowUp[] {
  return sessions.get(sessionId)?.followUps ?? []
}

export function editCodexFollowUp(sessionId: string, edit: CodexFollowUpEdit): boolean {
  const s = sessions.get(sessionId)
  if (!s?.threadId) return false
  if (edit.kind === 'add') {
    if ((!edit.text.trim() && !edit.attachments.length) || s.followUps.length >= 20) return false
    s.followUps.push({ id: s.nextFollowUp++, text: edit.text, attachments: edit.attachments })
    s.reportFollowUps()
    advanceFollowUps(sessionId, s)
    return true
  }
  const at = s.followUps.findIndex(({ id }) => id === edit.id)
  const item = s.followUps[at]
  if (!item) return false
  if (edit.kind === 'send') return sendFollowUp(sessionId, s, at)
  if (edit.kind === 'delete') s.followUps.splice(at, 1)
  else if (edit.kind === 'edit') {
    if (!edit.text.trim() && !item.attachments.length) return false
    s.followUps[at] = { ...item, text: edit.text }
  } else if (edit.kind === 'move') {
    const to = at + edit.by
    if (to < 0 || to >= s.followUps.length) return false
    s.followUps.splice(at, 1)
    s.followUps.splice(to, 0, item)
  }
  s.reportFollowUps()
  return true
}

function advanceFollowUps(sessionId: string, s: CodexSession): void {
  if (s.advanceFollowUps && !s.turnId && !s.startingTurns && s.followUps.length) sendFollowUp(sessionId, s, 0)
}

function sendFollowUp(sessionId: string, s: CodexSession, at: number): boolean {
  if (s.startingTurns || s.compaction || pendingApprovals().some((request) => request.sessionId === sessionId)) return false
  const item = s.followUps[at]!
  const sent = codexServerSend(sessionId, item.text, item.attachments, () => {
    s.advanceFollowUps = false
    s.followUps.splice(Math.min(at, s.followUps.length), 0, item)
    s.reportFollowUps()
  })
  if (!sent) return false
  s.followUps.splice(at, 1)
  s.reportFollowUps()
  return true
}

export function codexPlanMode(sessionId: string, toggle: boolean): { enabled: boolean; error?: string } {
  const s = sessions.get(sessionId)
  const enabled = s?.mode === 'plan'
  if (!toggle) return { enabled }
  if (!s?.threadId || !s.model) return { enabled, error: 'Wait for Codex to open the conversation, then try again.' }
  if (s.turnId || s.startingTurns || s.compaction) return { enabled, error: 'Wait for the current turn to finish, then try again.' }
  s.mode = enabled ? 'default' : 'plan'
  s.report({ kind: 'codex-plan-mode', enabled: !enabled })
  return { enabled: !enabled }
}

/**
 * Sends a message from the chat: a new turn, or more for the turn under way. Images go by their
 * paths; other files are named at its top. False when the session does not run.
 */
export function codexServerSend(sessionId: string, text: string, attachments: readonly ChatAttachment[], onRejected?: () => void): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  if (!onRejected && isCodexCompactCommand(text, attachments.length)) {
    s.compact()
    return true
  }
  if (s.compaction) return false
  const images = attachments.filter((a) => a.image).map((a) => a.path)
  const named = attachments.filter((a) => !a.image).map((a) => a.path)
  const body = chatInput([...named, text].filter((x) => x.trim()).join('\n')) ?? ''
  if (!body && !images.length) return false
  const input = codexUserInput(body, images)
  const id = s.nextId++
  // A message joining the turn under way cannot change it; the options chosen go with the next.
  const model = typeof s.nextTurn.model === 'string' ? s.nextTurn.model : s.model
  const effort = typeof s.nextTurn.effort === 'string' ? s.nextTurn.effort : s.effort
  // The mode's settings take precedence over separate model and effort fields.
  const collaborationMode = s.mode && model ? { mode: s.mode, settings: { model, reasoning_effort: effort, developer_instructions: null } } : undefined
  const params = s.turnId ? { threadId: s.threadId, input, expectedTurnId: s.turnId } : { ...s.nextTurn, threadId: s.threadId, input, collaborationMode }
  if (!s.turnId) {
    s.advanceFollowUps = false
    s.nextTurn = {}
    s.startingTurns++
    const turnEvents = s.turnEvents
    s.answers.set(id, (result, error) => {
      s.startingTurns--
      if (error) {
        onRejected?.()
        if (collaborationMode) s.report({ kind: 'codex-plan-mode', enabled: s.mode === 'plan', error })
        return
      }
      s.model = model ?? s.model
      s.effort = effort
      const turn = (result as { turn?: { id?: unknown; status?: unknown } } | undefined)?.turn
      if (turnEvents === s.turnEvents && turn?.status === 'inProgress' && typeof turn.id === 'string') s.turnId ??= turn.id
      advanceFollowUps(sessionId, s)
    })
  } else if (onRejected) s.answers.set(id, (_result, error) => { if (error) onRejected() })
  const line = codexRequestLine(id, s.turnId ? 'turn/steer' : 'turn/start', params)
  // Before the conversation is open, the message waits for it.
  if (s.threadId) s.p.write(line + '\n')
  else s.queued.push(line)
  return true
}

/**
 * A model, effort or permission chosen while the session runs: it goes with the next turn, and
 * the turn under way goes on as it was (starting the session again would end it with nothing to
 * say so). False when the session does not run.
 */
export function codexServerSetTurnOptions(sessionId: string, overrides: Record<string, unknown>): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  s.nextTurn = { ...s.nextTurn, ...overrides }
  return true
}

/** Stops the turn under way. */
export function codexServerInterrupt(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s || !s.threadId || !s.turnId) return false
  s.p.write(codexRequestLine(s.nextId++, 'turn/interrupt', { threadId: s.threadId, turnId: s.turnId }) + '\n')
  return true
}
