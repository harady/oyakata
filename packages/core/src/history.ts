// Past conversations, read from the files the agents' own CLIs keep, so one begun anywhere (in the
// app or out of it) can be found and resumed: Claude Code's `<config>/projects/<folder>/<id>.jsonl`,
// Codex's `<home>/sessions/YYYY/MM/DD/rollout-*.jsonl`, Grok Build's
// `<GROK_HOME>/sessions/<folder>/<id>/` (summary.json, and chat_history.jsonl for what was said),
// and Antigravity's `antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`, listed with
// its folder and title in `antigravity-cli/cache/conversation_metadata.json`.
//
// These files run to gigabytes, so only a piece of each is read: its head (the conversation's ID,
// the folder it was begun in, the first thing asked) and its tail (the latest title, branch and
// question). The files are only added to, so what the head says stays: when a file grows, only its
// tail needs reading again. Claude Code writes a conversation's title (its own, or one given with
// /rename) again and again as it goes, so the tail has the latest one; Codex keeps the names of
// its conversations in a file of their own (`session_index.jsonl`).

import { parseClaudeTranscriptLine, type ChatEntry } from './chat.ts'
import { parseCodexRolloutLine } from './codexChat.ts'
import { codexRolloutInfo } from './agentInfo.ts'
import { defaultTitle, type AppState, type Session, type SessionView, type VendorId } from './index.ts'
import { accountOfFolder } from './accounts.ts'
import { takeOutOfArchive } from './archivedWorkbenches.ts'
import { farConversationHeld } from './farConversations.ts'
import { newId } from './ids.ts'
import { cleanName } from './names.ts'
import { isHere, placePlatform } from './place.ts'
import { isSessionConversationId, isValidVendorSessionId, planLaunch } from './resume.ts'
import { vendorsWith } from './vendorAbilities.ts'
import { newSessionViewFields } from './settings.ts'
import { isFolderIn, type SessionWorktree } from './worktrees.ts'

/** Agents whose past conversations are asked of the agent itself (ACP `session/list`), not read from files. */
export const ASKED_HISTORY_VENDORS = ['opencode', 'kimi'] as const
export const HISTORY_VENDORS = [...vendorsWith('history'), ...ASKED_HISTORY_VENDORS]
export type HistoryVendor = (typeof HISTORY_VENDORS)[number]

/** Whether the History tab lists this agent's conversations. */
export function isHistoryVendor(vendor: VendorId): vendor is HistoryVendor {
  return HISTORY_VENDORS.some((known) => known === vendor)
}

/**
 * What is known of a session's conversation, for saying what removing the session leaves: 'one' it
 * has; 'maybe' one, when an agent the History tab lists worked here without its ID being known (as
 * Antigravity, which goes on with its folder's conversation); null when there is none to speak of.
 */
export function conversationOf(session: Pick<Session, 'vendor' | 'vendorSessionId' | 'lastActiveAt'>): 'one' | 'maybe' | null {
  if (session.vendorSessionId) return 'one'
  return isHistoryVendor(session.vendor) && session.lastActiveAt ? 'maybe' : null
}

/** A past conversation, as its file says. */
export interface PastConversation {
  vendor: HistoryVendor
  /** The vendor's own ID for it: what resuming it takes. */
  id: string
  /** Its file (read again, more of it, for its details). */
  file: string
  /** The folder it was begun in, where resuming it runs. */
  cwd: string
  /** The branch it was on last. */
  branch?: string
  title: string
  /** The title it has itself, when it is listed under the name of its session (see withSessionNames). */
  ownTitle?: string
  /** The first thing asked and the latest (cut short): what a search looks in, beside the title. */
  firstPrompt: string
  lastPrompt?: string
  createdAt: number
  /** When its file last changed. */
  updatedAt: number
  /** The name of the scheduled task that began it (a run of a schedule, not a person asking). */
  scheduledTask?: string
  /** The ID of the conversation that started it, when its file says so. */
  parent?: string
  /** The folder of the account it was had with, when not the usual one (see accounts.ts). */
  accountFolder?: string
  /** On another machine it was carried to: the file it is in there (see Session.carried). */
  carried?: string
}

/** Whether the app can read a listed conversation itself: one the agent only listed, or one on another machine, has no file here. */
export const pastHasRecord = (c: Pick<PastConversation, 'file'>): boolean => !/^(acp|far):/.test(c.file)

/** What the head of a conversation's file says. `done`: all of it was found (else more of the head may tell). */
export interface PastHead {
  id: string
  cwd: string
  branch: string
  createdAt: number
  first: string
  done: boolean
  /** No one had this conversation: a tool ran the agent (`codex exec`), or the agent one of its own. */
  noOnes?: true
  scheduledTask?: string
  /** The conversation that started this one (Claude Code's own record, when another session launched it). */
  parent?: string
}

// Codex runs no person talks with: `codex exec` (run by tools and scripts, most of them told what to
// do by another program), its subagents, and the threads it runs for itself.
const CODEX_UNTALKED_SOURCES = new Set(['exec', 'subagent', 'internal'])
const CODEX_UNTALKED_THREADS = new Set(['subagent', 'guardian_review', 'memory_consolidation'])
function codexUntalked(meta: Obj): boolean {
  const source = meta.source
  const tag = typeof source === 'string' ? source : source && typeof source === 'object' ? (Object.keys(source)[0] ?? '') : ''
  return CODEX_UNTALKED_SOURCES.has(tag) || CODEX_UNTALKED_THREADS.has(str(meta.thread_source))
}

/** What the tail of a conversation's file says. */
export interface PastTail {
  id: string
  title: string
  branch: string
  last: string
}

/** How much of a prompt is kept with a conversation, for its row and for searching. */
export const HISTORY_PREVIEW_CHARS = 240
const TITLE_CHARS = 96

/**
 * The whole lines of a piece of a file: of its head, all but a last line cut off; of its tail,
 * all but a first one. `whole`: the piece is the whole file.
 */
export function wholeLines(text: string, from: 'head' | 'tail', whole = false): string[] {
  const lines = text.split(/\r?\n/)
  if (!whole) {
    if (from === 'head') lines.pop()
    else lines.shift()
  }
  return lines.filter((l) => l.trim() !== '')
}

type Obj = Record<string, unknown>
const parse = (line: string): Obj | null => {
  try {
    const o = JSON.parse(line) as unknown
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Obj) : null
  } catch {
    return null
  }
}
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const timeOf = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) || 0 : 0)
/** Text cut short to one line of at most `n` characters. */
const oneLine = (text: string, n: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat
}
/** What the person asked, in the entries of a line, if it is a prompt of theirs. */
const promptIn = (entries: readonly ChatEntry[]): string => {
  for (const e of entries) {
    if (e.kind !== 'user') continue
    const text = e.text.trim()
    if (text) return text
    if (e.images.length) return '[image]'
  }
  return ''
}
// Most lines are tool calls and their results, some of them large: a line is only parsed when its
// start says it may be one looked for (its kind comes first, or near it).
const looksLike = (line: string, ...marks: string[]) => {
  const start = line.slice(0, 400)
  return marks.some((m) => start.includes(m))
}
const CLAUDE_PROMPT = ['"type":"user"', '"type":"attachment"']
/** A scheduled task's run starts with its name in a tag: `<scheduled-task name="…">` (the quotes escaped in the file). */
const scheduledTaskIn = (line: string): string => {
  if (!looksLike(line, '"type":"user"') || !line.includes('<scheduled-task name=')) return ''
  // Only as the very start of the message's text (its first text block): the same tag quoted in a
  // sentence, or in a later block, is a person's words.
  const message = parse(line)?.message
  const content = message && typeof message === 'object' ? (message as Obj).content : undefined
  const first = typeof content === 'string' ? content : Array.isArray(content) ? (content as Obj[]).find((b) => b?.type === 'text')?.text : undefined
  return typeof first === 'string' ? (/^\s*<scheduled-task name="([^"]{1,200})"/.exec(first)?.[1]?.trim() ?? '') : ''
}
/** A conversation another one started has a record of that at its head: `{"type":"derived-from","sessions":[{"id":…,"via":"launch"}]}`. */
const derivedFromIn = (line: string): string => {
  if (!looksLike(line, '"type":"derived-from"')) return ''
  const sessions = parse(line)?.sessions
  if (!Array.isArray(sessions)) return ''
  // A fork, a clear and a compaction name their source the same way: only a launch is "started by".
  const found = sessions.find((x): x is Obj => !!x && typeof x === 'object' && (x as Obj).type === 'claude_code_session' && (x as Obj).via === 'launch' && isValidVendorSessionId((x as Obj).id))
  return found ? (found.id as string) : ''
}
const CODEX_PROMPT = ['"role":"user"']
const promptOf = (vendor: HistoryVendor, line: string): string =>
  looksLike(line, ...(vendor === 'claude' ? CLAUDE_PROMPT : CODEX_PROMPT)) ? promptIn(vendor === 'claude' ? parseClaudeTranscriptLine(line) : parseCodexRolloutLine(line)) : ''

/** What the head of a conversation's file says. */
export function pastHead(vendor: HistoryVendor, head: string, whole: boolean): PastHead {
  const out: PastHead = { id: '', cwd: '', branch: '', createdAt: 0, first: '', done: false }
  for (const line of wholeLines(head, 'head', whole)) {
    if (vendor === 'codex' && !out.id) {
      if (!looksLike(line, '"type":"session_meta"')) continue
      const o = parse(line)
      const meta = o?.payload && typeof o.payload === 'object' ? (o.payload as Obj) : {}
      out.id = [meta.id, meta.session_id].find(isValidVendorSessionId) ?? ''
      out.cwd = str(meta.cwd)
      out.createdAt = timeOf(meta.timestamp) || timeOf(o?.timestamp)
      out.branch = meta.git && typeof meta.git === 'object' ? str((meta.git as Obj).branch) : ''
      if (codexUntalked(meta)) return { ...out, done: true, noOnes: true }
      continue
    }
    if (vendor === 'claude' && !(out.id && out.cwd && out.createdAt)) {
      const o = parse(line)
      if (o && o.isSidechain !== true) {
        if (!out.id && isValidVendorSessionId(o.sessionId)) out.id = o.sessionId as string
        if (!out.cwd) out.cwd = str(o.cwd)
        if (!out.createdAt) out.createdAt = timeOf(o.timestamp)
        if (!out.branch && str(o.gitBranch) !== 'HEAD') out.branch = str(o.gitBranch)
      }
    }
    if (vendor === 'claude' && !out.scheduledTask && !out.first) out.scheduledTask = scheduledTaskIn(line)
    if (vendor === 'claude' && !out.parent && !out.first) out.parent = derivedFromIn(line)
    if (!out.first) out.first = promptOf(vendor, line)
    if (out.id && out.cwd && out.first) break
  }
  out.done = Boolean(out.id && out.cwd && out.first) || whole
  return out
}

/** What the tail of a conversation's file says: the latest of each, from its end. */
export function pastTail(vendor: HistoryVendor, tail: string, whole: boolean): PastTail {
  const out: PastTail = { id: '', title: '', branch: '', last: '' }
  const lines = wholeLines(tail, 'tail', whole)
  if (vendor === 'codex') {
    for (let i = lines.length - 1; i >= 0 && !out.last; i--) out.last = promptOf('codex', lines[i]!)
    return out
  }
  let ai = ''
  for (let i = lines.length - 1; i >= 0 && !(out.title && out.branch && out.last); i--) {
    const line = lines[i]!
    if (looksLike(line, '"type":"custom-title"', '"type":"ai-title"')) {
      const o = parse(line)
      if (!out.title && o?.type === 'custom-title') out.title = str(o.customTitle).trim()
      if (!ai && o?.type === 'ai-title') ai = str(o.aiTitle).trim()
      continue
    }
    if (!out.branch || !out.id) {
      const branch = /"gitBranch":"([^"]+)"/.exec(line)?.[1] ?? ''
      if (!out.branch && branch && branch !== 'HEAD') out.branch = branch
      const id = /"sessionId":"([0-9a-f-]{36})"/i.exec(line)?.[1] ?? ''
      if (!out.id && isValidVendorSessionId(id)) out.id = id
    }
    if (!out.last) out.last = promptOf('claude', line)
  }
  out.title ||= ai
  return out
}

/**
 * What a file's head and tail say, with no more of it than `pastConversation` takes: thousands of
 * them are kept. The copy holds nothing of the text it was read from, which a part cut out of a
 * string would keep whole.
 */
export function pastKept(head: PastHead, tail: PastTail): { head: PastHead; tail: PastTail } {
  const last = tail.last === head.first ? '' : oneLine(tail.last, HISTORY_PREVIEW_CHARS)
  return JSON.parse(JSON.stringify({ head: { ...head, first: oneLine(head.first, HISTORY_PREVIEW_CHARS) }, tail: { ...tail, last } })) as { head: PastHead; tail: PastTail }
}

/** A conversation from what its file's head and tail say; null when none was had in it. */
export function pastConversation(
  vendor: HistoryVendor,
  file: string,
  head: PastHead,
  tail: PastTail,
  updatedAt: number,
  names: ReadonlyMap<string, string> = new Map(),
): PastConversation | null {
  const id = head.id || tail.id
  const title = (vendor === 'codex' ? names.get(id) : tail.title) ?? ''
  if (head.noOnes || !isValidVendorSessionId(id) || !head.cwd || !(head.first || title)) return null
  const firstPrompt = oneLine(head.first, HISTORY_PREVIEW_CHARS)
  const lastPrompt = tail.last && tail.last !== head.first ? oneLine(tail.last, HISTORY_PREVIEW_CHARS) : ''
  const branch = tail.branch || head.branch
  return {
    vendor,
    id,
    file,
    cwd: head.cwd,
    ...(branch ? { branch } : {}),
    // Untitled, it is called by what was asked first.
    title: oneLine(title, TITLE_CHARS) || oneLine(head.first, TITLE_CHARS),
    firstPrompt,
    ...(lastPrompt ? { lastPrompt } : {}),
    ...(head.scheduledTask ? { scheduledTask: head.scheduledTask } : {}),
    ...(head.parent ? { parent: head.parent } : {}),
    createdAt: head.createdAt || updatedAt,
    updatedAt,
  }
}

/** A conversation of Claude Code from the head and the tail of its file. */
export function pastClaudeConversation(file: string, head: string, tail: string, whole: boolean, updatedAt: number): PastConversation | null {
  return pastConversation('claude', file, pastHead('claude', head, whole), pastTail('claude', whole ? head : tail, whole), updatedAt)
}

/** A conversation of Codex from the head and the tail of its file, named as Codex names it. */
export function pastCodexConversation(file: string, head: string, tail: string, whole: boolean, updatedAt: number, names: ReadonlyMap<string, string> = new Map()): PastConversation | null {
  return pastConversation('codex', file, pastHead('codex', head, whole), pastTail('codex', whole ? head : tail, whole), updatedAt, names)
}

/** The names Codex keeps for its conversations (`session_index.jsonl`): the latest of each. */
export function codexThreadNames(text: string): Map<string, string> {
  const names = new Map<string, { name: string; at: number }>()
  for (const line of wholeLines(text, 'head', true)) {
    const o = parse(line)
    const id = str(o?.id)
    const name = str(o?.thread_name).trim()
    if (!id || !name) continue
    const at = timeOf(o?.updated_at)
    const had = names.get(id)
    if (!had || at >= had.at) names.set(id, { name, at })
  }
  return new Map([...names].map(([id, v]) => [id, v.name]))
}

/** Use the Codex conversation name until the user gives the tab its own name. */
export function applyCodexThreadNames(state: AppState, entries: readonly (readonly [string, string])[]): AppState {
  if (!entries.length) return state
  const names = new Map(entries)
  const sessions = state.sessions.map((session) => {
    if (session.vendor !== 'codex' || session.draft || session.titleSince || !session.vendorSessionId) return session
    // Older CLI and scheduled sessions did not mark explicit names. Keep existing
    // names of unknown origin unless they are the vendor-and-folder default.
    if (!session.titleTracksCodex && session.title !== defaultTitle(session.vendor, session.cwd)) return session
    const title = cleanName(names.get(session.vendorSessionId) ?? '')
    return title && title !== session.title ? { ...session, title, titleTracksCodex: true as const } : session
  })
  return sessions.some((session, i) => session !== state.sessions[i]) ? { ...state, sessions } : state
}

/**
 * A conversation of Grok Build, from its summary.json (its ID, folder, title, branch and times) and
 * the head of its chat_history.jsonl (`file`, read again for its details): the first thing asked.
 */
export function pastGrokConversation(file: string, summary: string, head: string, whole: boolean, updatedAt: number): PastConversation | null {
  const o = parse(summary.trim())
  const info = o?.info && typeof o.info === 'object' ? (o.info as Obj) : {}
  const id = str(info.id)
  const cwd = str(info.cwd)
  const first = firstPromptOf('grok', head, whole, HISTORY_PREVIEW_CHARS * 4)
  const title = str(o?.generated_title).trim() || str(o?.session_summary).trim()
  // A run no one talked with (`grok -p`, run by tools and scripts) is no conversation to go back to.
  if (o?.session_kind === 'headless') return null
  if (!isValidVendorSessionId(id) || !cwd || !(first || title)) return null
  const branch = str(o?.head_branch)
  return {
    vendor: 'grok',
    id,
    file,
    cwd,
    ...(branch ? { branch } : {}),
    title: oneLine(title, TITLE_CHARS) || oneLine(first, TITLE_CHARS),
    firstPrompt: oneLine(first, HISTORY_PREVIEW_CHARS),
    createdAt: timeOf(o?.created_at) || updatedAt,
    updatedAt,
  }
}

/** An Antigravity conversation as its CLI lists it (cache/conversation_metadata.json). */
export interface AntigravityListed {
  id: string
  /** Its folder, as the file URI says it (`file:///C:/work` is `C:/work`; the caller makes it a path). */
  cwd: string
  title: string
  updatedAt: number
}

/**
 * The conversations Antigravity's CLI lists, with their folders and titles: those of its CLI (the
 * same list holds its editor's), none it keeps for itself, none with no folder.
 */
export function antigravityListed(metadata: string): AntigravityListed[] {
  const o = parse(metadata.trim())
  const all = o?.conversations && typeof o.conversations === 'object' ? (o.conversations as Obj) : {}
  const out: AntigravityListed[] = []
  for (const [key, value] of Object.entries(all)) {
    const entry = value && typeof value === 'object' ? (value as Obj) : {}
    const summary = entry.summary && typeof entry.summary === 'object' ? (entry.summary as Obj) : {}
    const id = str(summary.ID) || key
    if (!isValidVendorSessionId(id) || summary.Internal === true || entry.is_internal === true) continue
    if (summary.AppDataDir !== undefined && summary.AppDataDir !== 'antigravity-cli') continue
    const uri = Array.isArray(summary.WorkspaceURIs) ? str(summary.WorkspaceURIs[0]) : ''
    if (!uri.startsWith('file://')) continue
    let cwd = ''
    try {
      cwd = decodeURIComponent(uri.slice('file://'.length))
    } catch {
      continue
    }
    // `/C:/work` on Windows: the drive comes first.
    if (/^\/[A-Za-z]:/.test(cwd)) cwd = cwd.slice(1)
    if (!cwd) continue
    out.push({ id, cwd, title: str(summary.Title).trim(), updatedAt: timeOf(summary.UpdatedAt) || timeOf(entry.last_modified_time) })
  }
  return out
}

/**
 * A conversation of Antigravity, as its CLI lists it, with the head of its transcript.jsonl (`file`,
 * read again for its details): the first thing asked, and when.
 */
export function pastAntigravityConversation(listed: AntigravityListed, file: string, head: string, whole: boolean, updatedAt: number): PastConversation | null {
  const first = firstPromptOf('antigravity', head, whole, HISTORY_PREVIEW_CHARS * 4)
  if (!(first || listed.title)) return null
  let createdAt = 0
  for (const line of wholeLines(head, 'head', whole)) {
    createdAt = timeOf(parse(line)?.created_at)
    if (createdAt) break
  }
  return {
    vendor: 'antigravity',
    id: listed.id,
    file,
    cwd: listed.cwd,
    title: oneLine(listed.title, TITLE_CHARS) || oneLine(first, TITLE_CHARS),
    firstPrompt: oneLine(first, HISTORY_PREVIEW_CHARS),
    createdAt: createdAt || updatedAt,
    updatedAt: Math.max(updatedAt, listed.updatedAt),
  }
}

/** A turn of a past conversation, for its details. */
export interface PastTurn {
  who: 'user' | 'agent'
  text: string
}

export interface PastConversationDetails {
  firstPrompt: string
  turns: PastTurn[]
  folderThere: boolean
  model?: string
  messageCount?: number
}

export interface PastTranscript {
  text: string
  truncated: boolean
}
const TURN_CHARS = 1200

/**
 * A turn in a line of Grok Build's chat_history.jsonl or Antigravity's transcript.jsonl: what the
 * person asked (Grok marks a prompt of theirs with its index; Antigravity calls it the user's input),
 * or what the agent answered. Null for anything else (the system's words, reminders, tools).
 */
function turnOfLine(vendor: 'grok' | 'antigravity', line: string): PastTurn | null {
  if (vendor === 'grok' ? !looksLike(line, '"type":"user"', '"type":"assistant"') : !looksLike(line, '"type":"USER_INPUT"', '"type":"PLANNER_RESPONSE"')) return null
  const o = parse(line)
  if (!o) return null
  if (vendor === 'grok') {
    if (o.type === 'assistant') return str(o.content).trim() ? { who: 'agent', text: str(o.content).trim() } : null
    if (o.type !== 'user' || typeof o.prompt_index !== 'number') return null
    const text = (Array.isArray(o.content) ? o.content : []).map((p) => (p && typeof p === 'object' ? str((p as Obj).text) : '')).join('\n')
    const asked = (/<user_query>([\s\S]*?)<\/user_query>/.exec(text)?.[1] ?? text).trim()
    return asked ? { who: 'user', text: asked } : null
  }
  if (o.type === 'PLANNER_RESPONSE') return str(o.content).trim() ? { who: 'agent', text: str(o.content).trim() } : null
  const text = str(o.content)
  const asked = (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(text)?.[1] ?? text).trim()
  return asked ? { who: 'user', text: asked } : null
}

/** The first thing asked, in full (up to `limit` characters), from the head of a conversation's file. */
export function firstPromptOf(vendor: HistoryVendor, head: string, whole: boolean, limit = 20_000): string {
  if (vendor === 'grok' || vendor === 'antigravity') {
    for (const line of wholeLines(head, 'head', whole)) {
      const turn = turnOfLine(vendor, line)
      if (turn?.who === 'user') return turn.text.length > limit ? `${turn.text.slice(0, limit)}…` : turn.text
    }
    return ''
  }
  for (const line of wholeLines(head, 'head', whole)) {
    if (!looksLike(line, ...(vendor === 'claude' ? CLAUDE_PROMPT : CODEX_PROMPT))) continue
    const text = promptIn(vendor === 'claude' ? parseClaudeTranscriptLine(line) : parseCodexRolloutLine(line))
    if (text) return text.length > limit ? `${text.slice(0, limit)}…` : text
  }
  return ''
}

/** How far past the end of a turn its last lines may be dated: the agent's clock and ours differ by a few ms. */
export const TURN_END_SLACK_MS = 1000

/** The line's own time, or NaN when it gives none. */
function lineTime(line: string): number {
  const o = parse(line)
  return o ? Date.parse(str(o.timestamp) || str(o.created_at)) : NaN
}

/**
 * Drops the lines after `until` from the end of `lines`, with a little slack (the answer that ended
 * the turn may be dated a few ms after it) that never reaches into the next turn: lines from a
 * question asked after `until` on do not count.
 */
function cutAfter(vendor: HistoryVendor, lines: string[], until: number): void {
  let keep = lines.length
  while (keep > 0 && !(lineTime(lines[keep - 1]!) <= until + TURN_END_SLACK_MS)) keep--
  // Within the slack: stop at a question that came after `until`.
  for (let i = keep - 1; i >= 0 && !(lineTime(lines[i]!) <= until); i--) {
    const entries = vendor === 'grok' || vendor === 'antigravity' ? [turnOfLine(vendor, lines[i]!)] : vendor === 'claude' ? parseClaudeTranscriptLine(lines[i]!) : parseCodexRolloutLine(lines[i]!)
    if (entries.some((e) => e && ('who' in e ? e.who === 'user' : e.kind === 'user'))) keep = i
  }
  lines.length = keep
}

/**
 * The latest turns of a conversation (at most `count`, the oldest first), from the tail of its
 * file, each cut to `chars` characters. With `until`, the latest as of that time.
 */
export function latestTurnsOf(vendor: HistoryVendor, tail: string, whole: boolean, count = 6, chars = TURN_CHARS, until?: number): PastTurn[] {
  const turns: PastTurn[] = []
  const lines = wholeLines(tail, 'tail', whole)
  // Lines with no time of their own lie among later ones too: they go with them.
  if (until !== undefined) cutAfter(vendor, lines, until)
  if (vendor === 'grok' || vendor === 'antigravity') {
    for (let i = lines.length - 1; i >= 0 && turns.length < count; i--) {
      const turn = turnOfLine(vendor, lines[i]!)
      if (turn) turns.push({ ...turn, text: turn.text.length > chars ? `${turn.text.slice(0, chars)}…` : turn.text })
    }
    return turns.reverse()
  }
  for (let i = lines.length - 1; i >= 0 && turns.length < count; i--) {
    const entries = vendor === 'claude' ? parseClaudeTranscriptLine(lines[i]!) : parseCodexRolloutLine(lines[i]!)
    for (let j = entries.length - 1; j >= 0 && turns.length < count; j--) {
      const e = entries[j]!
      const text = e.kind === 'user' || (e.kind === 'text' && !e.update) ? e.text.trim() : ''
      if (!text) continue
      turns.push({ who: e.kind === 'user' ? 'user' : 'agent', text: text.length > chars ? `${text.slice(0, chars)}…` : text })
    }
  }
  return turns.reverse()
}

/** Metadata available in the details sample. A partial transcript cannot give a total. */
export function pastConversationMetadata(vendor: HistoryVendor, tail: string, whole: boolean): Pick<PastConversationDetails, 'model' | 'messageCount'> {
  const lines = wholeLines(tail, 'tail', whole)
  let model = vendor === 'codex' ? codexRolloutInfo(lines)?.model : undefined
  let messageCount: number | undefined = whole ? 0 : undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (vendor === 'claude' && !model && looksLike(line, '"type":"assistant"')) {
      const message = parse(line)?.message as Obj | undefined
      const candidate = str(message?.model)
      if (candidate && candidate !== '<synthetic>') model = candidate
    }
    if (messageCount === undefined) {
      if (model || vendor !== 'claude') break
      continue
    }
    const hasMessage = vendor === 'grok' || vendor === 'antigravity' ? !!turnOfLine(vendor, line)
      : (vendor === 'claude' ? parseClaudeTranscriptLine(line) : parseCodexRolloutLine(line))
        .some((entry) => (entry.kind === 'user' || (entry.kind === 'text' && !entry.update)) && entry.text.trim())
    if (hasMessage) messageCount++
  }
  return { ...(model ? { model: oneLine(model, 120) } : {}), ...(messageCount === undefined ? {} : { messageCount }) }
}

/** Whether a conversation is found by what was typed: its title, folder, branch, or what was asked. */
export function pastConversationMatches(c: PastConversation, query: string): boolean {
  const words = query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = [c.title, c.ownTitle ?? '', c.cwd, c.branch ?? '', c.firstPrompt, c.lastPrompt ?? '', c.vendor].join('\n').normalize('NFC').toLowerCase()
  return words.every((w) => text.includes(w))
}

/** Whether a conversation was had in one of the folders (or in a folder in one); null is everywhere. */
export function pastConversationIn(c: PastConversation, folders: readonly string[] | null): boolean {
  return folders === null || folders.some((f) => isFolderIn(c.cwd, f))
}

/**
 * The names people gave the sessions of the app, by the conversation each holds (`<vendor>:<id>`), an
 * archived one's too. Only those chosen after it began (Session.titleSince): any other may be the
 * conversation's own title as it was, which its record may have changed since.
 */
export function sessionNames(sessions: readonly Session[], isBots: (session: Session) => boolean): Map<string, string> {
  const names = new Map<string, string>()
  for (const s of sessions) {
    if (s.draft || !s.vendorSessionId || !s.titleSince) continue
    // Each conversation of a bot starts under the bot's name: told apart by their own titles, unless renamed since.
    if (s.titleSince === s.createdAt && isBots(s)) continue
    const key = `${s.vendor}:${s.vendorSessionId}`
    if (!s.archived || !names.has(key)) names.set(key, s.title)
  }
  return names
}

/**
 * Past conversations, each under the name its session was given: a chat with no terminal has no way to
 * be told its name, nor have most agents, so their records keep the title they began with.
 */
export function withSessionNames(list: readonly PastConversation[], names: ReadonlyMap<string, string>): PastConversation[] {
  return list.map((c) => {
    const name = names.get(`${c.vendor}:${c.id}`)
    return name === undefined || name === c.title ? c : { ...c, title: name, ownTitle: c.title }
  })
}

/** The session in the app that holds a conversation already, if any. */
export function sessionOfConversation(state: AppState, vendor: HistoryVendor, id: string): Session | undefined {
  return state.sessions.find((s) => !s.draft && s.vendor === vendor && s.vendorSessionId === id)
}

/**
 * A past conversation, resumed: the session that holds it already (brought back when archived), or
 * a new one that resumes it where it was had. The caller shows it.
 */
export function resumePastConversation(
  state: AppState,
  c: Pick<PastConversation, 'vendor' | 'id' | 'cwd' | 'title'> & Partial<Pick<PastConversation, 'parent' | 'accountFolder' | 'carried' | 'updatedAt'>> & { worktree?: SessionWorktree },
  id: string = newId('s'),
  view?: SessionView,
): { state: AppState; session: Session; existing: boolean } | null {
  if (!isSessionConversationId(c.vendor, c.id) || !c.cwd) return null
  const had = sessionOfConversation(state, c.vendor, c.id)
  if (had) {
    const back = had.archived ? takeOutOfArchive(state, [had.id]) : state
    const session = back.sessions.find((s) => s.id === had.id) ?? had
    if (had.archived && view === 'terminal') {
      const { view: _view, chatOnly: _chatOnly, ...terminal } = session
      return { state: { ...back, sessions: back.sessions.map((s) => s.id === had.id ? terminal : s) }, session: terminal, existing: true }
    }
    return { state: back, session, existing: true }
  }
  const account = accountOfFolder(state.settings, c.vendor, c.accountFolder)
  // Only a chat can load it when no command of the agent resumes it (Kimi Code): a terminal would start a new one.
  const byCommand = planLaunch({ id, vendor: c.vendor, cwd: c.cwd, title: '', createdAt: 0, vendorSessionId: c.id }, id).resumed
  const session: Session = {
    id,
    vendor: c.vendor,
    cwd: c.cwd,
    title: c.title.trim() || c.id.slice(0, 8),
    createdAt: Date.now(),
    vendorSessionId: c.id,
    ...(account ? { account } : {}),
    ...(c.parent && c.parent !== c.id && isValidVendorSessionId(c.parent) ? { launchedFrom: c.parent } : {}),
    ...(c.vendor === 'codex' ? { titleTracksCodex: true } : {}),
    ...newSessionViewFields(state.settings, c.vendor, byCommand ? view : 'chat'),
    ...(c.worktree ? { worktree: c.worktree } : {}),
    // Something was said in it: removed again before anything more is, it is still kept for the history.
    ...(!isHere(c.cwd) && c.updatedAt ? { lastActiveAt: c.updatedAt } : {}),
    // Read from that file there, by a chat only (see Session.carried).
    ...(c.carried ? { carried: c.carried } : {}),
  }
  return { state: { ...farConversationHeld(state, session), sessions: [...state.sessions, session] }, session, existing: false }
}

/** A past conversation, gone on with in a copy of it: a new session, whatever session holds the original, which is left as it is. */
export function copyPastConversation(state: AppState, c: Parameters<typeof resumePastConversation>[1], title: string, id?: string, view?: SessionView): { state: AppState; session: Session } | null {
  const made = resumePastConversation({ ...state, sessions: [] }, c, id, view)
  if (!made || !isValidVendorSessionId(c.id)) return null
  const { vendorSessionId: _original, ...rest } = made.session
  const session: Session = { ...rest, title, forkOf: c.id }
  return { state: { ...state, sessions: [...state.sessions, session] }, session }
}

/** Notes where a session's conversation was launched from (a vendor session ID), or that its record says nothing of it ('' ). */
export function setLaunchParent(state: AppState, id: string, parent: string): AppState {
  const one = state.sessions.find((s) => s.id === id)
  if (!one || one.launchChecked) return state
  const from = parent && isValidVendorSessionId(parent) && parent !== one.vendorSessionId ? { launchedFrom: parent } : {}
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, ...from, launchChecked: true as const } : s)) }
}

/** The conversations in the order given, each one another started right under that one (when it is in the list). */
export function nestPastConversations<C extends Pick<PastConversation, 'vendor' | 'id' | 'parent'>>(list: readonly C[]): { c: C; child: boolean; depth: number }[] {
  const key = (vendor: string, id: string) => `${vendor}:${id}`
  const byKey = new Map(list.map((c) => [key(c.vendor, c.id), c]))
  const parentOf = (c: C) => (c.parent && c.parent !== c.id ? byKey.get(key(c.vendor, c.parent)) : undefined)
  const under = new Map<C, C[]>()
  for (const c of list) {
    const parent = parentOf(c)
    if (parent) under.set(parent, [...(under.get(parent) ?? []), c])
  }
  const out: { c: C; child: boolean; depth: number }[] = []
  const placed = new Set<C>()
  const place = (c: C, depth: number) => {
    if (placed.has(c)) return
    placed.add(c)
    out.push({ c, child: depth > 0, depth })
    for (const k of under.get(c) ?? []) place(k, depth + 1)
  }
  for (const c of list) if (!parentOf(c)) place(c, 0)
  for (const c of list) place(c, 0)
  return out
}

/** A folder as a key for telling two spellings of one folder apart. */
export function folderKey(folder: string): string {
  return folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** The app and its pages both list recent folders. Remote paths follow the other machine. */
function herePlatform(): string {
  const host = globalThis as { process?: { platform?: string }; navigator?: { platform?: string } }
  if (host.process?.platform) return host.process.platform
  const platform = host.navigator?.platform ?? ''
  return /^Win/i.test(platform) ? 'win32' : /^Mac/i.test(platform) ? 'darwin' : 'linux'
}

/** A Linux folder can differ in case or have a backslash in its name. */
export function recentFolderKey(folder: string, platform = herePlatform()): string {
  if (placePlatform(folder, platform) === 'linux' && !/^(?:[a-z]:|\\\\|\/\/)/i.test(folder)) return folder.replace(/\/+$/, '')
  return folderKey(folder)
}

/**
 * The folders the agents' conversations were begun in, newest first, each once, for the New
 * session page to offer where the app's own history has few. Runs a schedule began, and folders
 * Claude Code made for its own worktrees (it names them itself), are not what a person chose.
 */
export function foldersOfConversations(list: readonly Pick<PastConversation, 'cwd' | 'updatedAt' | 'scheduledTask'>[], platform = herePlatform()): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of [...list].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (c.scheduledTask || !c.cwd || /[\\/]\.claude[\\/]worktrees[\\/]/.test(c.cwd)) continue
    const key = recentFolderKey(c.cwd, platform)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c.cwd)
  }
  return out
}
