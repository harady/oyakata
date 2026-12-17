// Permission prompts held open while the chat view shows them.
//
// Claude Code's `PermissionRequest` hook is an HTTP request the app answers
// when the user clicks in the chat (see core/approval.ts). The terminal shows
// the same prompt at the same time, and the first answer wins. A request is
// released with no decision when the session moves on (the user answered in
// the terminal), when it stops, or after HOLD_MS, so Claude Code never waits
// on the app. What an agent asks in its stream is shown nowhere else, so it
// has no such limit: it stays until a person answers, the agent takes it back,
// or its turn or process ends (see holdStreamApproval).
//
// Codex answers the same way, but shows its own prompt only after the hook
// has answered (`waitsForChat`). Such a question is held only while the
// window says the session is shown as a chat (`setChatsShown`), and let go
// (no decision) as soon as it is not, so the prompt then appears in the
// terminal. A minimized window still counts as showing it.

import { randomBytes } from 'node:crypto'
import { parsePermissionRequest, permissionReply, type ApprovalAnswer, type ApprovalRequest } from '@oyakata/core'

/** For a hook's request only. Stays inside the hook's own timeout (see `claudeHookSettings`). */
export const HOLD_MS = 9 * 60_000

interface Pending {
  request: ApprovalRequest
  /** Gives the answer to the agent: the hook's reply, or a line to its stream. No answer: none given. */
  answer: (answer: ApprovalAnswer | null) => void
  timer?: ReturnType<typeof setTimeout>
}

const pending = new Map<string, Pending>()
let notify: { request: (r: ApprovalRequest) => void; cleared: (id: string, sessionId: string) => void } | null = null

export function onApprovals(handlers: NonNullable<typeof notify>): void {
  notify = handlers
  for (const request of pendingApprovals()) handlers.request(request)
}

/** Sessions the window shows as a chat now. */
let chatsShown = new Set<string>()

/**
 * The window's list of sessions shown as a chat. Questions that only a chat
 * shows (`waitsForChat`) are let go for the sessions no longer in it; an
 * empty list (the window went away or reloaded) lets them all go.
 */
export function setChatsShown(sessionIds: readonly string[]): void {
  chatsShown = new Set(sessionIds)
  for (const [id, p] of pending) if (p.request.waitsForChat && !chatsShown.has(p.request.sessionId)) finish(id, null)
}

/** Only the oldest unanswered request in each session is offered for a decision. */
function firstPending(sessionId: string): Pending | undefined {
  for (const p of pending.values()) if (p.request.sessionId === sessionId) return p
}

function visibleRequest(sessionId: string): ApprovalRequest | undefined {
  const first = firstPending(sessionId)?.request
  if (!first || first.questions || first.plan !== undefined || first.answerInTerminal || !first.viaStream) return first
  const following: ApprovalRequest[] = []
  for (const { request } of pending.values()) {
    if (request === first || request.sessionId !== sessionId) continue
    // Questions and plans require their own answers, even if more approvals follow them.
    if (request.questions || request.plan !== undefined || request.answerInTerminal || !request.viaStream) break
    following.push(request)
  }
  return following.length ? { ...first, followingApprovals: following } : first
}

function removePending(id: string, sendAnswer?: (p: Pending) => void, advance = true): boolean {
  const p = pending.get(id)
  if (!p) return false
  const shown = firstPending(p.request.sessionId) === p
  pending.delete(id)
  clearTimeout(p.timer)
  sendAnswer?.(p)
  if (shown) notify?.cleared(id, p.request.sessionId)
  if (advance) {
    const next = visibleRequest(p.request.sessionId)
    if (next) notify?.request(next)
  }
  return true
}

function finish(id: string, answer: ApprovalAnswer | null): boolean {
  return removePending(id, (p) => p.answer(answer))
}

/**
 * Takes a permission request from the hook server. Returns false when it is
 * not one the chat can show; the server then answers at once with no decision.
 */
export function holdApproval(
  sessionId: string,
  body: unknown,
  reply: (body: string) => void,
  gone: (cb: () => void) => void,
  options: { waitsForChat?: boolean; viaStream?: boolean } = {},
): boolean {
  if (!sessionId || !notify) return false
  const parsed = parsePermissionRequest(randomBytes(8).toString('hex'), sessionId, body)
  if (!parsed) return false
  // Held only where a chat shows it; otherwise the agent's own prompt must appear in its terminal.
  if (options.waitsForChat && (parsed.answerInTerminal || !chatsShown.has(sessionId))) return false
  // In the stream mode everything the user answers is asked in the stream too, at the same time
  // (checked with Claude Code 2.1.332), and only the stream takes a question's answers: the hook
  // is let go at once, and the stream's request is the one shown (see claudeStreamSessions.ts).
  if (options.viaStream) return false
  const request: ApprovalRequest = options.waitsForChat ? { ...parsed, waitsForChat: true } : parsed
  // A session asks one thing at a time; an older question is settled by now.
  releaseSession(sessionId)
  const timer = setTimeout(() => finish(request.id, null), HOLD_MS)
  pending.set(request.id, { request, answer: (a) => reply(permissionReply(request, a)), timer })
  gone(() => dropApproval(request.id))
  notify.request(request)
  return true
}

/**
 * Takes something an agent's stream asks (see claudeStreamApproval): shown like a hook's request,
 * answered through `answer`. No terminal shows it too and no hook's deadline applies, so it waits
 * for the person however long that takes. Concurrent calls each wait for a decision of their own,
 * even when their chat is in the background.
 */
export function holdStreamApproval(request: ApprovalRequest, answer: (answer: ApprovalAnswer | null) => void): void {
  pending.set(request.id, { request, answer })
  const shown = visibleRequest(request.sessionId)
  if (shown) notify?.request(shown)
}

/** The user clicked in the chat. False when the question was already settled. */
export function answerApproval(id: string, answer: ApprovalAnswer): boolean {
  const p = pending.get(id)
  if (!p || firstPending(p.request.sessionId) !== p) return false
  return finish(id, answer)
}

/** The agent no longer waits for an answer: its hook hung up, or its stream took the question back. */
export function dropApproval(id: string): void {
  removePending(id)
}

/** Nobody will answer this one any more: its agent is told so. */
export function releaseApproval(id: string): void {
  finish(id, null)
}

/**
 * The session moved on or stopped: its questions were answered elsewhere. `hooksOnly`: what its
 * stream asked stays. A hook says the session moved on, but it may come after the stream asked
 * (they arrive apart): what the stream asked goes only when its turn or its process ends.
 */
export function releaseSession(sessionId: string, options: { hooksOnly?: boolean } = {}): void {
  for (const [id, p] of pending) {
    if (p.request.sessionId !== sessionId || (options.hooksOnly && p.request.viaStream)) continue
    removePending(id, (item) => item.answer(null), false)
  }
}

export function releaseAll(): void {
  for (const id of [...pending.keys()]) removePending(id, (p) => p.answer(null), false)
}

/**
 * The app goes and leaves the sessions running (see leaveSessionHost): what they asked is left
 * unanswered, for the app that takes them up to ask again. A chat's agent says what it still waits
 * for (see claudeStreamSessions.ts and codexAppServerSessions.ts); a hook's request is let go by the
 * host, and the agent's own screen asks it.
 */
export function leaveAll(): void {
  for (const id of [...pending.keys()]) removePending(id, undefined, false)
}

/** Questions still open, for a window that loads after they arrived. */
export function pendingApprovals(): ApprovalRequest[] {
  const sessions = new Set(Array.from(pending.values(), (p) => p.request.sessionId))
  return Array.from(sessions, (id) => visibleRequest(id)!)
}

/** Hook events after which a session's open question has been answered. */
export const SETTLING_EVENTS = new Set([
  'PostToolUse',
  'PostToolUseFailure',
  'UserPromptSubmit',
  'Stop',
  'StopFailure',
  'SessionEnd',
  // Codex: the turn was stopped (Esc, which also declines its approval prompt).
  'Interrupt',
])
