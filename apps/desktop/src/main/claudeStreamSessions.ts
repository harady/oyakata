// Claude Code sessions run in its stream mode (`claude -p`, see claudeStream.ts in core), as the
// app's main process sees them.
//
// Such a session's process is a pipe in the session host. The conversation still comes from the
// file Claude Code writes, and its status from the hooks; what its output adds is read here:
//
//   - the reply as it is written, the end of a turn and usage limits go to the page as they come
//     (`stream:event`);
//   - what it asks the user (a question, a plan, a tool to use) becomes one of the
//     chat's approvals, and the user's answer goes back to it as a line;
//   - the skills and commands it takes (its plugins' and MCP servers' among them), from its answer
//     to the hello it is sent when it starts, for the message box's `/` list.
//
// What the user sends is written to it as lines: a message (with its images), an interrupt.

import { createHash, randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import {
  JsonLineSplitter,
  chatInput,
  claudeContextUsageLine,
  claudeFilesToRestoreLine,
  claudeMcpReconnectLine,
  claudeMcpStatusLine,
  claudeMcpToggleLine,
  isLiveMcpName,
  claudeDenyLine,
  asksThePerson,
  claudeMcpAnswerLine,
  claudeUnknownRequestLine,
  claudeBackgroundTaskLine,
  claudeInitializeLine,
  CLAUDE_NOT_ANSWERED,
  claudeAllowLine,
  claudeInterruptLine,
  claudePermissionFromHook,
  claudeSetPermissionModeLine,
  claudeTellsUpdates,
  claudeThinkingDisplayLine,
  claudeStreamAnswerLine,
  claudeStreamAnswerMode,
  claudeStreamApproval,
  claudeChangeRefused,
  claudeStreamLiveChangeLines,
  claudeAddDirectoriesLine,
  claudeGetSettingsLine,
  claudeReloadSkillsLine,
  claudeStreamStatusLine,
  claudeUserMessageLine,
  isBrowserToolName,
  parseClaudeStreamLine,
  type ApprovalRequest,
  type BrowserCommand,
  type ChatAttachment,
  type ClaudeContextBreakdown,
  type ClaudeStreamEvent,
  type ClaudeStreamStatus,
  type CommandItem,
  type McpAsk,
} from '@oyakata/core'
import type { StreamMcpOp, StreamMcpResult } from '../shared/api'
import { fromHome } from '../shared/homePath.ts'
import { dropApproval, holdStreamApproval, releaseApproval, releaseSession } from './approvals.ts'
import { pictureData } from './attachedPicture.ts'
import { ClaudeInput } from './claudeInput.ts'
import { ClaudeTasks } from './claudeTasks.ts'
import type { Terminal } from './sessionHost'

/**
 * In place of a subagent's ID, for what an MCP server asks: that may come between two turns too, and
 * the session then goes back to what it was once it is answered (see nextStatusState).
 */
export const MCP_ASKS = 'mcp-server'

type OptionRefused = Extract<ClaudeStreamEvent, { kind: 'option-refused' }>

/** A message for Claude Code, with its pictures. */
interface GivenMessage {
  body: string
  pictures: string[]
}

interface StreamSession {
  /** What it was given before it has said anything; unset once it has. One that ends so has read none of it. */
  unheard?: GivenMessage[]
  p: Terminal
  lines: JsonLineSplitter
  /** What it has said of its model and context, for what a status line would say. */
  status: ClaudeStreamStatus
  /** The model it was last asked about its context for. */
  contextAskedFor?: string
  /** It was asked for that size and has not said it in time: its count is shown of the full window meanwhile. */
  sizeOverdue?: true
  tasks: ClaudeTasks
  input: ClaudeInput
  /** The skills and commands it said it takes (see claudeSessionCommands); until it answers, none. */
  commands: CommandItem[]
  /**
   * Tells the window the permission mode it runs in now, which its chip follows (see
   * followAgentChange): the one its stream names as each turn begins (Claude Code 2.1 says it
   * with each message, not before the first), and each one an answer or the chip puts it in.
   */
  tellPermission: (permission: string) => void
  /** Tells the windows the model it was set to here, as it names it (see AgentInfo.modelSet). */
  tellModelSet: (model: string) => void
  tellRefused: (refused: OptionRefused) => void
  /** A flagged request this turn had no model to go on with, and whether the turn said why itself. */
  unanswered?: string
  saidItself?: boolean
  /** The model its settings last refused, said once. */
  refusedModel?: string
  /** The skills and commands on disk it was last asked to look for (see streamCommandsNow). */
  lookedFor?: string
  /** Set while a settings file is left out: looks whether it has changed. */
  settingsWatch?: ReturnType<typeof setInterval>
  /** Takes back what was said of its settings files. */
  forgetSettings: () => void
  /** The mode last told so. */
  permission?: string
  /** The mode it ran in last, other than planning. */
  beforePlan?: string
  /** A change of its mode not answered yet, and what it goes back to when refused: its mode, and `beforePlan`. */
  changing?: { before: string | undefined; beforePlan: string | undefined } | undefined
  /** Its version, once known: a chat on another machine or taken up says it as its next turn begins. */
  version?: string | undefined
  /** Whether it was last set to write its thoughts as summaries; unset while that is not known (see streamShowThoughts). */
  summaries?: boolean | undefined
  /** Who waits for the answer to a request of the app's own, by its id. */
  waiting: Map<string, (event: Extract<ClaudeStreamEvent, { kind: 'control-response' }>) => void>
  /** The chat's approval for each thing it asked and still waits for, by its request. */
  asked: Map<string, { approvalId: string; agentId?: string }>
  /** What it asked of the browser tools and the card of the site is to answer, by its request. */
  browserAsked: Map<string, { drop: () => void; shown: () => boolean; agentId?: string }>
  /** The one of those that the session was said to need the person for, past its turn's end. */
  toldOfCard?: string
}

/** The chats whose view shows the agent's thoughts, for when one is started again. */
const thoughtsShown = new Set<string>()
/** What a chat is being started as, until it has (see streamStarting). */
const starting = new Map<string, { version: string | null; summaries: boolean }>()

/** Whether the view chosen for the chat shows the agent's thoughts, which it then writes as summaries. */
export function streamShowsThoughts(sessionId: string): boolean {
  return thoughtsShown.has(sessionId)
}

/** Says, before a chat starts here, of which version it is and whether it was asked for its thoughts. */
export function streamStarting(sessionId: string, as: { version: string | null; summaries: boolean }): void {
  starting.set(sessionId, as)
}

/** The view chosen for a chat shows its thoughts, or no longer does: a running one goes on that way, without starting again. */
export function streamShowThoughts(sessionId: string, show: boolean): void {
  if (show) thoughtsShown.add(sessionId)
  else thoughtsShown.delete(sessionId)
  const s = sessions.get(sessionId)
  if (s) setSummaries(sessionId, s)
}

/** Not asked again when it refuses (some services do not take it): it then goes on as it was. */
function setSummaries(sessionId: string, s: StreamSession): void {
  const show = thoughtsShown.has(sessionId)
  if (s.summaries === show || !claudeTellsUpdates(s.version)) return
  s.summaries = show
  void askStream(s, 'thinking', (id) => claudeThinkingDisplayLine(id, show), 10_000)
}

/** Finds out whether the person allows a use of the browser tab: null, or why not. `drop`: nobody waits for it any more. `shown`: the card is open now. */
export type BrowserAsk = (sessionId: string, command: BrowserCommand) => { answer: Promise<string | null>; drop: () => void; shown: () => boolean }
let browserAsk: BrowserAsk | null = null
let hasOwnTools: (sessionId: string) => boolean = () => false
/** `given`: whether the app gave the session its tools. Without them, a server of that name is another one. */
export function setBrowserAsk(ask: BrowserAsk, given: (sessionId: string) => boolean): void {
  browserAsk = ask
  hasOwnTools = given
}

let mayBypass: () => boolean = () => true
/** `may`: whether a mode that never asks may be chosen now (see AppSettings.allowSkippingPermissions). */
export function setMayBypass(may: () => boolean): void {
  mayBypass = may
}

const sessions = new Map<string, StreamSession>()

/** How long a chat's first count waits for the size it is of. It mostly comes within a second. */
const SIZE_WAIT_MS = 2000
const SETTINGS_LOOK_MS = 3000

/** Tells one state of a file from another; the same for any file that cannot be looked at. */
function fileStamp(file: string): string {
  try {
    const { mtimeMs, size } = statSync(file)
    return `${mtimeMs} ${size}`
  } catch {
    return ''
  }
}

/** Events the page follows: the reply being written, the end of a turn, what the agent runs with, limits. */
const PAGE_EVENTS = new Set<ClaudeStreamEvent['kind']>(['init', 'message-start', 'text-delta', 'turn-end', 'rate-limit', 'retrying', 'sign-in-failed', 'prompt-suggestion', 'commands', 'settings-problems', 'model-switched'])

/** The permission mode a running stream-mode session is in now; undefined until it says. */
export function streamPermission(sessionId: string): string | undefined {
  return sessions.get(sessionId)?.permission
}

export function isStreamSession(sessionId: string): boolean {
  return sessions.has(sessionId)
}

/**
 * A stream-mode session's process started, or was taken up: returns what to do with what it
 * prints. `page` sends to the window.
 */
export function streamStarted(
  sessionId: string,
  p: Terminal,
  page: (channel: string, ...args: unknown[]) => void,
  /** Takes what a status line would have passed in (the stream mode runs none): the model, the context, the limits. */
  statusLine: (payload: Record<string, unknown>) => void,
  vendorSessionId?: string,
  /** The permission mode it was just started in; unset for one taken up. */
  startedIn?: string,
): (data: string, tasksOnly?: boolean) => void {
  sessions.get(sessionId)?.tasks.end()
  const tasks = new ClaudeTasks((line) => p.write(line), (list) => page('stream:tasks', sessionId, list))
  tasks.setVendorSession(vendorSessionId)
  const tellPermission = (permission: string) => {
    s.permission = permission
    if (permission !== 'plan') s.beforePlan = permission
    page('agent:info', sessionId, { permission })
  }
  /** The mode it says it runs in. Said before it answered a change, it is the one before that change. */
  const heardPermission = (permission: string) => {
    if (!s.changing) return tellPermission(permission)
    s.changing.before = permission
    if (permission === 'plan') return
    s.changing.beforePlan = permission
    // Planning was chosen before it said so: its settings may have started it in another mode than asked for.
    if (s.permission === 'plan') s.beforePlan = permission
  }
  const tellRefused = (refused: OptionRefused) => {
    // Said again as its next turn begins.
    if (refused.option === 'model' && s.refusedModel === refused.asked) return
    if (refused.option === 'model') s.refusedModel = refused.asked
    page('stream:event', sessionId, refused)
  }
  const s: StreamSession = { p, lines: new JsonLineSplitter(), status: {}, tasks, unheard: [], input: new ClaudeInput(), commands: [], tellPermission, tellModelSet: (modelSet) => page('agent:info', sessionId, { modelSet }), tellRefused, forgetSettings: () => page('stream:event', sessionId, { kind: 'settings-problems', problems: [] }), waiting: new Map(), asked: new Map(), browserAsked: new Map() }
  const as = starting.get(sessionId)
  starting.delete(sessionId)
  if (as) Object.assign(s, { version: as.version ?? undefined, summaries: as.summaries })
  sessions.set(sessionId, s)
  // Its answer names the skills and commands it takes, plugins' and MCP servers' among them, before
  // anything is sent. It answers each time it is asked, so one taken up is asked again.
  p.write(claudeInitializeLine(`hello-${randomBytes(6).toString('hex')}`) + '\n')
  const again = toGiveAgain.get(sessionId) ?? []
  toGiveAgain.delete(sessionId)
  for (const message of again) give(s, message)
  return (data, tasksOnly) => {
    if (sessions.get(sessionId) !== s) return
    // Taken up from the session host: how full its window is, and its model, would be said with the next reply only.
    if (tasksOnly) void askContextFill(sessionId, s, statusLine)
    s.unheard = undefined
    let tasksChanged = false
    for (const line of s.lines.push(data)) {
      for (const event of parseClaudeStreamLine(line)) {
        switch (event.kind) {
          case 'init':
            tasks.setVendorSession(event.sessionId)
            s.version = event.version ?? s.version
            setSummaries(sessionId, s)
            break
          case 'task-started':
          case 'task-progress':
          case 'task-ended':
          case 'task-agent-text':
          case 'task-shell-file':
          case 'task-foreground':
            if (tasks.accept(event)) tasksChanged = true
            continue
          case 'control-response':
            if (!tasksOnly) {
              s.waiting.get(event.requestId)?.(event)
              tasks.response(event.requestId, event.ok)
            }
            break
          case 'commands':
            s.commands = event.commands
            void askStream(s, 'settings', claudeGetSettingsLine, 10_000)
            break
          // A file left out is asked about again once it has changed, so that it is seen to be mended
          // without a message. Not on a timer: each answer goes into what the session host keeps.
          case 'settings-problems': {
            clearInterval(s.settingsWatch)
            s.settingsWatch = undefined
            const files = event.problems.map((problem) => problem.file)
            const before = files.map(fileStamp).join()
            if (files.length) s.settingsWatch = setInterval(() => {
              const current = sessions.get(sessionId) === s
              if (current && files.map(fileStamp).join() === before) return
              clearInterval(s.settingsWatch)
              if (current) void askStream(s, 'settings', claudeGetSettingsLine, 10_000)
            }, SETTINGS_LOOK_MS)
            break
          }
        }
        if (tasksOnly) continue
        s.input.saw(event)
        // Said only when the turn gave no reason of its own.
        if (event.kind === 'model-unanswered') s.unanswered = event.from
        if (event.kind === 'own-words') s.saidItself = true
        if (event.kind === 'turn-end') {
          if (s.unanswered && !s.saidItself) page('stream:event', sessionId, { kind: 'model-unanswered', from: s.unanswered } satisfies ClaudeStreamEvent)
          s.unanswered = s.saidItself = undefined
        }
        if (PAGE_EVENTS.has(event.kind)) page('stream:event', sessionId, event.kind !== 'settings-problems' ? event
          : { ...event, problems: event.problems.map((problem) => ({ ...problem, file: fromHome(problem.file, homedir(), '.claude') })) })
        if (event.kind === 'init' || event.kind === 'mode') {
          const mode = claudePermissionFromHook(event.permissionMode)
          if (mode && (event.kind === 'init' || mode !== s.permission)) heardPermission(mode)
        }
        // Its answer to the hello names the mode it runs in before anything is sent: its own
        // settings and the flags of the command it was started with may differ from what was chosen.
        if (event.kind === 'control-response' && event.permissionMode) {
          heardPermission(event.permissionMode)
          // Settings that turn this mode off start it in another without a word.
          if (startedIn === 'bypassPermissions' && event.permissionMode !== startedIn) tellRefused({ kind: 'option-refused', vendor: 'claude', option: 'permission', asked: startedIn, own: true })
          startedIn = undefined
        }
        if (event.kind === 'option-refused') tellRefused(event)
        const told = claudeStreamStatusLine(s.status, event)
        s.status = told.status
        if (told.payload) {
          // Its first count waits for the size it is of (asked for below), so the ring does not jump.
          const { context_window, ...rest } = told.payload
          const early = context_window && s.status.repliedModel && !s.status.fullWindow && !s.sizeOverdue
          if (!early) statusLine(told.payload)
          else if (Object.keys(rest).length) statusLine(rest)
        }
        // The turn ended (or was stopped): what it asked and was not answered goes with it. A subagent
        // in the background works on past it, and Claude Code goes on waiting for what that one asked
        // (it takes it back when the subagent is stopped).
        if (event.kind === 'turn-end') {
          // So does what an MCP server asked, which may be for that subagent, or for none: Claude Code takes it back itself.
          for (const { approvalId, agentId } of [...s.asked.values()]) if (!agentId || (agentId === MCP_ASKS && event.interrupted)) releaseApproval(approvalId)
          for (const [requestId, { agentId }] of [...s.browserAsked]) if (!agentId) dropBrowserAsk(s, requestId, true)
          streamStillAsks(sessionId)
          // Settings changed meanwhile hold for the chat at once.
          void askStream(s, 'settings', claudeGetSettingsLine, 10_000)
        }
        // Ask for the full window and compaction threshold once per model, even if the ring stays closed;
        // again after the next turn while it has not answered, or the ring would keep the wrong size.
        if (event.kind === 'turn-end' && s.status.repliedModel && (s.contextAskedFor !== s.status.repliedModel || !s.status.fullWindow)) {
          s.contextAskedFor = s.status.repliedModel
          void askStream(s, 'context', claudeContextUsageLine, SIZE_WAIT_MS).then(() => {
            if (sessions.get(sessionId) !== s || s.status.fullWindow || s.status.usedTokens === undefined) return
            s.sizeOverdue = true
            const { payload } = claudeStreamStatusLine(s.status, { kind: 'context', usedTokens: s.status.usedTokens, ...(s.status.compacted ? { compacted: true } : {}) })
            if (payload) statusLine(payload)
          })
        }
        if (event.kind === 'ask-withdrawn') {
          const ask = s.asked.get(event.requestId)
          s.asked.delete(event.requestId)
          if (ask) dropApproval(ask.approvalId)
          // No tool of the session's own goes on to say that it no longer waits.
          if (ask?.agentId === MCP_ASKS && !s.asked.size) p.approvalAnswered()
          dropBrowserAsk(s, event.requestId)
        }
        // One it asks again (see controlResponse) that is shown already.
        if ((event.kind === 'question' || event.kind === 'plan' || event.kind === 'permission' || event.kind === 'mcp-ask') && (s.asked.has(event.requestId) || s.browserAsked.has(event.requestId))) continue
        if (event.kind === 'mcp-ask') {
          if (!event.ask) page('stream:event', sessionId, { kind: 'ask-unanswered', what: 'elicitation', server: event.server } satisfies ClaudeStreamEvent)
          askForServer(sessionId, s, event.requestId, event.ask)
        }
        if (event.kind === 'unknown-request') {
          const letGo = claudeUnknownRequestLine(event.requestId, event.what)
          if (letGo) s.p.write(letGo + '\n')
          if (asksThePerson(event.what)) page('stream:event', sessionId, { kind: 'ask-unanswered', what: event.what } satisfies ClaudeStreamEvent)
        }
        if (event.kind === 'permission' && event.browser && browserAsk && hasOwnTools(sessionId)) {
          askBrowser(sessionId, s, event.requestId, event.browser, event.input, event.agentId)
          continue
        }
        if (event.kind === 'question' || event.kind === 'plan' || event.kind === 'permission') {
          const request = claudeStreamApproval(askId(sessionId, event.requestId), sessionId, event)
          if (!request) {
            p.write(claudeDenyLine(event.requestId, 'Oyakata could not show this.') + '\n')
            continue
          }
          // A plan approved goes on in the mode it was made from, as in Claude Code's own prompt.
          if (event.kind === 'plan' && (s.beforePlan === 'auto' || (s.beforePlan === 'bypassPermissions' && mayBypass()))) request.planMode = s.beforePlan
          // Its hook says nothing of the session's state for these (see index.ts), as the site's card may have been the answer.
          if (event.kind === 'permission' && isBrowserToolName(event.toolName)) p.statusHook({ name: 'PermissionRequest', sessionId: '', ...(event.agentId ? { agentId: event.agentId } : {}) })
          s.asked.set(event.requestId, { approvalId: request.id, ...(event.agentId ? { agentId: event.agentId } : {}) })
          holdStreamApproval(request, (answer) => {
            s.asked.delete(event.requestId)
            if (sessions.get(sessionId) !== s) return
            // Turned off while its card was open: asking each time instead.
            if (request.planMode === 'bypassPermissions' && !mayBypass()) delete request.planMode
            p.write(claudeStreamAnswerLine(event, request, answer) + '\n')
            // "Yes, and auto-accept edits", or a plan approved in a mode: it runs in that one now.
            const mode = claudeStreamAnswerMode(event, request, answer)
            if (mode) tellPermission(mode)
          }, event.agentId)
        }
      }
    }
    if (tasksChanged) page('stream:tasks', sessionId, tasks.list())
  }
}

/** The id of what a session's agent asks: the same when it asks again, as after its connection was made again. */
function askId(sessionId: string, requestId: string): string {
  return `stream-${createHash('sha256').update(JSON.stringify([sessionId, requestId])).digest('hex').slice(0, 16)}`
}

/** Shows what an MCP server asks. What cannot be shown is set aside at once, or its tool would never end. */
function askForServer(sessionId: string, s: StreamSession, requestId: string, ask: McpAsk | null): void {
  if (!ask) return void s.p.write(claudeMcpAnswerLine(requestId, null, null) + '\n')
  const id = askId(sessionId, requestId)
  s.asked.set(requestId, { approvalId: id, agentId: MCP_ASKS })
  const request: ApprovalRequest = { id, sessionId, toolName: ask.server, summary: ask.message, detail: '', suggestions: [], answerInTerminal: false, viaStream: true, mcpAsk: ask }
  s.p.statusHook({ name: 'PermissionRequest', sessionId: '', agentId: MCP_ASKS })
  holdStreamApproval(request, (answer) => {
    s.asked.delete(requestId)
    if (sessions.get(sessionId) === s) s.p.write(claudeMcpAnswerLine(requestId, ask, answer?.behavior === 'mcp' ? answer.answer : null) + '\n')
  })
}

function askBrowser(sessionId: string, s: StreamSession, requestId: string, command: BrowserCommand | { ok: false; message: string }, input: Record<string, unknown>, agentId?: string): void {
  if ('ok' in command) return void s.p.write(claudeDenyLine(requestId, command.message) + '\n')
  const { answer, drop, shown } = browserAsk!(sessionId, command)
  s.browserAsked.set(requestId, { drop, shown, ...(agentId ? { agentId } : {}) })
  const say = (no: string | null) => {
    if (!s.browserAsked.delete(requestId) || sessions.get(sessionId) !== s) return
    cardOver(s, requestId)
    s.p.write((no === null ? claudeAllowLine(requestId, input) : claudeDenyLine(requestId, no)) + '\n')
  }
  answer.then(say, () => say('The browser tab could not be looked at.'))
}

/** The session was said to need the person for this card (see streamStillAsks): no longer. */
function cardOver(s: StreamSession, requestId: string): void {
  if (s.toldOfCard !== requestId) return
  s.toldOfCard = undefined
  if (!s.asked.size) s.p.approvalAnswered()
}

/** Nobody waits for this one any more. `tell`: it ended with no answer, which Claude Code is told; one it took back is past answering. */
function dropBrowserAsk(s: StreamSession, requestId: string, tell = false): void {
  const ask = s.browserAsked.get(requestId)
  if (!ask) return
  s.browserAsked.delete(requestId)
  ask.drop()
  cardOver(s, requestId)
  if (tell) s.p.write(claudeDenyLine(requestId, CLAUDE_NOT_ANSWERED) + '\n')
}

/**
 * The session's turn ended. If a subagent in the background still asks something, the session needs
 * the person, not "done". Said both when the stream and when its hook tells of the end: they arrive apart;
 * and once another thing it asked was answered, as the card of a site may still be open.
 */
export function streamStillAsks(sessionId: string): void {
  const s = sessions.get(sessionId)
  const ask = s && [...s.asked.values()].find((a) => a.agentId)
  if (ask) return s.p.statusHook({ name: 'PermissionRequest', sessionId: '', agentId: ask.agentId })
  const card = s && [...s.browserAsked].find(([, a]) => a.agentId && a.shown())
  if (!card) return
  s.toldOfCard = card[0]
  s.p.statusHook({ name: 'PermissionRequest', sessionId: '', agentId: card[1].agentId })
}

/** Its process ended, and what it asked is let go of. Returns what it was given and never read, as it had said nothing yet. */
export function streamEnded(sessionId: string, p: Terminal): GivenMessage[] {
  const s = sessions.get(sessionId)
  if (s?.p !== p) return []
  sessions.delete(sessionId)
  if (s.settingsWatch) {
    clearInterval(s.settingsWatch)
    s.forgetSettings()
  }
  s.tasks.end()
  for (const requestId of [...s.browserAsked.keys()]) dropBrowserAsk(s, requestId)
  releaseSession(sessionId)
  return s.unheard ?? []
}

/** The skills and commands a running stream-mode session said it takes (see claudeSessionCommands). */
export function streamCommands(sessionId: string): CommandItem[] {
  return sessions.get(sessionId)?.commands ?? []
}

/**
 * The same, once it has looked for those found on disk that it has not named: one added a moment ago
 * is offered only when it can be used. Asked once for the same ones, as it leaves some out on purpose.
 */
export async function streamCommandsNow(sessionId: string, onDisk: readonly CommandItem[]): Promise<CommandItem[]> {
  const s = sessions.get(sessionId)
  const missing = s?.commands.length ? onDisk.map((c) => c.name).filter((name) => !s.commands.some((c) => c.name === name)).join('\n') : ''
  if (s && missing && missing !== s.lookedFor) {
    s.lookedFor = missing
    await askStream(s, 'skills', claudeReloadSkillsLine, 2_000)
  }
  return streamCommands(sessionId)
}

export function streamTasks(sessionId: string) {
  return sessions.get(sessionId)?.tasks.list() ?? []
}

export function streamTaskOutput(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.shellOutput(id) ?? null
}

/** What the command a tool call runs in the foreground has written so far (claudeTasks.ts). */
export function streamLiveOutput(sessionId: string, toolUseId: string) {
  return sessions.get(sessionId)?.tasks.foregroundOutput(toolUseId) ?? null
}

export function streamStopTask(sessionId: string, id: string) {
  return sessions.get(sessionId)?.tasks.stop(id) ?? false
}

/**
 * Moves the command or subagent a running tool call started to the background, once it has started
 * (asked before, Claude Code has none to move). Only the person does, with the chat's button.
 */
export async function streamBackgroundTask(sessionId: string, toolUseId: string): Promise<boolean> {
  const s = sessions.get(sessionId)
  if (!s || !(await s.tasks.foregroundTask(toolUseId, 10_000)) || sessions.get(sessionId) !== s) return false
  const reply = await askStream(s, 'background', (id) => claudeBackgroundTaskLine(id, toolUseId), 10_000)
  return reply?.ok === true && reply.backgrounded === true
}

/**
 * Sends a message from the chat. Images go with it; other files are named at its top for the
 * agent to read, as when they are dropped into a terminal. False when the session does not run.
 */
export function streamSend(sessionId: string, text: string, attachments: readonly ChatAttachment[]): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  const images = attachments.map((a) => (a.image ? pictureData(a.path) : null))
  // An image that could not be read is named instead, so the agent can still try to open it.
  const named = attachments.filter((_, i) => images[i] === null).map((a) => a.path)
  const body = chatInput([...named, text].filter((x) => x.trim()).join('\n')) ?? ''
  const shown = images.filter((x): x is string => x !== null)
  if (!body && !shown.length) return false
  give(s, { body, pictures: shown })
  return true
}

function give(s: StreamSession, message: GivenMessage): void {
  s.p.write(claudeUserMessageLine(message.body, message.pictures) + '\n')
  s.input.wrote(message.body)
  s.unheard?.push(message)
}

const toGiveAgain = new Map<string, readonly GivenMessage[]>()

/**
 * What a session about to be started again is given as it starts, before anything sent to it since:
 * what the one before it was given and never read (see streamEnded). None takes it back.
 */
export function streamGiveAgain(sessionId: string, messages: readonly GivenMessage[]): void {
  if (messages.length) toGiveAgain.set(sessionId, messages)
  else toGiveAgain.delete(sessionId)
}

/** Whether a message written to it is still to be worked through, its turn not begun yet included. */
export function streamInputUnderWay(sessionId: string): boolean {
  return sessions.get(sessionId)?.input.underWay() ?? false
}

/** Whether it is in no turn and has none to begin: a message sent now begins one of its own. */
export function streamAtRest(sessionId: string): boolean {
  return sessions.get(sessionId)?.input.atRest() ?? false
}

/** How long the answer to a change of its mode is waited for: one still starting can take long to answer. */
const MODE_WAIT_MS = 120_000

/** A prompt following /plan must wait for confirmation of the permission change. */
export async function streamEnterPlan(sessionId: string): Promise<boolean | 'busy' | 'command'> {
  const s = sessions.get(sessionId)
  if (!s) return false
  if (s.commands.some((c) => c.name === 'plan' && c.kind === 'skill')) return 'command'
  if (!s.input.atRest()) return 'busy'
  if (s.changing) return false
  if (s.permission === 'plan') return true
  const reply = await askStream(s, 'options', (id) => claudeSetPermissionModeLine(id, 'plan'), 15_000)
  if (!reply?.ok || (reply.permissionMode && reply.permissionMode !== 'plan') || sessions.get(sessionId) !== s || s.changing) return false
  s.tellPermission('plan')
  return s.input.atRest() ? true : 'busy'
}

/**
 * Changes its model or permission mode as it runs (see claudeStreamLiveChange). `ok` is false when it
 * does not run. `model` is the model it says it runs now, when a model was set: an alias such as
 * `opus` is read by the Claude Code that runs, which may be an older version than the one installed.
 */
export async function streamSetOptions(sessionId: string, change: { model?: string | null; permission?: string }): Promise<{ ok: boolean; model?: string }> {
  const s = sessions.get(sessionId)
  if (!s) return { ok: false }
  const { model, ...rest } = change
  // The model line is sent by askStream, with the ID it waits for, and its answer is read.
  const asked = model !== undefined
    ? askStream(s, 'options', (id) => claudeStreamLiveChangeLines({ model }, () => id)[0]!, 10_000) // a model change is always one line
    : null
  const { permission } = rest
  if (permission && claudeStreamLiveChangeLines({ permission }, () => 'x').length) {
    const changing: NonNullable<StreamSession['changing']> = { before: s.permission, beforePlan: s.beforePlan }
    s.changing = changing
    void askStream(s, 'options', (id) => claudeStreamLiveChangeLines({ permission }, () => id)[0]!, MODE_WAIT_MS).then((reply) => {
      if (s.changing === changing) s.changing = undefined
      const { before } = changing
      const refused = claudeChangeRefused({ permission }, reply?.error)
      if (!refused || sessions.get(sessionId) !== s) return
      // One chosen after it, not answered yet, goes back to a mode it runs in, not to this one.
      const later = s.changing
      if (later && later.before === mode) later.before = before
      // Nor is a plan made meanwhile offered to go on in it.
      if (later && later.beforePlan === mode) later.beforePlan = changing.beforePlan
      if (s.beforePlan === mode) s.beforePlan = changing.beforePlan
      if (before && s.permission === mode) s.tellPermission(before)
      s.tellRefused(refused)
    })
  }
  const mode = claudePermissionFromHook(change.permission)
  if (mode) s.tellPermission(mode)
  const answer = await asked
  const refused = model ? claudeChangeRefused({ model }, answer?.error) : null
  if (model !== undefined) s.refusedModel = undefined
  if (refused && sessions.get(sessionId) === s) s.tellRefused(refused)
  if (answer?.ok && answer.model && sessions.get(sessionId) === s) s.tellModelSet(answer.model)
  return { ok: true, ...(answer?.ok && answer.model ? { model: answer.model } : {}) }
}

function askStream(s: StreamSession, prefix: string, line: (id: string) => string, timeout: number) {
  return new Promise<Extract<ClaudeStreamEvent, { kind: 'control-response' }> | null>((resolve) => {
    const id = `${prefix}-${randomBytes(6).toString('hex')}`
    const timer = setTimeout(() => { s.waiting.delete(id); resolve(null) }, timeout)
    s.waiting.set(id, (event) => { clearTimeout(timer); s.waiting.delete(id); resolve(event) })
    s.p.write(line(id) + '\n')
  })
}

/** Asks what fills the window, and of which model, and says it as a reply would have, unless one has come meanwhile. */
async function askContextFill(sessionId: string, s: StreamSession, statusLine: (payload: Record<string, unknown>) => void): Promise<void> {
  // The answer gives the window's size too, taken in as it is read (see claudeStreamStatusLine).
  const reply = await askStream(s, 'context', claudeContextUsageLine, 10_000)
  const used = reply?.breakdown?.used
  if (used === undefined || sessions.get(sessionId) !== s || s.status.usedTokens !== undefined) return
  // Set here rather than named on the event: a model new to the status would drop the window just read.
  if (reply?.model) s.status = { ...s.status, model: reply.model, repliedModel: reply.model }
  const told = claudeStreamStatusLine(s.status, { kind: 'context', usedTokens: used })
  s.status = told.status
  if (told.payload) statusLine(told.payload)
}

/** The window is known per model, but what fills it can change every turn. Ask on opening the ring. */
export async function streamContext(sessionId: string): Promise<ClaudeContextBreakdown | null> {
  const s = sessions.get(sessionId)
  if (!s) return null
  const reply = await askStream(s, 'context', claudeContextUsageLine, 10_000)
  return sessions.get(sessionId) === s ? reply?.breakdown ?? null : null
}

/** Which files putting them back to before a message would change; null when it does not say. */
export async function streamFilesToRestore(sessionId: string, messageId: string): Promise<string[] | null> {
  const s = sessions.get(sessionId)
  if (!s) return null
  // It answers at once. One that does not know the question may not answer at all.
  return (await askStream(s, 'files', (id) => claudeFilesToRestoreLine(id, messageId), 1500))?.filesChanged ?? null
}

/** Lets it work in one more folder, as `/add-dir` does in a terminal. False when it did not take. */
export async function streamAddDirectory(sessionId: string, folder: string): Promise<boolean> {
  const s = sessions.get(sessionId)
  if (!s) return false
  const now = await askStream(s, 'folders', claudeGetSettingsLine, 10_000)
  // Without its own list, naming this folder alone could drop those it already has.
  if (!now?.flagDirectories || sessions.get(sessionId) !== s) return false
  const all = [...new Set([...now.flagDirectories, folder])]
  return (await askStream(s, 'folders', (id) => claudeAddDirectoriesLine(id, all), 10_000))?.ok === true
}

/** How long it may take to answer (asking how its servers stand connects to each one). */
const MCP_ANSWER_MS = 45_000

/**
 * Asks a running chat about its MCP servers, or reconnects or turns one on or off, and gives how they
 * stand afterwards. Its own answer is the only word on whether it worked.
 */
export async function streamMcp(sessionId: string, op: StreamMcpOp): Promise<StreamMcpResult> {
  const s = sessions.get(sessionId)
  if (!s) return { ok: false, error: 'not-running' }
  if ((op.kind !== 'status') && !isLiveMcpName(op.name)) return { ok: false, error: 'invalid' }
  const ask = (line: (id: string) => string) => askStream(s, 'mcp', line, MCP_ANSWER_MS)
  if (op.kind !== 'status') {
    const changed = await ask((id) => (op.kind === 'reconnect' ? claudeMcpReconnectLine(id, op.name) : claudeMcpToggleLine(id, op.name, op.enabled)))
    if (!changed) return { ok: false, error: 'timeout' }
    if (!changed.ok) return { ok: false, error: changed.error ?? 'failed' }
  }
  const status = await ask(claudeMcpStatusLine)
  if (!status) return { ok: false, error: 'timeout' }
  return status.ok && status.mcpServers ? { ok: true, servers: status.mcpServers } : { ok: false, error: status.error ?? 'failed' }
}

/** Stops the current turn, as Esc does in a terminal. */
export function streamInterrupt(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  s.p.write(claudeInterruptLine(`interrupt-${randomBytes(6).toString('hex')}`) + '\n')
  return true
}
