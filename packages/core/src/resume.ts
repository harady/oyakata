// Resume after restart.
//
// A session remembers the vendor's own conversation ID once a conversation is
// known to exist. The next launch then resumes that conversation instead of
// starting a new one:
//
//   Claude Code  `claude --resume <id>`  (ID from its hooks, once a prompt was sent)
//   Codex        `codex resume <id>`     (ID from the session file Codex writes)
//   Grok Build   `grok --resume <id>`    (ID assigned by the app with `--session-id`)
//   OpenCode     `opencode --session <id>` (a copy of a chat made by ACP)
//   Antigravity  `agy --continue`        (the latest conversation in the session's folder,
//                                         once the session has worked: no ID to know; of
//                                         sessions in one folder, only the latest to work)
//
// Vendors without a resume command always start fresh.

import type { AppState, Session, VendorId } from './index.ts'
import { isCustomAgentId, vendorById } from './index.ts'
import { vendorAbilities, vendorSupports } from './vendorAbilities.ts'
import { launchOptionArgs, startLaunchOptions } from './launch.ts'
import type { AgentHookEvent } from './status.ts'

/** A UUID, the form of an ID that goes on a command line. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidVendorSessionId(id: unknown): id is string {
  return typeof id === 'string' && SESSION_ID.test(id)
}

const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

/** The conversation ID in saved sessions and ACP requests. */
export function isSessionConversationId(vendor: VendorId, id: unknown): id is string {
  if (vendor === 'opencode') return typeof id === 'string' && /^ses_[A-Za-z0-9]{1,100}$/.test(id)
  // Agents the app resumes or reads by ID on their own terms use UUIDs.
  if (!isCustomAgentId(vendor) && vendorAbilities(vendor)) return isValidVendorSessionId(id)
  // The others only get it back over ACP and name their sessions as they like (Kimi Code
  // `session_<uuid>`, goose `20260101_1`): kept when it is one plain word.
  return typeof id === 'string' && PLAIN_ID.test(id)
}

export function canResume(vendor: VendorId): boolean {
  return vendorSupports(vendor, 'resume')
}

export interface LaunchPlan {
  /** Command line to run in the session's shell. Empty starts a plain shell. */
  command: string
  /** True when the command continues an earlier conversation. */
  resumed: boolean
  /** A vendor session ID the app assigned for this launch and should store. */
  assignedId?: string
}

/**
 * Decides how to start a session. `newId` is a fresh UUID, used only by vendors
 * that let the app choose the conversation ID up front.
 */
export function planLaunch(
  session: Session,
  newId: string,
  env: { command?: string; platform?: string; sessions?: readonly Session[] } = {},
): LaunchPlan {
  const plan = planResume(session, newId, env.command ?? vendorById(session.vendor).command, env.sessions ?? [])
  if (!plan.command) return plan
  // Options go after `resume <id>` too: Codex takes them there as well. Its permission mode is
  // never looser than a person chose (see startLaunchOptions).
  const options = launchOptionArgs(session.vendor, startLaunchOptions(session), env.platform ?? 'linux')
  return options.length ? { ...plan, command: [plan.command, ...options].join(' ') } : plan
}

function planResume(session: Session, newId: string, base: string, sessions: readonly Session[]): LaunchPlan {
  const id = isSessionConversationId(session.vendor, session.vendorSessionId) && !session.clearedAt ? session.vendorSessionId : undefined
  switch (session.vendor) {
    case 'claude':
      if (id) return { command: `${base} --resume ${id}`, resumed: true }
      // A copy of another session's conversation, with an ID of its own (see continueInTerminal).
      if (isValidVendorSessionId(session.forkOf)) return { command: `${base} --resume ${session.forkOf} --fork-session`, resumed: true }
      return { command: base, resumed: false }
    case 'codex':
      if (id) return { command: `${base} resume ${id}`, resumed: true }
      // A copy of another session's conversation, under an ID of its own that is looked for as a
      // new conversation's is (see continueInTerminal).
      if (isValidVendorSessionId(session.forkOf)) return { command: `${base} fork ${session.forkOf}`, resumed: false }
      return { command: base, resumed: false }
    case 'grok':
      if (id) return { command: `${base} --resume ${id}`, resumed: true }
      if (!isValidVendorSessionId(newId)) return { command: base, resumed: false }
      // A copy of another session's conversation, under the new ID (see continueInTerminal).
      if (isValidVendorSessionId(session.forkOf)) return { command: `${base} --resume ${session.forkOf} --fork-session --session-id ${newId}`, resumed: true, assignedId: newId }
      return { command: `${base} --session-id ${newId}`, resumed: false, assignedId: newId }
    case 'opencode':
      return id ? { command: `${base} --session ${id}`, resumed: true } : { command: base, resumed: false }
    case 'antigravity':
      // One whose conversation is known (resumed from the History tab) goes back to it by its ID.
      if (id) return { command: `${base} --conversation ${id}`, resumed: true }
      // Else Antigravity continues the latest conversation of the folder it runs in (checked with
      // Antigravity CLI 1.5.20), and starts one when there is none.
      return continuesConversation(session, sessions) ? { command: `${base} --continue`, resumed: true } : { command: base, resumed: false }
    default:
      return { command: base, resumed: false }
  }
}

const folderKey = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/**
 * Whether starting the session again continues its conversation rather than a new one. An
 * Antigravity session continues the latest conversation of its folder, which is its own only if
 * it worked last of the Antigravity sessions there (`sessions`, the app's others); the rest start
 * anew, rather than all going into one conversation.
 */
export function continuesConversation(session: Session, sessions: readonly Session[] = []): boolean {
  if (session.vendor === 'antigravity') {
    const at = session.lastActiveAt
    if (!at) return false
    return !sessions.some((o) => o.id !== session.id && o.vendor === 'antigravity' && folderKey(o.cwd) === folderKey(session.cwd) && (o.lastActiveAt ?? 0) > at)
  }
  return Boolean(session.vendorSessionId) && !session.clearedAt && canResume(session.vendor)
}

/**
 * Claude Code only writes a conversation once a prompt is sent, so only hooks
 * that happen after a prompt prove that `--resume <id>` will find it. Its
 * idle reminder, for example, can fire before anything was said.
 */
const CONVERSATION_HOOKS = new Set(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'])

export function conversationIdFromHook(event: AgentHookEvent & { vendorSessionId?: string }): string | null {
  if (!CONVERSATION_HOOKS.has(event.name)) return null
  return isValidVendorSessionId(event.vendorSessionId) ? event.vendorSessionId : null
}

/**
 * Notes that a session cleared its conversation (`/clear`). Claude Code gives the new one its ID with
 * the next message; until then the one cleared is still known, and can be gone back to (undoClear).
 */
export function markCleared(state: AppState, sessionId: string, at: number): AppState {
  if (!state.sessions.some((s) => s.id === sessionId && s.vendor === 'claude' && s.vendorSessionId && !s.clearedAt)) return state
  return { ...state, sessions: state.sessions.map((s) => {
    if (s.id !== sessionId) return s
    // Nothing is left there to go on with.
    const { limitWait: _wait, clearedBy: _by, ...rest } = s
    return { ...rest, clearedAt: at }
  }) }
}

/** Goes back to the conversation a session cleared: started again, it resumes it. */
export function undoClear(state: AppState, sessionId: string): AppState {
  if (!state.sessions.some((s) => s.id === sessionId && s.clearedAt)) return state
  return { ...state, sessions: state.sessions.map((s) => {
    if (s.id !== sessionId) return s
    const { clearedAt: _undone, ...back } = s
    return back
  }) }
}

/** Whether a path can be that of a conversation carried from one machine to another (see Session.carried): a whole one, on the machine it is on. */
export function isCarriedRecord(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 4096 && /^(?:\/|[A-Za-z]:[\\/])[^\0\r\n]*\.jsonl$/.test(path)
}

/**
 * Stores (or with `null`, forgets) the vendor conversation ID of a session. Told of any, even the
 * same one, a session that had cleared its conversation is in one again.
 */
export function setVendorSessionId(state: AppState, sessionId: string, vendorSessionId: string | null): AppState {
  let changed = false
  const sessions = state.sessions.map((s) => {
    if (s.id !== sessionId || ((s.vendorSessionId ?? null) === vendorSessionId && !s.forkOf && !s.clearedAt)) return s
    if (vendorSessionId !== null && !isSessionConversationId(s.vendor, vendorSessionId)) return s
    changed = true
    const next: Session = { ...s }
    delete next.forkOf
    delete next.clearedAt
    // What was carried is of the conversation it goes on from (see Session.carried).
    if (s.vendorSessionId !== vendorSessionId) delete next.carried
    if (s.vendor === 'codex') delete next.forkAt
    // Who it was cleared for is of the conversation it now leaves.
    if (s.vendor === 'codex' && s.vendorSessionId && s.vendorSessionId !== vendorSessionId) delete next.clearedBy
    // The conversation it leaves is remembered: another one may have been launched from it.
    if (isValidVendorSessionId(s.vendorSessionId) && s.vendorSessionId !== vendorSessionId) {
      // The one its limit stopped is not the one it has now.
      delete next.limitWait
      next.earlierVendorSessionIds = [...(s.earlierVendorSessionIds ?? []).filter((v) => v !== s.vendorSessionId && v !== vendorSessionId), s.vendorSessionId].slice(-20)
    }
    if (vendorSessionId === null) delete next.vendorSessionId
    else next.vendorSessionId = vendorSessionId
    return next
  })
  return changed ? { ...state, sessions } : state
}

/** Has a session go on in a copy of its conversation, started next; the conversation itself is left as it is. */
export function goOnInCopy(state: AppState, sessionId: string, title: string): AppState {
  const sessions = state.sessions.map((s) => {
    if (s.id !== sessionId || !isValidVendorSessionId(s.vendorSessionId)) return s
    const { vendorSessionId: from, forkOf: _forkOf, forkAt: _forkAt, ...rest } = s
    return { ...rest, title, forkOf: from }
  })
  return sessions.some((s, i) => s !== state.sessions[i]) ? { ...state, sessions } : state
}

/**
 * Takes a chat-only Claude Code session back to before one of its messages, `after` being where
 * the conversation stood then (ChatUser's `after`; null: before the first). It goes on in a copy of
 * its conversation up to there, started next (see claudeStreamPlan); the conversation as it was is
 * left as it is, to be found in the history. Files are not changed.
 */
export function rewindConversation(state: AppState, sessionId: string, after: string | null): AppState {
  const sessions = state.sessions.map((s) => {
    if (s.id !== sessionId || s.vendor !== 'claude' || !s.chatOnly || !isValidVendorSessionId(s.vendorSessionId)) return s
    if (after !== null && !isValidVendorSessionId(after)) return s
    const { vendorSessionId: from, forkOf: _forkOf, forkAt: _forkAt, ...rest } = s
    // Before the first message there is nothing to copy: a new conversation.
    return after === null ? rest : { ...rest, forkOf: from, forkAt: after }
  })
  return sessions.some((s, i) => s !== state.sessions[i]) ? { ...state, sessions } : state
}

/**
 * Has Claude Code keep a copy of each file as a turn's edits change it, so they can be put back
 * (see claudeRewindFilesArgs): set only in the environment of the sessions the app starts, never
 * in the user's own settings. Claude Code keeps them on its own in a terminal; in its stream
 * mode, only with this set.
 */
export const CLAUDE_FILE_CHECKPOINTS_ENV = { CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1' } as const

/**
 * Arguments for `claude` that put a conversation's files back as they were when the user's
 * message `messageId` was sent (Claude Code's own rewind of files), and end. Null for what is not
 * an ID.
 */
export function claudeRewindFilesArgs(conversation: string, messageId: string): string[] | null {
  if (!isValidVendorSessionId(conversation) || !isValidVendorSessionId(messageId)) return null
  return ['-p', '--resume', conversation, '--rewind-files', messageId]
}

/**
 * Whether Claude Code left files as they are while it put the others back. It ends well all the same.
 * It leaves the files of the folder a conversation was in before it went on in another one.
 */
export function claudeLeftFiles(output: string): boolean {
  return /^Warning: \d+ tracked paths? /m.test(output)
}

/**
 * The files a line of a Claude Code conversation says it can put back: all those so far (a snapshot,
 * taken with each message), or one more, as Claude is about to edit it for the first time since.
 * `parent`: the folder it really is in, where Claude Code says; `path` alone can be relative.
 */
export function claudeTrackedFile(line: string): { path: string; parent?: string }[] {
  if (!line.includes('"type":"file-history-')) return []
  const one = (path: string, backup: unknown) => {
    const parent = (backup as { realParentDir?: unknown } | null)?.realParentDir
    return { path, ...(typeof parent === 'string' && parent ? { parent } : {}) }
  }
  try {
    const entry = JSON.parse(line) as { type?: unknown; trackingPath?: unknown; backup?: unknown; snapshot?: { trackedFileBackups?: Record<string, unknown> } }
    if (entry.type === 'file-history-delta') return typeof entry.trackingPath === 'string' ? [one(entry.trackingPath, entry.backup)] : []
    if (entry.type !== 'file-history-snapshot') return []
    return Object.entries(entry.snapshot?.trackedFileBackups ?? {}).map(([path, backup]) => one(path, backup))
  } catch {
    return []
  }
}

/**
 * What a line of a Claude Code conversation says of a worktree Claude entered by itself: true as
 * it goes in, false as it comes out, null for any other line. Resumed from another folder, such a
 * conversation goes back to that worktree.
 */
export function claudeWorktreeLine(line: string): boolean | null {
  if (!line.includes('"worktree-state"')) return null
  try {
    const entry = JSON.parse(line) as { type?: unknown; worktreeSession?: unknown }
    return entry.type === 'worktree-state' ? !!entry.worktreeSession : null
  } catch {
    return null
  }
}

/** Compares folders the way the OS does: slashes and, on Windows, case do not matter. */
export function sameFolder(a: string, b: string, platform: string): boolean {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return platform === 'win32' ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}

export interface CodexSessionMeta {
  id: string
  cwd: string
  /** Milliseconds since the epoch. */
  startedAt: number
}

/** Reads the first line of a Codex session file (`rollout-*.jsonl`). */
export function parseCodexSessionMeta(firstLine: string): CodexSessionMeta | null {
  let line: unknown
  try {
    line = JSON.parse(firstLine)
  } catch {
    return null
  }
  if (!line || typeof line !== 'object') return null
  const l = line as { type?: unknown; payload?: Record<string, unknown> }
  if (l.type !== 'session_meta' || !l.payload) return null
  const { id, cwd, timestamp } = l.payload
  const startedAt = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN
  if (!isValidVendorSessionId(id) || typeof cwd !== 'string' || Number.isNaN(startedAt)) return null
  return { id, cwd, startedAt }
}

/**
 * Picks the Codex conversation that a launch started: the earliest one in the
 * same folder that began after the launch and is not already taken by
 * another session.
 */
export function pickCodexSession(
  candidates: CodexSessionMeta[],
  launch: { cwd: string; startedAt: number },
  taken: ReadonlySet<string>,
  platform: string,
): CodexSessionMeta | null {
  // Allow a little clock slack between the app and the CLI.
  const from = launch.startedAt - 2000
  const matches = candidates
    .filter((c) => c.startedAt >= from && !taken.has(c.id) && sameFolder(c.cwd, launch.cwd, platform))
    .sort((x, y) => x.startedAt - y.startedAt)
  return matches[0] ?? null
}
