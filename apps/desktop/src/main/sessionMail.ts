// `oyakata session list`, `send` and `read`, answered here (see sessionSend.ts in @oyakata/core;
// reading is sessionRead.ts). A message is typed into the other session's agent, through the window that
// draws its terminal (one made again, unseen, if the window was folded), only while that agent is
// at rest. Until then it is held here, in order, one session's after another's: a message held is
// typed once the agent's turn ends, and the next once the turn that one started has ended too.
// Several held for one session go in together, as one message, except to Codex running in a terminal,
// where each waits for its own turn. A sender told its message was held is told once it goes in.
// A Codex chat (run through its app-server) takes a message in the
// middle of its turn, as its chat does: there it goes in at once, as Codex works, not once the
// turn is over. One whose receiver stops first is not delivered, and its sender is told so the
// same way.
//
// Only so many messages go out in a minute (see SESSION_SEND_LIMITS). One over that is not refused:
// it is held like the others, and given its turn, in the order they were sent, as there is room
// (see giveTurns). The app's own words are not counted and do not wait.
//
// What is held is kept in a file in the app's data folder as it changes (see heldMail.ts in
// @oyakata/core), and left as it is when the app goes: a restart (an update, say) does not lose it.
// Read back once the app knows which sessions the session host runs still, it is typed in as
// before. One for a session not running again yet (the app quit, stopping it) waits for it to
// start, up to an hour after it was sent; what the app held as it went over an hour before (it was
// closed that long) is dropped, and its senders told.

import { randomBytes } from 'node:crypto'
import { readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  atRest,
  stateOnMachine,
  botNamed,
  botSendPermission,
  findSession,
  findWorkbench,
  newId,
  KEPT_MAIL_MAX_AGE_MS,
  KEPT_MAIL_MAX,
  readMailChecks,
  keptMailFile,
  MAIL_NOT_NOW,
  appStatusText,
  sessionListJson,
  readKeptFiles,
  sessionListText,
  workbenchListText,
  sessionMailBatch,
  sessionMailBundleText,
  sessionMailDeliveredText,
  sessionMailLostText,
  sessionMailStillHeldText,
  sessionMailText,
  sessionCompactCommand,
  sessionCompactLostText,
  sessionCompactRefusal,
  sessionArchiveRefusal,
  sessionCompactStartedText,
  sessionMailTooOldText,
  sessionMailUnsureText,
  sessionClearRefusal,
  sessionClearedLostText,
  sessionClearUnsureText,
  sessionClearCancelledText,
  sessionClearWiderText,
  codexPermissionKept,
  type CodexPermissionNow,
  type CodexBegun,
  SESSION_CLEAR_PERSON_MS,
  type SessionClearHold,
  sessionReadRefusal,
  usesCodexAppServer,
  sessionReportOf,
  sessionReportText,
  sessionNameTakenRefusal,
  sessionSendPermission,
  sessionSendQueueRefusal,
  sessionSendRateRefusal,
  sessionSendWaitsText,
  SESSION_SEND_LIMITS,
  counting,
  minuteTimes,
  sessionSendRefusal,
  sessionWatchRefusal,
  sessionWatchStoppedText,
  compactsAtRest,
  compactsBeforeMail,
  restLeftMs,
  IDLE_COMPACT_AFTER_MS,
  IDLE_COMPACT_COMMAND,
  isBotId,
  type AppState,
  type CliReply,
  type ContextUsage,
  type KeptMail,
  type MailCheck,
  type MailNotNow,
  type Session,
  type SessionListRequest,
  type SessionRenameOtherRequest,
  type WorkbenchWriteRequest,
  type SessionReadRequest,
  type SessionWatchRequest,
  type SessionSendRequest,
  type SessionStatus,
  type TurnEnd,
  type SessionCompactRequest,
  type SessionArchiveRequest,
  type VendorId,
} from '@oyakata/core'
import { defaultPermission } from './agentCheck'
import { countUsage } from './telemetry'
import { renameInTime, renameSyncInTime, writeWhole, writeWholeSync } from './fileInPlace'
import { SendWaits } from './sendWait'
import { botKeepingFor, botTakenReply, botTakes, botWakesStatusChanged, tellBot, toldFor } from './botWakes'
import { SessionWatches } from './botWatches'
import { botOfSession, listBots } from './bots'
import { lastAnswer, newAnswerReader, readSession } from './sessionRead'
import { say } from './mainContext'
import { mailPosition, missingMail } from './mailReadBack'

export interface MailParts {
  /** The app's state, as the main process keeps it. */
  state(): AppState | null
  /** A session's status where it runs; undefined when it is not running. */
  status(sessionId: string): SessionStatus | undefined
  /** What is to be said of its last turn beside that it is over, for the lists. */
  turnEnd?(sessionId: string): TurnEnd | undefined
  /** Whether the session's agent has ended, its shell left open (see AGENT_ENDED_MARK). */
  agentEnded(sessionId: string): boolean
  /** Which machine a message sent at `at` to a session on one was meant for (see meantFor in machineIdentity.ts). */
  meantFor?(sessionId: string, at: number): 'this' | 'another' | 'unknown'
  /** Whether a session that is not running ended by itself or could not start, for the lists. */
  exited?(sessionId: string): boolean
  /**
   * Types a message into a session's agent and sends it, if it is at rest at its prompt now.
   * 'unsure': its window took it and never said what became of it (it may have been typed in).
   */
  type(sessionId: string, text: string, scheduled?: boolean): Promise<boolean | 'unsure'>
  /** Opens a new Codex chat turn and reports what its server said, like steer into a turn. */
  startCodex?(
    sessionId: string,
    text: string,
    beforeSend: () => boolean,
    later: (what: 'taken' | 'refused' | 'stopped') => void,
  ): Promise<'taken' | 'refused' | 'unknown' | 'left'>
  /** The session is at work for another agent from here (see core's DelegatedTurns). */
  delegated(sessionId: string): void
  /**
   * Whether the session's agent takes a message in the middle of its turn now, while it works: a
   * Codex chat (through its app-server) with a turn under way, Claude Code as a chat or in a terminal.
   */
  midTurn?(sessionId: string): boolean
  /**
   * Gives the agent a message in the middle of its turn: whether it took it, refused it, or has said
   * neither for a while ('unknown'); what it says after that, or its stopping first, goes to `later`.
   * 'later': it could not be given just now (Claude Code's input box not free), but may be in a
   * while, as the turn goes on. 'left': maybe typed into Claude Code's input box, but never seen
   * sent from there (it may yet be, with someone's words), or its window never said.
   */
  steer?(sessionId: string, text: string, later: (what: 'taken' | 'refused' | 'stopped') => void): Promise<'taken' | 'refused' | 'unknown' | 'later' | 'left'>
  /** The workbenches the open windows show now (none when every window is closed). */
  shownWorkbenches?(): string[]
  /** Types one of the agent's own commands (its /compact) and sends it, if it is at rest at its prompt now. */
  command?(sessionId: string, text: string): Promise<boolean>
  /** How full the session's context window is, as its agent last said; undefined when it has not said. */
  context?(sessionId: string): ContextUsage | undefined
  /** Whether nothing waits unsent in its input box, so that its conversation may be cleared (`session send --clear`). */
  clearable?(sessionId: string): Promise<boolean>
  /** Whether its agent has planned to wake up later by itself; undefined while it has not said. */
  plansLater?(sessionId: string): boolean | undefined
  /** Whether it has asked the person something that is not answered yet. */
  askedPerson?(sessionId: string): boolean
  /** When a person last typed or answered in its conversation (0: never); undefined while not known. */
  personAt?(sessionId: string): number | undefined
  /** Its conversation was cleared by the /clear typed at `typedAt`, leaving `previous`. */
  personCleared?(sessionId: string, typedAt: number, previous: string): void
  personTyped?(sessionId: string): void
  /** Whether its conversation has nothing in it yet: there is no record of it to clear. */
  nothingSaid?(session: Session): Promise<boolean>
  /** For a Codex chat: what keeps its conversation, or the permission it runs with now (see codexClearable). */
  codexClearable?(sessionId: string): Promise<'background' | 'permission' | CodexPermissionNow>
  /** Has a Codex chat begin a new conversation, as its own New conversation does. */
  newConversation?(sessionId: string): Promise<boolean | 'unsure'>
  /** The conversation a Codex chat has open now, and what it may do there. */
  codexOpenedNow?(sessionId: string): ({ threadId: string } & CodexPermissionNow) | null
  /** Another session's agent started it: nothing in its conversation is a person's yet. */
  startedByAgent?(sessionId: string): void
  /** Records that its conversation was cleared for a message of `by`, and takes the note of its old work away. */
  cleared?(sessionId: string, by: string, previous: string): void
  /** Whether a large Claude Code conversation resting long is compacted (the setting). */
  compactsIdle?(): boolean
  /** Whether a subagent of the session is working now (a subagent's work in the background is not a break). */
  subagentsRunning?(sessionId: string): boolean
  /** A card or queued work that the last reported status may not show. */
  archiveBlock(sessionId: string): 'asking' | 'pending' | 'stopped' | null
  /** The scheduled tasks' prompts held, or what holds them, changed. */
  taskPromptsChanged?(): void
  /** One has waited a while for its session (see TASK_TOLD_AFTER_MS). */
  taskPromptWaits?(prompt: HeldTaskPrompt): void
  /** One will not be sent: its session stopped first, or (`late`) it waited too long for it to run again. */
  taskPromptLost?(taskId: string, sessionId: string, late: boolean): void
}

/** A scheduled task's prompt held for the session it goes on in, as the pages show it. */
export interface HeldTaskPrompt {
  sessionId: string
  taskId: string
  name: string
  /** Words someone has not sent yet hold it back; else the session is not free for it for another reason. */
  draft: boolean
}

interface Held {
  /** Its own name (see KeptMail.id), kept with it in the file. */
  id: string
  /** The session it came from; unset for the app's own word (a message that could not be delivered). */
  from?: { id: string; title: string }
  /** The scheduled task whose prompt this is (see holdTaskPrompt). */
  task?: { id: string; name: string }
  text: string
  /** When it was sent (milliseconds since 1970). */
  at: number
  /** Where it comes in the order messages were held (see heldOrder): one held again goes back to its place by it. */
  order: number
  /** Its sender was told it is held (the command did not wait for it to go in): it is told again once it does. */
  toldHeld?: boolean
  /** Called once it is typed in; `steered`: into the turn under way. */
  typed?: (steered: boolean) => void
  /** Its sender was told it is still held, its session at rest and not taking it (see stillHeld). */
  toldStill?: boolean
  /** Its turn in the minute's number has not come: not typed in till then (see giveTurns). */
  overLimit?: true
  /** Asked with --compact: looked at when its turn comes (see compactsFirst). */
  compact?: true
  /** Sent with --clear, and the conversation not cleared for it yet (see clearFirst). */
  clear?: true
  /** The conversation was cleared for it. */
  cleared?: true
  /** See KeptMail.before: kept with it, so that a restart does not lose what to compare. */
  before?: CodexBegun
  /** Since when this run of the app has waited for that conversation to open. */
  lookedSince?: number
  /** Its sender was told what keeps the conversation from being cleared. */
  toldHeldBack?: true
}

/** How long Claude Code has to say it cleared its conversation before the app gives up on knowing. */
const CLEAR_SEEN_MS = 20_000
/** How long a Codex chat has to open its new conversation, its process started again, and how often it is looked at. */
const NEW_SEEN_MS = 60_000
const NEW_LOOK_MS = 500
/** The sessions whose /clear was typed in and not seen done yet (a Codex chat: begun anew). */
const clearing = new Map<string, { mail: Held; previous: string; typedAt: number; timer: ReturnType<typeof setTimeout>; look?: ReturnType<typeof setTimeout> }>()

/** Whether there is a conversation to clear: one never spoken in, or just cleared, takes the message as it is. */
const hasConversation = async (s: Session): Promise<boolean> =>
  !(s.vendor === 'claude' || s.vendor === 'codex') || (!!s.vendorSessionId && !s.clearedAt && !(await parts?.nothingSaid?.(s)))

/** What keeps a session's conversation from being cleared now, apart from words in its input box; null when nothing does. */
function clearHold(target: Session, mail: Held | null): SessionClearHold | null {
  const p = parts
  if (!p) return 'held'
  if (target.vendor !== 'claude' && !usesCodexAppServer(target)) return 'vendor'
  const status = p.status(target.id)
  if (status === 'needs-approval') return 'asking'
  if (p.askedPerson?.(target.id)) return 'item'
  if (status === 'background' || p.subagentsRunning?.(target.id)) return 'background'
  // Counted as of now: asked for long ago, or typed in since, is seen as it is when /clear would go.
  const person = p.personAt?.(target.id)
  if (person === undefined || Date.now() - person < SESSION_CLEAR_PERSON_MS) return 'person'
  // What is held for it goes first, and then the clear is given up (see overtaken); asked for, it is refused.
  if ((!mail && held.has(target.id)) || compactions.has(target.id) || compactingNow.has(target.id) || unanswered.has(target.id)) return 'held'
  // A Codex agent plans no wake-up of its own.
  if (target.vendor !== 'claude') return null
  const plans = p.plansLater?.(target.id)
  // At work, it says so as its turn ends: looked at again then.
  return plans ? 'planned' : plans === undefined && atRest(status) ? 'unseen' : null
}

/** What keeps a Codex chat from being begun anew, or the permission it runs with now, one that can be compared afterwards. */
async function codexHold(sessionId: string): Promise<SessionClearHold | CodexPermissionNow> {
  const now = await parts?.codexClearable?.(sessionId)
  if (typeof now === 'string') return now
  return now && codexPermissionKept(now, now) ? now : 'permission'
}

/**
 * The first of what is held was sent with --clear, its session at rest: its conversation is cleared
 * once nothing there would be lost, and the message typed in once Claude Code says it was (see
 * mailCleared). Whether anything was typed in.
 */
async function clearFirst(sessionId: string, mail: Held): Promise<boolean> {
  const p = parts
  const target = p?.state()?.sessions.find((s) => s.id === sessionId)
  if (!p?.command || !target || clearing.has(sessionId)) return false
  if (mail.before) return checkBegun(sessionId, target, mail, mail.before)
  if (!(await hasConversation(target))) {
    delete mail.clear
    keep()
    later(sessionId, 0)
    return false
  }
  const codex = target.vendor === 'codex'
  let before = codex ? await codexHold(sessionId) : undefined
  let hold = clearHold(target, mail) ?? (typeof before === 'string' ? before : null)
  const typedThere = !hold && !!p.clearable && !(await p.clearable(sessionId))
  // Looked at again right before /clear: much may have happened while the window was asked.
  if (!hold && codex) {
    before = await codexHold(sessionId)
    if (typeof before === 'string') hold = before
  }
  if (!hold) hold = clearHold(target, mail)
  if (hold === 'person') {
    cancelClear(sessionId, mail, hold)
    return false
  }
  if (hold || typedThere) {
    if (mail.from && mail.toldHeld && !mail.toldHeldBack && Date.now() - mail.at >= STILL_HELD_MS) {
      mail.toldHeldBack = true
      tell(mail.from.id, `[Oyakata: still holding your message to the session ${JSON.stringify(target.title)}: its conversation is not cleared yet. ${sessionClearRefusal(target, hold ?? 'draft')}]`)
    }
    later(sessionId, hold ? LOOK_AGAIN_MS : AGAIN_MS)
    return false
  }
  if (clearing.has(sessionId) || typing.has(sessionId) || going || !held.get(sessionId)?.includes(mail) || withTurn(sessionId).some((m) => !m.clear) || !atRest(p.status(sessionId))) {
    later(sessionId, AGAIN_MS)
    return false
  }
  // Waited for from before the command goes: Claude Code may say it cleared before the window answers.
  const wait: NonNullable<ReturnType<typeof clearing.get>> = { mail, previous: target.vendorSessionId!, typedAt: Date.now(), timer: setTimeout(() => clearUnseen(sessionId), codex ? NEW_SEEN_MS : CLEAR_SEEN_MS) }
  clearing.set(sessionId, wait)
  typing.add(sessionId)
  if (codex) {
    const now = before as CodexPermissionNow
    mail.before = { previous: wait.previous, at: wait.typedAt, ...(now.permission ? { permission: now.permission } : {}), network: !!now.network }
    // Kept before it is asked for: what the new conversation is compared with must outlive the app.
    keep()
    lookForNew(sessionId, now)
  }
  const done = await (codex ? p.newConversation?.(sessionId) ?? Promise.resolve(false) : p.command(sessionId, '/clear')).catch(() => false)
  typing.delete(sessionId)
  if (!done && clearing.get(sessionId) === wait) {
    clearTimeout(wait.look)
    clearTimeout(wait.timer)
    clearing.delete(sessionId)
    later(sessionId, AGAIN_MS)
  }
  return false
}

/** A --clear held is given up: the conversation is left as it is, and its sender has the message back. */
function cancelClear(sessionId: string, mail: Held, hold: SessionClearHold): void {
  takeOut(sessionId, [mail])
  sendWaits.failed(mail.id)
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  if (mail.from) tell(mail.from.id, sessionClearCancelledText(target, hold, mail.text))
  later(sessionId, 0)
}

/**
 * Messages of sessions reached one before the --clear held for it was done: clearing now would
 * clear them away, so it is given up.
 */
function overtaken(sessionId: string, batch: readonly Held[]): void {
  if (!batch.some((m) => m.from && m.from.id !== sessionId)) return
  for (const m of held.get(sessionId) ?? []) if (m.clear && !batch.includes(m) && clearing.get(sessionId)?.mail !== m && !(m.before && begunAnew(sessionId, m.before))) cancelClear(sessionId, m, 'held')
}

/** Whether a Codex chat asked to begin anew has left the conversation it had then. */
function begunAnew(sessionId: string, before: CodexBegun): boolean {
  const open = parts?.codexOpenedNow?.(sessionId)?.threadId
  return (!!open && open !== before.previous) || parts?.state()?.sessions.find((s) => s.id === sessionId)?.vendorSessionId !== before.previous
}

/**
 * A Codex chat was asked to begin anew for a message, and that was not seen done (the app started
 * again, or the window did not say): the message goes only into a conversation that may do no more.
 */
function checkBegun(sessionId: string, target: Session, mail: Held, before: CodexBegun): boolean {
  const now = parts?.codexOpenedNow?.(sessionId)
  const opened = now && now.threadId !== before.previous ? now : null
  // Nothing was begun: it has the conversation it had, and is looked at as any other.
  if (!opened && target.vendorSessionId === before.previous) {
    delete mail.before
    keep()
    later(sessionId, AGAIN_MS)
    return false
  }
  if (!opened) {
    mail.lookedSince ??= Date.now()
    if (Date.now() - mail.lookedSince < NEW_SEEN_MS) later(sessionId, NEW_LOOK_MS)
    else {
      takeOut(sessionId, [mail])
      sendWaits.failed(mail.id)
      if (mail.from) tell(mail.from.id, sessionClearUnsureText(target, mail.text))
    }
    return false
  }
  if (!codexPermissionKept(before, opened)) {
    notTheSame(sessionId, mail, before.previous)
    return false
  }
  delete mail.clear
  delete mail.before
  mail.cleared = true
  keep()
  if (mail.from) parts?.cleared?.(sessionId, mail.from.title, before.previous)
  later(sessionId, 1000)
  return false
}

/** Begun anew, and it may do more there: the message is not typed in. */
function notTheSame(sessionId: string, mail: Held, previous: string): void {
  takeOut(sessionId, [mail])
  sendWaits.failed(mail.id)
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  if (mail.from) {
    parts?.cleared?.(sessionId, mail.from.title, previous)
    tell(mail.from.id, sessionClearWiderText(target, mail.text))
  }
  later(sessionId, 0)
}

/** A Codex chat begun anew: once its new conversation is open, the message goes only if it may do no more there. */
function lookForNew(sessionId: string, before: CodexPermissionNow): void {
  const wait = clearing.get(sessionId)
  const now = parts?.codexOpenedNow?.(sessionId)
  if (!wait || going) return
  if (!now || now.threadId === wait.previous) {
    wait.look = setTimeout(() => lookForNew(sessionId, before), NEW_LOOK_MS)
    return
  }
  if (codexPermissionKept(before, now)) return mailCleared(sessionId)
  clearTimeout(wait.timer)
  clearing.delete(sessionId)
  parts?.personCleared?.(sessionId, wait.typedAt, wait.previous)
  notTheSame(sessionId, wait.mail, wait.previous)
}

/** Claude Code cleared a session's conversation (its SessionEnd hook, reason `clear`). */
export function mailCleared(sessionId: string): void {
  const wait = clearing.get(sessionId)
  if (!wait) return
  clearTimeout(wait.look)
  clearTimeout(wait.timer)
  clearing.delete(sessionId)
  delete wait.mail.clear
  delete wait.mail.before
  wait.mail.cleared = true
  keep()
  parts?.personCleared?.(sessionId, wait.typedAt, wait.previous)
  if (wait.mail.from) parts?.cleared?.(sessionId, wait.mail.from.title, wait.previous)
  // A moment for its screen to be drawn anew.
  later(sessionId, 1000)
}

/** Claude Code has not said it cleared: the message is not typed into a conversation that may not be the new one. */
function clearUnseen(sessionId: string): void {
  const wait = clearing.get(sessionId)
  if (!wait || going) return
  clearTimeout(wait.look)
  clearing.delete(sessionId)
  takeOut(sessionId, [wait.mail])
  sendWaits.failed(wait.mail.id)
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  if (wait.mail.from) tell(wait.mail.from.id, sessionClearUnsureText(target, wait.mail.text))
  later(sessionId, AGAIN_MS)
}

/** The order of the messages held since the app started; those read back come before them all. */
let heldOrder = 0
let readBackOrder = -1_000_000_000

/** How long to wait before trying again, when the agent was at rest but could not take it yet (someone typing there, its screen still drawing). */
const AGAIN_MS = 2000
/** How long the command waits for its message to be typed into an agent at rest, before it answers that it is held. */
const ANSWER_WITHIN_MS = 7000
/** How long after a message is typed the agent has to start on it (its status leaves rest) before the next may follow. */
const TURN_START_MS = 20_000
/**
 * How long one at rest may go on not taking what is held for it, for the same reason, before its
 * senders are told why (once) and the log says so: a question of the agent's own that nobody sees
 * (its terminal hidden behind the chat), say, does not pass by itself.
 */
const STILL_HELD_MS = 5 * 60_000
/**
 * While one is not at rest, what is held for it is looked at again this often, as well as when its
 * status changes; and once it has waited this long, the log says so (once).
 */
const LOOK_AGAIN_MS = 60_000
/** How soon it is looked at again while the session's machine has not said yet who it is: it does within seconds. */
const MACHINE_LOOK_MS = 2000
/** One that has not said by now is not waited for: what was held is not delivered, and each sender is told so. */
const MACHINE_WAIT_MS = 60_000
/** Since when each session's machine is waited for to say who it is, and when that was last looked at: not lately, it is a wait of its own. */
const machineWaits = new Map<string, { since: number; looked: number }>()
const LONG_HELD_MS = 30 * 60_000
/** How long to wait before trying again to give one at work a message its input could not take just now (see MailParts.steer's 'later'). */
const MID_TURN_AGAIN_MS = 10_000
/** How soon a session resting long is looked at again when a subagent of it was working. */
const SUBAGENT_RECHECK_MS = Number(process.env.OYAKATA_IDLE_COMPACT_MS) > 0 ? Math.min(Number(process.env.OYAKATA_IDLE_COMPACT_MS), 5 * 60_000) : 5 * 60_000
/** How long a Claude Code session rests before the app looks at compacting it (IDLE_COMPACT_AFTER_MS; shorter in the end-to-end check). */
const RESTED_LONG_MS = Number(process.env.OYAKATA_IDLE_COMPACT_MS) > 0 ? Number(process.env.OYAKATA_IDLE_COMPACT_MS) : IDLE_COMPACT_AFTER_MS

let parts: MailParts | null = null
const held = new Map<string, Held[]>()
/** Already handed over, never to be typed again. Only unfinished turns need checking at restart. */
const checking = new Map<string, MailCheck>()
let ranOn: Set<string> | undefined

function forgetChecks(to: string): void {
  // Ending with the session host: what it was given mid-turn is looked for once the host is back (see mailHostRestarted).
  if (going || restarting.has(to)) return
  const before = checking.size
  for (const m of checking.values()) if (m.to === to) checking.delete(m.id)
  if (checking.size !== before) keep()
}
const sendWaits = new SendWaits()
/** Sessions being typed into now. */
const typing = new Set<string>()
/** Sessions just typed into, until the turn that started ends (`left`: their status has left rest since). */
const started = new Map<string, { at: number; left: boolean }>()
/** One typed into just now: its turn may have begun already, told before the word that what was typed was taken. */
const typedNow = (sessionId: string) => ({ at: Date.now(), left: !atRest(parts?.status(sessionId)) })
const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** The messages sent lately, for the limit on how many. */
const recent: { at: number; by: string }[] = []
const count = (at: number, by: string) => recent.splice(0, recent.length, ...counting(recent, at, SESSION_SEND_LIMITS), { at, by })
/** Set for when the next message over the minute's number has its turn. */
let nextTurn: ReturnType<typeof setTimeout> | undefined

/** The messages whose turn has not come, the first sent first, with the session each is for and when it may go. */
function waitingForTurn(now: number): { to: string; mail: Held; at: number }[] {
  const waiting = [...held].flatMap(([to, queue]) => queue.flatMap((mail) => (mail.overLimit ? [{ to, mail }] : []))).sort((a, b) => a.mail.order - b.mail.order)
  const times = minuteTimes(recent, waiting.map((w) => w.mail.from!.id), now, SESSION_SEND_LIMITS)
  return waiting.map((w, i) => ({ ...w, at: times[i]! }))
}

/**
 * Gives a turn to each message over the minute's number that has room now, and looks again when the
 * next one has; the sessions they are for, to deliver to. Not before what was held when the app last
 * went is read back: that comes first.
 */
function giveTurns(): Set<string> {
  clearTimeout(nextTurn)
  const to = new Set<string>()
  if (going || !ready) return to
  const now = Date.now()
  const waiting = waitingForTurn(now)
  for (const w of waiting) {
    if (w.at > now) continue
    delete w.mail.overLimit
    count(now, w.mail.from!.id)
    if (w.mail.compact) compactsFirst(w.to, w.mail)
    to.add(w.to)
  }
  const next = Math.min(...waiting.map((w) => w.at).filter((at) => at > now))
  if (next < Infinity) {
    nextTurn = setTimeout(deliverTurns, next - now)
    nextTurn.unref?.()
  }
  if (to.size) keep()
  return to
}

function deliverTurns(): void {
  for (const to of giveTurns()) void deliver(to)
}

/** What is held for a session and has its turn. */
const withTurn = (sessionId: string): Held[] => (held.get(sessionId) ?? []).filter((m) => !m.overLimit)

/**
 * `session send --compact`: one at rest with a large conversation, and nothing else held for it, is
 * compacted first; the message goes in once that is over. One at work, or with little in it, is sent
 * to as usual. Whether it is.
 */
function compactsFirst(sessionId: string, mail: Held): boolean {
  const p = parts
  const state = p?.state()
  const target = state?.sessions.find((s) => s.id === sessionId)
  const caller = state?.sessions.find((s) => s.id === mail.from?.id)
  const asked = compactions.get(sessionId)
  if (!p || !target || !caller || withTurn(sessionId).some((m) => m !== mail) || !atRest(p.status(sessionId)) || (asked && !asked.idle)) return false
  if (justCompacted.has(sessionId) || !compactsBeforeMail(target.vendor, p.context?.(sessionId))) return false
  compactions.set(sessionId, { from: { id: caller.id, title: caller.title }, text: sessionCompactCommand(target, caller, ''), first: true })
  return true
}
/**
 * Sessions watched (`oyakata session watch`), each watcher told once, then let go; and those started
 * with `oyakata session new --report`. While the app runs; a bot's are kept (see botWatches.ts).
 */
const watches = new SessionWatches()
/** Each session's status before its latest change, for what it reports. */
const lastStatus = new Map<string, SessionStatus>()

/** Takes up again what the bots watched and started to report when the app last went, once the bots are known. */
export function restoreBotWatches(file: string): void {
  // One removed since is dropped. Nothing saved yet, or not as it should be: all are kept.
  watches.restore(file, (parts?.state() as Partial<AppState> | null | undefined)?.sessions)
}

/** A bot removed: it is told of nothing more. */
export function botWatchesRemoved(botId: string): void {
  watches.botRemoved(botId)
}

/** The file what is held is kept in; null until the app says (see startSessionMail). */
let keptIn: string | null = null
/** Reading back what was held when the app last went has begun, and is done (see restoreHeldMail): till then nothing is written or typed in. */
let restored = false
let ready = false
/**
 * The file has been read back (or there was none): only then is it written over. One that could
 * not be read is tried again (see readLater), and meanwhile left as it is.
 */
let fileRead = false
let readAgain: ReturnType<typeof setTimeout> | undefined
/** The files beside the file that were taken in (see readAllKept), to go once it is written; and whether this run wrote its own. */
let takenSides: string[] = []
let sideWritten = false
/** The app is going: what is held stays as it is in its file, for the next start. */
let going = false
/** A write of the file is on its way, and whether what is held has changed since it began. */
let writing = false
let changed = false
/**
 * Sessions not running when what was held for them (or a word for them) was read back: it waits for
 * them to start, rather than counting as lost, until it is too old (see expireLater).
 */
const waitsForStart = new Set<string>()
/**
 * Sessions the session host is restarted under (see mailHostRestarting): ending with it, they start
 * again, so nothing held for them is lost, and their watchers keep watching.
 */
const restarting = new Set<string>()

// An agent may exit just before its host. Keep a queue containing a task prompt
// intact for the same interval the host uses to decide which sessions to resume.
const awaitingHost = new Map<string, ReturnType<typeof setTimeout>>()

function endHostWait(id: string): boolean {
  clearTimeout(awaitingHost.get(id))
  return awaitingHost.delete(id)
}

export function mailMayEndWithHost(id: string, ms: number): void {
  endHostWait(id)
  if (!ms || going || restarting.has(id) || !taskPromptHeld(id)) return
  const timer = setTimeout(() => {
    awaitingHost.delete(id)
    if (held.has(id) && !typing.has(id)) lost(id)
  }, ms)
  timer.unref?.()
  awaitingHost.set(id, timer)
}

/**
 * Sessions the app stopped only to start them again (moved to a worktree, rewound, restarted), till
 * they run: nothing held for them is lost, what they watch is told them once they do, and their
 * watchers keep watching.
 */
const startsAgain = new Set<string>()
let expiry: ReturnType<typeof setTimeout> | undefined
/** Sessions that refused a message in the middle of a turn: what waits for them goes once the turn is over. */
const noSteer = new Set<string>()
/** Sessions at work that could not take a message into their turn just now, and may in a while (see MID_TURN_AGAIN_MS). */
const steerLater = new Set<string>()
/**
 * Messages given into a turn under way and not said to be taken in time (see answeredLater), by the
 * session they went to: never given again, as they may have gone in; kept in the file marked so.
 */
const unanswered = new Map<string, Held[]>()
/** Messages given into a turn under way now, their answer not come yet: kept in the file as not known meanwhile. */
const steering = new Set<Held>()
/** Sessions at rest whose window could not type what is held for them: why, as it said, and since when it says so. */
const notNow = new Map<string, { why: MailNotNow; since: number }>()
/** Sessions whose held messages the log has said have waited long while they work (see LONG_HELD_MS). */
const loggedLong = new Set<string>()

/** The window could not type what is held for a session at rest, and says why (see typeMail in the window). */
export function mailNotTaken(sessionId: string, why: MailNotNow): void {
  const before = notNow.get(sessionId)
  notNow.set(sessionId, { why, since: before?.why === why ? before.since : Date.now() })
  if (before?.why !== why) taskPromptsMayHaveChanged(sessionId)
}

/** How long a scheduled task's prompt waits for its session before the person is told: long enough to finish a sentence. */
const TASK_TOLD_AFTER_MS = Number(process.env.OYAKATA_TASK_WAITS_MS) > 0 ? Number(process.env.OYAKATA_TASK_WAITS_MS) : 60_000

/**
 * Holds a scheduled task's prompt for the session it goes on in, as a message from another session
 * is: typed in once its agent is at rest with an empty input box, so it never goes with words the
 * person has not sent. On its own, never into a turn under way. False when that session does not run:
 * then a page starts it, and gives it the prompt.
 */
export function holdTaskPrompt(task: { id: string; name: string; vendor: VendorId; cwd: string; prompt: string }, sessionId: string): boolean {
  const p = parts
  const session = p?.state()?.sessions.find((s) => s.id === sessionId)
  const status = p?.status(sessionId)
  if (!p || going || !session || session.archived || session.draft || session.vendor === 'shell' || session.vendor !== task.vendor || session.cwd !== task.cwd) return false
  if (status === undefined || status === 'not-started' || status === 'exited' || p.agentEnded(sessionId)) return false
  const mail: Held = { id: newMailId(), task: { id: task.id, name: task.name }, text: task.prompt, at: Date.now(), order: heldOrder++ }
  held.set(sessionId, [...(held.get(sessionId) ?? []), mail])
  keep()
  const told = setTimeout(() => {
    if (!going && held.get(sessionId)?.includes(mail) && !typing.has(sessionId)) parts?.taskPromptWaits?.(shownPrompt(sessionId, mail.task!))
  }, TASK_TOLD_AFTER_MS)
  told.unref?.()
  void deliver(sessionId)
  p.taskPromptsChanged?.()
  return true
}

const shownPrompt = (sessionId: string, task: { id: string; name: string }): HeldTaskPrompt => {
  const why = notNow.get(sessionId)?.why
  return { sessionId, taskId: task.id, name: task.name, draft: why === 'draft' || why === 'typing' || why === 'composing' }
}

/** The scheduled tasks' prompts that wait for their sessions, the one being typed in now left out. */
export function heldTaskPrompts(): HeldTaskPrompt[] {
  return [...held].flatMap(([sessionId, queue]) => (typing.has(sessionId) && !notNow.has(sessionId) ? [] : queue.flatMap((m) => (m.task ? [shownPrompt(sessionId, m.task)] : []))))
}

/** Whether a scheduled task's prompt waits for this session. */
export const taskPromptHeld = (sessionId: string): boolean => !!held.get(sessionId)?.some((m) => m.task)

/** Takes back the prompts a task has waiting; the sessions they were for. One being typed in just now goes on. */
export function dropTaskPrompts(taskId: string): string[] {
  const dropped: string[] = []
  for (const [sessionId, queue] of [...held]) {
    const own = typing.has(sessionId) ? [] : queue.filter((m) => m.task?.id === taskId)
    if (!own.length) continue
    dropped.push(sessionId)
    takeOut(sessionId, own)
  }
  return dropped
}

function taskPromptsMayHaveChanged(sessionId: string): void {
  if (taskPromptHeld(sessionId)) parts?.taskPromptsChanged?.()
}

/**
 * A compaction asked for a session (`oyakata session compact`, `session send --compact`), or one the
 * app gives a large one resting long (see restedLong), till it begins: one for each session, while
 * the app runs.
 */
interface Compaction {
  /** The session that asked; unset for the app's own. */
  from?: { id: string; title: string }
  /** It goes before what is held for the session (`session send --compact`), not after it. */
  first?: true
  /** The app's own, for a session at rest: let go once it works again (someone came back to it). */
  idle?: true
  /** What is typed into its agent: its /compact. */
  text: string
  /** Its sender was told it is held: it is told again once it begins. */
  toldHeld?: boolean
  /** Called once it begins. */
  begun?: () => void
  /** Its session stopped first; and what to call then, for the command still waiting. */
  lost?: boolean
  lostNow?: () => void
}
const compactions = new Map<string, Compaction>()
/**
 * Sessions compacting now, as asked here, till they are at rest again (`left`: their status has
 * left rest since it was typed in): nothing goes into the turn meanwhile, as it would be lost.
 */
const compactingNow = new Map<string, { at: number; left: boolean }>()
/** Each Claude Code session at rest: since when, and the look in a while at whether to compact it (see restedLong). */
const resting = new Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>()
/** How full each session was when the app last compacted it at rest: not again till its agent says otherwise. */
const compactedAt = new Map<string, number>()
/**
 * Sessions that began a compaction and have not changed status since: one that compacted by itself
 * while it waits. Not compacted again then, whatever size its agent last said.
 */
const justCompacted = new Set<string>()

/** A session's agent began compacting its conversation (its PreCompact hook). */
export function mailCompacting(sessionId: string): void {
  justCompacted.add(sessionId)
  if (compactions.get(sessionId)?.idle) compactions.delete(sessionId)
}

/**
 * A session `oyakata session new` started: one started with --report reports to the one that started
 * it, and one an agent gave a first message is at work for it.
 */
export function sessionStarted(startedId: string, callerId: string, request: { agent: VendorId; report?: true; message?: string; callerEnded?: true }): void {
  if (request.report) watches.report(startedId, toldFor(callerId))
  const caller = parts?.state()?.sessions.find((s) => s.id === callerId)
  // What a shell starts is a person's.
  if (request.callerEnded || !caller || caller.vendor === 'shell') return
  parts?.startedByAgent?.(startedId)
  if (!request.message) return
  parts?.delegated(startedId)
}

/** `file`: the file in the app's data folder what is held is kept in. */
export function startSessionMail(p: MailParts, file: string): void {
  parts = p
  keptIn = file
}

/** `oyakata session list`, run in `callerId`. */
function listSessions(callerId: string, request: SessionListRequest, onMachine?: string): CliReply {
  const all = parts?.state()
  const state = all && onMachine ? stateOnMachine(all, onMachine) : all
  if (!state) return { ok: false, message: 'oyakata: the app is still loading' }
  // Listed as its page shows it. Only listed: what is held or sent goes by whether it runs.
  const status = (id: string) => parts?.status(id) ?? (parts?.exited?.(id) ? 'exited' : undefined)
  const end = (id: string) => parts?.turnEnd?.(id)
  const json = request.json === true
  if (request.what === 'workbenches') return { ok: true, message: workbenchListText(state, json, parts?.shownWorkbenches?.()) }
  if (request.what === 'status') return { ok: true, message: appStatusText(state, status, json) }
  return { ok: true, message: json ? sessionListJson(state, callerId, status, end) : sessionListText(state, callerId, status, end) }
}

/** What a command that would hold something is answered once the app is going: what is held was written already, for the next start. */
const GOING: CliReply = { ok: false, message: 'oyakata: the app is quitting or restarting: nothing was sent; try again once it is open' }

/** Answers `oyakata session list`, `send` (with its message read already) and `read`. */
/**
 * `oyakata session compact`, run in `callerId`: the other session's agent is given its /compact
 * (see sessionCompact.ts in @oyakata/core), as a held message is typed in: once it is at rest, after
 * what is held for it. Waited for a while, so the answer says whether it began or is held.
 */
async function compactCommand(callerId: string, request: SessionCompactRequest, p: MailParts, state: AppState): Promise<CliReply> {
  const caller = state.sessions.find((s) => s.id === callerId)
  if (!caller) return { ok: false, message: 'oyakata: this session is no longer in the app' }
  const found = findSession(state, request.name)
  if ('error' in found) return { ok: false, message: found.error }
  const target = found.session
  const [callerDefault, targetDefault] = await Promise.all([defaultPermission(caller.vendor, caller.cwd, caller.account?.folder), defaultPermission(target.vendor, target.cwd, target.account?.folder)])
  const refusal =
    sessionCompactRefusal(caller, target, p.status(target.id), p.agentEnded(target.id)) ??
    sessionSendPermission(caller, target, p.agentEnded(callerId) || p.status(callerId) === 'exited', { caller: callerDefault, target: targetDefault }) ??
    sessionSendRateRefusal(recent, callerId, Date.now())
  if (refusal) return { ok: false, message: refusal }
  if (going) return GOING
  // The app's own for one at rest gives way to one asked for: the same, said who asked it.
  if (compactions.has(target.id) && !compactions.get(target.id)!.idle) return { ok: false, message: `oyakata: "${target.title}" is to be compacted already, once it is at rest` }
  count(Date.now(), callerId)
  let begun = false
  let answer: () => void = () => {}
  const begunSoon = new Promise<void>((resolve) => (answer = resolve))
  const compaction: Compaction = { from: { id: caller.id, title: caller.title }, text: sessionCompactCommand(target, caller, request.keep), begun: () => ((begun = true), answer()) }
  compactions.set(target.id, compaction)
  void deliver(target.id)
  const waiting = !!held.get(target.id)?.length
  if (!waiting && atRest(p.status(target.id)) && !waitsForTurn(target.id)) {
    await Promise.race([begunSoon, new Promise((resolve) => setTimeout(resolve, ANSWER_WITHIN_MS)), new Promise<void>((resolve) => (compaction.lostNow = resolve))])
  }
  const codexNote = target.vendor === 'codex' && request.keep ? ' (Codex takes no "what to keep": it chooses what to keep itself)' : ''
  if (begun) return { ok: true, message: `Compacting "${target.title}" now${codexNote}` }
  if (compaction.lost) return { ok: false, message: `oyakata: "${target.title}" stopped before it could be compacted` }
  // Told it is held: an agent is told again once it begins (a shell is not: it would run as a command).
  compaction.toldHeld = caller.vendor !== 'shell'
  const once = waiting ? 'what is held for it has gone in and it is at rest' : waitingFor(p.status(target.id), waitsForTurn(target.id), notNow.get(target.id)?.why).replace(/^once /, '')
  return { ok: true, message: `Held for "${target.title}": compacted once ${once}${caller.vendor === 'shell' ? '' : '; this session is told when it begins'}${codexNote}` }
}

/** Gives a session's agent the /compact asked for it, if it may be now (at rest, nothing held before it); whether it was given. */
async function compactNow(sessionId: string): Promise<boolean> {
  const p = parts
  const c = compactions.get(sessionId)
  if (!p?.command || !c || typing.has(sessionId) || going || !ready) return false
  const status = p.status(sessionId)
  if (status === undefined || status === 'not-started' || status === 'exited' || p.agentEnded(sessionId)) {
    compactionLost(sessionId)
    return false
  }
  if (!atRest(status)) return false
  const last = started.get(sessionId)
  if (last && !last.left) {
    const wait = TURN_START_MS - (Date.now() - last.at)
    if (wait > 0) {
      later(sessionId, wait)
      return false
    }
  }
  typing.add(sessionId)
  const done = await p.command(sessionId, c.text).catch(() => false)
  typing.delete(sessionId)
  if (done && compactions.get(sessionId) === c) {
    compactions.delete(sessionId)
    started.set(sessionId, typedNow(sessionId))
    compactingNow.set(sessionId, typedNow(sessionId))
    c.begun?.()
    const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
    if (c.toldHeld && c.from) tell(c.from.id, sessionCompactStartedText(target))
  } else if (compactions.has(sessionId)) later(sessionId, AGAIN_MS)
  return done
}

/** What was asked for a session that stopped first is not done, and its sender told so (if it was told it is held). */
function compactionLost(sessionId: string): void {
  const c = compactions.get(sessionId)
  if (!c || going) return
  compactions.delete(sessionId)
  c.lost = true
  c.lostNow?.()
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  if (c.toldHeld && c.from && c.from.id !== sessionId) tell(c.from.id, sessionCompactLostText(target))
}

/**
 * `onMachine`: asked by a session on another machine (as machineKey names it), which sees only the
 * sessions there (see stateOnMachine); one elsewhere is answered as a name no session has.
 */
export async function sessionsCommand(callerId: string, request: SessionListRequest | SessionRenameOtherRequest | WorkbenchWriteRequest | SessionReadRequest | SessionWatchRequest | SessionArchiveRequest | SessionCompactRequest | (SessionSendRequest & { message: string }), onMachine?: string): Promise<CliReply> {
  if (request.kind === 'session-list') return listSessions(callerId, request, onMachine)
  const p = parts
  const all = p?.state()
  const state = all && onMachine ? stateOnMachine(all, onMachine) : all
  if (!p || !state) return { ok: false, message: 'oyakata: the app is still loading' }
  if (request.kind === 'session-read') {
    const found = findSession(state, request.name)
    if ('error' in found) return { ok: false, message: found.error }
    const refusal = sessionReadRefusal(found.session)
    return refusal ? { ok: false, message: refusal } : readSession(found.session, p.status(found.session.id), request.last)
  }
  if (request.kind === 'session-watch') {
    const watcher = state.sessions.find((s) => s.id === callerId)
    if (!watcher) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    const found = findSession(state, request.name)
    if ('error' in found) return { ok: false, message: found.error }
    const target = found.session
    // Asked in a bot's conversation, it is the bot that watches.
    const by = toldFor(callerId)
    const refusal = sessionWatchRefusal(watcher, target, p.status(target.id), p.agentEnded(target.id), watches.counts((id) => (p.status(id) ?? 'not-started') !== 'not-started'), by, isBotId(by) && toldFor(target.id) === by)
    if (refusal) return { ok: false, message: refusal }
    watches.watch(target.id, by)
    if (isBotId(by)) return { ok: true, message: `Watching "${target.title}": the next time it finishes its turn or waits for a person, you are given it with what else comes in for you` }
    return { ok: true, message: `Watching "${target.title}": this session is told the next time it finishes its turn or waits for a person` }
  }
  if (request.kind === 'session-compact') return compactCommand(callerId, request, p, state)
  if (request.kind === 'session-archive') {
    const found = findSession(state, request.name)
    if ('error' in found) return { ok: false, message: found.error }
    const target = found.session
    const id = target.id
    const block = p.archiveBlock(id)
    const status = block === 'asking' ? 'needs-approval'
      : p.status(id) ?? (p.exited?.(id) ? 'exited' : 'not-started')
    const stoppedConversation = block === 'stopped' && status === 'not-started' ? target.vendorSessionId : undefined
    const pending = block === 'pending' || mailOnItsWay(id) || compactions.has(id) || compactingNow.has(id) || p.subagentsRunning?.(id)
    const refusal = sessionArchiveRefusal(callerId, target, status, pending, stoppedConversation)
    if (refusal) return { ok: false, message: refusal }
    return { ok: true, message: '', archive: { kind: 'archive-started', target: id, ...(stoppedConversation ? { stoppedConversation } : {}) } }
  }
  if (request.kind === 'workbench-write') {
    // Checked here, which knows each agent's permissions; the window then makes the change (see cli.ts).
    const asker = state.sessions.find((s) => s.id === callerId)
    if (!asker) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    let workbench: string
    if (request.action === 'add') {
      const found = findWorkbench(state, request.to)
      if ('error' in found) return { ok: false, message: found.error }
      if (found.workbench.asleep) return { ok: false, message: `oyakata: the workbench "${found.workbench.name}" is asleep; wake it first` }
      workbench = found.workbench.id
    } else {
      // A name is how a workbench is addressed: one already taken is not given again.
      if (state.workbenches.some((w) => w.name.trim().toLowerCase() === request.name.toLowerCase())) return { ok: false, message: `oyakata: a workbench is named "${request.name}" already; give another name, or use workbench add` }
      workbench = newId('wb')
    }
    const ids: string[] = []
    for (const to of request.sessions) {
      const named = findSession(state, to)
      if ('error' in named) return { ok: false, message: named.error }
      const target = named.session
      if (target.id !== callerId) {
        const [askerDefault, targetDefault] = await Promise.all([defaultPermission(asker.vendor, asker.cwd, asker.account?.folder), defaultPermission(target.vendor, target.cwd, target.account?.folder)])
        const refusal = sessionSendPermission(asker, target, p.agentEnded(callerId) || p.status(callerId) === 'exited', { caller: askerDefault, target: targetDefault }, 'move')
        if (refusal) return { ok: false, message: refusal }
      }
      if (!ids.includes(target.id)) ids.push(target.id)
    }
    return { ok: true, message: '', place: { kind: 'workbench-place', workbench, ...(request.action === 'new' ? { name: request.name } : {}), sessions: ids } }
  }
  if (request.kind === 'session-rename-other') {
    // Checked here, which knows each agent's permissions; the window then makes the change (see cli.ts).
    const asker = state.sessions.find((s) => s.id === callerId)
    if (!asker) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    const named = findSession(state, request.to)
    if ('error' in named) return { ok: false, message: named.error }
    const target = named.session
    // Not one put away: it is not listed, and a rename would not be seen.
    if (target.archived) return { ok: false, message: `oyakata: "${target.title}" is put away; open it first` }
    const [askerDefault, targetDefault] = await Promise.all([defaultPermission(asker.vendor, asker.cwd, asker.account?.folder), defaultPermission(target.vendor, target.cwd, target.account?.folder)])
    const refusal =
      (target.id === callerId ? null : sessionSendPermission(asker, target, p.agentEnded(callerId) || p.status(callerId) === 'exited', { caller: askerDefault, target: targetDefault }, 'rename')) ??
      sessionNameTakenRefusal(state, target.id, request.name)
    return refusal ? { ok: false, message: refusal } : { ok: true, message: '', target: target.id }
  }
  const caller = state.sessions.find((s) => s.id === callerId)
  if (!caller) return { ok: false, message: 'oyakata: this session is no longer in the app' }
  const found = findSession(state, request.to)
  // A bot is also named by its own name, where no session is: its conversation may have been renamed or removed.
  // A bot is of this computer: not one a session on another machine sees.
  const namedBot = 'error' in found && !onMachine ? botNamed(listBots(), request.to) : undefined
  if ('error' in found && !namedBot) return { ok: false, message: found.error }
  // Named so, it stands for its conversation: in its own folder, whose settings say what it may do.
  const target: Session = 'error' in found
    ? { id: namedBot!.homeSessionId ?? namedBot!.id, vendor: namedBot!.vendor, cwd: namedBot!.folder, title: namedBot!.name, createdAt: namedBot!.createdAt, ...(namedBot!.launch ? { launch: namedBot!.launch } : {}) }
    : found.session
  // Each one's agent runs in the default its settings set, when none is passed to it.
  const [callerDefault, targetDefault] = await Promise.all([defaultPermission(caller.vendor, caller.cwd, caller.account?.folder), defaultPermission(target.vendor, target.cwd, target.account?.folder)])
  // A bot keeps what is sent to it whether its conversation runs or not: it is woken for it.
  const bot = namedBot ? (botOfSession(caller.id)?.id === namedBot.id ? null : namedBot) : onMachine ? null : botKeepingFor(target.id, caller.id)
  if (namedBot && !bot) return { ok: false, message: 'oyakata: a session cannot send to itself' }
  const toBot = !!bot
  const callerEnded = p.agentEnded(callerId) || p.status(callerId) === 'exited'
  const refusal =
    sessionSendRefusal(caller, target, toBot ? 'running' : p.status(target.id), toBot ? false : p.agentEnded(target.id)) ??
    (bot
      ? botSendPermission(p.state() ?? state, caller, target, bot, callerEnded, { caller: callerDefault, bot: targetDefault })
      : sessionSendPermission(caller, target, callerEnded, { caller: callerDefault, target: targetDefault })) ??
    // A bot keeps what it is sent in a file of its own, where nothing waits for a turn.
    (toBot ? sessionSendRateRefusal(recent, callerId, Date.now()) : null)
  if (refusal) return { ok: false, message: refusal }
  // A bot is given what comes in later, together: there is no answer of its to wait for now.
  if (toBot && request.waitSeconds) return { ok: false, message: `oyakata: "${target.title}" is a bot's conversation, given messages together later; send without --wait, and it answers when it wakes` }
  // A bot keeps what is sent to it: nothing of its conversation is cleared for it.
  if (toBot && request.clear) return { ok: false, message: sessionClearRefusal(target, 'bot') }
  // With --clear, refused at once where something would be lost; one at work is looked at again once at rest.
  const clear = !toBot && !!request.clear && (await hasConversation(target))
  if (clear) {
    const codex = target.vendor === 'codex' && usesCodexAppServer(target) ? await codexHold(target.id) : null
    const hold = clearHold(target, null) ?? (typeof codex === 'string' ? codex : null) ?? (p.clearable && atRest(p.status(target.id)) && !(await p.clearable(target.id)) ? 'draft' : null)
    if (hold) return { ok: false, message: sessionClearRefusal(target, hold) }
  }
  // What a bot is sent is kept in a file of its own, as it comes.
  if (going && !toBot) return GOING
  const at = Date.now()
  if (toBot) count(at, callerId)
  // To a bot's conversation: kept, and given to its work conversation with what else comes in (counted as any message).
  const entry = { kind: 'mail' as const, from: caller.id, fromTitle: caller.title, text: request.message }
  const forBot = !bot ? null : namedBot ? (tellBot(bot.id, entry) ? bot : null) : botTakes(target.id, entry)
  if (forBot) return { ok: true, message: botTakenReply(forBot) }
  const own = waitingForTurn(at).filter((w) => w.mail.from!.id === callerId)
  const tooMany = sessionSendQueueRefusal(own.length, (own[0]?.at ?? at) - at)
  if (tooMany) return { ok: false, message: tooMany }
  // Two asking at once: the first alone is held for it.
  if (clear && (held.has(target.id) || compactions.has(target.id))) return { ok: false, message: sessionClearRefusal(target, 'held') }
  const queue = held.get(target.id) ?? []
  const ahead = withTurn(target.id).length
  let typed: 'at rest' | 'mid-turn' | null = null
  let answer: () => void = () => {}
  const typedSoon = new Promise<void>((resolve) => (answer = resolve))
  const mail: Held = { id: newMailId(), from: { id: caller.id, title: caller.title }, text: sessionMailText(caller, request.message), at, order: heldOrder++, overLimit: true, ...(request.compact ? { compact: true as const } : {}), ...(clear ? { clear: true as const } : {}), typed: (steered) => ((typed = steered ? 'mid-turn' : 'at rest'), answer()) }
  const completion = request.waitSeconds ? sendWaits.open(mail.id, target.id, callerId, request.waitSeconds) : undefined
  queue.push(mail)
  held.set(target.id, queue)
  keep()
  // To an agent at rest it is typed at once, or after a moment (its screen still drawing, say); to
  // one that takes it mid-turn, as soon as it says it took it: waited for a while, so the answer
  // says what happened. Not given into the turn at the first try, it is not tried again soon: the
  // answer comes at once.
  // Its turn comes at once when the minute has room, after those that wait already.
  const turns = giveTurns()
  for (const to of turns) if (to !== target.id) void deliver(to)
  const compactFirst = !!request.compact && ahead === 0 && !mail.overLimit && !!compactions.get(target.id)?.first
  const tried = turns.has(target.id) ? deliver(target.id).catch(() => false) : Promise.resolve(false)
  if (completion) return completion
  const goesAt = waitingForTurn(Date.now()).find((w) => w.mail === mail)?.at
  if (goesAt !== undefined && ready) {
    mail.toldHeld = true
    return { ok: true, message: sessionSendWaitsText(target, goesAt - Date.now(), caller.vendor !== 'shell') }
  }
  const status = p.status(target.id)
  if (compactFirst) {
    mail.toldHeld = true
    return { ok: true, message: `Held for "${target.title}": compacting its conversation first; typed in once that is over${caller.vendor === 'shell' ? '' : '; this session is told when it is'}` }
  }
  const wait = new Promise((resolve) => setTimeout(resolve, ANSWER_WITHIN_MS))
  if (ahead === 0 && atRest(status) && !waitsForTurn(target.id)) await Promise.race([typedSoon, wait])
  else if (ahead === 0 && status === 'working' && p.midTurn?.(target.id)) await Promise.race([typedSoon, tried, wait])
  if (typed === 'mid-turn') return { ok: true, message: `Sent to "${target.title}", into the turn it is working on` }
  if (typed) return { ok: true, message: mail.cleared ? `Cleared the conversation of "${target.title}" and sent` : `Sent to "${target.title}"` }
  // Told it is held: an agent is told again once it goes in (a shell is not: it would run as a command).
  mail.toldHeld = true
  const why = ahead ? `after ${ahead} message${ahead === 1 ? '' : 's'} before it` : waitingFor(p.status(target.id), waitsForTurn(target.id), notNow.get(target.id)?.why, steerLater.has(target.id) || typing.has(target.id))
  return { ok: true, message: `Held for "${target.title}": typed in ${why}${caller.vendor === 'shell' ? '' : '; this session is told when it is'}` }
}

/**
 * Whether what was just typed into a session has not started its turn yet, so the next waits for
 * it (see deliver). One whose turn has begun since (and, at rest now, ended) does not hold the next.
 */
function waitsForTurn(sessionId: string): boolean {
  const last = started.get(sessionId)
  return !!last && !last.left
}

/** Whether a message is on its way into a session: held for it, being typed in, or typed in and its turn not begun. Stopped now, it would be lost. */
export function mailOnItsWay(sessionId: string): boolean {
  const last = started.get(sessionId)
  return held.has(sessionId) || typing.has(sessionId) || (!!last && !last.left && Date.now() - last.at < TURN_START_MS)
}

/**
 * `notNow`: why the window could not type it just now, as it said. `intoTurn`: one at work may yet
 * take it into its turn, its input box not free just now.
 */
function waitingFor(status: SessionStatus | undefined, justTyped: boolean, notNow?: MailNotNow, intoTurn = false): string {
  if (status === 'working') return intoTurn ? 'once its input box is free (into the turn it is working on) or its turn is over' : 'once its turn is over'
  if (status === 'needs-approval') return 'once its question is answered and its turn is over'
  if (justTyped) return 'once it has taken the message typed in before'
  // At rest, and still not taken: say what holds it.
  if (atRest(status)) return `once its prompt is free (${notNow ? MAIL_NOT_NOW[notNow] : 'a draft in its input, an open menu or its screen still drawing holds it back'})`
  return 'once it is ready'
}

/**
 * Types what is held for a session, if it may be now: the first message, with those after it that
 * fit, as one (see sessionMailBatch); whether it was typed. To an agent that takes a message in the
 * middle of its turn (a Codex chat, Claude Code), it goes in as it works; to any other, once it is
 * at rest. Looked at again when its status changes, and a moment later when it could not take it yet.
 */
async function deliver(sessionId: string): Promise<boolean> {
  // Ending with the session host, to start again: what is held waits for it (see mailHostRestarted).
  if (restarting.has(sessionId) || awaitingHost.has(sessionId)) return false
  const p = parts
  const all = held.get(sessionId)
  // Nothing held, or a compaction asked to go first (`session send --compact`): it may go now; what
  // is held waits for the turn it starts to end.
  if (!all?.length || compactions.get(sessionId)?.first) return compactNow(sessionId)
  // A /clear on its way: nothing goes in till it is seen done, or given up.
  if (clearing.has(sessionId)) return false
  // Not before what was held when the app last went has been read back: that goes first.
  if (!p || typing.has(sessionId) || going || !ready) return false
  const status = p.status(sessionId)
  // Held across a restart for one not running again yet: it waits for it to start.
  if ((waitsForStart.has(sessionId) || startsAgain.has(sessionId)) && (status === undefined || status === 'not-started')) return false
  if (status === undefined || status === 'not-started' || status === 'exited' || p.agentEnded(sessionId)) {
    lost(sessionId)
    return false
  }
  // Sent for it while it ran on another machine, one that had its name before: not given to this one.
  const another = all.filter((m) => p.meantFor?.(sessionId, m.at) === 'another')
  if (another.length) {
    held.set(sessionId, all.filter((m) => !another.includes(m)))
    keep()
    notDelivered(sessionId, another)
    return deliver(sessionId)
  }
  if (all.some((m) => p.meantFor?.(sessionId, m.at) === 'unknown')) {
    const now = Date.now()
    const wait = machineWaits.get(sessionId)
    const since = wait && now - wait.looked < 5 * MACHINE_LOOK_MS ? wait.since : now
    machineWaits.set(sessionId, { since, looked: now })
    if (now - since < MACHINE_WAIT_MS) later(sessionId, MACHINE_LOOK_MS)
    else lost(sessionId)
    return false
  }
  machineWaits.delete(sessionId)
  // Those whose turn in the minute's number has not come stay behind (see giveTurns).
  const mine = withTurn(sessionId)
  // One sent with --clear does not keep the others waiting: they go first, and it is given up.
  const others = mine.filter((m) => !m.clear)
  const queue = others.length ? others : mine
  if (!queue.length) return false
  // Mid-turn only while it works: never on a question it asks (needs-approval), as at rest.
  // Never into a compaction asked here: what goes in while it runs is lost.
  // Nor a scheduled task's prompt: it starts a turn of its own.
  const midTurn = !queue[0]!.task && !queue[0]!.clear && status === 'working' && !noSteer.has(sessionId) && !compactingStill(sessionId) && !!p.steer && !!p.midTurn?.(sessionId)
  if (!atRest(status) && !midTurn) {
    // Its status changing brings it here again; and in a while, should a change be missed.
    heldLong(sessionId, queue, status)
    later(sessionId, LOOK_AGAIN_MS)
    return false
  }
  if (!midTurn) {
    const last = started.get(sessionId)
    if (last && !last.left) {
      const wait = TURN_START_MS - (Date.now() - last.at)
      if (wait > 0) {
        later(sessionId, wait)
        return false
      }
    }
    started.delete(sessionId)
  }
  if (queue[0]!.clear) return clearFirst(sessionId, queue[0]!)
  typing.add(sessionId)
  const receiver = p.state()?.sessions.find((s) => s.id === sessionId)
  const task = queue[0]!.task
  const startCodex = !task && !midTurn && receiver && usesCodexAppServer(receiver) ? p.startCodex : undefined
  const terminalCodex = receiver?.vendor === 'codex' && !usesCodexAppServer(receiver)
  // A scheduled task's prompt goes alone, and what comes before it does not take it along.
  const stop = queue.findIndex((m) => m.task)
  const together = task ? 1 : stop === -1 ? queue.length : stop
  const batch = queue.slice(0, terminalCodex ? 1 : sessionMailBatch(queue.slice(0, together).map((m) => m.text)))
  const text = task ? batch[0]!.text : sessionMailBundleText(batch.map((m) => m.text))
  // It may go in before its answer comes: kept in the file as not known meanwhile,
  // so the app going before the answer never gives it again.
  const markInFlight = () => {
    if (going) return false
    for (const m of batch) steering.add(m)
    keep()
    return true
  }
  if (midTurn) markInFlight()
  const position = midTurn && receiver && batch.some((m) => m.from) ? mailPosition(receiver) : undefined
  const remember = () => {
    if (!position || going) return
    for (const { id, from, text, at } of batch) {
      if (!from || from.id === sessionId || !p.state()?.sessions.some((s) => s.id === from.id && s.vendor !== 'shell')) continue
      checking.set(id, { id, from, to: sessionId, text, at, ...position })
    }
    for (const id of checking.keys()) {
      if (checking.size <= KEPT_MAIL_MAX) break
      checking.delete(id)
    }
  }
  const noteDelegated = () => {
    if (!going && receiver && !task) p.delegated(sessionId)
  }
  // One that throws counts as refused, as one that fails: the session is never left marked as being typed into.
  const afterAnswer = (what: 'taken' | 'refused' | 'stopped') => {
    if (what === 'taken') remember()
    if (startCodex && what === 'taken') noteDelegated()
    answeredLater(sessionId, batch, what)
  }
  if (receiver) sendWaits.attempting(batch.map((m) => m.id), () => newAnswerReader(receiver, () => parts?.state()?.sessions.find((s) => s.id === sessionId)))
  const result = midTurn || startCodex
    ? await Promise.resolve()
        .then(() => startCodex ? startCodex(sessionId, text, markInFlight, afterAnswer) : p.steer!(sessionId, text, afterAnswer))
        .catch(() => 'refused' as const)
    : await Promise.resolve()
        .then(() => p.type(sessionId, text, !!task))
        .then(
          (ok) => (ok === true ? ('taken' as const) : ok === 'unsure' ? ('left' as const) : ('refused' as const)),
          () => 'refused' as const,
        )
  typing.delete(sessionId)
  if (result === 'refused' || result === 'later') for (const m of batch) sendWaits.retry(m.id)
  if (midTurn || startCodex) {
    for (const m of batch) steering.delete(m)
    // Not taken, it is held as before; otherwise it is taken out of what is held below.
    if (result === 'refused' || result === 'later') keep()
  }
  if (midTurn) {
    if (result === 'later') steerLater.add(sessionId)
    else steerLater.delete(sessionId)
  }
  if (result === 'taken') {
    if (!midTurn) {
      started.set(sessionId, typedNow(sessionId))
      // Another agent's words, or word of what an agent asked for: the turn they start is for it.
      noteDelegated()
    }
    remember()
    settle(sessionId, batch, midTurn)
  } else if (result === 'unknown') {
    // Not said to be taken, nor refused: never given again (it may have gone in), its sender told
    // nothing till it is known.
    unanswered.set(sessionId, [...(unanswered.get(sessionId) ?? []), ...batch])
    takeOut(sessionId, batch)
    overtaken(sessionId, batch)
  } else if (result === 'later') {
    // Its input box not free just now: given into the turn a while later, or once it is over.
    heldLong(sessionId, held.get(sessionId) ?? [], status)
  } else if (result === 'left') {
    // Maybe typed in, never seen sent (left in its input box, or its window never said): never
    // given again (it may yet go, with someone's words), its sender told it may not have gone in.
    // At rest, what comes next waits for the turn it may have started.
    if (!midTurn) started.set(sessionId, typedNow(sessionId))
    takeOut(sessionId, batch)
    tellUnsure(sessionId, batch, 'left')
    overtaken(sessionId, batch)
  } else if (midTurn) {
    // Not taken mid-turn (the turn ended meanwhile, or its agent before Enter): it goes once the
    // turn is over (or, its agent gone, its sender is told it was not delivered).
    noSteer.add(sessionId)
  }
  const typed = result === 'taken' || result === 'unknown' || result === 'left'
  if (typed) letGo(sessionId)
  else if (!midTurn) stillHeld(sessionId)
  if (held.has(sessionId) || compactions.has(sessionId)) later(sessionId, typed ? (midTurn ? 0 : TURN_START_MS) : result === 'later' ? MID_TURN_AGAIN_MS : AGAIN_MS)
  return typed
}

/**
 * One at rest has not taken what is held for it for a while, for the same reason (see
 * STILL_HELD_MS): its senders are told why, once for each message, and the log says so.
 */
function stillHeld(sessionId: string): void {
  const kept = notNow.get(sessionId)
  if (!kept || Date.now() - kept.since < STILL_HELD_MS) return
  const untold = withTurn(sessionId).filter((m) => m.from && m.toldHeld && !m.toldStill && m.from.id !== sessionId)
  if (!untold.length) return
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  console.warn(`Messages held for ${sessionId} ${Math.round((Date.now() - kept.since) / 60_000)} minutes, though it is at rest: ${MAIL_NOT_NOW[kept.why]}`)
  const bySender = new Map<string, Held[]>()
  for (const m of untold) {
    m.toldStill = true
    bySender.set(m.from!.id, [...(bySender.get(m.from!.id) ?? []), m])
  }
  for (const [from, mails] of bySender) tell(from, sessionMailStillHeldText(target, mails.length, clockTime(mails[0]!.at), kept.why))
}

/** What is held for one not at rest has waited long: the log says so, once (a turn may be long; it may also not be ending). */
function heldLong(sessionId: string, queue: readonly Held[], status: SessionStatus | undefined): void {
  const first = queue[0]
  if (!first || loggedLong.has(sessionId) || Date.now() - first.at < LONG_HELD_MS) return
  loggedLong.add(sessionId)
  console.warn(`Messages held for ${sessionId} ${Math.round((Date.now() - first.at) / 60_000)} minutes, while its status is ${status}`)
}

/** What was held for a session went in (or it stopped): what was said of its waiting starts again. */
function letGo(sessionId: string): void {
  notNow.delete(sessionId)
  loggedLong.delete(sessionId)
}

/** What was given goes from what is held as it is now (a word told meanwhile may have joined). */
function takeOut(sessionId: string, batch: readonly Held[]): void {
  const rest = (held.get(sessionId) ?? []).filter((m) => !batch.includes(m))
  if (rest.length) held.set(sessionId, rest)
  else held.delete(sessionId)
  keep()
  if (batch.some((m) => m.task)) parts?.taskPromptsChanged?.()
}

/**
 * What was typed in goes from what is held, each command waiting for its message is answered, and
 * each sender told it was held is told it went in.
 */
function settle(sessionId: string, batch: readonly Held[], midTurn: boolean): void {
  takeOut(sessionId, batch)
  // A message sent from a shell is a person typing.
  if (batch.some((m) => parts?.state()?.sessions.find((s) => s.id === m.from?.id)?.vendor === 'shell')) parts?.personTyped?.(sessionId)
  overtaken(sessionId, batch)
  for (const m of batch) m.typed?.(midTurn)
  tellWentIn(sessionId, batch)
}

/** Each sender told its message was held is told it went in, once for all of its own. */
function tellWentIn(sessionId: string, batch: readonly Held[]): void {
  countUsage('session_message_delivered', batch.filter((m) => m.from).length)
  for (const m of batch) sendWaits.taken(m.id)
  const bySender = new Map<string, Held[]>()
  for (const m of batch) if (m.from && m.toldHeld && m.from.id !== sessionId) bySender.set(m.from.id, [...(bySender.get(m.from.id) ?? []), m])
  if (!bySender.size) return
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  for (const [from, mails] of bySender) tell(from, sessionMailDeliveredText(target, mails.length, clockTime(mails[0]!.at)))
}

/** Each sender of these is told its message may not have gone in (see sessionMailUnsureText). */
function tellUnsure(sessionId: string, mails: readonly (Pick<Held, 'from' | 'at'> & { id?: string })[], why: 'stopped' | 'restarted' | 'left'): void {
  const target = parts?.state()?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  for (const m of mails) {
    if (m.id) sendWaits.failed(m.id)
    if (!m.from || m.from.id === sessionId) continue
    if (why === 'restarted') awaitStart(m.from.id)
    tell(m.from.id, sessionMailUnsureText(target, clockTime(m.at), why))
  }
}

/**
 * Given and not said to be taken in time ('unknown'), what became of it after all: taken,
 * its sender is told it went in; refused, it is held again, to go once the turn is over; its session
 * stopping first, its sender is told it may not have gone in. The app going meanwhile: left as it is
 * (kept in the file so), its sender told at the next start.
 */
function answeredLater(sessionId: string, batch: readonly Held[], what: 'taken' | 'refused' | 'stopped'): void {
  if (going) return
  const left = (unanswered.get(sessionId) ?? []).filter((m) => !batch.includes(m))
  if (left.length) unanswered.set(sessionId, left)
  else unanswered.delete(sessionId)
  if (what === 'refused') return goAgain(sessionId, batch)
  keep()
  if (what === 'taken') tellWentIn(sessionId, batch)
  else tellUnsure(sessionId, batch, 'stopped')
}

/**
 * What was given, not said to be taken in time, turned out refused: held again, in its own
 * place among what is held (the order they were held in, whichever was refused first), to go as
 * usual (once the turn is over). Its command was answered already, so it is not again; its sender,
 * told it was held, is told when it goes in.
 */
function goAgain(sessionId: string, batch: readonly Held[]): void {
  if (going) return
  // Refused while it works: not offered mid-turn again till this turn is over (as one refused at once).
  if (parts?.status(sessionId) === 'working') noSteer.add(sessionId)
  for (const m of batch) sendWaits.retry(m.id)
  const again = batch.map((m) => ({ id: m.id, ...(m.from ? { from: m.from } : {}), text: m.text, at: m.at, order: m.order, ...(m.toldHeld ? { toldHeld: true } : {}) }))
  held.set(sessionId, [...again, ...(held.get(sessionId) ?? [])].sort((a, b) => a.order - b.order))
  keep()
  void deliver(sessionId)
}

/** A time as the computer's clock shows it, hours and minutes (13:05). */
function clockTime(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function later(sessionId: string, ms: number): void {
  clearTimeout(timers.get(sessionId))
  timers.set(
    sessionId,
    setTimeout(() => {
      timers.delete(sessionId)
      void deliver(sessionId)
    }, ms),
  )
}

/** A session's status changed where it runs: a message held for it may go now, and it may have something to report. */
export function mailStatusChanged(sessionId: string, status: SessionStatus, turnFailed?: boolean): void {
  // A different start before the host went away is an ordinary exit.
  if (status !== 'exited' && endHostWait(sessionId) && !typing.has(sessionId)) lost(sessionId)
  // A bot whose work conversation was at a turn may be given what came in for it.
  botWakesStatusChanged(sessionId, status)
  const before = lastStatus.get(sessionId)
  lastStatus.set(sessionId, status)
  const boundary = sessionReportOf(before, status)
  if (boundary === 'finished' || turnFailed || status === 'exited') forgetChecks(sessionId)
  if (status === 'exited') sendWaits.stopped(sessionId)
  else if (turnFailed) sendWaits.boundary(sessionId, 'oyakata: the receiving turn failed or was interrupted')
  else if (boundary === 'finished') sendWaits.boundary(sessionId)
  // Running again (or ended at once): what waited for it goes as usual.
  if (status !== 'not-started') {
    const waited = startsAgain.delete(sessionId)
    if (waitsForStart.delete(sessionId) || waited) expireLater()
  }
  // A turn over: the next may take a message mid-turn again.
  if (status !== 'working') {
    noSteer.delete(sessionId)
    steerLater.delete(sessionId)
  }
  const last = started.get(sessionId)
  if (last && !atRest(status)) last.left = true
  // A compaction asked here is over once it rests again; one that never began (it had nothing to
  // compact, say) holds nothing back past the while a turn has to start.
  const compacting = compactingNow.get(sessionId)
  if (compacting && !atRest(status)) compacting.left = true
  else if (compacting && (compacting.left || Date.now() - compacting.at > TURN_START_MS)) compactingNow.delete(sessionId)
  // The app's own compaction for one at rest is let go once it works again: someone came back to it.
  if (!atRest(status) && compactions.get(sessionId)?.idle) compactions.delete(sessionId)
  justCompacted.delete(sessionId)
  restingChanged(sessionId, status)
  // What kept a message back while it was at rest is looked at afresh once it rests again.
  if (!atRest(status) && notNow.delete(sessionId)) taskPromptsMayHaveChanged(sessionId)
  if (status === 'exited') started.delete(sessionId)
  if (held.has(sessionId) || compactions.has(sessionId)) void deliver(sessionId)
  const to = watches.reports.get(sessionId)
  const what = to || watches.watched(sessionId) ? boundary : null
  if (!what) return
  if (to) void report(sessionId, to, what, 'started')
  // Each watcher once, then let go; one told already as its starter is not told twice.
  // In the file a bot is let go of once told: the app going in between, it is told after the next turn instead of never.
  for (const w of watches.take(sessionId)) {
    if (w === to) watches.told(sessionId, w)
    else void report(sessionId, w, what, 'watched').then(() => watches.told(sessionId, w))
  }
}

/** Whether a compaction asked here may still be running: begun since, or typed in a moment ago. */
function compactingStill(sessionId: string): boolean {
  const c = compactingNow.get(sessionId)
  if (c && !c.left && Date.now() - c.at > TURN_START_MS) compactingNow.delete(sessionId)
  return compactingNow.has(sessionId)
}

/**
 * Follows how long each Claude Code session has rested: one that rests long is looked at then (see
 * restedLong). Waiting while a command it started goes on in the background counts as resting: it
 * is the same wait, and a conversation that only watches over a command would otherwise never be
 * compacted and be read again in full each time it wakes.
 */
function restingChanged(sessionId: string, status: SessionStatus): void {
  const rests = status === 'waiting' || status === 'quiet' || status === 'running' || status === 'background'
  const was = resting.get(sessionId)
  if (rests && was) return
  if (was) clearTimeout(was.timer)
  resting.delete(sessionId)
  if (!rests || parts?.state()?.sessions.find((s) => s.id === sessionId)?.vendor !== 'claude') return
  const timer = setTimeout(() => restedLong(sessionId), RESTED_LONG_MS)
  timer.unref?.()
  resting.set(sessionId, { since: Date.now(), timer })
}

/**
 * A Claude Code session has rested long: its conversation, if large, is compacted now (the setting
 * on), before what is cached of it runs out, so the next turn does not read it all again. Not while
 * something is held for it or asked of it; nor again while its agent has said nothing new of its size.
 */
function restedLong(sessionId: string): void {
  const rest = resting.get(sessionId)
  const p = parts
  if (!rest || !p?.compactsIdle?.() || going) return
  // A timer may wake a little before its time by the clock: it waits what is left, or this rest is never looked at again.
  const left = restLeftMs(rest.since, Date.now(), RESTED_LONG_MS)
  if (left > 0) {
    clearTimeout(rest.timer)
    rest.timer = setTimeout(() => restedLong(sessionId), left)
    rest.timer.unref?.()
    return
  }
  // Never in the middle of a subagent's work: it is looked at again a little later.
  if (p.subagentsRunning?.(sessionId)) {
    clearTimeout(rest.timer)
    rest.timer = setTimeout(() => restedLong(sessionId), SUBAGENT_RECHECK_MS)
    rest.timer.unref?.()
    return
  }
  const session = p.state()?.sessions.find((s) => s.id === sessionId)
  const context = p.context?.(sessionId)
  if (!session || !compactsAtRest(session.vendor, context, Date.now() - rest.since + IDLE_COMPACT_AFTER_MS - RESTED_LONG_MS)) return
  if (compactions.has(sessionId) || held.get(sessionId)?.length || compactedAt.get(sessionId) === context!.used || justCompacted.has(sessionId)) return
  compactedAt.set(sessionId, context!.used)
  compactions.set(sessionId, { text: IDLE_COMPACT_COMMAND, idle: true })
  console.log(`Compacting "${session.title}" at rest: ${context!.used} tokens`)
  void deliver(sessionId)
}

/** Tells a session that started another (with --report), or watches it, that it finished a turn, with its answer, or waits for a person. */
async function report(sessionId: string, to: string, what: 'finished' | 'needs-you', how: 'started' | 'watched'): Promise<void> {
  const state = parts?.state()
  const session = state?.sessions.find((s) => s.id === sessionId)
  if (!session) return
  const answer = what === 'finished' ? await lastAnswer(session).catch(() => undefined) : undefined
  const text = sessionReportText(session, what, answer, how)
  tellOrKeep(to, session, text)
}

/** Tells a session, or a bot (by its own id, or a conversation of its), a word about `about`: a bot's is kept, and given to its work conversation with what else comes in. */
function tellOrKeep(to: string, about: Session, text: string): void {
  const entry = { kind: 'report' as const, from: about.id, fromTitle: about.title, text }
  if (isBotId(to)) tellBot(to, entry)
  else if (!botTakes(to, entry)) tell(to, text)
}

/** Whether a session waits for word of another, or another for word of it: stopped now, that word would be lost. */
export function wordToCome(sessionId: string): boolean {
  const runs = (id: string) => !['not-started', 'exited'].includes(parts?.status(id) ?? 'not-started')
  return watches.wordToCome(sessionId, runs, (id) => runs(id) && (!atRest(parts?.status(id)) || parts?.status(id) === 'background'))
}

/**
 * Whether a session's agent waits now: at rest, with nothing held for it, being typed in, or typed in and not
 * yet begun. The app's own words (Auto-fix) go only to one that does, never over its work.
 */
export function agentWaits(sessionId: string): boolean {
  const p = parts
  const receiver = p?.state()?.sessions.find((s) => s.id === sessionId)
  if (!p || !ready || going || !receiver || receiver.vendor === 'shell') return false
  if (restarting.has(sessionId) || waitsForStart.has(sessionId) || startsAgain.has(sessionId) || compactingStill(sessionId) || compactions.has(sessionId)) return false
  return atRest(p.status(sessionId)) && !p.agentEnded(sessionId) && !mailOnItsWay(sessionId)
}

/**
 * The app's own word to a session's agent that waits (see agentWaits), typed in as a message is; false
 * when it did not go in, and then nothing stays held: it is asked anew when it matters again.
 */
export async function sendAppWord(sessionId: string, text: string): Promise<boolean> {
  if (!agentWaits(sessionId)) return false
  const mail: Held = { id: newMailId(), text, at: Date.now(), order: heldOrder++ }
  held.set(sessionId, [...(held.get(sessionId) ?? []), mail])
  keep()
  const typed = await deliver(sessionId).catch(() => false)
  if (!typed && (held.get(sessionId) ?? []).includes(mail)) takeOut(sessionId, [mail])
  return typed
}

/** Types the app's own word into a session, held as a message is: only to an agent still running (in a shell, it would run as a command). */
function tell(to: string, text: string): void {
  const receiver = parts?.state()?.sessions.find((s) => s.id === to)
  const status = parts?.status(to)
  if (!receiver || receiver.vendor === 'shell' || going) return
  if (!waitsForStart.has(to) && !startsAgain.has(to) && !restarting.has(to) && (status === undefined || status === 'exited' || parts?.agentEnded(to))) return
  held.set(to, [...(held.get(to) ?? []), { id: newMailId(), text, at: Date.now(), order: heldOrder++ }])
  keep()
  if (startsAgain.has(to)) expireLater()
  void deliver(to)
}

/**
 * A session stopped (its process ended, or it was removed): what was held for it is not delivered.
 * With `again`, the app stopped it only to start it again: it waits for that (see startsAgain).
 */
export function mailSessionStopped(sessionId: string, again = false): void {
  // The app going stops them all (the session host left running, or ended): nothing is lost by it.
  if (going) return
  forgetChecks(sessionId)
  sendWaits.stopped(sessionId, again)
  started.delete(sessionId)
  lastStatus.delete(sessionId)
  compactingNow.delete(sessionId)
  compactedAt.delete(sessionId)
  justCompacted.delete(sessionId)
  clearTimeout(resting.get(sessionId)?.timer)
  resting.delete(sessionId)
  noSteer.delete(sessionId)
  steerLater.delete(sessionId)
  letGo(sessionId)
  // Ended with the session host, to start again: it goes on watched, and what is held waits for it.
  // A compaction asked of it is not: it would go to a conversation started over.
  if (restarting.has(sessionId) || again) {
    if (!typing.has(sessionId)) compactionLost(sessionId)
    if (again) {
      startsAgain.add(sessionId)
      expireLater()
    }
    return
  }
  startsAgain.delete(sessionId)
  waitsForStart.delete(sessionId)
  // It will not finish a turn now: its watchers are told so and let go, and what it watched is let go.
  const watchers = watches.take(sessionId)
  watches.watcherGone(sessionId)
  const stopped = parts?.state()?.sessions.find((s) => s.id === sessionId)
  for (const w of watchers) {
    if (stopped) tellOrKeep(w, stopped, sessionWatchStoppedText(stopped))
    watches.told(sessionId, w)
  }
  if (held.has(sessionId) && !typing.has(sessionId)) lost(sessionId)
  if (!typing.has(sessionId)) compactionLost(sessionId)
}

/** A session cut off from its machine runs here again: what it was at goes on, so the end of that turn is one. */
export function mailTakenUp(sessionId: string, was: SessionStatus): void {
  lastStatus.set(sessionId, was)
}

/** A session stopped only to start again did not start after all: it counts as stopped. */
export function mailNotStartedAgain(sessionId: string): void {
  if (startsAgain.has(sessionId)) mailSessionStopped(sessionId)
}

/** The session host is about to be restarted, ending these sessions, which start again (see restarting). */
export function mailHostRestarting(sessionIds: readonly string[]): void {
  for (const id of sessionIds) {
    endHostWait(id)
    restarting.add(id)
  }
}

/**
 * The session host was restarted: what is held for the sessions it ran waits for each to start
 * again, as after the app restarts (dropped, its senders told, once over an hour old).
 */
export function mailHostRestarted(): void {
  const ran = [...restarting]
  restarting.clear()
  if (going) return
  // Each ended without finishing its turn, maybe before reading what it was given in it.
  void checkRead(ran.flatMap((to) => [...checking.values()].filter((m) => m.to === to)))
  for (const id of ran) if (held.has(id)) waitsForStart.add(id)
  expireLater()
  // One started again already goes on as usual; the others wait to.
  for (const id of ran) if (held.has(id)) void deliver(id)
}

/** Drops what was held for a session that stopped, and tells each sender, the same way. */
function lost(sessionId: string): void {
  if (going || awaitingHost.has(sessionId)) return
  const queue = held.get(sessionId) ?? []
  held.delete(sessionId)
  machineWaits.delete(sessionId)
  const wait = clearing.get(sessionId)
  if (wait) {
    clearTimeout(wait.timer)
    clearing.delete(sessionId)
  }
  keep()
  clearTimeout(timers.get(sessionId))
  timers.delete(sessionId)
  notDelivered(sessionId, queue)
}

/** Tells the sender of each of these, held for a session no more, that it was not delivered. */
function notDelivered(sessionId: string, queue: readonly Held[]): void {
  for (const m of queue) sendWaits.failed(m.id)
  countUsage('message_delivery', queue.filter((m) => m.from).length)
  tasksLost(sessionId, queue)
  const state = parts?.state()
  const target: Pick<Session, 'title'> = state?.sessions.find((s) => s.id === sessionId) ?? { title: sessionId }
  const told = new Set<string>()
  for (const message of queue) {
    const from = message.from
    if (!from || told.has(from.id) || from.id === sessionId) continue
    told.add(from.id)
    tell(from.id, message.cleared ? sessionClearedLostText(target, message.text) : sessionMailLostText(target))
  }
}

/** The scheduled tasks whose prompts are among these are told that they will not be sent. */
function tasksLost(sessionId: string, mails: readonly { task?: { id: string } }[], late = false): void {
  const of = mails.flatMap((m) => (m.task ? [m.task.id] : []))
  for (const id of of) parts?.taskPromptLost?.(id, sessionId, late)
  if (of.length) parts?.taskPromptsChanged?.()
}

/** What is held, as kept in its file. */
function keptNow(): KeptMail[] {
  // Given mid-turn and not answered for yet, or not said to be taken in time: marked not known.
  const kept = (of: Map<string, Held[]>, unsure: boolean): KeptMail[] =>
    [...of].flatMap(([to, queue]) =>
      queue.map((m) => ({ to, ...(m.from ? { from: m.from } : {}), ...(m.task ? { task: m.task } : {}), text: m.text, at: m.at, id: m.id, ...(unsure || steering.has(m) ? { unsure: true as const } : {}), ...(m.overLimit ? { overLimit: true as const } : {}), ...(m.clear ? { clear: true as const } : {}), ...(m.cleared ? { cleared: true as const } : {}), ...(m.before ? { before: m.before } : {}) })),
    )
  return [...kept(held, false), ...kept(unanswered, true)]
}

/** When this run of the app started: what the app held as it last went is too old by how long it was gone till then (see takeBack). */
const startedAt = Date.now()
/** This run of the app, as the names of its messages say it (see newMailId): never the same as another's, whatever the clock says. */
const thisRun = `${startedAt.toString(36)}-${randomBytes(4).toString('hex')}`
let mails = 0

/** A name for a message held, its own among all runs of the app (see KeptMail.id). */
function newMailId(): string {
  return `${thisRun}-${(mails++).toString(36)}`
}

/** The number of this run's own file beside the file (see sideFileOf), once it is first wanted. */
let sideNumber: number | null = null

/** The number in the name of a file beside the file, or null when it is no such file. */
function sideNumberOf(name: string, file: string): number | null {
  const prefix = `${basename(file)}.more-`
  if (!name.startsWith(prefix) || !name.endsWith('.json')) return null
  const n = Number(name.slice(prefix.length, -'.json'.length))
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

/**
 * Where what is held goes while the file cannot be read (it is never written over then): a file
 * of this run's own beside it, taken in with the file at the next start (see readAllKept). Its
 * number comes after those of the files beside it from earlier runs, so it is read after them:
 * counted, not the time it was made (a clock put back would put it first).
 */
function sideFileOf(file: string): string {
  if (sideNumber === null) {
    let last = 0
    try {
      for (const name of readdirSync(dirname(file))) last = Math.max(last, sideNumberOf(name, file) ?? 0)
    } catch {
      // No folder yet: the first.
    }
    sideNumber = last + 1
  }
  return `${file}.more-${sideNumber}.json`
}

/**
 * What is held changed: written to its file (once more after a write on its way, if it changed
 * meanwhile). Not before what the file held has been read back (see restoreHeldMail): written
 * then; while the file cannot be read, to this run's own file beside it.
 */
function keep(): void {
  if (!keptIn || going) return
  changed = true
  if (ready && !writing) void writeKept(keptIn)
}

async function writeKept(file: string): Promise<void> {
  writing = true
  try {
    while (changed && !going) {
      changed = false
      const main = fileRead
      const to = main ? file : sideFileOf(file)
      const part = `${to}.part`
      try {
        await writeWhole(part, keptMailFile(keptNow(), Date.now(), [...checking.values()]))
        // The one written as the app goes is the last (see keepMailForNextStart).
        if (going) return void (await unlink(part).catch(() => {}))
        await renameInTime(part, to, () => !going)
        if (main) await removeSides(file)
        else sideWritten = true
      } catch (err) {
        // Its file was taken away as the app goes (see keepMailForNextStart).
        if (going) return
        // Not written: written with the next change, or as the app goes.
        changed = true
        console.warn('Oyakata could not keep the held messages:', err)
        break
      }
    }
  } finally {
    writing = false
  }
}

/** What is held is in its file: the files beside it that were taken in, and this run's own, go. */
async function removeSides(file: string): Promise<void> {
  const sides = [...takenSides, ...(sideWritten ? [sideFileOf(file)] : [])]
  takenSides = []
  sideWritten = false
  // One left (held open a moment) is read again at the next start; the same message is taken once.
  for (const side of sides) await unlink(side).catch(() => {})
}

/** As removeSides, at once (as the app goes). */
function removeSidesNow(file: string): void {
  for (const side of [...takenSides, ...(sideWritten ? [sideFileOf(file)] : [])]) {
    try {
      unlinkSync(side)
    } catch {
      // Read again at the next start; the same message is taken once.
    }
  }
  takenSides = []
  sideWritten = false
}

/** Writes messages to a file at once (as the app goes): under another name, then put in its place. */
function writeNow(file: string, messages: readonly KeptMail[]): void {
  const part = `${file}.last`
  writeWholeSync(part, keptMailFile(messages, Date.now(), [...checking.values()]))
  renameSyncInTime(part, file)
}

/** How long to wait before each try again to read a file that could not be read (held open a moment by a virus scanner, say). */
const READ_TRIES_MS = [500, 1000, 2000, 4000, 8000]
/** How often it is tried again after that, while the app runs. */
const READ_AGAIN_MS = 15_000

/**
 * The file read: what it holds (null: there is none, or it made no sense and was put aside, as
 * the file's name with `.unreadable` added), or why it could not be read. One not read is never written over.
 */
async function readKept(file: string): Promise<{ data: unknown } | { failed: unknown }> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? { data: null } : { failed: err }
  }
  try {
    return { data: JSON.parse(text) }
  } catch {
    return rename(file, `${file}.unreadable`).then(
      () => ({ data: null }),
      (err: unknown) => ({ failed: err }),
    )
  }
}

/** The messages a file holds, as written (see keptMailFile); none when it holds none. */
function messagesOf(data: unknown): unknown[] {
  const messages = data && typeof data === 'object' ? (data as { messages?: unknown }).messages : undefined
  return Array.isArray(messages) ? [...messages] : []
}

/** The files beside the file that earlier runs wrote (see sideFileOf), the first written first (by their numbers). */
async function sidesOf(file: string): Promise<string[]> {
  const dir = dirname(file)
  const own = sideFileOf(file)
  try {
    const sides = (await readdir(dir)).flatMap((name) => {
      const n = sideNumberOf(name, file)
      return n === null ? [] : [{ n, path: join(dir, name) }]
    })
    return sides
      .sort((a, b) => a.n - b.n)
      .map((s) => s.path)
      .filter((path) => path !== own)
  } catch {
    return []
  }
}

/**
 * What was held when the app last went: what the file holds, then what the files beside it hold
 * (see sideFileOf), with the files beside it; or why one of them could not be read.
 */
async function readAllKept(file: string): Promise<{ files: unknown[]; sides: string[] } | { failed: unknown }> {
  const main = await readKept(file)
  if ('failed' in main) return main
  const files = [main.data]
  const sides: string[] = []
  for (const side of await sidesOf(file)) {
    const read = await readKept(side)
    if ('failed' in read) return read
    files.push(read.data)
    sides.push(side)
  }
  return { files, sides }
}

/**
 * The app is going (quitting, or restarting to update): what is held is left in its file for the
 * next start to deliver, written now (so the file says when the app went: see readKeptFiles).
 * Nothing more is typed in, dropped or told: the sessions stopping as the app goes do not lose
 * what waits for them.
 */
export function keepMailForNextStart(): void {
  if (going) return
  going = true
  sendWaits.stopped()
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  clearTimeout(nextTurn)
  clearTimeout(expiry)
  clearTimeout(readAgain)
  if (!keptIn || !(changed || writing || checking.size || keptNow().length)) return
  // A write on its way may be putting an older text in place at this very moment. Its own file is
  // taken away first: its rename has been done by now, and is written over below, or finds nothing.
  for (const file of [keptIn, sideFileOf(keptIn)]) {
    try {
      unlinkSync(`${file}.part`)
    } catch {
      // Not there: not written yet, or in place already.
    }
  }
  try {
    if (fileRead) {
      writeNow(keptIn, keptNow())
      removeSidesNow(keptIn)
      return
    }
    // Going before the file was read back (as the app starts, or while it could not be read): it is
    // left as it is, and the files beside it too; what came since goes to this run's own file
    // beside it, taken in after them at the next start, so each session's stay in order.
    if (checking.size || keptNow().length || sideWritten) writeNow(sideFileOf(keptIn), keptNow())
  } catch (err) {
    console.warn('Oyakata could not keep the held messages:', err)
  }
}

/**
 * Reads back what was held when the app last went, once the app knows which sessions the session
 * host runs still (and their statuses): typed in as before, ahead of any sent since the app
 * started. What the app held as it went over an hour before is dropped, and its senders told (see
 * readKeptFiles); one for a session that does not run now (stopped as the app quit) waits for it to
 * start, up to an hour after it was sent.
 */
export async function restoreHeldMail(survivors?: string[]): Promise<void> {
  const file = keptIn
  if (!file || restored || going) return
  restored = true
  if (survivors) ranOn = new Set(survivors)
  let read = await readAllKept(file)
  for (const wait of READ_TRIES_MS) {
    if (!('failed' in read) || going) break
    await new Promise((r) => setTimeout(r, wait))
    read = await readAllKept(file)
  }
  if (going) return
  // Read back, or not readable for now: what is held is typed in from now on, all of it. The file
  // is written once it has been read (tried again every little while till then); meanwhile what
  // is held goes to this run's own file beside it.
  ready = true
  if ('failed' in read) {
    console.warn('Oyakata could not read the held messages; trying again later:', read.failed)
    readLater(file)
    if (changed) keep()
  } else takeBack(read.files, read.sides)
  giveTurns()
  for (const to of [...held.keys()]) void deliver(to)
  expireLater()
}

/** Tries again a while later to read a file that could not be read, taking back what it holds once it can. */
function readLater(file: string): void {
  clearTimeout(readAgain)
  readAgain = setTimeout(() => {
    void readAllKept(file).then((read) => {
      if (going || fileRead) return
      if ('failed' in read) return readLater(file)
      takeBack(read.files, read.sides)
      giveTurns()
      for (const to of [...held.keys()]) void deliver(to)
      expireLater()
    })
  }, READ_AGAIN_MS)
}

/**
 * What the file held (and the files beside it), taken back, ahead of what was sent since, each
 * message once; the file is written from now on, and the files beside it go once it is.
 */
function takeBack(files: unknown[], sides: string[]): void {
  const sessions = parts?.state()?.sessions ?? []
  const checks = readMailChecks(files)
  for (const m of checks) checking.set(m.id, m)
  // Each one once, by its name; too old by how long the app was gone, from when its file was
  // written to when the app started (not to now: the file may have been read only a while later).
  const { kept, tooOld } = readKeptFiles(files, Date.now(), startedAt)
  const restoredFor = new Map<string, Held[]>()
  // Its sender was told it is held (or the app quit before it could answer): told once it goes in.
  // One given mid-turn and never said to be taken before the app went is never given again: its
  // sender is told it may not have gone in, however long ago (it may have, all the same).
  for (const m of [...kept, ...tooOld].filter((k) => k.unsure)) tellUnsure(m.to, [m], 'restarted')
  for (const m of kept.filter((k) => !k.unsure)) restoredFor.set(m.to, [...(restoredFor.get(m.to) ?? []), { id: m.id ?? newMailId(), ...(m.from ? { from: m.from, toldHeld: true } : {}), ...(m.task ? { task: m.task } : {}), text: m.text, at: m.at, order: readBackOrder++, ...(m.overLimit ? { overLimit: true as const } : {}), ...(m.clear ? { clear: true as const } : {}), ...(m.cleared ? { cleared: true as const } : {}), ...(m.before ? { before: m.before } : {}) }])
  for (const [to, queue] of restoredFor) {
    awaitStart(to)
    // Ahead of any sent since the app started (held, not typed, until now).
    held.set(to, [...queue, ...(held.get(to) ?? [])])
  }
  for (const m of tooOld) if (!m.unsure) tasksLost(m.to, [m], true)
  if (kept.some((m) => m.task)) parts?.taskPromptsChanged?.()
  const told = new Set<string>()
  for (const m of tooOld) {
    if (m.from && !m.unsure) countUsage('message_delivery')
    if (m.unsure || !m.from || m.from.id === m.to || told.has(`${m.from.id}\n${m.to}`)) continue
    told.add(`${m.from.id}\n${m.to}`)
    awaitStart(m.from.id)
    tell(m.from.id, sessionMailTooOldText(sessions.find((s) => s.id === m.to) ?? { title: m.to }))
  }
  // Read: the file is written from now on, with all that is held; the files beside it go then.
  takenSides.push(...sides)
  fileRead = true
  if (changed || files.some((f) => messagesOf(f).length) || sides.length || sideWritten) keep()
  void checkAfterRestart(checks)
}

/** Never declare a message lost while its original agent can still read it. */
async function checkAfterRestart(checks: MailCheck[]): Promise<void> {
  if (going || !ranOn) return
  const ran = ranOn
  await checkRead(checks.filter((m) => !ran.has(m.to)))
}

/** Looks for each in its session's conversation, which has ended; the sender of one not there is told. */
async function checkRead(checks: MailCheck[]): Promise<void> {
  for (const to of new Set(checks.map((m) => m.to))) {
    if (going) return
    const target = parts?.state()?.sessions.find((s) => s.id === to)
    const batch = checks.filter((m) => m.to === to)
    const missing = target ? await missingMail(target, batch) : []
    if (going) return
    for (const m of batch) checking.delete(m.id)
    if (target) for (const m of missing) {
      const title = JSON.stringify(target.title)
      const time = new Date(m.at)
      awaitStart(m.from.id)
      tell(m.from.id, say(
        '[Oyakata: the session ' + title + ' seems to have ended before reading your message sent at ' + clockTime(m.at) + '. It was not sent again automatically.]',
        '[Oyakata: ' + time.getHours() + '時' + time.getMinutes() + '分に' + title + 'へ送った文は、読まれないまま相手が終わったようです。自動では送り直していません。]',
      ))
    }
    keep()
    if (missing.length) expireLater()
  }
}

/** A session read back as one to deliver to, not running now: what is held for it waits for it to start (an agent in the app, not put away). */
function awaitStart(sessionId: string): void {
  const session = parts?.state()?.sessions.find((s) => s.id === sessionId)
  const status = parts?.status(sessionId)
  if (session && session.vendor !== 'shell' && !session.archived && (status === undefined || status === 'not-started')) waitsForStart.add(sessionId)
}

/** Looks again when the first of what waits for its session to start grows too old. */
function expireLater(): void {
  clearTimeout(expiry)
  expiry = undefined
  if (going) return
  let first = Infinity
  for (const id of [...waitsForStart, ...startsAgain]) for (const m of held.get(id) ?? []) first = Math.min(first, m.at)
  if (first === Infinity) return
  expiry = setTimeout(expire, Math.max(0, first + KEPT_MAIL_MAX_AGE_MS - Date.now()) + 1000)
}

/** Drops what waited over an hour for its session to start, telling each sender. */
function expire(): void {
  expiry = undefined
  const now = Date.now()
  const sessions = parts?.state()?.sessions ?? []
  for (const id of new Set([...waitsForStart, ...startsAgain])) {
    const queue = held.get(id) ?? []
    const old = queue.filter((m) => now - m.at > KEPT_MAIL_MAX_AGE_MS)
    const young = queue.filter((m) => now - m.at <= KEPT_MAIL_MAX_AGE_MS)
    if (young.length) held.set(id, young)
    else {
      held.delete(id)
      waitsForStart.delete(id)
    }
    if (!old.length) continue
    tasksLost(id, old, true)
    countUsage('message_delivery', old.filter((m) => m.from).length)
    keep()
    const target = sessions.find((s) => s.id === id) ?? { title: id }
    const told = new Set<string>()
    for (const m of old) {
      if (!m.from || told.has(m.from.id) || m.from.id === id) continue
      told.add(m.from.id)
      tell(m.from.id, sessionMailTooOldText(target))
    }
  }
  expireLater()
}
