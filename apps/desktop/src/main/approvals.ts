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
import { parseClaudeHookPayload, parsePermissionRequest, permissionReply, plainHere, type ApprovalAnswer, type ApprovalRequest } from '@oyakata/core'

/** For a hook's request only. Stays inside the hook's own timeout (see `claudeHookSettings`). */
export const HOLD_MS = 9 * 60_000

interface Pending {
  request: ApprovalRequest
  /** Used only here to match a Claude hook to an open card, never sent to the phone. */
  agentId?: string
  /** Gives the answer to the agent: the hook's reply, or a line to its stream. No answer: none given. */
  answer: (answer: ApprovalAnswer | null) => void
  timer?: ReturnType<typeof setTimeout>
}

const pending = new Map<string, Pending>()
let notify: {
  request: (r: ApprovalRequest) => void
  cleared: (id: string, sessionId: string) => void
  /** A file as a path in the session's folder, when it is surely there (see approvalPlace.ts). */
  place?: (sessionId: string, file: string) => Promise<string | null>
  /** The session's folder, when it is known. */
  folder?: (sessionId: string) => string | undefined
} | null = null
interface ApprovalAgent { name: string; description?: string }
const agents = new Map<string, Map<string, ApprovalAgent>>()

/** Hooks and stream requests can arrive in either order. Refresh the same card, including in a group. */
export function noteApprovalAgent(sessionId: string, agentId: string, type: string): void {
  const name = type.replace(/\s+/g, ' ').trim()
  const children = agents.get(sessionId) ?? new Map<string, ApprovalAgent>()
  if (children.get(agentId)?.name === name || (!name && children.has(agentId))) return
  children.set(agentId, { ...children.get(agentId), name })
  agents.set(sessionId, children)
  if (name) refreshAgent(sessionId, agentId)
}

export function describeApprovalAgent(sessionId: string, agentId: string, description: string): void {
  const child = agents.get(sessionId)?.get(agentId)
  if (!child || child.description === description) return
  child.description = description
  refreshAgent(sessionId, agentId)
}

export function forgetApprovalAgent(sessionId: string, agentId?: string): void {
  const children = agents.get(sessionId)
  if (agentId) children?.delete(agentId)
  if (!agentId || !children?.size) agents.delete(sessionId)
}

function attributed(request: ApprovalRequest, agentId?: string): ApprovalRequest {
  const child = agentId && agents.get(request.sessionId)?.get(agentId)
  if (!child || !child.name) return request
  return { ...request, subagent: child.description ? `${child.name} · ${child.description}` : child.name }
}

function refreshAgent(sessionId: string, agentId: string): void {
  let changed = false
  for (const p of pending.values()) {
    if (p.request.sessionId !== sessionId || p.agentId !== agentId) continue
    p.request = attributed(p.request, agentId)
    changed = true
  }
  const shown = changed && visibleRequest(sessionId)
  if (shown) notify?.request(shown)
}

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

/** The card is there at once with the whole path of its file, and says the short one when that is known. */
async function placeFile(id: string): Promise<void> {
  const asked = pending.get(id)?.request
  const inFolder = asked?.file && (await notify?.place?.(asked.sessionId, asked.file))
  const p = pending.get(id)
  if (!inFolder || !p) return
  p.request = { ...p.request, inFolder }
  const shown = visibleRequest(p.request.sessionId)
  if (shown) notify?.request(shown)
}

/** Only the oldest unanswered request in each session is offered for a decision. */
function firstPending(sessionId: string): Pending | undefined {
  for (const p of pending.values()) if (p.request.sessionId === sessionId) return p
}

/** Questions, plans and a Yes that lasts beyond this one time require their own answers, never one for a list of requests. */
const ownAnswer = (request: ApprovalRequest): boolean => !!(request.questions || request.mcpAsk || request.plan !== undefined || request.planText !== undefined
  || request.yesLabel || request.answerInTerminal || !request.viaStream)

function visibleRequest(sessionId: string): ApprovalRequest | undefined {
  const first = firstPending(sessionId)?.request
  if (!first || ownAnswer(first)) return first
  const following: ApprovalRequest[] = []
  for (const { request } of pending.values()) {
    if (request === first || request.sessionId !== sessionId) continue
    // Questions, plans and a lasting Yes require their own answers, even if more approvals follow them.
    if (ownAnswer(request)) break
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
  const hook = options.waitsForChat ? undefined : parseClaudeHookPayload('PermissionRequest', body)
  const agentId = hook?.agentId
  if (agentId && hook?.agentType) noteApprovalAgent(sessionId, agentId, hook.agentType)
  const card = settled(attributed(request, agentId), notify.folder?.(sessionId))
  pending.set(request.id, { request: card, agentId, answer: (a) => reply(permissionReply(request, a)), timer })
  gone(() => dropApproval(request.id))
  notify.request(card)
  void placeFile(request.id)
  return true
}

/** What hangs on the session's folder, settled: whether Yes is plain, and whether the folder a command runs in is another. */
function settled(request: ApprovalRequest, folder: string | undefined): ApprovalRequest {
  const card = plainHere(request, folder)
  if (!card.runsIn) return card
  // The same folder as the session's, compared as plainHere compares them, says nothing the card does not.
  const probe: Pick<ApprovalRequest, 'plainYes' | 'plainWhere'> = { plainWhere: { at: card.runsIn } }
  const here = plainHere(probe, folder).plainYes
  if (!here) return card
  const { runsIn: _, ...rest } = card
  return rest
}

/**
 * Takes something an agent's stream asks (see claudeStreamApproval): shown like a hook's request,
 * answered through `answer`. No terminal shows it too and no hook's deadline applies, so it waits
 * for the person however long that takes. Concurrent calls each wait for a decision of their own,
 * even when their chat is in the background.
 */
export function holdStreamApproval(request: ApprovalRequest, answer: (answer: ApprovalAnswer | null) => void, agentId?: string): void {
  pending.set(request.id, { request: settled(attributed(request, agentId), notify?.folder?.(request.sessionId)), agentId, answer })
  const shown = visibleRequest(request.sessionId)
  if (shown) notify?.request(shown)
  void placeFile(request.id)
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

/** Every question is let go, answered with nothing; but those of `staying` sessions are left as leaveAll leaves them. */
export function releaseAll(staying?: ReadonlySet<string>): void {
  for (const [id, p] of [...pending]) removePending(id, staying?.has(p.request.sessionId) ? undefined : (item) => item.answer(null), false)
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
