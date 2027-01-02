// Oyakata on a phone: a small page the app serves, opened in the phone's
// browser and kept on its home screen. It shows the sessions, and (next) a
// session's chat to read and answer. The app serves it on this computer only
// (127.0.0.1); the phone reaches it through Tailscale (`tailscale serve`),
// which gives it HTTPS and keeps it inside the user's own tailnet. A phone is
// paired once, with a code shown as a QR code, and then holds a token of its own.
//
// This is what the page is sent, and the rules the app holds it to.

import { accountMark, projectAccount, vendorAccounts, type VendorAccount } from './accounts.ts'
import { statusWithReply, turnSince } from './yourTurn.ts'
import type { PushSubscriptionInfo } from './webPush.ts'
import type { PullRequestCheck } from './pullRequestChecks.ts'
import { mobileThreads, type MobileThread } from './pullRequestComments.ts'
import type { PullRequestActivity, PullRequestState } from './pullRequests.ts'
import { unknownKeys } from './unknownKeys.ts'
import { canHandOffNow, folderName, folderTrustedHere, hasChatView, isHere, isOverSsh, parsePlace, recentFolders, recentFoldersHere, vendorById, VENDORS, type AppState, type Session, type VendorId } from './index.ts'
import type { SessionStatus, TurnEnd } from './status.ts'
import { isScratchFolder, NO_PROJECT_KEY, projectKey, sameProjects, type SameProjects } from './projects.ts'
import { cleanStartingPoint, folderToTrust, projectFolder } from './worktrees.ts'
import { itemAsks, itemsDoneUnseen, type Item } from './items.ts'
import type { MobileItemEnded, MobileItemMerged } from './mobileItems.ts'
import type { KeyStep } from './agentPrompts.ts'
import type { SessionLimit } from './limitWait.ts'
import { DENIAL_REASON_MAX, type ApprovalAnswer } from './approval.ts'
import { parseMcpAnswer } from './mcpAsk.ts'
import type { ChatAttachment } from './chat.ts'
import { isValidOptionValue, type LaunchOptions } from './launch.ts'

/** The port the app serves the phone's page on, on this computer only (a build in development uses the next one). */
export const MOBILE_PORT = 7832

/** How long a pairing code works, once shown. */
export const MOBILE_PAIR_MS = 10 * 60_000

/** A session as the phone lists it. */
export interface MobileSession {
  id: string
  title: string
  vendor: VendorId
  /** The agent's name, as the app shows it. */
  agent: string
  folder: string
  /** It runs on a machine reached over ssh. */
  overSsh?: true
  /** The name of the other machine it runs on (over ssh or in WSL): its changes and files are asked for there, once they are opened. */
  machine?: string
  /** The project it belongs to (a worktree's repository), to list it with the others of the project. Missing from an older app. */
  project?: string
  /** The project's name; the same name as another project's is shown with its parent folder. */
  projectName?: string
  status: SessionStatus
  /** The connection to its machine went, and the computer is making it again: it has not ended. Missing from an older app. */
  reconnecting?: true
  /** Its agent is at rest or not started, and its last answer still waits for the person: listed as finished. A message starts it as its `status` says. Missing from an older app. */
  replyWaits?: true
  /** What is to be said of its last turn beside that it is over. */
  turnEnd?: TurnEnd
  /** For how many minutes its agent, at work, has not moved, once that is long. Missing from an older app. */
  quiet?: number
  /** It has not started: it waits for the person to trust this folder (its whole path), which is answered on the computer. */
  trustFolder?: string
  unread: boolean
  /** With `unread`: what it finished was a turn another agent asked for. */
  forAgent?: true
  /** Its agent ended in the middle of the turn that waits for the person. Missing from an older app. */
  endedMidway?: true
  /** When it last changed to what it is doing now, as near as the app keeps it. */
  since: number
  /** Whether it has a chat the phone can show. Other sessions can have a terminal to read. */
  hasChat: boolean
  /** The agent's own conversation, once it has one (its chat is read from it). */
  vendorSessionId?: string
  /** When a message a phone started it with last did not go (its agent ended, or was not ready in time); it will not go later. */
  unsentAt?: number
  /** Its agent's usage limit stopped it. */
  limit?: MobileLimit
}

/** The limit that stopped a chat, with what a phone may do about it. */
export interface MobileLimit {
  window?: string
  resetsAt?: number
  /** The person chose that it go on by itself once the limit resets. */
  goesOn?: true
  /** It was to go on by itself, and that time is long past. */
  overdue?: true
  /** The session that took over from it, while that one is listed. */
  handedTo?: { id: string; vendor: VendorId }
  /** Its conversation can be handed to another agent (which ones are there is asked for apart, /api/hand-off). */
  canHandOff?: true
}

/** What a phone is told of a chat's limit: `seen` since the app started, else what is saved with a choice to go on. */
export function mobileLimit(session: Session, seen: SessionLimit | undefined, listed: (sessionId: string) => boolean): MobileLimit | undefined {
  const limit: SessionLimit | undefined = seen ?? session.limitWait
  if (!limit) return undefined
  const handedTo = limit.handedTo && listed(limit.handedTo.id) ? limit.handedTo : undefined
  return {
    ...(limit.window ? { window: limit.window } : {}),
    ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}),
    ...(session.limitWait ? { goesOn: true as const } : {}),
    ...(limit.overdue ? { overdue: true as const } : {}),
    ...(handedTo ? { handedTo } : {}),
    ...(canHandOffNow(session) ? { canHandOff: true as const } : {}),
  }
}

/**
 * What a phone asks the app to do in a session's terminal, as the chat view does on the computer:
 * send a message, type keys (answering a question or a plan), or stop the turn (Esc).
 * A message may carry photos the phone sent before (see /api/photo), by the ids it was given; the app
 * turns them into `attachments`, files of its own, and never takes a path from a phone. `start`, which
 * only the app itself says: the session is not running, so it is started for the message. `untilSent`,
 * the app's too: the page says whether it went once it did or did not (an item's answer), not as
 * soon as it takes it to send once the agent is ready.
 * `read`: it answers the reply "Your turn" shows, which waits since then, so that is read once it is sent.
 * `limit-wait` chooses that a chat its usage limit stopped goes on by itself at the reset, or takes that
 * back; `hand-off` has another agent take over from it, with the account of this mark (see HandOffOffer). `limit`, the app's own, is the limit it is at:
 * a window made since does not know it.
 */
export type MobileAct =
  | { kind: 'message'; text: string; photos?: string[]; attachments?: ChatAttachment[]; start?: true; untilSent?: true; read?: number }
  | { kind: 'keys'; steps: KeyStep[] }
  | { kind: 'escape' }
  | { kind: 'archive' }
  | { kind: 'unarchive' }
  | { kind: 'limit-wait'; on: boolean; limit?: SessionLimit }
  | { kind: 'hand-off'; vendor: VendorId; account?: string; limit?: SessionLimit }

/** A phone's answer to an approval as it came, checked; null when it is not one. */
export function parseMobileAnswer(raw: unknown): ApprovalAnswer | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a) return null
  if (a.behavior === 'deny') {
    if (a.reason === undefined) return { behavior: 'deny' }
    return typeof a.reason === 'string' && a.reason.length <= DENIAL_REASON_MAX ? { behavior: 'deny', reason: a.reason } : null
  }
  if (a.behavior === 'allow') {
    const suggestion = a.suggestion
    if (typeof suggestion === 'number' && Number.isInteger(suggestion) && suggestion >= 0 && suggestion < 20) {
      return a.saveCodexRule === true ? { behavior: 'allow', suggestion, saveCodexRule: true } : { behavior: 'allow', suggestion }
    }
    return a.saveCodexRule === true ? null : { behavior: 'allow' }
  }
  // The modes its buttons offer (auto and bypassPermissions only for some plans: see claudeStreamAnswerLine); with any other the plan is approved and the mode left to the agent.
  if (a.behavior === 'plan' && a.approve === true) return a.mode === 'acceptEdits' || a.mode === 'default' || a.mode === 'auto' || a.mode === 'bypassPermissions' ? { behavior: 'plan', approve: true, mode: a.mode } : { behavior: 'plan', approve: true }
  if (a.behavior === 'plan' && a.approve === false && typeof a.feedback === 'string' && a.feedback.length <= 20_000) return { behavior: 'plan', approve: false, feedback: a.feedback }
  if (a.behavior === 'mcp') {
    const answer = parseMcpAnswer(a.answer)
    return answer && { behavior: 'mcp', answer }
  }
  if (a.behavior === 'answer' && Array.isArray(a.selections) && a.selections.length <= 20) {
    const ok = a.selections.every(
      (s) =>
        s && typeof s === 'object' &&
        Array.isArray((s as { indices?: unknown }).indices) &&
        ((s as { indices: unknown[] }).indices).every((p) => Number.isInteger(p)) &&
        ((s as { other?: unknown }).other === undefined || (typeof (s as { other?: unknown }).other === 'string' && ((s as { other: string }).other).length <= 10_000)),
    )
    return ok ? ({ behavior: 'answer', selections: a.selections } as ApprovalAnswer) : null
  }
  return null
}

/** The most photos a phone sends in one message. */
export const MOBILE_MAX_PHOTOS = 4
/**
 * The most one photo may be, as the picture's bytes: a phone shrinks it to fit one frame of the relay
 * (1 MiB sealed; a request is one frame and its picture goes in base64), and the app refuses more.
 */
export const MOBILE_PHOTO_BYTES = 640 * 1024

/**
 * A file from a phone is the same size at most (it goes in one frame too, and is not shrunk), and counts
 * with the photos toward MOBILE_MAX_PHOTOS in a message. Types a double press runs are not taken.
 */
export const MOBILE_FILE_BYTES = MOBILE_PHOTO_BYTES
const MOBILE_FILE_REFUSED = /\.(exe|msi|msix|appx|appxbundle|msixbundle|application|appref-ms|scr|com|pif|lnk|url|scf|bat|cmd|vbs|vbe|js|jse|wsf|wsh|hta|ps1|cpl|msc|reg|jar|settingcontent-ms)$/i

/** A file's name from a phone, safe to keep on the computer: no folders, no control or reserved characters, not hidden, not long. */
export function mobileFileName(name: unknown): string {
  const last = (typeof name === 'string' ? name : '').split(/[\\/]/).pop() ?? ''
  const cleaned = last.replace(/[\p{Cc}<>:"|?*]+/gu, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : ''
  const stem = (ext ? cleaned.slice(0, dot) : cleaned).slice(0, 80)
  return stem ? stem + ext : 'file'
}

/** Why a file cannot be sent from a phone, or null when it can: too big, or a kind that runs when opened. */
export function mobileFileProblem(name: unknown, size: number): 'big' | 'type' | null {
  if (typeof name !== 'string' || MOBILE_FILE_REFUSED.test(mobileFileName(name))) return 'type'
  return size > MOBILE_FILE_BYTES ? 'big' : null
}

/** A phone's act as it came, checked (a message of at most 100,000 characters, at most 200 keys); null when it is not one. */
export function parseMobileAct(raw: unknown): MobileAct | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a) return null
  if (a.kind === 'message' && typeof a.text === 'string' && a.text.length <= 100_000) {
    const photos = a.photos === undefined ? [] : Array.isArray(a.photos) ? a.photos : null
    if (!photos || photos.length > MOBILE_MAX_PHOTOS || !photos.every((p) => typeof p === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(p))) return null
    // Words, or photos, or both.
    if (!a.text.trim() && !photos.length) return null
    const read = typeof a.read === 'number' && Number.isFinite(a.read) ? { read: a.read } : {}
    return { kind: 'message', text: a.text, ...(photos.length ? { photos: photos as string[] } : {}), ...read }
  }
  if (a.kind === 'escape') return { kind: 'escape' }
  if (a.kind === 'archive' || a.kind === 'unarchive') return { kind: a.kind }
  if (a.kind === 'limit-wait' && typeof a.on === 'boolean') return { kind: 'limit-wait', on: a.on }
  if (a.kind === 'hand-off') {
    const to = VENDORS.find((v) => v.id === a.vendor && v.id !== 'shell')
    return to && (a.account === undefined || (typeof a.account === 'string' && a.account && a.account.length <= 100)) ? { kind: 'hand-off', vendor: to.id, ...(a.account ? { account: a.account as string } : {}) } : null
  }
  if (a.kind === 'keys' && Array.isArray(a.steps) && a.steps.length > 0 && a.steps.length <= 200) {
    const steps: KeyStep[] = []
    for (const s of a.steps) {
      const step = s && typeof s === 'object' ? (s as Record<string, unknown>) : null
      if (step && typeof step.raw === 'string' && step.raw.length <= 16 && Object.keys(step).length === 1) steps.push({ raw: step.raw })
      else if (step && typeof step.text === 'string' && step.text.length <= 10_000 && Object.keys(step).length === 1) steps.push({ text: step.text })
      else return null
    }
    return { kind: 'keys', steps }
  }
  return null
}

/** What the phone is sent: the sessions to list, and the language to speak. */
/** An agent's account as a phone is told of it: its name, and what it is asked for by (see accountMark), never its folder. */
export interface PhoneAccount { mark: string; name: string }

/** What a phone may start a session from: the folders last worked in, and the agents to run in one. */
export interface MobileStartChoices {
  /** `git`: the folder is in a Git repository, so a session can start in a new worktree of it (said by an app that knows; see `new-worktree`). `accounts`: by agent, the one last chosen in its project, when not the usual one. */
  folders: { path: string; name: string; git?: true; accounts?: Partial<Record<VendorId, PhoneAccount>> }[]
  /** Folders on other machines, each with its machine's name: apart from `folders`, so that a page too old to show the name offers none. */
  elsewhere?: { path: string; name: string; machine: string }[]
  /** `accounts`: its accounts beside the usual one, when it has any (see `start-account`). */
  agents: { id: VendorId; label: string; accounts?: PhoneAccount[] }[]
}

export interface MobileSnapshot {
  sessions: MobileSession[]
  language: 'en' | 'ja'
  /** The colors of added and removed lines, as the computer's settings have them; absent for red and green, and from an app too old to say. */
  diffColors?: 'blue-orange'
  start: MobileStartChoices
  /** The computer the sessions are on; absent from an app too old to say. */
  computer?: { name: string; version: string }
  /** What this app does for a phone's page (PHONE_FEATURES), so a page newer than it offers nothing it would refuse; absent from an app too old to say. */
  can?: string[]
  /** How this app and its phones talk (PHONE_WAY), and the oldest page it still talks with. */
  way?: { now: number; oldestPage: number }
  /** The items' questions waiting for the person (see items.ts), the longest waiting first; absent from an app without items. */
  asks?: MobileItemAsk[]
  /** The items a bot did for the person, done and not yet seen (see items.ts), the first done first, up to MOBILE_DONE_LISTED, and the rest by number and when each was done (read one by one, /api/item-done); absent when there are none. */
  done?: MobileItemDone[]
  doneRest?: { n: number; at: number }[]
  /** The items that ended with others to come after them (one done and not yet seen is in `done` too), and those whose pull requests were merged; absent when there are none. */
  ended?: MobileItemEnded[]
  merged?: MobileItemMerged[]
}

/** An item a bot did for the person, done and not yet seen: in Your turn until marked read. */
export interface MobileItemDone {
  n: number
  title: string
  /** How it ended, its first MOBILE_DONE_GIST characters; `cut` when there is more, read when it is opened (/api/item-done). */
  result?: string
  cut?: true
  /** When it was done: marking it read names this ending, and no newer one. */
  at: number
}

/** How many of the items done for the person a phone is sent: it lists ITEM_DONE_SHOWN, and the rest are there for a note tapped. */
export const MOBILE_DONE_LISTED = 100
/** How much of how an item ended a phone is sent with the list, and a note says. */
export const MOBILE_DONE_GIST = 100

/** The start of how an item ended, as a list or a note shows it. */
export function doneGist(result: string): { text: string; cut: boolean } {
  const chars = [...result]
  return chars.length > MOBILE_DONE_GIST ? { text: chars.slice(0, MOBILE_DONE_GIST - 1).join('') + '…', cut: true } : { text: result, cut: false }
}

/** The items done for the person a phone is sent, and the rest by number and when each was done. */
export function mobileItemsDone(items: readonly Item[]): { done: MobileItemDone[]; rest: { n: number; at: number }[] } {
  const all = itemsDoneUnseen(items)
  const done = all.slice(0, MOBILE_DONE_LISTED).map(({ n, title, result, closedAt, updatedAt }): MobileItemDone => {
    const gist = result ? doneGist(result) : null
    return { n, title, ...(gist ? { result: gist.text } : {}), ...(gist?.cut ? { cut: true as const } : {}), at: closedAt ?? updatedAt }
  })
  return { done, rest: all.slice(MOBILE_DONE_LISTED).map((i) => ({ n: i.n, at: i.closedAt ?? i.updatedAt })) }
}

/** Item n as a phone reads it on its own (one past those listed, or how it ended in full): only while it is done for the person and not seen, and, given `at`, still that ending. */
export function mobileItemDone(items: readonly Item[], n: number, at?: number): MobileItemDone | null {
  const item = itemsDoneUnseen(items).find((i) => i.n === n)
  const closed = item ? (item.closedAt ?? item.updatedAt) : undefined
  if (!item || (at !== undefined && at !== closed)) return null
  return { n, title: item.title, ...(item.result ? { result: item.result } : {}), at: closed! }
}

/** An item's question as a phone shows it in Your turn: answered there, as on the computer. */
export interface MobileItemAsk {
  n: number
  title: string
  question: string
  detail?: string
  choices: string[]
  recommended?: number
  /** The session that asked, and its name while it is there. */
  by: string
  byTitle?: string
  at: number
}

/** The questions a phone is shown, from the items. */
export function mobileItemAsks(items: readonly Item[], titleOf: (sessionId: string) => string | undefined): MobileItemAsk[] {
  return itemAsks(items).map(({ n, title, ask }) => {
    const byTitle = titleOf(ask.by)
    return {
      n,
      title,
      question: ask.question,
      ...(ask.detail ? { detail: ask.detail } : {}),
      choices: ask.choices,
      ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}),
      by: ask.by,
      ...(byTitle ? { byTitle } : {}),
      at: ask.at,
    }
  })
}

/**
 * What has been added to what an app does for a phone's page since the first. The page and the app are
 * of different versions as a rule when a relay serves the page: add a name here with each new thing
 * a page asks for, and have the page offer it only where phoneFeatures has it.
 */
export const PHONE_FEATURES = ['photos', 'changes', 'composer', 'chat-parts', 'start-stopped', 'mark-read', 'items', 'quick-commands', 'terminal-screen', 'terminal-message', 'items-done', 'agent-presence', 'files', 'new-worktree', 'read-files', 'archive', 'commit', 'pr-comment', 'start-options', 'message-once', 'start-once', 'message-waits', 'usage-limit', 'read-elsewhere', 'git-push', 'pull-merge', 'pull-review', 'new-pull', 'history', 'items-next', 'start-account', 'keys-once'] as const

/** Only the computer adds Enter. A paste must not carry another Enter or a terminal key. */
export function isMobileTerminalLine(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 4096 && !!text.trim() && !/[\p{Cc}\u2028\u2029]/u.test(text)
}

/** Only what the picker shows and inserts. The project and any preview address stay on the computer. */
export interface MobileQuickCommand {
  name: string
  command: string
}
export type PhoneFeature = (typeof PHONE_FEATURES)[number]

/**
 * Raised only when the page and the app can no longer understand each other at all; what is merely
 * new goes in PHONE_FEATURES. With it, raise the oldest the other side may be. An app that does not say is 0.
 */
export const PHONE_WAY = 1
const OLDEST_PAGE = 1
const OLDEST_APP = 0
/** What the app says of itself to a page, with each snapshot. */
export const PHONE_SAYS: Required<Pick<MobileSnapshot, 'can' | 'way'>> = { can: [...PHONE_FEATURES], way: { now: PHONE_WAY, oldestPage: OLDEST_PAGE } }

/**
 * What the app that sent a snapshot does for a page. One from before it said so is told by what it
 * is known to have had: `asked`, which of these it answers for (asked when needed). 0.1.7 answers for
 * neither, 0.1.8 for changes, 0.1.9 for both.
 */
export function phoneFeatures(snapshot: Pick<MobileSnapshot, 'can' | 'computer'>, asked: { changes: boolean; composer: boolean } = { changes: false, composer: false }): ReadonlySet<PhoneFeature> {
  const known = snapshot.computer ? { changes: true, composer: true } : asked
  const can = Array.isArray(snapshot.can) ? snapshot.can : [...(known.changes ? ['photos', 'changes'] : []), ...(known.composer ? ['composer', 'chat-parts'] : [])]
  return new Set(PHONE_FEATURES.filter((f) => can.includes(f)))
}

/** Which side is too old for the other, when they cannot talk: the page, or the app on the computer; null when they can. */
export function phoneMismatch(snapshot: Pick<MobileSnapshot, 'way'>, page = { now: PHONE_WAY, oldestApp: OLDEST_APP }): 'page' | 'app' | null {
  if ((snapshot.way?.now ?? 0) < page.oldestApp) return 'app'
  return (snapshot.way?.oldestPage ?? 0) > page.now ? 'page' : null
}

/** A new session a phone asks for: an agent, one of the recent folders, and the first message. */
export interface MobileStart {
  vendor: VendorId
  folder: string
  prompt: string
  /** In a new worktree of the folder's repository, named and branched as the app does for a new session. */
  worktree?: true
  /** The branch that worktree starts from, when not the one it would. */
  from?: string
  /** What was chosen of the model, effort and permission mode (see mobileStart.ts); the rest is as the app starts it. */
  launch?: Pick<LaunchOptions, 'model' | 'effort' | 'permission'>
  /** The mark of the agent's account it runs on (see PhoneAccount); none: the usual one. */
  account?: string
  /** The item it is started from (its number): the session is linked to it. */
  item?: number
}

/** What a phone chose of the options, or null when any of it is not such a choice: it is refused, never started with less than was asked. */
function startLaunch(raw: unknown): MobileStart['launch'] | null {
  if (raw === undefined) return {}
  if (!raw || typeof raw !== 'object') return null
  const chosen = raw as Record<string, unknown>
  const launch: NonNullable<MobileStart['launch']> = {}
  for (const key of ['model', 'effort', 'permission'] as const) {
    const value = chosen[key]
    if (value === undefined) continue
    if (!isValidOptionValue(value)) return null
    launch[key] = value
  }
  return launch
}

export function parseMobileStart(raw: unknown): MobileStart | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a || typeof a.vendor !== 'string' || typeof a.folder !== 'string' || typeof a.prompt !== 'string') return null
  if (!a.vendor || a.folder.length > 1000 || !a.prompt.trim() || a.prompt.length > 100_000) return null
  const launch = startLaunch(a.launch)
  const from = a.worktree === true && a.from !== undefined ? cleanStartingPoint(a.from) : undefined
  if (!launch || (a.worktree === true && a.from !== undefined && !from)) return null
  if (a.account !== undefined && !(typeof a.account === 'string' && a.account && a.account.length <= 100)) return null
  if (a.item !== undefined && !(typeof a.item === 'number' && Number.isInteger(a.item))) return null
  return {
    vendor: a.vendor as VendorId,
    folder: a.folder,
    prompt: a.prompt,
    ...(a.worktree === true ? { worktree: true as const } : {}),
    ...(from ? { from } : {}),
    ...(Object.keys(launch).length ? { launch } : {}),
    ...(typeof a.account === 'string' ? { account: a.account } : {}),
    ...(typeof a.item === 'number' ? { item: a.item } : {}),
  }
}

/** Only those the person trusted: nobody at a phone can be asked whether a folder there is to be. */
function foldersElsewhere(state: AppState, limit = 6): NonNullable<MobileStartChoices['elsewhere']> {
  return recentFolders(state.sessions.filter((s) => !isHere(s.cwd)), Infinity)
    .filter((path) => folderTrustedHere(state.settings, path))
    .slice(0, limit)
    .flatMap((path) => {
      const machine = parsePlace(path)?.machine
      return machine ? [{ path, name: folderName(path), machine: machine.name }] : []
    })
}

const phoneAccount = (a: VendorAccount): PhoneAccount => ({ mark: accountMark(a), name: a.name })

function startChoices(state: AppState): MobileStartChoices {
  const elsewhere = foldersElsewhere(state)
  const agents = VENDORS.filter((v) => !v.extra && v.id !== 'shell').map((v) => {
    const accounts = vendorAccounts(state.settings, v.id).map(phoneAccount)
    return { id: v.id, label: v.label, ...(accounts.length ? { accounts } : {}) }
  })
  const more = agents.filter((a) => a.accounts)
  const accountsIn = (path: string) => {
    const chosen = more.flatMap((a) => {
      const own = projectAccount(state, a.id, path)
      return own ? [[a.id, phoneAccount(own)]] : []
    })
    return chosen.length ? { accounts: Object.fromEntries(chosen) as Partial<Record<VendorId, PhoneAccount>> } : {}
  }
  return {
    folders: recentFoldersHere(state.sessions).map((path) => ({ path, name: folderName(path), ...accountsIn(path) })),
    ...(elsewhere.length ? { elsewhere } : {}),
    agents,
  }
}

/**
 * The folder a phone's request starts in, or null when it is not fit: only an agent the app lists and a
 * folder it lists as recent (the phone never names a place of its own), with a message to start with.
 */
export function mobileStartFolder(state: AppState, start: MobileStart): string | null {
  const choices = startChoices(state)
  if (!choices.agents.some((a) => a.id === start.vendor)) return null
  return [...choices.folders, ...(choices.elsewhere ?? [])].find((f) => f.path === start.folder)?.path ?? null
}

/** The account a phone's request runs on: undefined for the usual one, null when the one it was shown is not there any more, whatever its name is used for now. */
export function mobileStartAccount(state: AppState, vendor: VendorId, mark: string | undefined): VendorAccount | undefined | null {
  return mark === undefined ? undefined : (vendorAccounts(state.settings, vendor).find((a) => accountMark(a) === mark) ?? null)
}

/** A folder's key for telling projects apart: the case folded when it is a Windows path. */
function phoneProjectKey(folder: string): string {
  return projectKey(folder, /^[A-Za-z]:|\\/.test(folder) ? 'win32' : 'linux')
}

/** The last `count` names of a folder's path. */
function lastNames(folder: string, count: number): string {
  return folder.split(/[\\/]/).filter(Boolean).slice(-count).join('/') || folder
}

/** Each project folder's key and name, as the sidebar names them (a name two projects share gets its parent folder too). */
function projectNames(folders: readonly string[]): Map<string, { project: string; projectName: string }> {
  const byKey = new Map<string, { folder: string; project: string; projectName: string }>()
  for (const folder of folders) {
    if (byKey.has(folder)) continue
    const scratch = isScratchFolder(folder)
    byKey.set(folder, { folder, project: scratch ? NO_PROJECT_KEY : phoneProjectKey(folder), projectName: scratch ? 'No project' : lastNames(folder, 1) })
  }
  const distinct = new Map<string, { folder: string; project: string; projectName: string }>()
  for (const entry of byKey.values()) if (!distinct.has(entry.project)) distinct.set(entry.project, entry)
  const count = new Map<string, number>()
  for (const entry of distinct.values()) count.set(entry.projectName, (count.get(entry.projectName) ?? 0) + 1)
  const out = new Map<string, { project: string; projectName: string }>()
  for (const [folder, entry] of byKey) {
    const named = entry.project !== NO_PROJECT_KEY && (count.get(entry.projectName) ?? 0) > 1 ? lastNames(distinct.get(entry.project)!.folder, 2) : entry.projectName
    out.set(folder, { project: entry.project, projectName: named })
  }
  return out
}

/**
 * The sessions a phone lists, a group for each project in the order the sessions come (the one last
 * worked in first). Null, so the list stays flat, when there is one project or less, or the app is
 * older and does not say the project.
 */
export function phoneProjectGroups(sessions: readonly MobileSession[]): { key: string; name: string; sessions: MobileSession[] }[] | null {
  const groups = new Map<string, { key: string; name: string; sessions: MobileSession[] }>()
  for (const s of sessions) {
    if (!s.project || !s.projectName) return null
    let group = groups.get(s.project)
    if (!group) groups.set(s.project, (group = { key: s.project, name: s.projectName, sessions: [] }))
    group.sessions.push(s)
  }
  return groups.size > 1 ? [...groups.values()] : null
}

function machineNamed(cwd: string): { machine?: string } {
  const machine = parsePlace(cwd)?.machine
  return machine ? { machine: machine.name } : {}
}

/**
 * The sessions a phone lists: those not put away, last active first. One that waits for its folder to be
 * trusted (`waitsForTrust`) needs the person, whatever its status says. `places` tells the projects opened
 * by more than one path, listed as one as in the sidebar.
 */
export function mobileSnapshot(state: AppState, statusSaid: (sessionId: string) => SessionStatus, language: 'en' | 'ja', waitsForTrust: (sessionId: string) => boolean = () => false, places?: { of: (folder: string) => string | undefined; platform: string }, endOf: (sessionId: string) => TurnEnd | undefined = () => undefined): MobileSnapshot {
  // A turn the person stopped is sent as idle: the phone is not to read it as done.
  const statusOf = (id: string): SessionStatus => {
    if (waitsForTrust(id)) return 'needs-approval'
    const said = statusSaid(id)
    return said === 'waiting' && endOf(id) === 'stopped' ? 'running' : said
  }
  const shownOf = (s: Session): SessionStatus => statusWithReply(s, statusOf(s.id), state.workbenches)
  const listed = state.sessions
    .filter((s) => !s.draft && !s.archived)
    .sort((a, b) => (b.lastActiveAt ?? b.createdAt) - (a.lastActiveAt ?? a.createdAt))
  // Of all the sessions, those put away too: the oldest names the project, as in the sidebar.
  const same: SameProjects = places ? sameProjects(state.sessions.filter((s) => !s.draft), places.of, places.platform) : new Map()
  const listedFolder = (s: Session): string => {
    const own = projectFolder(s)
    return places ? (same.get(projectKey(own, places.platform))?.folder ?? own) : own
  }
  const projects = projectNames(listed.map(listedFolder))
  const sessions = listed.map(
      (s): MobileSession => ({
        id: s.id,
        title: s.title,
        vendor: s.vendor,
        agent: vendorById(s.vendor).label,
        folder: folderName(s.cwd),
        ...(isOverSsh(s.cwd) ? { overSsh: true as const } : {}),
        ...machineNamed(s.cwd),
        ...projects.get(listedFolder(s)),
        // Not started again since it ended in the middle of a turn: shown as ended, as in the computer's lists.
        status: shownOf(s) === 'exited' ? 'exited' : statusOf(s.id),
        ...(shownOf(s) === 'waiting' && statusOf(s.id) !== 'waiting' ? { replyWaits: true as const } : {}),
        ...(statusOf(s.id) === 'waiting' && endOf(s.id) ? { turnEnd: endOf(s.id) } : {}),
        ...(waitsForTrust(s.id) ? { trustFolder: folderToTrust(s) } : {}),
        unread: Boolean(s.unread),
        ...(s.unread && !s.personReply ? { forAgent: true as const } : {}),
        ...(s.endedMidway ? { endedMidway: true as const } : {}),
        since: turnSince(s, shownOf(s)),
        hasChat: hasChatView(s.vendor),
        ...(s.vendorSessionId ? { vendorSessionId: s.vendorSessionId } : {}),
      }),
  )
  const diffColors = state.settings?.diffColors
  return { sessions, language, ...(diffColors ? { diffColors } : {}), start: startChoices(state), ...PHONE_SAYS }
}

/** A paired phone's name, from what it says it is: short, one line. */
export function mobileDeviceName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return text.slice(0, 60) || 'Phone'
}

/**
 * What a phone is called after it says so again: `given` is the name the person typed (empty: back to
 * the phone's own), `own` is what the phone calls itself. A name the person gave stays until they change
 * it; null when nothing changes.
 */
export function renamedMobileDevice(device: { name: string; named?: boolean }, said: { own?: unknown; given?: unknown }): { name: string; named?: true } | null {
  const own = typeof said.own === 'string' && said.own.trim() ? mobileDeviceName(said.own) : null
  if (typeof said.given === 'string') {
    if (said.given.trim()) return { name: mobileDeviceName(said.given), named: true }
    return { name: own ?? device.name }
  }
  return !device.named && own && own !== device.name ? { name: own } : null
}

/**
 * Whether a request that came through Tailscale may be taken: only from the person this
 * computer belongs to, as Tailscale names them (`Tailscale-User-Login`), so others in the same
 * tailnet are not let in. A request with no such name came from this computer itself.
 */
export function tailscaleCallerAllowed(callerLogin: string | undefined, ownerLogin: string | null): boolean {
  if (callerLogin === undefined) return true
  return ownerLogin !== null && callerLogin.toLowerCase() === ownerLogin.toLowerCase()
}

/** Checks named to the phone, at most: the relay carries small pieces. */
const MOBILE_CHECKS_LISTED = 10

/** A pull request's checks as the computer last read them: how many stand how, and those not passed. */
export interface MobileChecks {
  number: number
  url: string
  /** When the computer read them: it does not while its window is hidden. */
  at: number
  failed: number
  running: number
  passed: number
  skipped: number
  /** Failed, cancelled and running ones, as GitHub's list is sorted (see parsePullRequestChecks). */
  listed: { name: string; state: 'fail' | 'cancelled' | 'pending'; link?: string }[]
}

/** The pull request of the branch a session's folder is on, whether or not it has checks. */
export interface MobilePull {
  number: number
  url: string
  title?: string
  state?: PullRequestState
}

export function mobileChecks(held: { number: number; url: string; at: number; checks: readonly PullRequestCheck[] }): MobileChecks {
  const { number, url, at, checks } = held
  const count = (...states: PullRequestCheck['state'][]) => checks.filter((c) => states.includes(c.state)).length
  return {
    number,
    url,
    at,
    failed: count('fail', 'cancelled'),
    running: count('pending'),
    passed: count('pass'),
    skipped: count('skipped'),
    listed: checks
      .flatMap(({ name, state, link }) => (state === 'fail' || state === 'cancelled' || state === 'pending' ? [{ name, state, ...(link ? { link } : {}) }] : []))
      .slice(0, MOBILE_CHECKS_LISTED),
  }
}

/** What a phone reads of a pull request: its description and the latest comments and reviews, as written (Markdown), newest first. */
export interface MobileActivity {
  number: number
  url: string
  description?: string
  comments: { author: string; body: string; at: string }[]
  reviews: { author: string; body: string; at: string; state: string }[]
  /** The comments on its lines, or why they could not be read. */
  threads?: MobileThread[]
  threadsError?: string
  /** Of some of those threads it is not known whether they are resolved. */
  resolvedUnread?: true
  /** Not all there is was read or sent: older comments, or the end of a long one. */
  more?: boolean
  /** Who a comment would be posted as (or why none can be), and the newest comments there were. Absent where none can be written. */
  write?: { login?: string; error?: string; lastComment: number; lastLine: number }
}

const MOBILE_ACTIVITY_ROWS = 10
const MOBILE_ACTIVITY_BODY = 1500

/** Where a phone asks for the pull request of a session's branch to be read. */
export const mobileActivityPath = (sessionId: string): string => `/api/pr-activity?${new URLSearchParams({ session: sessionId })}`

/** `lines` and `actor`: the comments on its lines and the account signed in, each as read (or why not); without an account to ask for, only to read. */
export function mobileActivity(
  held: { number: number; url: string },
  activity: PullRequestActivity,
  lines?: { ok: true; more?: boolean; comments: Parameters<typeof mobileThreads>[0]; resolved?: ReadonlyMap<number, boolean> } | { ok: false; error: string },
  actor?: { ok: true; login: string } | { ok: false; error: string },
): MobileActivity {
  let short = false
  const cut = (text: string) => {
    if (text.length <= MOBILE_ACTIVITY_BODY) return text
    short = true
    return `${text.slice(0, MOBILE_ACTIVITY_BODY)}…`
  }
  const threads = lines?.ok ? mobileThreads(lines.comments, cut, lines.resolved) : []
  const threadsSent = threads.slice(0, MOBILE_ACTIVITY_ROWS)
  const answer: MobileActivity = {
    number: held.number,
    url: held.url,
    ...(activity.description ? { description: cut(activity.description) } : {}),
    comments: activity.comments.slice(0, MOBILE_ACTIVITY_ROWS).map((c) => ({ author: c.author, body: cut(c.body), at: c.at })),
    reviews: activity.reviews.slice(0, MOBILE_ACTIVITY_ROWS).map((r) => ({ author: r.author, body: cut(r.body), at: r.at, state: r.state })),
    ...(!lines ? {} : lines.ok ? { threads: threadsSent, ...(threadsSent.some((thread) => !lines.resolved?.has(thread.id)) ? { resolvedUnread: true as const } : {}) } : { threadsError: lines.error }),
    ...(actor ? { write: {
      ...(actor.ok ? { login: actor.login } : { error: actor.error }),
      lastComment: activity.lastComment,
      lastLine: lines?.ok ? Math.max(0, ...lines.comments.map((c) => c.id)) : 0,
    } } : {}),
  }
  const more = short || (lines?.ok && lines.more) || [activity.comments, activity.reviews, threads].some((list) => list.length > MOBILE_ACTIVITY_ROWS)
  return more ? { ...answer, more } : answer
}

/** A paired phone as the app keeps it (mobile-devices.json). */
export interface StoredMobileDevice {
  id: string
  name: string
  /** The person typed this name: what the phone calls itself does not replace it. */
  named?: true
  tokenHash: string
  createdAt: number
  lastSeenAt?: number
  /** Where to tell this phone that an agent needs the person: one for each address its page was opened at (at home, through the relay). */
  push?: PushSubscriptionInfo[]
}

/** The most subscriptions a phone keeps; a new one beyond them takes the place of the oldest. */
export const PUSH_PER_DEVICE = 4

// The keys of a paired phone this version reads: the others are kept as they were (see unknownKeys).
// Held to the type: one missing fails to compile.
const DEVICE_KEY_LIST = ['id', 'name', 'named', 'tokenHash', 'createdAt', 'lastSeenAt', 'push'] as const satisfies readonly (keyof StoredMobileDevice)[]
const everyDeviceKey: Exclude<keyof StoredMobileDevice, (typeof DEVICE_KEY_LIST)[number]> extends never ? true : never = true
void everyDeviceKey
const DEVICE_KEYS: ReadonlySet<string> = new Set(DEVICE_KEY_LIST)

/**
 * The phones kept in the file, as read: one that is not whole is left out. `subscriptionOf` checks a
 * push subscription (null: not one this app takes). A phone keeps what a newer version saved of it
 * that this one does not know. One this version cannot read is not kept, unlike what the other files
 * keep: it could not be seen or removed here, and a phone removed here must stay removed.
 */
export function parseMobileDevices(raw: unknown, subscriptionOf: (raw: unknown) => PushSubscriptionInfo | null): StoredMobileDevice[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((d): StoredMobileDevice[] => {
    if (!d || typeof d !== 'object') return []
    const x = d as Partial<StoredMobileDevice>
    const push = Array.isArray(x.push) ? x.push.flatMap((p) => subscriptionOf(p) ?? []).slice(-PUSH_PER_DEVICE) : []
    return typeof x.id === 'string' && typeof x.tokenHash === 'string' && typeof x.createdAt === 'number'
      ? [
          {
            ...unknownKeys(x, DEVICE_KEYS),
            id: x.id,
            name: mobileDeviceName(x.name),
            ...(x.named === true ? { named: true as const } : {}),
            tokenHash: x.tokenHash,
            createdAt: x.createdAt,
            ...(typeof x.lastSeenAt === 'number' ? { lastSeenAt: x.lastSeenAt } : {}),
            ...(push.length ? { push } : {}),
          },
        ]
      : []
  })
}
