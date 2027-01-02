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
//   - the plan's limits go to the usage bar;
//   - commands left running and the agents it starts are its background tasks (codexTasks.ts).
//     Those agents' turns and messages come on the same server: they are not the chat's.

import { randomBytes } from 'node:crypto'
import {
  CODEX_OVERLONG_LINE,
  JsonLineSplitter,
  chatInput,
  codexInitializeLines,
  codexPreset,
  codexRequestLine,
  codexReviewTarget,
  codexRequirementsRefuse,
  codexLacksSandbox,
  codexSandboxInSettings,
  codexSandboxOnlyByAdmin,
  codexServerAnswerLine,
  codexSkillItems,
  codexServerApproval,
  codexServerDeclineLine,
  codexThreadActive,
  codexThreadAtRest,
  codexTurnNamed,
  codexNextTurnStill,
  codexOwnSandbox,
  codexThreadOptions,
  codexThreadPreset,
  codexNetwork,
  codexChosenPermission,
  codexFolderSettings,
  codexNamesPermission,
  codexTurnOverrides,
  codexSettingsFolders,
  codexStartedWith,
  codexStartsAsItRuns,
  codexHasRules,
  type CodexFolderSettings,
  withCodexSandbox,
  wslFolderOf,
  codexUserInput,
  codexGoal,
  codexLimitReset,
  codexHooksReview,
  asksThePerson,
  codexMcpLetGoLine,
  codexTrustHooksParams,
  isCodexCompactCommand,
  parseCodexServerLine,
  CodexEditPreviews,
  type AgentGoal,
  type ChatAttachment,
  type ClaudeStreamEvent,
  type CodexGoalChange,
  type CodexHookToReview,
  type CodexNextTurn,
  type CommandItem,
  type CodexOwnSandbox,
  type LaunchOptions,
  type AgentInfo,
} from '@oyakata/core'
import { dropApproval, holdStreamApproval, pendingApprovals, releaseSession } from './approvals'
import { MCP_ASKS } from './claudeStreamSessions'
import { botOfSession } from './bots'
import { codexToolProgress } from './codexToolProgress'
import { CODEX_CHAT_SETTINGS } from './codexChatArgs'
import { CodexTasks, type CodexAsk } from './codexTasks'
import { codexChatWarnings } from './codexChatWarnings'
import { sessionAccountFolder } from './appState'
import { codexSandboxBegins, codexSandboxDone, codexSandboxEnded, codexSandboxGone, codexSandboxNeeded, codexSandboxNotNeeded, codexSandboxSetUp } from './codexSandbox'
import { givenFoldersOf } from './givenFolders'
import { keepCodexQueue, leftCodexQueue } from './queuedMessages'
import type { OnceOpen } from './sentOnceOpen'
import type { Terminal } from './sessionHost'
import { sameFolder } from './worktrees'
import type { CodexFollowUp, CodexFollowUpEdit, CodexReviewResult, CodexSandboxMode, CodexTurnDiff } from '../shared/api'

/** A message as it was sent, to go back into the message box. */
interface SentAs { text: string; attachments: ChatAttachment[] }

/** Codex being asked for a conversation taken up (see recoverThread). */
interface Recovering {
  heard: Promise<void>
  done: () => void
  timer?: ReturnType<typeof setTimeout>
  /** A turn ended meanwhile: an answer that one goes on may be from before that. */
  turnEnded?: boolean
}

interface StartingTurn {
  id: number
  review: boolean
  endedTurnId?: string
}

type ServerPermissions = Pick<AgentInfo, 'codexBeganWith' | 'codexActivePermission' | 'codexNextPermission' | 'codexNetwork' | 'codexTurnOptions'>

interface CodexSession {
  p: Terminal
  /** This app attached to a server that was already running. */
  adopted: boolean
  lines: JsonLineSplitter
  nextId: number
  /** What each request the app sent does with its answer. */
  answers: Map<number | string, (result: unknown, error?: string) => void>
  threadId: string | null
  threadOpened: boolean
  /** Asks Codex for the conversation this app took up. Resolves once it answers, or has not for a while: it is asked on after that. */
  recoverThread?: (turnEnded?: boolean) => Promise<void>
  /** It was asked for long enough: what waits is said to wait, for the person to ask again or take back. */
  stuck?: boolean
  /** The turn under way, which a message joins and Stop ends. */
  turnId: string | null
  turnDiff?: { id: string; phase: 'working' | 'completed' | 'stopped'; diff?: string | null }
  reportTurnDiff: () => void
  /** A separate operation, even before Codex identifies its turn. */
  compaction: { turnId?: string } | null
  /** Messages given into the turn under way that Codex has not answered for yet: each told so if the app-server stops first (see codexServerSteer). */
  steering: Set<() => void>
  compact: () => void
  /** Chat messages waiting to start a regular turn, including those sent during a review. */
  queued: { input: ReturnType<typeof codexUserInput>; source: unknown; onceOpen?: OnceOpen; as: SentAs }[]
  showQueued: (pending: boolean) => void
  startingTurn?: StartingTurn
  reviewTurnId?: string
  /** The reply being written, so a new one starts the page's afresh. */
  replyItem: string | null
  /** When Codex said a reply began, by the clock its conversation's file goes by. Not said, this computer's time stands in, but for another machine's session, whose clock can differ. */
  replyBegan?: { itemId: string; at: number }
  /** The page was told Codex tries a request again, and not yet that it went on. */
  retrying?: boolean
  /**
   * A model, effort or permission chosen while it runs (see codexTurnOverrides), for the next turn
   * it starts: Codex takes them with a turn, and keeps them for the turns after.
   */
  nextTurn: Record<string, unknown>
  /** Keeps it with the session, for the app that takes the chat up after a restart; undefined: nothing waits. */
  keepNextTurn: (waits: CodexNextTurn | undefined) => void
  /** The skills its folder has, as Codex lists them; null until it says. */
  skills: CommandItem[] | null
  /** What the user's own Codex settings say of its sandbox, once read: kept when it is given more folders or another permission. */
  ownSandbox: CodexOwnSandbox
  /** It was opened with rules of its folder: said once when it is to read only, as they go on counting. */
  folderRules?: CodexFolderSettings['rules']
  /**
   * The turn whose requests the app allows as they come, as full access was chosen while it ran
   * ('starting': chosen before Codex named it). Codex takes the permission only with the next turn.
   */
  allowTurn?: string
  /** The last request for what an administrator's requirements allow (see checkRequirements). */
  requirementsAsked?: number
  /** The chat was told requests were allowed for full access, until the next turn starts. */
  toldAllowed?: boolean
  permissions: ServerPermissions
  reportPermissions: (info: ServerPermissions) => void
  /** Says in the chat that the requirements do not allow a permission. */
  tellRefused: (permission: string) => void
  model?: string
  effort: string | null
  /** The speed tier its turns run with (Codex's own when unset). */
  speed?: string
  /** Unset until the user chooses a collaboration mode. */
  mode?: 'plan' | 'default'
  report: (event: ClaudeStreamEvent) => void
  followUps: CodexFollowUp[]
  /** For each follow-up taken out to be sent, the ids of those that were ahead of it: where it goes back to. */
  followUpsAhead: Map<number, ReadonlySet<number>>
  nextFollowUp: number
  /** A steer refused after the turn ends must get its place before follow-ups go automatically. */
  pendingChatSteers: number
  advanceFollowUps: boolean
  /** One of them is being edited: none goes by itself until that is done. */
  followUpsHeld?: boolean
  /** They were queued before the app was closed, and no turn has begun since (see CodexFollowUp). */
  followUpsClosed: boolean
  /** How the conversation's last turn ended, as far as seen, for what was queued as this app took the chat up. */
  lastEnd?: string
  reportFollowUps: () => void
  /** Claim the turn at dispatch. The returned function rolls back a rejected request. */
  submitted: (source: unknown) => (() => void) | undefined
  tasks: CodexTasks
  /** Requests that only read (its tasks, its goal) waiting for their answers: they never keep it busy. */
  quietAsks: Set<number>
  /** The hooks it leaves out until they are reviewed, as last listed, and what lists them again. */
  hooksToReview?: CodexHookToReview[]
  lookForHooks?: () => void
  /** The conversation's goal (/goal), as Codex last told it; null with none. */
  goal: AgentGoal | null
  setGoal: (goal: AgentGoal | null) => void
  /** Codex's limits as it last said them, for when one stops a turn. */
  rateLimits?: unknown
  /** It runs on another machine: no folder of this computer is given to it. */
  far: boolean
  /**
   * Windows: whether a workspace of its Codex only reads, as Codex's sandbox is not set up; the line
   * that offers the set-up shows then (see codexSandbox.ts).
   */
  lookAtSandbox: () => void
  /** Another permission was chosen: a look under way offers nothing any more. */
  leaveSandbox: () => void
  setUpSandbox: (mode: CodexSandboxMode) => void
  /** It is started again now, for the sandbox set up since or as this version starts it: until then, what is sent to it is not taken. */
  reopening?: number
  /** Taken up, and started by a version of the app that starts Codex another way (see codexStartAgainFirst). */
  startedBefore?: boolean
  /** The permission it can be started again in and stay as it is; null when that is not known (see codexStartsAsItRuns). */
  startsAsItRuns?: (asks: string | undefined) => Promise<string | null>
  /** Asks something that only reads. */
  ask: CodexAsk
}

const sessions = new Map<string, CodexSession>()

/** How long a chat's start waits for Codex to say its own settings. */
const OWN_SANDBOX_WAIT_MS = 5000
/** What a chat in a trusted folder begins with where nothing says what it may do (see workspaceIfTrusted). */
const WORKSPACE = { permission: 'workspace-write' } as const
/**
 * How long Codex has each time it is asked for a conversation taken up, before it is asked again. Right
 * after an update the computer can be slow for a while: an answer counts whenever it comes. After the
 * last, what waits is said to wait.
 */
const RECOVER_WAITS_MS = [3_000, 5_000, 10_000, 12_000]

/** When the record of a chat taken up is read again while it cannot be: its machine may not be reached yet. */
const RECORD_AGAIN_MS = [1_000, 3_000, 8_000, 20_000, 60_000]

/** The folders a session was given to write in besides its own: its bot's, and its project's others. */
function foldersGiven(sessionId: string): string[] {
  if (sessions.get(sessionId)?.far) return []
  return [...(botOfSession(sessionId)?.projects ?? []), ...givenFoldersOf(sessionId)]
}

export function isCodexServerSession(sessionId: string): boolean {
  return sessions.has(sessionId)
}

/** A window can open a chat after the server last told the app its permissions. */
export function codexServerPermissions(sessionId: string, threadId: string): ServerPermissions | undefined {
  const session = sessions.get(sessionId)
  return session?.threadId === threadId ? session.permissions : undefined
}

export interface CodexServerStart {
  cwd: string
  options?: LaunchOptions
  /** The session's conversation, to go on with; unset starts one. */
  resume?: string
  /** A handoff has to open this thread in the requested folder before it can be saved. */
  verifyResume?: true
  /** The conversation to copy when starting a new fork. */
  fork?: string
  /** Keep only the history before this turn when copying a conversation. */
  beforeTurn?: string
  /** The app's version, which it gives Codex when it says who it is. */
  version: string
  /** The pointer to the `oyakata` command's guide (see agentGuide.ts), when Codex's settings set no developer instructions. */
  developerInstructions?: string
  /** Folders it may write in besides its own: a bot's folders, or its project's others (see codexThreadOptions). */
  writableRoots?: string[]
  /** It runs on another machine, in `cwd` there. */
  far?: true
  /**
   * Set when the folder may bring settings of its own for Codex: the folders the person trusts that it
   * is, or is in. They are used then, within the chat's permission (see codexFolderSettings.ts).
   */
  folderTrust?: readonly string[]
  /**
   * Set for a new conversation with no permission chosen, in a folder the person trusts: the folders
   * Codex may have a record of trust under for it (see trustRecords.ts), null when they are not told.
   * It begins as a workspace unless Codex's settings say otherwise.
   */
  workspaceIfTrusted?: readonly string[] | null
}

/**
 * A session's app-server started, or was taken up (`start` unset: it was opened before): returns
 * what to do with what it prints. `onThread` learns the conversation's ID; `onRateLimits` takes
 * the plan's limits; `submitted` is told when input reaches its turn.
 */
export function codexServerStarted(
  sessionId: string,
  p: Terminal,
  page: (channel: string, ...args: unknown[]) => void,
  start: CodexServerStart | null,
  onThread: (threadId: string) => void,
  onRateLimits: (rateLimits: unknown) => void,
  onFailed: (message: string) => void,
  submitted: CodexSession['submitted'],
  keepNextTurn: CodexSession['keepNextTurn'],
  /** `recorded`: what the conversation's record says of its latest turn, or null while it cannot be read. */
  retained?: { id: string; cwd: string; far?: true; nextTurn?: CodexNextTurn; launch?: LaunchOptions; recorded?: () => Promise<AgentInfo | null> },
): (data: string, again?: boolean) => void {
  const showQueued = (pending: boolean) => page('stream:event', sessionId, { kind: 'send-queued', pending, ...(pending && s.stuck ? { stuck: true as const } : {}) } satisfies ClaudeStreamEvent)
  const updates = codexToolProgress((event) => page('stream:event', sessionId, event))
  const approvalIds = new Map<string | number, string>()
  const edits = new CodexEditPreviews()
  let refusedSaid = false
  const source = start ?? retained
  /** One taken up was started before, by an earlier run of the app. */
  const startedAt = start ? Date.now() : 0
  let sandboxLooks = 0
  /** The system its Codex runs on, as it says; unknown of one taken up. */
  let codexOn: 'windows' | 'other' | undefined
  const warnings = codexChatWarnings(source?.far ? undefined : source?.cwd, (event) => page('stream:event', sessionId, event))
  const left = leftCodexQueue(sessionId)
  const s: CodexSession = {
    p,
    adopted: start === null,
    lines: new JsonLineSplitter(CODEX_OVERLONG_LINE),
    // Replies sent before this app was attached may still arrive from the old client.
    nextId: start ? 1 : Date.now(),
    answers: new Map(),
    threadId: start?.verifyResume ? null : start?.resume ?? null,
    threadOpened: false,
    turnId: null,
    reportTurnDiff: () => page('codex:turn-diff-changed', sessionId),
    compaction: null,
    steering: new Set(),
    compact,
    queued: [],
    showQueued,
    replyItem: null,
    nextTurn: {},
    keepNextTurn,
    skills: null,
    ownSandbox: codexOwnSandbox(undefined),
    permissions: {},
    reportPermissions: (info) => {
      Object.assign(s.permissions, info)
      page('agent:info', sessionId, s.permissions)
    },
    tellRefused: (asked) => page('stream:event', sessionId, { kind: 'option-refused', vendor: 'codex', option: 'permission', asked } satisfies ClaudeStreamEvent),
    model: start?.options?.model,
    effort: start?.options?.effort ?? null,
    speed: start?.options?.speed,
    report,
    followUps: left.messages.map(({ text, attachments = [] }, i) => {
      const gone = attachments.map((a) => a.path).filter((path) => left.gone.includes(path))
      return { id: i + 1, text, attachments, ...(gone.length ? { gone } : {}) }
    }),
    followUpsAhead: new Map(),
    nextFollowUp: left.messages.length + 1,
    pendingChatSteers: 0,
    advanceFollowUps: false,
    // One that ran on goes on with them, unless its last turn turns out not to have ended well (see below).
    followUpsClosed: left.closed && !retained,
    reportFollowUps,
    submitted,
    ask: (method, params, then) => quietRequest(method, params, then),
    tasks: new CodexTasks((method, params, then) => quietRequest(method, params, then), (list) => page('stream:tasks', sessionId, list)),
    quietAsks: new Set(),
    goal: null,
    far: !!(start?.far ?? retained?.far),
    lookAtSandbox: () => lookAtSandbox(),
    leaveSandbox: () => {
      sandboxLooks++
      codexSandboxNotNeeded(sessionId)
    },
    setUpSandbox,
    setGoal: (goal) => {
      if (JSON.stringify(goal) === JSON.stringify(s.goal)) return
      s.goal = goal
      page('codex:goal-changed', sessionId, goal)
    },
  }
  const overtaken = sessions.get(sessionId)
  overtaken?.tasks.end()
  codexSandboxGone(sessionId)
  // Started again before the end of the one before was heard: what waited for that one to open did not go.
  for (const kept of overtaken?.queued.splice(0) ?? []) kept.onceOpen?.lost()
  sessions.set(sessionId, s)
  if (s.threadId) s.tasks.setThread(s.threadId)
  if (s.followUps.length) reportFollowUps()
  const write = (line: string) => p.write(line + '\n')
  const request = (method: string, params: Record<string, unknown> | undefined, then: (result: unknown, error?: string) => void) => {
    const id = s.nextId++
    s.answers.set(id, then)
    write(codexRequestLine(id, method, params))
  }
  // A request that only reads, left out of whether it is busy: one a Codex never answers (one too
  // old to know it) must not keep a handoff from moving it.
  const quietRequest = (method: string, params: Record<string, unknown> | undefined, then: (result: unknown, error?: string) => void) => {
    const id = s.nextId
    s.quietAsks.add(id)
    request(method, params, (result, error) => {
      s.quietAsks.delete(id)
      then(result, error)
    })
  }
  function report(event: ClaudeStreamEvent): void {
    page('stream:event', sessionId, event)
  }
  function reportFollowUps(): void {
    // Its process ended: what it waited with is kept for the next one.
    if (sessions.get(sessionId) === s) keepFollowUps(sessionId, s)
    page('codex:follow-ups-changed', sessionId, shownFollowUps(s))
  }
  /** `opening`: as the conversation opens, so Codex found it missing now; one that has run may not know of a set-up since. */
  function lookAtSandbox(then: (lacks: boolean) => void = () => {}, opening = false): void {
    // Said by Codex as it starts; one that runs in WSL is not on Windows, taken up or not.
    if (process.platform !== 'win32' || s.far || codexOn === 'other' || wslFolderOf(source?.cwd ?? '')) return then(false)
    const look = ++sandboxLooks
    const home = sessionAccountFolder(sessionId) ?? ''
    let told = false
    const tell = (lacks: boolean, onlyAdmin = false) => {
      if (told || sessions.get(sessionId) !== s) return
      told = true
      clearTimeout(timer)
      if (lacks && look === sandboxLooks) codexSandboxNeeded(sessionId, home, startedAt, onlyAdmin)
      then(lacks)
    }
    const timer = setTimeout(() => tell(false), OWN_SANDBOX_WAIT_MS)
    // An older Codex does not know the request, and says so.
    quietRequest('windowsSandbox/readiness', undefined, (result) => {
      if (!codexLacksSandbox(result)) return tell(false)
      quietRequest('configRequirements/read', {}, (required) => {
        const lacks = !codexRequirementsRefuse(required, codexTurnOverrides(undefined, WORKSPACE)!)
        if (!lacks || opening) return tell(lacks, codexSandboxOnlyByAdmin(required))
        quietRequest('config/read', { cwd: source?.cwd }, (settings) => {
          if (codexSandboxInSettings(settings) && sessions.get(sessionId) === s) codexSandboxSetUp(home)
          tell(true, codexSandboxOnlyByAdmin(required))
        })
      })
    })
  }
  function setUpSandbox(mode: CodexSandboxMode): void {
    if (!codexSandboxBegins(sessionId, mode)) return
    try {
      quietRequest('windowsSandbox/setupStart', { mode, cwd: source?.cwd }, (result, error) => {
        if ((result as { started?: unknown } | undefined)?.started !== true) codexSandboxEnded(sessionId, false, error ?? 'not started')
      })
    } catch {
      codexSandboxEnded(sessionId, false, 'its Codex is ending')
    }
  }
  /** Reads Codex's settings for a folder, and the user's own sandbox among them; a Codex that does not answer in time is taken to have none. */
  function readSettings(cwd: string, then: (settings: unknown) => void): void {
    let waiting = true
    const go = (settings?: unknown) => {
      if (!waiting) return
      waiting = false
      clearTimeout(timer)
      then(settings)
    }
    const timer = setTimeout(go, OWN_SANDBOX_WAIT_MS)
    quietRequest('config/read', { cwd, includeLayers: true }, (result) => {
      s.ownSandbox = codexOwnSandbox(result)
      go(result)
    })
  }
  /** Whether the folder's settings come with rules for commands, as Codex lists what is in each of their folders; taken so when it does not say in time. */
  function lookForRules(settings: unknown, then: (rules: boolean) => void): void {
    const folders = codexSettingsFolders(settings)
    if (!folders?.length) return then(!folders)
    let left = folders.length
    let told = false
    const tell = (rules: boolean) => {
      if (told) return
      told = true
      clearTimeout(timer)
      then(rules)
    }
    const timer = setTimeout(() => tell(true), OWN_SANDBOX_WAIT_MS)
    for (const path of folders) quietRequest('fs/readDirectory', { path }, (result) => {
      left--
      if (codexHasRules(result)) tell(true)
      else if (!left) tell(false)
    })
  }
  /** Whether an administrator's requirements refuse a workspace that asks; a Codex too old to know the request has none. */
  function lookForRequirements(then: (refused: boolean) => void): void {
    let told = false
    const tell = (refused: boolean) => {
      if (told) return
      told = true
      clearTimeout(timer)
      then(refused)
    }
    const timer = setTimeout(() => tell(true), OWN_SANDBOX_WAIT_MS)
    quietRequest('configRequirements/read', {}, (result, error) => tell(error ? !/unknown|not found/i.test(error) : codexRequirementsRefuse(result, codexTurnOverrides(undefined, WORKSPACE)!)))
  }
  const compactFailed = (message: string) => report({ kind: 'compaction-failed', message })
  function compact(): void {
    if (s.compaction) return
    if (!s.threadId) {
      compactFailed('Wait for Codex to open the conversation, then try again.')
      return
    }
    if (s.turnId || s.startingTurn || s.reviewTurnId || s.queued.length) {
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
        drainChatQueue(sessionId, s)
      }
    })
  }
  // Codex leaves out a hook nobody has reviewed and, with no terminal, says nothing of it. A Codex
  // too old to list them answers with an error, and nothing is said then either.
  const waited = new Set<string>()
  // Those there as Codex opened the conversation run in it once trusted; a later one does not. A
  // conversation taken up was opened before, with what is not known.
  let there: Set<string> | undefined = s.adopted ? new Set() : undefined
  const lookForHooks = (): void => {
    if (!source?.cwd) return
    quietRequest('hooks/list', { cwds: [source.cwd] }, (result, error) => {
      if (error || sessions.get(sessionId) !== s) return
      const { waiting, trusted } = codexHooksReview(result)
      s.hooksToReview = waiting
      waiting.forEach((hook) => waited.add(hook.id))
      there ??= new Set(waited)
      report({ kind: 'codex-hooks', waiting, reviewed: trusted.filter((hook) => waited.has(hook) && !there!.has(hook)) })
    })
  }
  s.lookForHooks = lookForHooks
  /** Asks which skills its folder has: the project's, the person's own, and those of plugins. An older Codex does not know the request. */
  function readSkills(): void {
    // The folder it runs in, which on another machine this one cannot name.
    quietRequest('skills/list', {}, (result) => {
      const skills = codexSkillItems(result)
      if (!skills || sessions.get(sessionId) !== s) return
      s.skills = skills
      report({ kind: 'commands', commands: skills })
    })
  }
  const opened = (threadId: string) => {
    if (s.threadId !== threadId && s.turnDiff) {
      delete s.turnDiff
      s.reportTurnDiff()
    }
    if (s.threadId !== threadId) s.setGoal(null)
    s.threadId = threadId
    s.threadOpened = true
    if (s.stuck) {
      s.stuck = false
      console.info(`${sessionId}: Codex answered for its conversation after all`)
      if (s.queued.length) showQueued(true)
    }
    s.tasks.setThread(threadId)
    updates.open(threadId)
    // Its goal, kept beside the conversation: Codex tells of it as it changes, not of one set before.
    quietRequest('thread/goal/get', { threadId }, (result) => {
      if (s.threadId === threadId && sessions.get(sessionId) === s) s.setGoal(codexGoal((result as { goal?: unknown } | undefined)?.goal))
    })
    readSkills()
    // Taken up: the commands it left running started before this app was attached.
    if (s.adopted) s.tasks.recover()
    onThread(threadId)
    warnings.open(threadId)
    lookForHooks()
    drainChatQueue(sessionId, s)
  }
  if (start) {
    const initializeId = s.nextId++
    const [hello, ready] = codexInitializeLines(initializeId, start.version, true)
    let folderSettings: CodexFolderSettings = { config: {}, unused: [] }
    let options = start.options
    const threadOptions = () => ({ ...codexThreadOptions(start.cwd, options, start.writableRoots?.length ? [...new Set([...s.ownSandbox.writableRoots, ...start.writableRoots])] : [], folderSettings.config), ...(start.developerInstructions ? { developerInstructions: start.developerInstructions } : {}) })
    const then = (result: unknown, error?: string) => {
      const openedThread = result as { thread?: { id?: unknown; cwd?: unknown }; model?: unknown; reasoningEffort?: unknown; serviceTier?: unknown; approvalPolicy?: unknown; approvalsReviewer?: unknown; sandbox?: { type?: unknown } } | undefined
      const resumedThread = openedThread?.thread
      const id = resumedThread?.id
      const verified = !start.verifyResume || (id === start.resume && typeof resumedThread?.cwd === 'string' && sameFolder(resumedThread.cwd, start.cwd))
      if (typeof openedThread?.model === 'string') s.model = openedThread.model
      if (typeof openedThread?.reasoningEffort === 'string' || openedThread?.reasoningEffort === null) s.effort = openedThread.reasoningEffort
      if (typeof openedThread?.serviceTier === 'string') s.speed = openedThread.serviceTier
      if (typeof id === 'string' && id !== start.fork && verified) {
        const active = openedThread?.sandbox && openedThread.approvalPolicy ? codexThreadPreset(openedThread.approvalPolicy, openedThread.sandbox.type, openedThread.approvalsReviewer) ?? 'custom' : undefined
        // Asked for a workspace, on Windows with no sandbox set up, it only reads. It is a workspace once
        // that is set up, so it is kept as one; opened as something else otherwise, it is not.
        const onlyReads = options?.permission === WORKSPACE.permission && active === 'read-only'
        const beganAsOne = options !== start.options
        const began = start.workspaceIfTrusted !== undefined && !(onlyReads && beganAsOne) ? { codexBeganWith: beganAsOne && active === WORKSPACE.permission ? active : null } : {}
        if (onlyReads) lookAtSandbox((lacks) => { if (beganAsOne) s.reportPermissions({ codexBeganWith: lacks ? WORKSPACE.permission : null }) }, true)
        if (active || start.workspaceIfTrusted !== undefined) s.reportPermissions({ ...began, ...(active ? { codexActivePermission: active, codexNetwork: codexNetwork(openedThread!.sandbox) } : {}) })
        reportTurnOptions(s)
        // Said before its first turn: one gone on with runs its own model, not the default.
        if (typeof openedThread?.model === 'string') page('agent:info', sessionId, { model: s.model, ...(s.effort ? { effort: s.effort } : {}) } satisfies AgentInfo)
        // For a later change of permission.
        if (!settingsFirst) readSettings(start.cwd, () => {})
        opened(id)
        const { unused, none } = folderSettings
        if (unused.length || none) report({ kind: 'codex-folder-settings', unused, ...(none ? { none } : {}) })
      } else onFailed(error ?? 'Codex did not open the conversation')
    }
    // The folders it is given replace those of the user's own settings, which are read first and given
    // with them. What the folder itself sets is read first too.
    const settingsFirst = !!start.writableRoots?.length || !!start.folderTrust || !!start.workspaceIfTrusted
    const openThread = () => {
      write(ready!)
      if (!settingsFirst) return askForThread()
      readSettings(start.cwd, (settings) => {
        const withFolder = () => {
          if (!start.folderTrust) return askForThread()
          const trusted = start.folderTrust
          lookForRules(settings, (rules) => {
            folderSettings = codexFolderSettings(settings, start.cwd, trusted, codexChosenPermission(options), rules)
            s.folderRules = folderSettings.rules
            askForThread()
          })
        }
        if (!start.workspaceIfTrusted || codexNamesPermission(settings, start.workspaceIfTrusted)) return withFolder()
        lookForRequirements((refused) => {
          if (!refused) options = { ...start.options, ...WORKSPACE }
          withFolder()
        })
      })
    }
    const askForThread = () => {
      const thread = threadOptions()
      // Without its history: the chat reads that from Codex's own file, and the whole of a long
      // conversation comes back as one line too long to read, its answer lost.
      if (start.resume) request('thread/resume', { ...thread, threadId: start.resume, excludeTurns: true }, then)
      else if (start.fork) {
        request('thread/fork', {
          ...thread,
          threadId: start.fork,
          excludeTurns: true,
          ...(start.beforeTurn ? { beforeTurnId: start.beforeTurn, deferGoalContinuation: true } : {}),
        }, then)
      } else request('thread/start', thread, then)
    }
    if (process.platform === 'win32') {
      s.quietAsks.add(initializeId)
      s.answers.set(initializeId, (result) => {
        s.quietAsks.delete(initializeId)
        codexOn = codexSystem(result)
      })
    }
    if (start.beforeTurn) {
      // Old servers can silently ignore beforeTurnId and copy the entire conversation.
      s.answers.set(initializeId, (result, error) => {
        s.quietAsks.delete(initializeId)
        codexOn = codexSystem(result)
        const userAgent = (result as { userAgent?: unknown } | undefined)?.userAgent
        const version = typeof userAgent === 'string' && /^[^/\s]+\/(\d+)\.(\d+)\./.exec(userAgent)
        if (!version || (Number(version[1]) === 0 && Number(version[2]) < 150)) {
          onFailed(error ?? 'Update Codex to use Rewind to here.')
        } else openThread()
      })
    }
    write(hello!)
    if (!start.beforeTurn) openThread()
  } else if (retained) {
    if (retained.nextTurn) {
      const { now, turn } = codexNextTurnStill(retained.nextTurn, retained.launch)
      s.model = now.model
      s.effort = now.effort ?? null
      s.speed = now.speed
      s.nextTurn = turn
      reportTurnOptions(s)
      const permission = overridePermission(turn)
      if (permission) s.reportPermissions({ codexNextPermission: permission })
    }
    // Codex does not say again what a conversation it has open runs with: its record does.
    const ended = () => sessions.get(sessionId) !== s
    const readRecord = async (at: number): Promise<void> => {
      const info = ended() ? null : await retained.recorded?.().catch(() => null)
      if (ended()) return
      if (!info?.model) {
        const wait = RECORD_AGAIN_MS[at]
        if (wait !== undefined) setTimeout(() => void readRecord(at + 1), wait).unref()
        return
      }
      const { codexNetwork: network, ...rest } = info
      // What was said meanwhile is newer.
      const known = s.model !== undefined
      if (!known) Object.assign(s, { model: info.model, effort: info.effort ?? null })
      page('agent:info', sessionId, {
        ...rest,
        model: s.model,
        effort: s.effort ?? undefined,
        ...(s.permissions.codexNetwork === undefined ? { codexNetwork: network } : {}),
      } satisfies AgentInfo)
      if (!known) reportTurnOptions(s)
    }
    if (retained.recorded) void readRecord(0)
    s.startsAsItRuns = async (asks) => {
      const [runs, settings] = await Promise.all([
        retained.recorded?.().catch(() => null) ?? null,
        new Promise<unknown>((then) => quietRequest('config/read', { cwd: retained.cwd }, (result) => then(result))),
      ])
      // Changed as it runs, and not in the record yet.
      const active = s.permissions.codexActivePermission
      return active !== undefined && active !== runs?.permission ? null : codexStartsAsItRuns(runs, asks, settings)
    }
    readSettings(retained.cwd, (settings) => { s.startedBefore = codexStartedWith(settings, CODEX_CHAT_SETTINGS) === false })
    if ((overridePermission(s.nextTurn) ?? retained.launch?.permission) === WORKSPACE.permission) lookAtSandbox()
    let recovering: Recovering | undefined
    const recovered = (now: 'idle' | 'active' | null) => {
      const turnEnded = recovering?.turnEnded
      if (recovering) {
        clearTimeout(recovering.timer)
        recovering.done()
        recovering = undefined
      }
      // In a turn that is known, it takes messages as one opened here does. In one that is not, it waits for its end.
      if (now === 'idle' || (now === 'active' && s.turnId)) opened(retained.id)
      else if (now === 'active' && turnEnded) void s.recoverThread?.()
      // Its turn ended before this app took it up: what was queued goes now, or waits for the person.
      if (s.turnId || now === 'active' || !s.followUps.length || s.startingTurn) return
      if (now === 'idle' && s.lastEnd === 'completed' && !s.followUpsClosed) {
        s.advanceFollowUps = true
        advanceFollowUps(sessionId, s)
      } else if (left.closed && !s.followUpsClosed) {
        s.followUpsClosed = true
        reportFollowUps()
      }
    }
    const ask = () => {
      try {
        quietRequest('thread/read', { threadId: retained.id, includeTurns: false }, (result) => {
          if (sessions.get(sessionId) !== s || s.threadOpened) return
          const now = threadState(result, retained.id, retained.cwd)
          if (now) recovered(now)
        })
      } catch {
        // Its process is ending.
      }
    }
    s.recoverThread = (turnEnded = false) => {
      if (recovering) {
        if (turnEnded) recovering.turnEnded = true
        return recovering.heard
      }
      let done = () => {}
      const heard = new Promise<void>((resolve) => { done = resolve })
      const round: Recovering = { heard, done }
      recovering = round
      if (s.stuck) {
        s.stuck = false
        if (s.queued.length) showQueued(true)
      }
      const next = (at: number) => {
        if (sessions.get(sessionId) !== s) return done()
        if (at === RECOVER_WAITS_MS.length) {
          s.stuck = true
          console.warn(`${sessionId}: Codex did not answer for its conversation in ${RECOVER_WAITS_MS.reduce((a, b) => a + b) / 1000} s; ${s.queued.length} messages wait`)
          if (s.queued.length) showQueued(true)
          return recovered(null)
        }
        // Before it is asked: a stand-in may answer at once.
        round.timer = setTimeout(() => {
          done()
          next(at + 1)
        }, RECOVER_WAITS_MS[at])
        ask()
      }
      next(0)
      return heard
    }
    void s.recoverThread()
  }
  /**
   * Taken up as it runs: of what it printed lately (`again`), what it asked and has not said is
   * settled (it says `serverRequest/resolved` for each, answered or taken back as its turn ends),
   * and the turn it is in, if that has not ended (in a long one, the word of its start is gone from
   * what is kept: what is done in it tells). Those are read as if they came now: asked again.
   */
  const stillOpen = (data: string): string[] => {
    const asks = new Map<string | number, string>()
    let turn: string | null = null
    let compacting = false
    for (const line of new JsonLineSplitter(CODEX_OVERLONG_LINE).push(data)) {
      for (const event of parseCodexServerLine(line, edits)) {
        if (event.kind === 'approval' || event.kind === 'permissions' || event.kind === 'mcp-approval' || event.kind === 'mcp-ask' || event.kind === 'question' || event.kind === 'mcp-unanswered' || event.kind === 'unsupported-request') asks.set(event.rpcId, line)
        else if (event.kind === 'request-resolved') asks.delete(event.rpcId)
        else if (event.kind === 'turn-start' && !event.subagent) turn = line
        else if (event.kind === 'turn-end' && !event.subagent) {
          turn = null
          s.lastEnd = event.status
          compacting = false
        } else if (event.kind === 'compacting' && (event.threadId ?? retained?.id) === retained?.id) compacting = event.on
      }
      const named: ReturnType<typeof codexTurnNamed> = turn ? null : codexTurnNamed(line)
      if (named && named.threadId === retained?.id) turn = JSON.stringify({ method: 'turn/started', params: { threadId: named.threadId, turn: { id: named.turnId } } })
    }
    // What goes into a turn while the conversation is compacted is lost: it waits for the turn's end.
    const compacted = turn && compacting ? parseCodexServerLine(turn).find((event) => event.kind === 'turn-start') : undefined
    if (compacted) s.compaction ??= { turnId: compacted.turnId }
    return [...(turn ? [turn] : []), ...asks.values()]
  }
  const cutReply = (threadId: string, turnId?: string) => {
    if (!s.replyItem) return
    s.replyItem = null
    page('stream:event', sessionId, { kind: 'reply-cut', threadId, ...(turnId ? { turnId } : {}) } satisfies ClaudeStreamEvent)
  }
  return (data, again = false) => {
    if (sessions.get(sessionId) !== s) return
    let tasksChanged = false
    for (const line of again ? stillOpen(data) : s.lines.push(data)) {
      for (const event of parseCodexServerLine(line, edits)) {
        updates.accept(event)
        if (s.tasks.accept(event)) tasksChanged = true
        // An agent it started: its turns and its reply are its task's, not the chat's.
        if ((event.kind === 'turn-start' || event.kind === 'turn-end') && event.subagent) continue
        if ((event.kind === 'text-delta' || event.kind === 'compacting' || event.kind === 'resting' || event.kind === 'retrying') && event.threadId && s.threadId && event.threadId !== s.threadId) continue
        // Whatever Codex starts after a failed request means it went through.
        if (s.retrying && event.kind === 'item-start' && (!s.threadId || event.threadId === s.threadId)) {
          s.retrying = false
          page('stream:event', sessionId, { kind: 'retried' } satisfies ClaudeStreamEvent)
        }
        switch (event.kind) {
          case 'reply-start':
            if (event.threadId === s.threadId) s.replyBegan = { itemId: event.itemId, at: event.at }
            break
          case 'reply-end':
            if (s.replyItem === event.itemId) s.replyItem = null
            break
          case 'message-taken':
            // Codex stops writing its reply at a message given into the turn, and keeps none of it.
            if (event.threadId === s.threadId) cutReply(event.threadId, event.turnId)
            break
          case 'response': {
            const then = s.answers.get(event.id)
            s.answers.delete(event.id)
            then?.(event.result, event.error)
            break
          }
          case 'turn-start':
            if (event.threadId === s.threadId) {
              if (s.allowTurn === STARTING) s.allowTurn = event.turnId
              else if (s.allowTurn !== event.turnId) s.allowTurn = undefined
              if (s.toldAllowed && s.allowTurn !== event.turnId) {
                s.toldAllowed = false
                page('stream:event', sessionId, { kind: 'codex-allowed', on: false } satisfies ClaudeStreamEvent)
              }
            }
            s.turnId = event.turnId
            if (event.threadId === s.threadId && s.turnDiff?.id !== event.turnId) {
              s.turnDiff = { id: event.turnId, phase: 'working' }
              s.reportTurnDiff()
            }
            if (s.compaction && event.threadId === s.threadId) s.compaction.turnId ??= event.turnId
            if (s.startingTurn?.review) s.reviewTurnId = event.turnId
            break
          case 'line-too-large':
            // An unparseable oversized notification may be a newer diff. A later bounded
            // snapshot can replace it, but the earlier snapshot is no longer authoritative.
            if (s.turnDiff?.phase === 'working') s.turnDiff.diff = null
            break
          case 'turn-diff':
            if (event.threadId === s.threadId && s.turnDiff?.id === event.turnId && s.turnDiff.phase === 'working') {
              s.turnDiff.diff = event.diff
            }
            break
          case 'turn-end': {
            if (event.threadId === s.threadId && s.turnDiff?.id === event.turnId && s.turnDiff.phase === 'working') {
              s.turnDiff.phase = event.status === 'completed' ? 'completed' : 'stopped'
              if (s.turnDiff.phase === 'stopped') delete s.turnDiff.diff
              s.reportTurnDiff()
            }
            if (s.turnId === event.turnId) s.turnId = null
            if (s.allowTurn === event.turnId) s.allowTurn = undefined
            const compacted = s.compaction?.turnId === event.turnId && event.threadId === (s.threadId ?? retained?.id)
            if (compacted) s.compaction = null
            if (event.status === 'interrupted') cutReply(event.threadId, event.turnId)
            s.replyItem = null
            if (event.signInFailed) page('stream:event', sessionId, { kind: 'sign-in-failed' } satisfies ClaudeStreamEvent)
            // Said as a Claude chat's limit is: the pane says when it resets and can go on then.
            if (event.usageLimit && event.threadId === s.threadId) {
              const limit = codexLimitReset(s.rateLimits, event.error, Date.now())
              page('stream:event', sessionId, { kind: 'rate-limit', status: 'rejected', ...limit, windows: [] } satisfies ClaudeStreamEvent)
            }
            const end: ClaudeStreamEvent = { kind: 'turn-end', isError: event.status === 'failed', interrupted: event.status === 'interrupted', subtype: event.status, ...(event.error ? { error: event.error.slice(0, 300) } : {}), ...(event.usageLimit ? { limited: true as const } : {}), ...(event.unreached && event.threadId === s.threadId ? { unreached: true as const } : {}) }
            page('stream:event', sessionId, end)
            if (compacted && event.status !== 'completed') {
              compactFailed(event.error ?? (event.status === 'interrupted' ? 'Compaction was interrupted.' : 'Codex could not finish compaction.'))
            }
            // What the turn asked and was not answered goes with it.
            if (!s.threadId || event.threadId === s.threadId) releaseSession(sessionId)
            if (s.reviewTurnId === event.turnId) s.reviewTurnId = undefined
            if (s.startingTurn) s.startingTurn.endedTurnId = event.turnId
            s.lastEnd = event.status
            if (!s.threadOpened) void s.recoverThread?.(true)
            if (event.threadId === s.threadId && !compacted) {
              s.advanceFollowUps = event.status === 'completed'
            }
            drainChatQueue(sessionId, s)
            advanceFollowUps(sessionId, s)
            // The agent or the person may have changed them meanwhile.
            if (event.threadId === s.threadId) lookForHooks()
            break
          }
          case 'compacting':
            page('stream:event', sessionId, { kind: 'compacting', on: event.on } satisfies ClaudeStreamEvent)
            break
          case 'retrying':
            s.retrying = true
            page('stream:event', sessionId, { kind: 'retrying', attempt: event.attempt, ...(event.max !== undefined ? { max: event.max } : {}) } satisfies ClaudeStreamEvent)
            break
          case 'resting':
            page('stream:event', sessionId, { kind: 'resting', on: event.on, ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}) } satisfies ClaudeStreamEvent)
            break
          case 'text-delta':
            if (s.replyItem !== event.itemId) {
              s.replyItem = event.itemId
              page('stream:event', sessionId, { kind: 'message-start', messageId: event.itemId, ...(s.replyBegan?.itemId === event.itemId ? { at: s.replyBegan.at } : s.far ? {} : { at: Date.now() }) } satisfies ClaudeStreamEvent)
            }
            page('stream:event', sessionId, { kind: 'text-delta', index: 0, text: event.text } satisfies ClaudeStreamEvent)
            break
          case 'approval':
          case 'permissions':
          case 'mcp-approval':
          case 'mcp-ask':
          case 'question': {
            const ask = event
            if (ask.kind === 'permissions' && (ask.threadId !== s.threadId || ask.turnId !== s.turnId)) {
              write(codexServerAnswerLine(ask, null))
              break
            }
            // Full access chosen during this turn: what it asks to run, change or be given is
            // allowed as it comes. A question still waits for the person, and so does what an MCP server asks.
            if (ask.kind !== 'question' && ask.kind !== 'mcp-ask' && s.allowTurn && s.allowTurn === s.turnId) {
              write(codexServerAnswerLine(ask, { behavior: 'allow' }))
              if (!pendingApprovals().some((request) => request.sessionId === sessionId)) s.p.approvalAnswered()
              if (!s.toldAllowed) {
                s.toldAllowed = true
                page('stream:event', sessionId, { kind: 'codex-allowed', on: true } satisfies ClaudeStreamEvent)
              }
              break
            }
            const approval = codexServerApproval(`codex-${randomBytes(8).toString('hex')}`, sessionId, ask)
            const name = ask.threadId && s.tasks.subagentName(ask.threadId)
            if (name) approval.subagent = name
            // Where a command runs, when that is not the conversation's folder.
            if (ask.kind === 'approval' && ask.cwd && source?.cwd && !sameFolder(ask.cwd, source.cwd)) approval.runsIn = ask.cwd
            if (approvalIds.has(ask.rpcId)) break
            approvalIds.set(ask.rpcId, approval.id)
            // It may come between two turns: the session then goes back to what it was once it is answered.
            if (ask.kind === 'mcp-ask') s.p.statusHook({ name: 'PermissionRequest', sessionId: '', agentId: MCP_ASKS })
            holdStreamApproval(approval, (answer) => {
              approvalIds.delete(ask.rpcId)
              if (sessions.get(sessionId) === s) write(codexServerAnswerLine(ask, answer))
            })
            break
          }
          case 'warning':
            warnings.accept(event)
            break
          case 'permission-refused':
            // Said of its own settings too, when nothing was chosen here.
            if (!refusedSaid && start?.options?.permission) {
              refusedSaid = true
              s.tellRefused(start.options.permission)
            }
            break
          case 'request-resolved': {
            const id = approvalIds.get(event.rpcId)
            const asked = id && pendingApprovals().find((request) => request.id === id)
            if (id) dropApproval(id)
            approvalIds.delete(event.rpcId)
            // Taken back: no tool of the session's own goes on to say that it no longer waits.
            if (asked && asked.mcpAsk && !approvalIds.size) s.p.approvalAnswered()
            break
          }
          case 'mcp-unanswered':
            write(codexMcpLetGoLine(event.rpcId))
            page('stream:event', sessionId, { kind: 'ask-unanswered', what: 'elicitation', server: event.server, ...(event.permission ? { permission: true as const } : {}) } satisfies ClaudeStreamEvent)
            break
          case 'unsupported-request':
            write(codexServerDeclineLine(event.rpcId, event.method))
            if (asksThePerson(event.method)) page('stream:event', sessionId, { kind: 'ask-unanswered', what: event.method } satisfies ClaudeStreamEvent)
            break
          case 'rate-limits':
            s.rateLimits = event.rateLimits
            onRateLimits(event.rateLimits)
            break
          case 'sandbox-setup':
            // Asked for before the app started again, there is no record of it.
            if (!codexSandboxEnded(sessionId, event.ok, event.error) && event.ok) codexSandboxSetUp(sessionAccountFolder(sessionId) ?? '')
            break
          case 'skills-changed':
            readSkills()
            break
          case 'goal':
            if (event.threadId === s.threadId) s.setGoal(codexGoal(event.goal))
            break
          default:
        }
      }
    }
    if (tasksChanged && sessions.get(sessionId) === s) page('stream:tasks', sessionId, s.tasks.list())
  }
}

/** Its process ended. What it asked is let go of. */
export function codexServerEnded(sessionId: string, p: Terminal): void {
  const s = sessions.get(sessionId)
  if (s?.p !== p) return
  sessions.delete(sessionId)
  s.tasks.end()
  // Kept by Codex, and told again once it is started again: nothing can change it meanwhile.
  s.setGoal(null)
  if (s.turnDiff) s.reportTurnDiff()
  if (s.followUps.length) {
    s.followUps = []
    s.reportFollowUps()
  }
  for (const kept of s.queued.splice(0)) kept.onceOpen?.lost()
  if (s.startingTurn) s.answers.get(s.startingTurn.id)?.(undefined)
  // What it never said it took did not go in, as far as is known.
  for (const stopped of [...s.steering]) stopped()
  s.steering.clear()
  codexSandboxGone(sessionId)
  releaseSession(sessionId)
}

function codexSystem(hello: unknown): 'windows' | 'other' | undefined {
  const family = (hello as { platformFamily?: unknown } | undefined)?.platformFamily
  return typeof family === 'string' ? (family === 'windows' ? 'windows' : 'other') : undefined
}

/** Has Codex set up its sandbox on this computer (Windows), as the person pressed for it in this chat. */
export function codexSetUpSandbox(sessionId: string, mode: CodexSandboxMode): void {
  sessions.get(sessionId)?.setUpSandbox(mode)
}

/**
 * Whether the chat may be started again now, for a sandbox set up since its Codex started. Only with
 * nothing under way or waiting in it, so that nothing is cut off or lost: a turn, a question, a message,
 * a command left running, a goal it works toward. The page starts it right after; what is sent in
 * between is not taken, and stays in the box.
 */
export function codexReopenForSandbox(sessionId: string, now = Date.now()): boolean {
  const s = sessions.get(sessionId)
  if (!s || !codexSandboxDone(sessionId) || !nothingUnderWay(sessionId, s)) return false
  if (s.followUpsHeld || (s.followUps.length && !s.followUpsClosed)) return false
  s.reopening = now + REOPEN_WAIT_MS
  return true
}

/** Whether nothing is under way in the chat, as far as this app has seen. */
function nothingUnderWay(sessionId: string, s: CodexSession): boolean {
  if (!s.threadOpened || !codexServerAtRest(sessionId)) return false
  if (s.pendingChatSteers || s.steering.size || s.mode === 'plan' || s.goal?.status === 'active') return false
  if (s.tasks.list().some((task) => task.status === 'running')) return false
  return [...s.answers.keys()].every((id) => typeof id === 'number' && s.quietAsks.has(id))
}

/**
 * For clearing a chat's conversation (`session send --clear`): the permission it runs with now;
 * 'background' while anything it started is at work, or is not known not to be; 'permission' where
 * that permission is not known or about to change.
 */
export async function codexClearable(sessionId: string): Promise<'background' | 'permission' | { permission: string; network: boolean }> {
  const s = sessions.get(sessionId)
  if (!s?.threadOpened || s.followUps.length) return 'background'
  if (s.nextTurn.sandboxPolicy !== undefined || s.nextTurn.approvalPolicy !== undefined) return 'permission'
  if (!nothingUnderWay(sessionId, s) || (await inTime(somethingRuns(s))) !== false) return 'background'
  const permission = s.permissions.codexActivePermission
  return permission ? { permission, network: s.permissions.codexNetwork === true } : 'permission'
}

/** The conversation a chat's Codex has open now, and what it may do there; null while it has none. */
export function codexOpenedNow(sessionId: string): { threadId: string; permission?: string; network: boolean } | null {
  const s = sessions.get(sessionId)
  if (!s?.threadOpened || !s.threadId) return null
  return { threadId: s.threadId, permission: s.permissions.codexActivePermission, network: s.permissions.codexNetwork === true }
}

/**
 * The permission to start the chat again in before the message it is about to be sent: it ran on over an
 * update of the app, started as the version before starts Codex. Its conversation goes on as it is, and
 * the message goes to it as this version has it. Only with nothing under way or waiting, as for the
 * sandbox; what the app did not see begin, Codex is asked for first. One that does not answer is left
 * as it runs. Once is enough: the one started then is not one taken up. `may`: whether nothing else the
 * app knows of keeps it, asked again once Codex has answered. `asks`: the permission it would be started
 * with, if one was chosen. Null: it takes the message as it runs, as also when its permission is
 * not known to stay the same, or a change of its permission waits for the next turn.
 */
export async function codexStartAgainFirst(sessionId: string, asks: string | undefined, may: () => boolean): Promise<string | null> {
  const s = sessions.get(sessionId)
  const free = () => sessions.get(sessionId) === s && !!s?.startedBefore && !s.followUps.length && s.nextTurn.sandboxPolicy === undefined && may() && nothingUnderWay(sessionId, s)
  if (!s || !free()) return null
  const [runs, permission] = await Promise.all([inTime(somethingRuns(s)), inTime(s.startsAsItRuns?.(asks) ?? Promise.resolve(null))])
  if (runs === null) s.startedBefore = false
  if (runs !== false || !permission || !free()) return null
  s.reopening = Date.now() + REOPEN_WAIT_MS
  return permission
}

/** Whether Codex has something running for the chat at rest: a command left running, an agent's turn, a goal it works toward. Null: it did not say. */
async function somethingRuns(s: CodexSession): Promise<boolean | null> {
  /** The answer, or null where Codex answers with an error. */
  const ask = (method: string, params: Record<string, unknown>) => new Promise<Record<string, unknown> | null>((resolve) => {
    try {
      s.ask(method, params, (result, error) => resolve(!error && result && typeof result === 'object' ? (result as Record<string, unknown>) : null))
    } catch {
      // Its process is ending.
      resolve(null)
    }
  })
  const threadId = s.threadId!
  const [commands, goal, loaded] = await Promise.all([
    ask('thread/backgroundTerminals/list', { threadId }),
    ask('thread/goal/get', { threadId }),
    ask('thread/loaded/list', {}),
  ])
  if (!Array.isArray(commands?.data) || !Array.isArray(loaded?.data)) return null
  if (commands.data.length || codexGoal(goal?.goal)?.status === 'active') return true
  // The agents it started, each a conversation of its own, stay loaded once they are done.
  const threads = await Promise.all(loaded.data.map((id) => ask('thread/read', { threadId: id, includeTurns: false })))
  const states = threads.map((read) => (read?.thread as { status?: unknown } | undefined)?.status)
  return states.some(codexThreadActive) || (states.every((state) => codexThreadAtRest(state) || (state as { type?: unknown } | undefined)?.type === 'notLoaded') ? false : null)
}

/** What Codex answers, or null when that takes too long: the message waits for it. */
async function inTime<T>(answer: Promise<T | null>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), REST_ANSWER_MS) })
  const said = await Promise.race([answer.catch(() => null), late])
  clearTimeout(timer)
  return said
}
/** How long Codex has to say what runs, and in what permission. */
const REST_ANSWER_MS = 3_000
/** How long a chat that is to be started again takes nothing: the page starts it at once. */
const REOPEN_WAIT_MS = 5_000
const reopening = (s: CodexSession): boolean => !!s.reopening && s.reopening > Date.now()

/** A handoff may stop this process only while it holds the requested thread idle. */
export async function codexServerIdle(sessionId: string, threadId: string, cwd: string): Promise<boolean> {
  const s = sessions.get(sessionId)
  if (!s) return false
  // A follow-up can return to the queue if its server reply is still pending.
  const idle = () => !s.turnId && !s.startingTurn && !s.reviewTurnId && !s.compaction && !s.queued.length && !s.followUps.length &&
    [...s.answers.keys()].every((id) => typeof id === 'number' && s.quietAsks.has(id))
  if (!idle()) return false
  if (!s.adopted) return s.threadId === threadId
  return (await readThread(sessionId, s, threadId, cwd)) === 'idle' && idle()
}

/** What an answer to `thread/read` says of the conversation (see readThread). */
function threadState(result: unknown, threadId: string, cwd: string): 'idle' | 'active' | null {
  const thread = (result as { thread?: { id?: unknown; cwd?: unknown; status?: unknown } } | undefined)?.thread
  if (thread?.id !== threadId || typeof thread.cwd !== 'string' || !sameFolder(thread.cwd, cwd)) return null
  return codexThreadAtRest(thread.status) ? 'idle' : codexThreadActive(thread.status) ? 'active' : null
}

/**
 * Checks the live server without loading or reopening any other conversation. A conversation
 * whose last turn failed (a usage limit, say) counts as at rest: otherwise one taken up after a
 * restart would never be opened, and messages held for it would wait for good. Null: another
 * conversation, or none that can be told.
 */
function readThread(sessionId: string, s: CodexSession, threadId: string, cwd: string): Promise<'idle' | 'active' | null> {
  return new Promise((done) => {
    const id = s.nextId++
    const timer = setTimeout(() => {
      s.answers.delete(id)
      done(null)
    }, 3000)
    s.answers.set(id, (result) => {
      clearTimeout(timer)
      done(sessions.get(sessionId) === s ? threadState(result, threadId, cwd) : null)
    })
    try {
      s.p.write(codexRequestLine(id, 'thread/read', { threadId, includeTurns: false }) + '\n')
    } catch {
      clearTimeout(timer)
      s.answers.delete(id)
      done(null)
    }
  })
}

/** The skills a running Codex chat said its folder has; null when none said it. */
export function codexSkills(sessionId: string): CommandItem[] | null {
  return sessions.get(sessionId)?.skills ?? null
}

/** Its background tasks (codexTasks.ts), as a Claude chat's are listed. */
export function codexTasks(sessionId: string) {
  return sessions.get(sessionId)?.tasks.list() ?? []
}

export function codexTaskOutput(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.shellOutput(id) ?? null
}

/** What a command still running has printed so far (codexTasks.ts). */
export function codexLiveOutput(sessionId: string, itemId: string) {
  return sessions.get(sessionId)?.tasks.liveOutput(itemId) ?? null
}

export function codexStopTask(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.stop(id) ?? false
}

export function codexFollowUps(sessionId: string): CodexFollowUp[] {
  const s = sessions.get(sessionId)
  return s ? shownFollowUps(s) : []
}

/** For a page: null while the session is not here yet and messages are kept for it, which is not an empty queue. */
export function codexQueueForPage(sessionId: string): CodexFollowUp[] | null {
  return sessions.has(sessionId) || !leftCodexQueue(sessionId).messages.length ? codexFollowUps(sessionId) : null
}

const shownFollowUps = (s: CodexSession): CodexFollowUp[] => (s.followUpsClosed ? s.followUps.map((f) => ({ ...f, closed: true })) : s.followUps)

function keepFollowUps(sessionId: string, s: CodexSession): void {
  keepCodexQueue(sessionId, s.followUps.map(({ text, attachments }) => ({ text, vendor: 'codex', ...(attachments.length ? { attachments } : {}) })), s.followUpsClosed)
}

/** The person sends them although files of theirs are gone: without those, and one that was nothing else not at all. */
function withoutGoneFiles(s: CodexSession): void {
  s.followUps = s.followUps.flatMap(({ gone, ...item }) => {
    if (!gone) return [item]
    const attachments = item.attachments.filter((a) => !gone.includes(a.path))
    return item.text.trim() || attachments.length ? [{ ...item, attachments }] : []
  })
}

/**
 * Trusts hooks the person pressed for, through the call Codex's own review makes: Codex writes it
 * in its settings. Resolves to why it could not, or undefined. One that changed since it was shown
 * has another hash, and goes on waiting.
 */
export function codexTrustHooks(sessionId: string, ids: readonly string[]): Promise<string | undefined> {
  const s = sessions.get(sessionId)
  const hooks = s?.hooksToReview?.filter((hook) => ids.includes(hook.id)) ?? []
  if (!s || !hooks.length) return Promise.resolve(HOOKS_NOT_TRUSTED)
  return new Promise((done) => {
    const id = s.nextId++
    const timer = setTimeout(() => {
      s.answers.delete(id)
      done(HOOKS_NOT_TRUSTED)
    }, 15_000)
    s.answers.set(id, (_result, error) => {
      clearTimeout(timer)
      done(error ? HOOKS_NOT_TRUSTED : undefined)
      s.lookForHooks?.()
    })
    try {
      s.p.write(codexRequestLine(id, 'config/batchWrite', codexTrustHooksParams(hooks)) + '\n')
    } catch {
      clearTimeout(timer)
      s.answers.delete(id)
      done(HOOKS_NOT_TRUSTED)
    }
  })
}

export function codexGoalOf(sessionId: string): AgentGoal | null {
  return sessions.get(sessionId)?.goal ?? null
}

/**
 * Changes the conversation's goal as the person asked (from its row, or /goal typed): resolves to
 * why it could not, or undefined once Codex took it. Codex starts working toward an active goal
 * by itself, in a turn of its own or the one under way.
 */
export function changeCodexGoal(sessionId: string, change: CodexGoalChange): Promise<string | undefined> {
  const s = sessions.get(sessionId)
  if (!s?.threadId || stillOpening(s)) return Promise.resolve('Wait for Codex to open the conversation, then try again.')
  const threadId = s.threadId
  const [method, params]: [string, Record<string, unknown>] =
    change.kind === 'clear' ? ['thread/goal/clear', {}]
    : change.kind === 'set' ? ['thread/goal/set', { objective: change.objective, status: 'active' }]
    // New words for a goal met set it going again; any other keeps how it stands.
    : change.kind === 'edit' ? ['thread/goal/set', { objective: change.objective, ...(s.goal?.status === 'complete' ? { status: 'active' } : {}) }]
    : ['thread/goal/set', { status: change.kind === 'pause' ? 'paused' : 'active' }]
  return new Promise((done) => {
    const id = s.nextId++
    // Not answered when the server ends first.
    const timer = setTimeout(() => {
      s.answers.delete(id)
      done(GOAL_NOT_CHANGED)
    }, 15_000)
    s.answers.set(id, (result, error) => {
      clearTimeout(timer)
      if (error) return done(error)
      if (s.threadId === threadId) s.setGoal(change.kind === 'clear' ? null : codexGoal((result as { goal?: unknown } | undefined)?.goal) ?? s.goal)
      done(undefined)
    })
    try {
      s.p.write(codexRequestLine(id, method, { threadId, origin: 'user', ...params }) + '\n')
    } catch {
      clearTimeout(timer)
      s.answers.delete(id)
      done(GOAL_NOT_CHANGED)
    }
  })
}
const GOAL_NOT_CHANGED = 'Could not change the goal.'
const HOOKS_NOT_TRUSTED = 'Codex could not save it. Start Codex in a terminal and type /hooks to review them there.'

/** The recorded changes are held only for this app-server session, one turn at a time. */
export function codexTurnDiff(sessionId: string): CodexTurnDiff | null {
  const turn = sessions.get(sessionId)?.turnDiff
  if (!turn) return null
  const turnId = turn.id
  if (turn.phase === 'working') return { turnId, status: 'working' }
  if (turn.phase === 'stopped' || turn.diff === undefined) return { turnId, status: 'unavailable' }
  if (turn.diff === null) return { turnId, status: 'too-large' }
  return { turnId, status: 'ready', diff: turn.diff }
}

/** Says the queue anew, as it stands, for the pages to look at it again. */
export function reportCodexFollowUps(sessionId: string): void {
  sessions.get(sessionId)?.reportFollowUps()
}

export function editCodexFollowUp(sessionId: string, edit: Exclude<CodexFollowUpEdit, { kind: 'release-left' | 'changed' }>): boolean {
  const s = sessions.get(sessionId)
  // One can be taken out before the conversation is open, as a page does with one left half changed when the app closed.
  if (!s || (!s.threadId && edit.kind !== 'delete')) return false
  if (edit.kind === 'add') {
    if ((!edit.text.trim() && !edit.attachments.length) || s.followUps.length >= 20) return false
    s.followUps.push({ id: s.nextFollowUp++, text: edit.text, attachments: edit.attachments })
    s.reportFollowUps()
    advanceFollowUps(sessionId, s)
    return true
  }
  if (edit.kind === 'hold') {
    s.followUpsHeld = edit.on
    advanceFollowUps(sessionId, s)
    return true
  }
  const at = s.followUps.findIndex(({ id }) => id === edit.id)
  const item = s.followUps[at]
  if (!item) return false
  if (edit.kind === 'send') {
    if (!canSendFollowUp(sessionId, s)) return false
    withoutGoneFiles(s)
    const now = s.followUps.findIndex(({ id }) => id === edit.id)
    // It was nothing but a file that is gone: the one after it goes.
    if (now < 0 && !s.followUps[at]) {
      s.reportFollowUps()
      return true
    }
    return sendFollowUp(sessionId, s, now < 0 ? at : now)
  }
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
  if (s.advanceFollowUps && !s.pendingChatSteers && !s.followUpsHeld && !s.turnId && s.followUps.length && !s.followUps.some((f) => f.gone)) sendFollowUp(sessionId, s, 0)
}

function canSendFollowUp(sessionId: string, s: CodexSession): boolean {
  return !s.startingTurn && !s.reviewTurnId && !s.queued.length && !s.compaction && !pendingApprovals().some((request) => request.sessionId === sessionId)
}

function sendFollowUp(sessionId: string, s: CodexSession, at: number): boolean {
  if (!canSendFollowUp(sessionId, s)) return false
  const item = s.followUps[at]
  if (!item) return false
  // Those before it here, and those on their way that it was not ahead of: queued before it too.
  const ahead = new Set(s.followUps.slice(0, at).map(({ id }) => id))
  for (const [id, itsAhead] of s.followUpsAhead) if (id !== item.id && !itsAhead.has(item.id)) ahead.add(id)
  s.followUpsAhead.set(item.id, ahead)
  s.followUps.splice(at, 1)
  // Out of what is kept before it goes: closed in this moment, it may not arrive, but never goes twice.
  s.followUpsClosed = false
  keepFollowUps(sessionId, s)
  const steering = !!s.turnId
  const restore = () => {
    if (sessions.get(sessionId) !== s) return
    // A completed turn may already have released the queue while the steer was pending.
    // A rejected turn start must never release itself again.
    if (!steering) s.advanceFollowUps = false
    // Back in the queue, it is no longer on its way: where it is put from now on is what counts.
    s.followUpsAhead.delete(item.id)
    // Behind the last of those that were ahead of it: one refused after it was sent keeps its place too.
    s.followUps.splice(s.followUps.reduce((to, f, i) => ahead.has(f.id) ? i + 1 : to, 0), 0, item)
    s.reportFollowUps()
    if (steering) advanceFollowUps(sessionId, s)
  }
  // Taken, it never comes back: where it stood is not needed any more.
  const taken = () => { s.followUpsAhead.delete(item.id) }
  const sent = codexServerSend(sessionId, item.text, item.attachments, 'composer', restore, undefined, taken)
  if (sent) {
    s.reportFollowUps()
  } else restore()
  return sent
}

/** How many sent follow-ups the chat still remembers the place of, for a refusal to put them back by: for the tests. */
export function codexFollowUpsOnTheirWay(sessionId: string): number {
  return sessions.get(sessionId)?.followUpsAhead.size ?? 0
}

export function codexPlanMode(sessionId: string, toggle: boolean | 'plan'): { enabled: boolean; error?: string } {
  const s = sessions.get(sessionId)
  const enabled = s?.mode === 'plan'
  if (!toggle) return { enabled }
  if (!s?.threadId || !s.model) return { enabled, error: 'Wait for Codex to open the conversation, then try again.' }
  if (s.turnId || s.startingTurn || s.reviewTurnId || s.compaction || s.queued.length) return { enabled, error: 'Wait for the current turn to finish, then try again.' }
  if (toggle === 'plan' && enabled) return { enabled }
  s.mode = enabled ? 'default' : 'plan'
  s.report({ kind: 'codex-plan-mode', enabled: !enabled })
  return { enabled: !enabled }
}

/**
 * Sends a message from the chat: a new turn, or more for the turn under way. Images go by their
 * paths; other files are named at its top. False when the session does not run. `onceOpen` hears what
 * became of one that waits for the conversation to open (see codexServerOpening).
 */
export function codexServerSend(sessionId: string, text: string, attachments: readonly ChatAttachment[], source: unknown, onRejected?: () => void, onceOpen?: OnceOpen, onTaken?: () => void): boolean {
  const s = sessions.get(sessionId)
  if (!s || reopening(s)) return false
  if (!onRejected && isCodexCompactCommand(text, attachments.length)) {
    s.compact()
    onceOpen?.goes()
    return true
  }
  const images = attachments.filter((a) => a.image).map((a) => a.path)
  const named = attachments.filter((a) => !a.image).map((a) => a.path)
  const body = chatInput([...named, text].filter((x) => x.trim()).join('\n')) ?? ''
  if (!body && !images.length) return false
  const input = codexUserInput(body, images)
  const as = { text, attachments: [...attachments] }
  if (s.adopted && !s.threadId) {
    // Which conversation it has was not kept: nothing would ever open it.
    if (!s.recoverThread) return false
    void s.recoverThread()
  }
  if (stillOpening(s) || s.startingTurn || s.reviewTurnId || s.compaction || s.queued.length) {
    if (onRejected) return false
    s.queued.push({ input, source, as, ...(onceOpen ? { onceOpen } : {}) })
    if (s.queued.length === 1) s.showQueued(true)
  } else if (s.turnId) {
    // A regular turn can be steered. A review must finish before any chat message goes through.
    const id = s.nextId++
    const undo = s.submitted(source)
    s.pendingChatSteers++
    s.answers.set(id, (_result, error) => {
      s.pendingChatSteers--
      if (!error) {
        onTaken?.()
        return advanceFollowUps(sessionId, s)
      }
      undo?.()
      if (onRejected) return onRejected()
      // Not taken into this turn (just over, or a review this app did not see begin): it starts the next one.
      if (sessions.get(sessionId) !== s) return
      s.queued.push({ input, source, as })
      if (s.queued.length === 1) s.showQueued(true)
      drainChatQueue(sessionId, s)
    })
    try {
      s.p.write(codexRequestLine(id, 'turn/steer', { threadId: s.threadId, input, expectedTurnId: s.turnId }) + '\n')
    } catch {
      s.answers.delete(id)
      s.pendingChatSteers--
      undo?.()
      return false
    }
  } else {
    startChatTurn(sessionId, s, input, source, onRejected, onTaken)
  }
  return true
}

/**
 * Whether the session has a turn under way that a message can join (see codexServerSteer): as the
 * chat's send steers, a turn of its own (not a review, nor the conversation being compacted), with
 * none starting or waiting before it.
 */
export function codexServerTurnUnderWay(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s?.threadId && !!s.turnId && !s.reviewTurnId && !s.compaction && !s.startingTurn && !s.queued.length
}

/** How long Codex has to say whether it took a message into the turn under way, before it is not known. */
const STEER_ANSWER_MS = 10_000

/** Delivers held mail as a new turn, only once the app-server confirms that it accepted it. */
export async function codexServerStartMail(
  sessionId: string,
  text: string,
  beforeSend: () => boolean,
  later: (what: SteerLater) => void,
): Promise<SteerResult | 'left'> {
  const s = sessions.get(sessionId)
  const body = chatInput(text)
  if (!s || !body) return 'refused'
  if (!s.threadOpened) await s.recoverThread?.()
  if (sessions.get(sessionId) !== s || !s.threadOpened || !s.threadId || s.turnId || s.startingTurn || s.reviewTurnId || s.compaction || s.queued.length || pendingApprovals().some((request) => request.sessionId === sessionId)) return 'refused'
  if (!beforeSend()) return 'refused'
  return new Promise((resolve) => {
    let unknown = false
    const timer = setTimeout(() => {
      unknown = true
      resolve('unknown')
    }, STEER_ANSWER_MS)
    const answered = (what: SteerLater) => {
      clearTimeout(timer)
      if (unknown) later(what)
      else resolve(what === 'stopped' ? 'left' : what)
    }
    const rejected = () => answered(sessions.get(sessionId) === s ? 'refused' : 'stopped')
    startChatTurn(sessionId, s, codexUserInput(body, []), 'mail', rejected, () => answered('taken'))
  })
}

/** What became of a message given into the turn under way (see codexServerSteer). */
export type SteerResult = 'taken' | 'refused' | 'unknown'
/** What Codex said, or what happened, after a message's result was not known (see codexServerSteer). */
export type SteerLater = 'taken' | 'refused' | 'stopped'

/**
 * A message from another session (see sessionMail.ts) joins the turn under way (`turn/steer`):
 * Codex reads it as it works, not once the turn is over. Resolves 'taken' once Codex says it took it;
 * 'refused' when no turn is under way, Codex refuses it (the turn ended meanwhile, say), or the
 * app-server stops first; 'unknown' when Codex has said neither within a while (it may yet: most
 * likely it is only slow, and given again, Codex would read it twice). What it says after that, or
 * the app-server stopping without saying, goes to `later`.
 */
export function codexServerSteer(sessionId: string, text: string, later: (what: SteerLater) => void = () => {}): Promise<SteerResult> {
  const s = sessions.get(sessionId)
  const body = chatInput(text) ?? ''
  if (!s?.threadId || !s.turnId || !body || !codexServerTurnUnderWay(sessionId)) return Promise.resolve('refused')
  const { threadId, turnId } = s
  return new Promise((resolve) => {
    const id = s.nextId++
    let unknown = false
    const timer = setTimeout(() => {
      unknown = true
      resolve('unknown')
    }, STEER_ANSWER_MS)
    const answered = (what: SteerLater) => {
      s.steering.delete(stopped)
      if (unknown) return later(what)
      clearTimeout(timer)
      resolve(what === 'taken' ? 'taken' : 'refused')
    }
    const stopped = () => answered('stopped')
    s.steering.add(stopped)
    s.answers.set(id, (_result, error) => answered(error ? 'refused' : 'taken'))
    s.p.write(codexRequestLine(id, 'turn/steer', { threadId, input: codexUserInput(body, []), expectedTurnId: turnId }) + '\n')
  })
}

function startChatTurn(sessionId: string, s: CodexSession, input: ReturnType<typeof codexUserInput>, source: unknown, onRejected?: () => void, onStarted?: () => void): void {
  const overrides = withCodexSandbox(s.nextTurn, s.ownSandbox, foldersGiven(sessionId))
  const model = typeof overrides.model === 'string' ? overrides.model : s.model
  const effort = typeof overrides.effort === 'string' ? overrides.effort : s.effort
  // The mode's settings take precedence over separate model and effort fields.
  const collaborationMode = s.mode && model ? { mode: s.mode, settings: { model, reasoning_effort: effort, developer_instructions: null } } : undefined
  const params = { ...overrides, threadId: s.threadId, input, collaborationMode }
  s.advanceFollowUps = false
  if (s.followUpsClosed) {
    s.followUpsClosed = false
    s.reportFollowUps()
  }
  const chosen = s.nextTurn
  s.nextTurn = {}
  startTurn(sessionId, s, 'turn/start', params, source, (result, error) => {
    if (result === 'started') {
      s.model = model ?? s.model
      s.effort = effort
      if (typeof overrides.serviceTier === 'string') s.speed = overrides.serviceTier
      else if (overrides.serviceTier === null) s.speed = undefined
      const applied = overridePermission(overrides)
      if (applied) s.reportPermissions({ codexActivePermission: applied, codexNextPermission: overridePermission(s.nextTurn) ?? null, codexNetwork: codexNetwork(overrides.sandboxPolicy) })
      if (applied === 'read-only' && s.folderRules) {
        s.report({ kind: 'codex-folder-settings', unused: [], none: s.folderRules === 'chat' ? 'rules-stay' : 'rules-always' })
        s.folderRules = undefined
      }
      reportTurnOptions(s)
      onStarted?.()
    } else {
      // A rejected start never applied these settings. Preserve choices made while it was pending.
      s.nextTurn = { ...chosen, ...s.nextTurn }
      reportTurnOptions(s)
      onRejected?.()
      if (collaborationMode && error) s.report({ kind: 'codex-plan-mode', enabled: s.mode === 'plan', error })
    }
  })
}

/**
 * Whether a server this app started has not opened the conversation yet. A resumed one's ID is known
 * before then, but a turn asked for meanwhile may be refused. (One taken up was opened by whoever
 * started it, and may be in a turn that a message joins.)
 */
function stillOpening(s: CodexSession): boolean {
  return !s.threadId || (!s.adopted && !s.threadOpened) || reopening(s)
}

/** Whether the session's server runs and has not opened the conversation yet: a message waits until then, and goes with it if that fails. */
export function codexServerOpening(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s && stillOpening(s)
}

/** Whether the request to go on is among the messages that wait for the session: it is submitted later, or lost with them. */
export function codexGoOnWaits(sessionId: string): boolean {
  return !!sessions.get(sessionId)?.queued.some((m) => m.source === 'restart')
}

/** Whether the session has nothing under way and nothing waiting: a message sent now begins a turn of its own. */
export function codexServerAtRest(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s && !stillOpening(s) && !s.turnId && !s.startingTurn && !s.reviewTurnId && !s.compaction && !s.queued.length
}

function drainChatQueue(sessionId: string, s: CodexSession): void {
  if (stillOpening(s) || s.turnId || s.startingTurn || s.reviewTurnId || s.compaction) return
  if (!s.queued.length) return
  let next = s.queued.shift()
  while (next?.onceOpen?.goes() === false) next = s.queued.shift()
  if (next) startChatTurn(sessionId, s, next.input, next.source)
  if (!s.queued.length) s.showQueued(false)
}

/** Asks Codex again for a conversation it did not answer for. */
export function codexOpenAgain(sessionId: string): void {
  const s = sessions.get(sessionId)
  if (s?.stuck) void s.recoverThread?.()
}

/** Takes back what waits for a conversation Codex did not answer for: it is not sent any more. */
export function codexTakeBackWaiting(sessionId: string): SentAs[] {
  const s = sessions.get(sessionId)
  if (!s?.stuck) return []
  const waited = s.queued.splice(0)
  s.showQueued(false)
  // One whose sender waits to hear is told instead, and sends it again itself.
  for (const { onceOpen } of waited) onceOpen?.lost()
  return waited.filter((m) => !m.onceOpen).map((m) => m.as)
}

/** Reserves the next turn until the server accepts or rejects it. Notifications may come first. */
function startTurn(
  sessionId: string,
  s: CodexSession,
  method: 'turn/start' | 'review/start',
  params: Record<string, unknown>,
  source: unknown,
  done?: (result: CodexReviewResult, error?: string) => void,
): void {
  const id = s.nextId++
  const pending: StartingTurn = { id, review: method === 'review/start' }
  s.startingTurn = pending
  // The host can report the end before the RPC reply. A UI timeout leaves this reservation
  // intact until the server answers, but an explicit rejection must release it before draining.
  const undo = s.submitted(source)
  const finish = (result: unknown, error?: string) => {
    s.answers.delete(id)
    s.startingTurn = undefined
    const turnId = (result as { turn?: { id?: unknown } } | undefined)?.turn?.id
    if (typeof turnId === 'string' && turnId) {
      if (pending.endedTurnId !== turnId) {
        s.turnId ??= turnId
        if (pending.review) s.reviewTurnId ??= turnId
      }
      done?.('started')
    } else {
      undo?.()
      done?.('failed', error)
    }
    drainChatQueue(sessionId, s)
    advanceFollowUps(sessionId, s)
  }
  s.answers.set(id, finish)
  try {
    s.p.write(codexRequestLine(id, method, params) + '\n')
  } catch {
    finish(undefined)
  }
}

/**
 * A model, effort or permission chosen while the session runs: it goes with the next turn, and
 * the turn under way goes on as it was (starting the session again would end it with nothing to
 * say so). False when the session does not run, 'refused' when an administrator's requirements do
 * not allow the permission: the one before it stays.
 */
export async function codexServerSetTurnOptions(sessionId: string, overrides: Record<string, unknown>): Promise<boolean | 'refused'> {
  const s = sessions.get(sessionId)
  if (!s) return false
  const before = s.nextTurn
  s.nextTurn = { ...s.nextTurn, ...overrides }
  reportTurnOptions(s)
  const next = overridePermission(overrides)
  if (next) {
    s.reportPermissions({ codexNextPermission: next })
    s.allowTurn = undefined
    if (await checkRequirements(s, overrides, before, next === 'full-access' ? { turnId: s.turnId ?? undefined } : null)) return 'refused'
    if (next === WORKSPACE.permission) s.lookAtSandbox()
    else s.leaveSandbox()
    return true
  }
  return true
}

/**
 * Asks Codex what an administrator's requirements allow, once a permission is chosen: Codex keeps
 * the turns it starts within them, and what the app does for the person must stay within them too.
 * One they refuse is not chosen for the next turn, which takes the one chosen `before` it. `allow`:
 * full access was chosen, in this turn. True when they refuse it; a slow answer still takes effect here.
 */
function checkRequirements(s: CodexSession, chosen: Record<string, unknown>, before: Record<string, unknown>, allow: { turnId?: string } | null): Promise<boolean> {
  const asked = s.nextId++
  s.requirementsAsked = asked
  const during = !!(s.turnId || s.startingTurn)
  let tell: (refused: boolean) => void = () => {}
  const told = new Promise<boolean>((resolve) => { tell = resolve })
  const late = setTimeout(() => tell(false), REQUIREMENTS_WAIT_MS)
  s.answers.set(asked, (result, error) => {
    s.answers.delete(asked)
    clearTimeout(late)
    const refused = !error && s.requirementsAsked === asked && codexRequirementsRefuse(result, chosen)
    tell(refused)
    // Another one was chosen meanwhile.
    if (s.requirementsAsked !== asked) return
    // An older Codex does not know the request, and says so. With no answer, nothing is allowed for the person.
    if (error ? !/unknown|not found/i.test(error) : !result) return
    if (refused) {
      const permission = overridePermission(chosen)
      if (permission) s.tellRefused(permission)
      // A turn started meanwhile took it along, and Codex kept that turn within the requirements.
      if (s.nextTurn.sandboxPolicy) {
        const { approvalPolicy: _policy, approvalsReviewer: _reviewer, sandboxPolicy: _sandbox, ...rest } = s.nextTurn
        const kept = Object.fromEntries(['approvalPolicy', 'approvalsReviewer', 'sandboxPolicy'].filter((k) => before[k] !== undefined).map((k) => [k, before[k]]))
        s.nextTurn = { ...rest, ...kept }
      }
      // Also what is kept with the session, so a restart of the app does not bring it back.
      reportTurnOptions(s)
      s.reportPermissions({ codexNextPermission: overridePermission(s.nextTurn) ?? null })
      return
    }
    // The turn under way keeps its permission, but what it asks from now on is allowed for it.
    // Requests already shown wait for the person, who saw them under the permission before.
    if (allow && during && (allow.turnId ? s.turnId === allow.turnId : s.turnId || s.startingTurn)) s.allowTurn = s.turnId ?? STARTING
  })
  s.p.write(codexRequestLine(asked, 'configRequirements/read', {}) + '\n')
  return told
}

/** How long the choice of a permission waits to hear whether it is refused. */
const REQUIREMENTS_WAIT_MS = 5_000

/** The turn full access was chosen in, before Codex said its ID. */
const STARTING = 'starting'

/**
 * Tells the page the model, effort and speed its turns run with, and what the next turn takes of
 * them: only what differs from now, so that choosing back what runs leaves nothing to say.
 */
function reportTurnOptions(s: CodexSession): void {
  const now = { model: s.model, effort: s.effort ?? undefined, speed: s.speed }
  s.keepNextTurn(Object.keys(s.nextTurn).length ? { now, turn: s.nextTurn } : undefined)
  const nextOf = (v: unknown, current: string | undefined, standard?: string) => {
    const value = typeof v === 'string' ? v : v === null ? standard : undefined
    return value === undefined || value === (current ?? standard) ? undefined : value
  }
  const next = { model: nextOf(s.nextTurn.model, now.model), effort: nextOf(s.nextTurn.effort, now.effort), speed: nextOf(s.nextTurn.serviceTier, now.speed, '') }
  s.reportPermissions({ codexTurnOptions: {
    now,
    next: next.model !== undefined || next.effort !== undefined || next.speed !== undefined ? next : null,
  } })
}

function overridePermission(overrides: Record<string, unknown>): string | undefined {
  return codexPreset(overrides.approvalPolicy, (overrides.sandboxPolicy as { type?: unknown } | undefined)?.type)
}

/** Requests an inline review. The server writes the findings to the conversation as a reply. */
export async function codexServerReview(sessionId: string, scope: unknown): Promise<CodexReviewResult> {
  const target = codexReviewTarget(scope)
  if (!target) return 'failed'
  const s = sessions.get(sessionId)
  if (!s?.threadId) return 'not-ready'
  if (s.turnId || s.startingTurn || s.reviewTurnId || s.compaction || s.queued.length) return 'busy'
  // review/start cannot apply policy overrides. A regular turn must apply the user's new policy first.
  if (s.nextTurn.approvalPolicy !== undefined || s.nextTurn.sandboxPolicy !== undefined) return 'permissions-pending'
  return new Promise((resolve) => {
    // A slow reply can time out in the UI. The turn stays reserved until the server answers.
    const timeout = setTimeout(() => resolve('failed'), 15_000)
    startTurn(sessionId, s, 'review/start', { threadId: s.threadId, target, delivery: 'inline' }, 'composer', (result) => {
      clearTimeout(timeout)
      resolve(result)
    })
  })
}

/** Stops the turn under way. */
export function codexServerInterrupt(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s || !s.threadId || !s.turnId) return false
  s.p.write(codexRequestLine(s.nextId++, 'turn/interrupt', { threadId: s.threadId, turnId: s.turnId }) + '\n')
  return true
}
