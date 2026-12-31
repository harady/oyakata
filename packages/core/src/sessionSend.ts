// `oyakata session list` and `oyakata session send`: one session writing to another's agent,
// whatever the vendor of either. The message is typed into the other agent's input as if pasted
// there, with a line before it saying where it came from, and sent; only while that agent is at
// rest (its turn over), so it never lands in the middle of a turn or on a question it asks. Until
// then the app holds it. This file decides what is asked and what is typed; the app does the rest.

import { allVendors, vendorById, type AppState, type Session, type VendorId } from './index.ts'
import { firstValues, readFlags } from './flags.ts'
import { vendorsWith } from './vendorAbilities.ts'
import { aboutSeconds, minuteRefusal, type Counted } from './minuteLimit.ts'
import { isBotId } from './bots.ts'
import { STATUS_LABEL, type SessionStatus, type TurnEnd } from './status.ts'
import type { PastTurn } from './history.ts'
import { sessionsInLayout } from './layout.ts'

/** What `oyakata session list`, `workbench list` and `status` ask for: a listing of the app's state. */
export interface SessionListRequest {
  kind: 'session-list'
  /** Default: the sessions. */
  what?: 'workbenches' | 'status'
  /** Print JSON instead of text, for a script to read. */
  json?: true
}

export const DEFAULT_SEND_WAIT_SECONDS = 30 * 60
// Leave room for the host to answer before the CLI socket or a Node timer reaches its limit.
export const MAX_SEND_WAIT_SECONDS = Math.floor((2 ** 31 - 1 - 60_000) / 1000)

export interface SessionSendRequest {
  kind: 'session-send'
  /** When set, wait this long for the turn that takes the message. */
  waitSeconds?: number
  /** The session it goes to: its name, or its ID. */
  to: string
  /** The message, as given; unset while it is still to be read from `file`. */
  message?: string
  /** A file to read the message from (UTF-8), as given: read by the app, from where the command runs. */
  file?: string
  /**
   * `--compact`: the next work is unlike what the other session did, so its conversation, if it is
   * large, is compacted first and the message typed in once that is over (see compactsBeforeMail).
   */
  compact?: true
  /**
   * `--clear`: the next work has nothing to do with what the other session did, so its conversation
   * is cleared (/clear) once it is at rest, and the message typed into the new one.
   */
  clear?: true
}

/**
 * A message to type into a session's agent and send, from the app to the window that does it
 * (with a phone's acts): only while the agent is at rest at its prompt, else not done, to be tried
 * again later.
 */
export interface SessionMailAct {
  kind: 'mail'
  text: string
  /** Codex chat mail is sent by the main process once the window says the session is ready. */
  checkOnly?: true
  /**
   * Into the turn under way instead: only while Claude Code in a terminal works, its input box
   * free. It takes a message sent as it works into that turn at its next step, as one a person
   * sends meanwhile.
   */
  midTurn?: true
  /** The prompt of a scheduled task that goes on in this session: sent as one. */
  scheduled?: true
  /** Asked before its conversation is cleared: words waiting in its input box, typed or not, hold it. */
  clearing?: true
  /** Asked before a finished run is put to sleep: whether nothing typed waits unsent in its terminal ('unsure': it could not be seen). */
  unsent?: true
}

/** The longest message `oyakata session send` takes. */
export const SESSION_SEND_MESSAGE_MAX = 20000
/** The biggest file `--file` reads (a message is at most SESSION_SEND_MESSAGE_MAX characters). */
export const SESSION_SEND_FILE_MAX_BYTES = 128 * 1024
/** How many messages go out in a minute: from one session, and from all. More wait for their turn. */
export const SESSION_SEND_LIMITS = { perSession: 3, overall: 20, withinMs: 60_000 } as const
/** How many messages of one session may wait for their turn: more are refused, so a loop ends. */
export const SESSION_SEND_WAITING_MAX = 5

/** `oyakata terminal read`: the latest lines of a session's terminal, as it shows them. */
export interface TerminalReadRequest {
  kind: 'terminal-read'
  name: string
  lines: number
}
export const TERMINAL_READ_DEFAULT_LINES = 120
export const TERMINAL_READ_MAX_LINES = 2000

/** `oyakata session read`: the latest turns of another session's conversation. */
export interface SessionReadRequest {
  kind: 'session-read'
  /** The session: its name, or its ID. */
  name: string
  /** How many turns (what it was asked, what it answered), the latest. */
  last: number
}

export const SESSION_READ_DEFAULT_TURNS = 6
export const SESSION_READ_MAX_TURNS = 40
/** The longest a turn is printed; the rest is cut. */
export const SESSION_READ_TURN_CHARS = 4000
/** The agents whose conversations can be read: those that keep them in files the app reads. */
export const SESSION_READ_VENDORS = vendorsWith('read')

/** `oyakata session watch`: be told once when another session finishes its turn or waits for a person. */
export interface SessionWatchRequest {
  kind: 'session-watch'
  /** The session: its name, or its ID. */
  name: string
}

/** How many sessions one session may watch at once, and all sessions together; and one bot, which may look after many, its watches counted apart from the sessions'. */
export const SESSION_WATCH_LIMITS = { perSession: 5, overall: 20, perBot: 20 } as const

export const SESSION_SEND_HELP = [
  '  session list [--json]     List the sessions, with their names, statuses and IDs',
  '                            (--json: as JSON, for a script).',
  '                            Where one is named below, its name or its ID will do',
  '  workbench list [--json]   List the workbenches and the sessions each one shows',
  '  status [--json]           Check the app answers; say how many sessions are in what state',
  '  session send --to <name> <message>',
  '                            Send a message to another session\'s agent, saying it came from',
  '                            this session. Claude Code and a Codex chat take it into the turn',
  '                            they are working on; others once their turn is over',
  '      --message <text>      The message (or give it as the last words)',
  '      --file <path>         Read the message from a file (UTF-8)',
  '      --wait                Print the final answer when the receiving turn ends',
  '      --timeout <seconds>   With --wait: default 1800. Exit 0 on completion, 1 on failure, 2 on timeout',
  '      --compact             For work unlike what it did: if its conversation is large,',
  '                            compact it first, and type the message in once that is over',
  '      --clear               For work unrelated to what it did: once at rest, clear its',
  '                            conversation (/clear), then type the message into the new one.',
  '                            Claude Code and Codex chats; refused while anything would be lost',
  '  session read <name> [--last <n>]',
  '                            Print the latest turns of a session\'s conversation (Claude Code,',
  '                            Codex, Grok Build, Antigravity): what it was asked and answered',
  `                            (default ${SESSION_READ_DEFAULT_TURNS})`,
  '  session watch <name>      Be told once, the next time a session finishes its turn',
  '                            (with its answer) or waits for a person',
  '  session compact <name> [<what to keep>]',
  '                            Compact a session\'s conversation (Claude Code, Codex), as',
  '                            /compact there does, once its turn is over; no other command',
]

type Refused = { ok: false; message: string }

/**
 * Reads the words of a command about one session: its name (or ID) as words, or after --to or
 * --name, so what works for `send` works here too; and the command's own options (`options`).
 */
function readNamed(rest: readonly string[], command: 'read' | 'watch' | 'terminal read', usage: string, options: readonly string[]): { name: string; given: Map<string, string> } | Refused {
  // After --, everything is the name (one that starts with -- itself). --to and --name are counted below.
  const read = readFlags(rest, { valued: ['to', 'name', ...options], key: { to: 'name' }, many: ['name'] }, {
    unknown: (flag) => `oyakata: unknown option "--${flag}" for ${command.includes(' ') ? command : `session ${command}`}; ${usage}`,
    noValue: (flag) => `oyakata: --${flag} needs a value, ${usage}`,
    twice: (flag) => `oyakata: give --${flag} once`,
  })
  if ('ok' in read) return read
  const { words } = read
  const named = read.values.name ?? []
  const given = new Map(Object.entries(firstValues(read.values)).filter(([flag]) => flag !== 'name'))
  if (named.length + (words.length ? 1 : 0) > 1) return { ok: false, message: `oyakata: give the name once, ${usage}` }
  const name = (named[0] ?? words.join(' ')).trim()
  if (!name) return { ok: false, message: `oyakata: give the session to ${command} (its name or ID; see oyakata session list), ${usage}` }
  return { name, given }
}

/** Reads the words after `oyakata session watch`: the name. */
export function parseSessionWatch(rest: readonly string[]): SessionWatchRequest | Refused {
  const read = readNamed(rest, 'watch', 'as in: oyakata session watch "Docs"', [])
  return 'ok' in read ? read : { kind: 'session-watch', name: read.name }
}

/** Why `watcher` may not watch `target` now, or null when it may. `watching` is how many each session (or bot) watches now; `by`: the one counted, when it is the watcher's bot; `ownBot`: the target is a conversation of that bot too. */
export function sessionWatchRefusal(watcher: Session, target: Session, status: SessionStatus | undefined, agentEnded: boolean, watching: ReadonlyMap<string, number>, by = watcher.id, ownBot = false): string | null {
  if (watcher.vendor === 'shell') return 'oyakata: a shell cannot watch: what it is told would run as a command'
  if (target.id === watcher.id) return 'oyakata: a session cannot watch itself'
  if (ownBot) return 'oyakata: a bot cannot watch its own conversations'
  if (target.vendor === 'shell') return `oyakata: "${target.title}" is a shell, which has no turns to watch`
  if (status === undefined || status === 'not-started' || status === 'exited' || agentEnded) return `oyakata: "${target.title}" is not running; start it first`
  if (isBotId(by)) return (watching.get(by) ?? 0) >= SESSION_WATCH_LIMITS.perBot ? `oyakata: this bot watches ${SESSION_WATCH_LIMITS.perBot} sessions already; wait for one to report` : null
  if ((watching.get(by) ?? 0) >= SESSION_WATCH_LIMITS.perSession) return `oyakata: this session watches ${SESSION_WATCH_LIMITS.perSession} sessions already; wait for one to report`
  if ([...watching].reduce((sum, [who, n]) => (isBotId(who) ? sum : sum + n), 0) >= SESSION_WATCH_LIMITS.overall) return `oyakata: ${SESSION_WATCH_LIMITS.overall} sessions are watched already; wait for one to report`
  return null
}

/** Reads the words after `oyakata session read`: the name, and how many turns. */
export function parseSessionRead(rest: readonly string[]): SessionReadRequest | Refused {
  const read = readNamed(rest, 'read', 'as in: oyakata session read "Docs" --last 4', ['last'])
  if ('ok' in read) return read
  const { name, given } = read
  const last = given.get('last')
  let turns = SESSION_READ_DEFAULT_TURNS
  if (last !== undefined) {
    const n = Number(last)
    if (!/^\d+$/.test(last) || n < 1 || n > SESSION_READ_MAX_TURNS) return { ok: false, message: `oyakata: --last is a number of turns, 1 to ${SESSION_READ_MAX_TURNS}` }
    turns = n
  }
  return { kind: 'session-read', name, last: turns }
}

/** Reads the words after `oyakata terminal read`: the name, and how many lines. */
export function parseTerminalRead(rest: readonly string[]): TerminalReadRequest | Refused {
  const read = readNamed(rest, 'terminal read', 'as in: oyakata terminal read "Dev server" --lines 200', ['lines'])
  if ('ok' in read) return read
  const typed = read.given.get('lines')
  const lines = typed === undefined ? TERMINAL_READ_DEFAULT_LINES : Number(typed)
  if ((typed !== undefined && !/^\d+$/.test(typed)) || lines < 1 || lines > TERMINAL_READ_MAX_LINES) return { ok: false, message: `oyakata: --lines is a number of lines, 1 to ${TERMINAL_READ_MAX_LINES}` }
  return { kind: 'terminal-read', name: read.name, lines }
}

/** `oyakata terminal read`: the session, its folder, and the latest lines of its terminal. `more`: there are earlier ones. */
export function terminalReadText(session: Pick<Session, 'title'>, folder: string, lines: readonly string[], more: boolean): string {
  const head = `${JSON.stringify(session.title)}, in ${folder}`
  if (!lines.length) return `${head}: nothing on its terminal yet`
  return `${head}: ${more ? `the latest ${lines.length} line${lines.length === 1 ? '' : 's'} of` : 'all of'} its terminal\n\n${lines.join('\n')}`
}

/** Why a session's conversation cannot be read, or null when it can. */
export function sessionReadRefusal(session: Session): string | null {
  if (!(SESSION_READ_VENDORS as readonly string[]).includes(session.vendor)) {
    return `oyakata: the conversation of "${session.title}" (${vendorById(session.vendor).label}) cannot be read; only those of Claude Code, Codex, Grok Build and Antigravity can`
  }
  // Antigravity continues its folder's latest conversation: the app holds no ID of it, the folder finds it.
  if (!session.vendorSessionId && session.vendor !== 'antigravity') return `oyakata: "${session.title}" has no conversation yet`
  return null
}

/** `oyakata session read`: the session, how it stands, and its latest turns, the oldest first. */
export function sessionReadText(session: Pick<Session, 'title' | 'vendor'>, status: SessionStatus | undefined, turns: readonly PastTurn[]): string {
  const state = status ?? 'not-started'
  const head = `${JSON.stringify(session.title)} (${vendorById(session.vendor).label}), ${STATUS_LABEL[state]}`
  if (!turns.length) return `${head}: nothing asked or answered yet`
  const working = state === 'working' || state === 'needs-approval' || state === 'background'
  const lines = [
    `${head}: its latest ${turns.length} turn${turns.length === 1 ? '' : 's'}, the oldest first.${working ? ' It is at work, so the answer to the last may not be here yet.' : ''}`,
  ]
  for (const turn of turns) lines.push('', turn.who === 'user' ? '--- asked ---' : '--- answered ---', turn.text)
  return lines.join('\n')
}

/** Reads the words after `oyakata session send`: options first or anywhere, the rest is the message. */
export function parseSessionSend(rest: readonly string[]): SessionSendRequest | { ok: false; message: string } {
  const usage = 'as in: oyakata session send --to "Docs" "The tests pass now"'
  // After --, everything is the message (one that starts with -- itself).
  const read = readFlags(rest, { valued: ['to', 'message', 'file', 'timeout'], bare: ['wait', 'compact', 'clear'] }, {
    unknown: (flag) => `oyakata: unknown option "--${flag}" for session send; ${usage}`,
    noValue: (flag) => `oyakata: --${flag} needs a value, ${usage}`,
    twice: (flag) => `oyakata: give --${flag} once`,
  })
  if ('ok' in read) return read
  const { words } = read
  const given = firstValues(read.values)
  const wait = read.flags.has('wait')
  const compact = read.flags.has('compact')
  const clear = read.flags.has('clear')
  if (compact && clear) return { ok: false, message: 'oyakata: give --clear or --compact, not both' }
  if (!wait && given.timeout !== undefined) return { ok: false, message: 'oyakata: --timeout requires --wait' }
  const seconds = given.timeout === undefined ? DEFAULT_SEND_WAIT_SECONDS : Number(given.timeout)
  if (given.timeout !== undefined && (!/^\d+$/.test(given.timeout) || seconds < 1 || seconds > MAX_SEND_WAIT_SECONDS)) {
    return { ok: false, message: `oyakata: --timeout must be a whole number of seconds from 1 to ${MAX_SEND_WAIT_SECONDS}` }
  }
  const options = { ...(wait ? { waitSeconds: seconds } : {}), ...(compact ? { compact: true as const } : {}), ...(clear ? { clear: true as const } : {}) }
  const to = given.to?.trim()
  if (!to) return { ok: false, message: `oyakata: give the session to send to with --to (its name; see oyakata session list), ${usage}` }
  if ([given.message !== undefined, given.file !== undefined, words.length > 0].filter(Boolean).length > 1) {
    return { ok: false, message: 'oyakata: give the message once: as words, after --message, or in a file with --file' }
  }
  if (given.file !== undefined) {
    if (!given.file.trim() || /[\0\r\n]/.test(given.file)) return { ok: false, message: 'oyakata: --file needs a file' }
    return { kind: 'session-send', to, file: given.file, ...options }
  }
  const message = checkedMessage(given.message ?? words.join(' '))
  return typeof message === 'string' ? { kind: 'session-send', to, message, ...options } : message
}

/** A message as it will be sent, or why it cannot be. */
export function checkedMessage(raw: string): string | { ok: false; message: string } {
  const message = raw.replace(/^﻿/, '').trim()
  if (!message) return { ok: false, message: 'oyakata: give the message, as in: oyakata session send --to "Docs" "The tests pass now"' }
  if (message.length > SESSION_SEND_MESSAGE_MAX) return { ok: false, message: `oyakata: the message is longer than ${SESSION_SEND_MESSAGE_MAX} characters` }
  return message
}

/** Whether a session's agent is at rest: its turn over, so a message typed now starts the next. */
export function atRest(status: SessionStatus | undefined): boolean {
  return status === 'waiting' || status === 'running' || status === 'quiet' || status === 'background'
}

/** The sessions a message can be looked for among: those not put away (archived) or never started (a draft). */
function listed(state: AppState): Session[] {
  return state.sessions.filter((s) => !s.draft && !s.archived)
}

/**
 * The session `--to` names: by its name as shown, else by its ID, else by its name in any case.
 * Two by the same name are told apart by their IDs, which the answer gives. One put away (archived)
 * does not stand in the way of one there now by the same name (a bot's conversation and its earlier
 * ones): it is found only when nothing else is, to say that it is put away.
 */
export function findSession(state: AppState, to: string): { session: Session } | { error: string } {
  const want = to.trim()
  const candidates = state.sessions.filter((s) => !s.draft)
  const there = candidates.filter((s) => !s.archived)
  const inAnyCase = (s: Session) => s.title.toLowerCase() === want.toLowerCase()
  const tries = [there.filter((s) => s.title === want), candidates.filter((s) => s.id === want), there.filter(inAnyCase), candidates.filter(inAnyCase).slice(0, 1)]
  const found = tries.find((t) => t.length) ?? []
  if (found.length > 1) {
    return { error: `oyakata: ${found.length} sessions are named "${want}"; give one by its ID: ${found.map((s) => `--to ${s.id}`).join(' or ')}` }
  }
  const session = found[0]
  if (!session) return { error: `oyakata: no session is named "${want}"${closeNames(candidates, want)} (see oyakata session list)` }
  if (session.archived) return { error: `oyakata: "${session.title}" is archived; bring it back first` }
  return { session }
}

/** The most sessions a name not found is answered with. */
const CLOSE_NAMES_MAX = 5

/**
 * What to add when no session has a name: those whose name holds it, cut short as it may be
 * ("…"), or without what it ends with in brackets, with their IDs. Never taken for the one meant:
 * a message must not go to a session that was not named.
 */
function closeNames(candidates: readonly Session[], want: string): string {
  const part = want.toLowerCase().replace(/(…|\.\.\.)$/, '').trim()
  const holding = (p: string) => (p.length < 2 ? [] : candidates.filter((s) => !s.archived && s.title.toLowerCase().includes(p)))
  let close = holding(part)
  if (!close.length) close = holding(part.replace(/\s*[(（][^()（）]*[)）]$/, ''))
  if (!close.length) return ''
  return `; close to it: ${close.slice(0, CLOSE_NAMES_MAX).map((s) => `${JSON.stringify(s.title)} (${s.id})`).join(', ')}`
}

/** Why a message cannot go from `caller` to `target` now, apart from how loose each may be, or null. */
export function sessionSendRefusal(caller: Session, target: Session, status: SessionStatus | undefined, agentEnded: boolean): string | null {
  if (target.id === caller.id) return 'oyakata: a session cannot send to itself'
  if (target.vendor === 'shell') return `oyakata: "${target.title}" is a shell, where a message would run as a command; send to an agent`
  if (status === undefined || status === 'not-started' || status === 'exited' || agentEnded) return `oyakata: "${target.title}" is not running; start it first`
  return null
}

/**
 * Why a compaction, or a message to a bot, may not go now (too many just now), or null when it may.
 * A message to a session is not refused: it waits for its turn (see sessionSendQueueRefusal).
 */
export function sessionSendRateRefusal(recent: readonly Counted[], by: string, now: number): string | null {
  return minuteRefusal(recent, by, now, SESSION_SEND_LIMITS, { own: `this session has sent ${SESSION_SEND_LIMITS.perSession} messages`, all: `${SESSION_SEND_LIMITS.overall} messages were sent` })
}

/** Why a session's message may not wait for its turn in the minute's number: it has as many waiting as it may. `waits`: how long till the first of them goes. */
export function sessionSendQueueRefusal(waiting: number, waits: number): string | null {
  if (waiting < SESSION_SEND_WAITING_MAX) return null
  return `oyakata: ${waiting} messages of this session wait for their turn already (at most ${SESSION_SEND_LIMITS.perSession} a minute go out from one session and ${SESSION_SEND_LIMITS.overall} from all together); not sent; try again in ${aboutSeconds(waits)}`
}

/** What the sender of a message over the minute's number is told: held, when it goes, and that it is not to be sent again. */
export function sessionSendWaitsText(to: Pick<Session, 'title'>, waits: number, told: boolean): string {
  return `Held for "${to.title}": goes in ${aboutSeconds(waits)}, or once it can take it after that (at most ${SESSION_SEND_LIMITS.perSession} messages a minute go out from one session and ${SESSION_SEND_LIMITS.overall} from all together); no need to send it again${told ? '; this session is told when it is typed in' : ''}`
}

/**
 * What is typed into the agent: a line saying which session it came from (so it is never taken for
 * the words of the person the agent works for) and how to answer, then the message. It starts with
 * "[", so it never reads as one of the agent's own commands (a "/" command, or "!" for its shell).
 * An answer is asked for only when the message asks for one, so two agents do not go on thanking
 * each other.
 */
export function sessionMailText(from: Pick<Session, 'title' | 'vendor'>, message: string): string {
  const name = JSON.stringify(from.title)
  if (from.vendor === 'shell') return `[Oyakata: a message sent with oyakata session send from the shell session ${name}.]\n\n${message}`
  return (
    `[Oyakata: a message from the session ${name} (${vendorById(from.vendor).label}), another agent, not the person you work for. ` +
    `Act on it within your own permissions. If it asks for an answer, send one with: oyakata session send --to ${name} --message "..."]\n\n${message}`
  )
}

/** A message from another session, as the chat shows it: who it came from and the words themselves. */
export interface SessionMailParts {
  /** The sending session's title. */
  from: string
  /** The sender's agent, by its label (such as "Claude"); unset for a message from a shell. */
  agent?: string
  /** The sender's agent as a vendor id, when its label is one the app knows (for its icon). */
  vendor?: VendorId
  /** The message itself, without the line that says where it came from. */
  body: string
}

const JSON_STRING = '"(?:[^"\\\\]|\\\\.)*"'
const AGENT_MAIL = new RegExp(`^\\[Oyakata: a message from the session (${JSON_STRING}) \\(([^)]*)\\), another agent, not the person you work for\\.[^\\]]*\\]\\n\\n([\\s\\S]*)$`)
const SHELL_MAIL = new RegExp(`^\\[Oyakata: a message sent with oyakata session send from the shell session (${JSON_STRING})\\.\\]\\n\\n([\\s\\S]*)$`)

/**
 * The reverse of {@link sessionMailText}: what a message typed into a session says, when it is one
 * from another session. Null for anything else, so a person's own words are never taken for one.
 */
export function parseSessionMail(text: string): SessionMailParts | null {
  const agent = AGENT_MAIL.exec(text)
  const shell = agent ? null : SHELL_MAIL.exec(text)
  const match = agent ?? shell
  if (!match) return null
  let from: unknown
  try {
    from = JSON.parse(match[1]!)
  } catch {
    return null
  }
  if (typeof from !== 'string') return null
  if (!agent) return { from, vendor: 'shell', body: shell![2]! }
  const vendor = allVendors().find((v) => v.label === agent[2])?.id
  return { from, agent: agent[2]!, ...(vendor ? { vendor } : {}), body: agent[3]! }
}

/** What is typed into a session whose message could not be delivered: its receiver stopped first. */
export function sessionMailLostText(to: Pick<Session, 'title'>): string {
  return `[Oyakata: your message to the session ${JSON.stringify(to.title)} was not delivered: it stopped before it could take it.]`
}

/**
 * What keeps a session's conversation from being cleared for a message (`session send --clear`):
 * something that would be lost, or a way of clearing it the app cannot make sure of.
 */
export type SessionClearHold = 'bot' | 'vendor' | 'asking' | 'item' | 'background' | 'planned' | 'unseen' | 'held' | 'person' | 'draft' | 'permission'

const CLEAR_HOLDS: Record<SessionClearHold, string> = {
  bot: 'it is a bot\'s conversation',
  vendor: 'only a Claude Code conversation or a Codex chat can be cleared from here',
  asking: 'it waits for an answer to a question',
  item: 'it asked the person something that is not answered yet',
  background: 'work it started still runs in the background',
  planned: 'it has planned to wake up later, and that would run in the new conversation',
  unseen: 'it has not said, since Oyakata started, whether it planned to wake up later; it does when its next turn ends',
  held: 'something else is on its way to it, meant for the conversation it has',
  person: 'a person typed or answered in its conversation in the last 24 hours, or may have',
  draft: 'someone has words or files in its input box that are not sent',
  permission: 'the permission it runs with cannot be read, or is about to change, so it could not be seen to stay the same',
}

export function sessionClearRefusal(to: Pick<Session, 'title'>, hold: SessionClearHold): string {
  return `oyakata: "${to.title}" was not cleared and nothing was sent: ${CLEAR_HOLDS[hold]}. Without --clear the message goes into the conversation it has`
}

/** How long after a person typed or answered in a conversation it is not cleared for another's message. */
export const SESSION_CLEAR_PERSON_MS = 24 * 60 * 60_000

/** What the sender is told when its --clear, held a while, is given up: nothing was cleared. */
export function sessionClearCancelledText(to: Pick<Session, 'title'>, hold: SessionClearHold, text: string): string {
  return `[Oyakata: the session ${JSON.stringify(to.title)} was not cleared and your message was not delivered: ${CLEAR_HOLDS[hold]}. The message: ${excerpt(text)}]`
}

/** What the sender is told when the conversation was cleared and its message then did not get in. */
export function sessionClearedLostText(to: Pick<Session, 'title'>, text: string): string {
  return `[Oyakata: the conversation of the session ${JSON.stringify(to.title)} was cleared, but your message was not delivered: it stopped before it could take it. Send it again without --clear. The message: ${excerpt(text)}]`
}

/** The permissions of a Codex chat, from the least it may do to the most. */
const CODEX_PERMISSIONS = ['read-only', 'workspace-write', 'full-access']

export interface CodexPermissionNow {
  permission?: string
  network?: boolean
}

/** Whether a Codex chat begun anew may do no more than it could before; false where either cannot be read. */
export function codexPermissionKept(before: CodexPermissionNow, after: CodexPermissionNow): boolean {
  const was = CODEX_PERMISSIONS.indexOf(before.permission ?? '')
  const is = CODEX_PERMISSIONS.indexOf(after.permission ?? '')
  return was >= 0 && is >= 0 && is <= was && (!after.network || !!before.network)
}

/** What the sender is told when the conversation was cleared and may now do more, so its message was not typed in. */
export function sessionClearWiderText(to: Pick<Session, 'title'>, text: string): string {
  return `[Oyakata: the conversation of the session ${JSON.stringify(to.title)} was cleared, but your message was not typed in: it could not be seen that it runs with no more permission than before. Look at it before sending again. The message: ${excerpt(text)}]`
}

/** What the sender is told when the app could not see whether the conversation was cleared: the message is not typed in. */
export function sessionClearUnsureText(to: Pick<Session, 'title'>, text: string): string {
  return `[Oyakata: it could not be seen whether the conversation of the session ${JSON.stringify(to.title)} was cleared, so your message was not typed in. Look at it before sending again. The message: ${excerpt(text)}]`
}

const excerpt = (text: string) => JSON.stringify(text.length > 500 ? `${text.slice(0, 500)}…` : text)

/** The longest part of an answer a report carries; the rest is left to `oyakata session read`. */
export const SESSION_REPORT_ANSWER_CHARS = 1500

/**
 * What a session started with `oyakata session new --report` has to report to the one that started
 * it, as its status changes: it finished a turn (its work done, or done in the background), or it
 * waits for a person (a permission prompt or a question). Null for anything else.
 */
export function sessionReportOf(before: SessionStatus | undefined, after: SessionStatus): 'finished' | 'needs-you' | null {
  const busy = before === 'working' || before === 'background' || before === 'needs-approval'
  if (after === 'needs-approval') return before === 'needs-approval' ? null : 'needs-you'
  if ((after === 'waiting' || after === 'quiet') && busy) return 'finished'
  return null
}

/**
 * What is typed into the session that started another (with --report), or watches it, when that
 * one reports (see sessionReportOf).
 */
export function sessionReportText(session: Pick<Session, 'title' | 'vendor'>, what: 'finished' | 'needs-you', answer?: string, how: 'started' | 'watched' = 'started'): string {
  const name = JSON.stringify(session.title)
  const who = `the session ${name} (${vendorById(session.vendor).label}) you ${how === 'started' ? 'started' : 'watch'}`
  if (what === 'needs-you') return `[Oyakata: ${who} is waiting for a person: a permission prompt or a question, answered in that session.]`
  const read = `oyakata session read ${name}`
  const text = answer?.trim()
  if (!text) return `[Oyakata: ${who} finished its turn. To read what it answered: ${read}]`
  const cut = text.length > SESSION_REPORT_ANSWER_CHARS
  return `[Oyakata: ${who} finished its turn. Its answer${cut ? `, cut (all of it: ${read})` : ''}:]\n\n${cut ? `${text.slice(0, SESSION_REPORT_ANSWER_CHARS)}…` : text}`
}

/** What is typed into a session watching another that stopped before it finished a turn. */
export function sessionWatchStoppedText(session: Pick<Session, 'title' | 'vendor'>): string {
  return `[Oyakata: the session ${JSON.stringify(session.title)} (${vendorById(session.vendor).label}) you watch stopped before it finished a turn.]`
}

/** The last answer in a conversation's latest turns: the agent's, after the last thing it was asked. */
export function lastAnswerOf(turns: readonly PastTurn[]): string | undefined {
  const last = turns.at(-1)
  return last?.who === 'agent' ? last.text : undefined
}

/** `oyakata session list --json`: the same sessions as an array, for a script. */
export function sessionListJson(state: AppState, callerId: string, statusOf: (sessionId: string) => SessionStatus | undefined, endOf: (sessionId: string) => TurnEnd | undefined = () => undefined): string {
  return JSON.stringify(
    listed(state).map((s) => ({
      id: s.id,
      name: s.title,
      agent: s.vendor,
      status: statusOf(s.id) ?? 'not-started',
      ...(statusOf(s.id) === 'waiting' && endOf(s.id) ? { turnEnd: endOf(s.id) } : {}),
      folder: s.cwd,
      ...(s.note ? { note: s.note } : {}),
      self: s.id === callerId,
      canReceive: s.vendor !== 'shell',
    })),
    null,
    2,
  )
}
/**
 * `oyakata workbench list [--json]`: each workbench with the sessions it shows, and which are on screen:
 * those open windows show (`shown`); with none given, the one the state keeps as active.
 */
/** `oyakata workbench list [--json]`: each workbench with the sessions it shows, and which is on screen. */
export function workbenchListText(state: AppState, json: boolean, shown?: readonly string[]): string {
  const rows = state.workbenches.map((w) => {
    const ids = new Set(sessionsInLayout(w.layout))
    const sessions = listed(state).filter((s) => ids.has(s.id))
    return { id: w.id, name: w.name, active: shown ? shown.includes(w.id) : w.id === state.activeWorkbenchId, asleep: w.asleep === true, sessions }
  })
  if (json) return JSON.stringify(rows.map((r) => ({ ...r, sessions: r.sessions.map((s) => ({ id: s.id, name: s.title, agent: s.vendor })) })), null, 2)
  const lines = rows.map((r) => {
    const marks = [r.active ? 'on screen' : '', r.asleep ? 'asleep' : ''].filter(Boolean)
    const head = `${r.active ? '*' : ' '} ${JSON.stringify(r.name)}  ${r.sessions.length} session${r.sessions.length === 1 ? '' : 's'}  ${r.id}${marks.length ? `  (${marks.join('; ')})` : ''}`
    return [head, ...r.sessions.map((s) => `      ${JSON.stringify(s.title)}  ${vendorById(s.vendor).label}`)].join('\n')
  })
  return [`${rows.length} workbench${rows.length === 1 ? '' : 'es'}`, ...lines].join('\n')
}

/** `oyakata status [--json]`: that the app is there and answering, and what it holds. */
export function appStatusText(state: AppState, statusOf: (sessionId: string) => SessionStatus | undefined, json: boolean): string {
  const sessions = listed(state)
  const count: Record<string, number> = {}
  for (const s of sessions) {
    const status = statusOf(s.id) ?? 'not-started'
    count[status] = (count[status] ?? 0) + 1
  }
  if (json) return JSON.stringify({ running: true, sessions: sessions.length, workbenches: state.workbenches.length, status: count }, null, 2)
  const by = Object.entries(count).map(([status, n]) => `${n} ${STATUS_LABEL[status as SessionStatus].toLowerCase()}`)
  return `Oyakata is running: ${sessions.length} session${sessions.length === 1 ? '' : 's'}${by.length ? ` (${by.join(', ')})` : ''} in ${state.workbenches.length} workbench${state.workbenches.length === 1 ? '' : 'es'}`
}

/** What a list adds of a turn that is over; its status stays the word it was, as scripts read it. */
const TURN_END_NOTE: Record<TurnEnd, string> = {
  limit: 'stopped at its usage limit',
  failed: 'its last turn failed',
  watching: 'a monitor goes on in the background',
  stopped: 'stopped by the person before it finished',
}

/** `oyakata session list`: each session to send to, by name, with its agent, status and folder. */
export function sessionListText(state: AppState, callerId: string, statusOf: (sessionId: string) => SessionStatus | undefined, endOf: (sessionId: string) => TurnEnd | undefined = () => undefined): string {
  const sessions = listed(state)
  const folder = (cwd: string) => cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd
  const lines = sessions.map((s) => {
    const status = statusOf(s.id) ?? 'not-started'
    const end = status === 'waiting' ? endOf(s.id) : undefined
    const notes = [end ? TURN_END_NOTE[end] : '', s.id === callerId ? 'this session' : '', s.vendor === 'shell' ? 'a shell: cannot be sent to' : ''].filter(Boolean)
    const line = `${s.id === callerId ? '*' : ' '} ${JSON.stringify(s.title)}  ${vendorById(s.vendor).label}  ${STATUS_LABEL[status]}  ${folder(s.cwd)}  ${s.id}${notes.length ? `  (${notes.join('; ')})` : ''}`
    // What it is doing now, as it said (oyakata session note), under it.
    return s.note ? [line, ...s.note.split('\n').map((l) => `      ${l}`)].join('\n') : line
  })
  return [`${sessions.length} session${sessions.length === 1 ? '' : 's'} (send to one with: oyakata session send --to "<name or ID>" --message "...")`, ...lines].join('\n')
}
