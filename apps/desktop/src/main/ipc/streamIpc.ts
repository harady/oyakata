import { app, shell, type IpcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { acpAgentArgs, acpAnnouncesOptions, acpCommandLine, acpCopiesForTerminal, acpForksChat, acpLiveConfigIds, acpLiveModes, type ChatAttachment, cleanCodexGoalChange, cleanCodexTurnOverrides, folderTrustedHere, isHere, isValidOptionValue, isValidVendorSessionId, parsePlace, parseState, type Session, startLaunchOptions, vendorCommand, vendorStart } from '@oyakata/core'
import type { AcpSideQuestion, ClaudeSideQuestion, CodexSideQuestion, CodexSideReply, SideExchange } from '../../shared/api'
import { folderTrusted } from '../folderTrust'
import { copyAcpConversation } from '../acpCopy'
import { acpCancel, acpEnterPlan, acpGoOnWaits, acpOpening, acpSend, acpSetOptions, acpStartsFresh } from '../acpSessions'
import { agentHere } from '../agentHere'
import { appState, noteGoOnTurn, savedSettings, sessionById } from '../appState'
import { notePrompt, goalChanged } from '../attention'
import { streamAddDirectory, streamAtRest, streamContext, streamEnterPlan, streamFilesToRestore, streamInterrupt, streamMcp, streamSend, streamSetOptions, streamShowThoughts, streamBackgroundTask, streamLiveOutput, streamStopTask, streamTaskOutput, streamTasks } from '../claudeStreamSessions'
import { changeCodexGoal, codexTrustHooks, codexFollowUps, codexGoalOf, codexLiveOutput, codexOpenAgain, codexPlanMode, codexQueueForPage, codexServerAtRest, codexServerInterrupt, codexServerOpening, codexServerReview, codexServerSend, codexServerSetTurnOptions, codexStartAgainFirst, codexSetUpSandbox, codexReopenForSandbox, codexStopTask, codexTakeBackWaiting, codexTaskOutput, codexTasks, codexTurnDiff, editCodexFollowUp, reportCodexFollowUps } from '../codexAppServerSessions'
import { openClaudeSideCopy } from '../claudeSideQuestion'
import { openAcpSideCopy } from '../acpSideQuestion'
import { openCodexSideCopy } from '../codexSideQuestion'
import { askInSideChat, closeSideChat, sideChatAsking, type SideCopy } from '../sideChats'
import { machineSide } from '../machineReady'
import { pendingApprovals } from '../approvals'
import { sideProgramHere } from '../sideProgram'
import type { StartPiped } from '../../shared/pipedProgram'
import { movingSessions, ptys, send, starting, statuses, unconfirmedCodex } from '../mainContext'
import { codexSandboxNeeds, onCodexSandboxChange } from '../codexSandbox'
import { undoTurn } from '../undoTurn'
import type { UndoTurnResult } from '../../shared/filesBefore'
import { isFullPath } from '../pathChecks'
import { sentOnceOpen, type OnceOpen } from '../sentOnceOpen'
import { chatKind } from '../sessionKind'
import { notePersonStopped, notePersonWrote } from '../personStopped'

/**
 * Where the copy of a session's conversation that answers a side question runs: beside it, on this
 * computer or on the machine it is on, in a folder trusted as the session's own start asks.
 */
async function sideOf(session: Session): Promise<{ cwd: string; start: StartPiped } | { error: 'untrusted' | 'apart' }> {
  const settings = savedSettings()
  const there = parsePlace(session.cwd)
  if (there?.machine) {
    const start = await machineSide(there.machine, vendorStart(settings, session).command, there.path)
    if (!start) return { error: 'apart' }
    // After its environment is known: a machine found to be another one is trusted anew.
    if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !folderTrustedHere(savedSettings(), session.cwd)) return { error: 'untrusted' }
    return { cwd: there.path, start }
  }
  const { command, env } = agentHere(settings, session.vendor, session.account)
  if (!(await folderTrusted(settings, session.vendor, session.cwd, env))) return { error: 'untrusted' }
  return { cwd: session.cwd, start: sideProgramHere(command, session.cwd, env) }
}

/** What the page says was asked and answered in the side chat so far; undefined when it is not that. */
function cleanExchanges(value: unknown): SideExchange[] | undefined {
  if (!Array.isArray(value)) return
  const all = value.slice(-20) as Partial<SideExchange>[]
  return all.every((e) => typeof e?.question === 'string' && typeof e.answer === 'string') ? all.map((e) => ({ question: e.question!, answer: e.answer! })) : undefined
}

/** Asks in the session's side chat; a window gone meanwhile ends it. */
async function askBeside(event: IpcMainInvokeEvent, req: { id: string; sessionId: string; question: string; before: unknown }, of: string, open: () => SideCopy): Promise<CodexSideReply> {
  const before = cleanExchanges(req.before)
  if (!before) return { ok: false, error: 'not-ready' }
  const cancel = () => closeSideChat(req.sessionId, req.id)
  event.sender.once('destroyed', cancel)
  try {
    return await askInSideChat({ id: req.id, sessionId: req.sessionId, question: req.question, of, before }, open)
  } finally {
    event.sender.removeListener('destroyed', cancel)
  }
}

/** What a person sends, as against what the app sends for others (mail, a schedule, a bot, Auto-fix). */
const PERSON_SOURCES: ReadonlySet<string> = new Set(['composer', 'terminal', 'phone', 'answer'])

export function registerStreamIpc(ipcMain: IpcMain): void {
  const cleanChatAttachments = (attachments: unknown): ChatAttachment[] => {
    const files = Array.isArray(attachments)
      ? attachments.filter((a): a is ChatAttachment => !!a && typeof a === 'object' && isFullPath(a.path)).slice(0, 32)
      : []
    return files.map((a) => ({ path: a.path, image: a.image === true }))
  }
  ipcMain.handle('stream:send', (_e, sessionId: unknown, text: unknown, attachments: unknown, source: unknown, onlyAtRest: unknown, whileOpening: unknown) => {
    if (typeof sessionId !== 'string' || typeof text !== 'string' || movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return false
    // Told to stop, it may still take what is written to it for as long as it takes to end, and never read it.
    if (!ptys.has(sessionId)) return false
    const clean = cleanChatAttachments(attachments)
    const kind = chatKind(sessionId)
    const acp = kind === 'acp'
    const codex = kind === 'codex'
    // Asked here, as it is sent: a message from another window or the phone may have come just before.
    if (onlyAtRest === true && (acp || !(codex ? codexServerAtRest(sessionId) : streamAtRest(sessionId)))) return false
    const opening = codex ? codexServerOpening(sessionId) : acp && acpOpening(sessionId)
    if (opening && whileOpening === 'refuse') return false
    if (PERSON_SOURCES.has(source as string)) notePersonWrote(sessionId)
    const send = (onceOpen?: OnceOpen): boolean => {
      if (codex) return codexServerSend(sessionId, text, clean, source, undefined, onceOpen)
      const sent = acp ? acpSend(sessionId, text, clean, source, onceOpen) : streamSend(sessionId, text, clean)
      // A request to go on that waits for the agent is noted once it goes (see onGoOn in sessionRuntime.ts).
      const waits = acp && source === 'restart' && acpGoOnWaits(sessionId)
      if (sent && !waits && (text.trim() || clean.length)) notePrompt(sessionId, source)
      // Nothing in a new conversation can continue the old turn. Other failures can be retried.
      if (!sent && acp && source === 'restart' && acpStartsFresh(sessionId)) noteGoOnTurn(sessionId, true)
      return sent
    }
    return opening && typeof whileOpening === 'number' ? sentOnceOpen(Math.min(Math.max(whileOpening, 0), 600_000), send) : send()
  })
  ipcMain.handle('stream:interrupt', (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return false
    notePersonStopped(sessionId)
    const kind = chatKind(sessionId)
    return kind === 'acp' ? acpCancel(sessionId) : kind === 'codex' ? codexServerInterrupt(sessionId) : streamInterrupt(sessionId)
  })
  ipcMain.handle('stream:tasks', (_e, sessionId: unknown) =>
    typeof sessionId !== 'string' ? [] : chatKind(sessionId) === 'codex' ? codexTasks(sessionId) : streamTasks(sessionId))
  ipcMain.handle('stream:task-output', (_e, sessionId: unknown, taskId: unknown) =>
    typeof sessionId !== 'string' || typeof taskId !== 'string' ? null
      : chatKind(sessionId) === 'codex' ? codexTaskOutput(sessionId, taskId) : streamTaskOutput(sessionId, taskId))
  // Asked only for a row opened while its command runs, in a chat on screen (chatToolRows.tsx).
  ipcMain.handle('stream:live-output', (_e, sessionId: unknown, toolId: unknown) => {
    if (typeof sessionId !== 'string' || typeof toolId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(toolId)) return null
    const kind = chatKind(sessionId)
    return kind === 'codex' ? codexLiveOutput(sessionId, toolId) : kind === 'stream' ? streamLiveOutput(sessionId, toolId) : null
  })
  ipcMain.handle('stream:stop-task', (_e, sessionId: unknown, taskId: unknown) =>
    typeof sessionId === 'string' && typeof taskId === 'string' &&
    (chatKind(sessionId) === 'codex' ? codexStopTask(sessionId, taskId) : streamStopTask(sessionId, taskId)))
  // Claude Code's only: Codex has no such request.
  ipcMain.handle('stream:background-task', (_e, sessionId: unknown, toolUseId: unknown) =>
    typeof sessionId === 'string' && typeof toolUseId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(toolUseId) && chatKind(sessionId) === 'stream' && streamBackgroundTask(sessionId, toolUseId))
  ipcMain.handle('stream:set-options', (_e, sessionId: unknown, change: unknown) => {
    if (typeof sessionId !== 'string' || !change || typeof change !== 'object') return { ok: false }
    const c = change as { model?: unknown; permission?: unknown }
    const model = c.model === null ? null : isValidOptionValue(c.model) ? c.model : undefined
    const permission = typeof c.permission === 'string' && /^[A-Za-z]{1,40}$/.test(c.permission) ? c.permission : undefined
    return streamSetOptions(sessionId, { ...(model !== undefined ? { model } : {}), ...(permission ? { permission } : {}) })
  })
  ipcMain.on('stream:show-thoughts', (_e, sessionId: unknown, show: unknown) => {
    if (typeof sessionId === 'string' && typeof show === 'boolean') streamShowThoughts(sessionId, show)
  })
  // A running ACP chat's new model, effort or mode (see acpLiveChange): only the option IDs and modes
  // its agent takes as it runs.
  ipcMain.handle('acp:set-options', (_e, sessionId: unknown, change: unknown) => {
    if (typeof sessionId !== 'string' || chatKind(sessionId) !== 'acp' || !change || typeof change !== 'object') return false
    const vendor = parseState(appState())?.sessions.find((s) => s.id === sessionId)?.vendor
    if (!vendor) return false
    const { config, mode } = change as { config?: unknown; mode?: unknown }
    const ids = acpLiveConfigIds(vendor)
    const items: unknown[] = Array.isArray(config) ? config.slice(0, 4) : []
    const clean = items.filter((c): c is { configId: string; value: string } => {
      const { configId, value } = (c ?? {}) as { configId?: unknown; value?: unknown }
      return typeof configId === 'string' && ids.includes(configId) &&
        (acpAnnouncesOptions(vendor) ? typeof value === 'string' && value.length <= 512 : isValidOptionValue(value))
    })
    if (clean.length !== items.length) return false
    if (mode !== undefined && (typeof mode !== 'string' || !acpLiveModes(vendor).includes(mode))) return false
    if (!clean.length && mode === undefined) return false
    return acpSetOptions(sessionId, { config: clean.map((c) => ({ configId: c.configId, value: c.value })), ...(typeof mode === 'string' ? { mode } : {}) })
  })
  ipcMain.handle('codex:set-turn-options', (_e, sessionId: unknown, overrides: unknown) => typeof sessionId === 'string' && codexServerSetTurnOptions(sessionId, cleanCodexTurnOverrides(overrides)))
  ipcMain.handle('codex:side-question', async (event, req: CodexSideQuestion) => {
    if (!req || [req.id, req.sessionId, req.threadId, req.model, req.question].some(value => typeof value !== 'string') ||
        !req.id || !req.sessionId || req.model.length > 200) return { ok: false, error: 'not-ready' }
    const state = parseState(appState())
    const session = state?.sessions.find(s => s.id === req.sessionId)
    if (!session || session.vendor !== 'codex' || session.draft || session.archived || !session.cwd ||
        session.vendorSessionId !== req.threadId) return { ok: false, error: 'not-ready' }
    const side = await sideOf(session)
    if ('error' in side) return { ok: false, error: side.error }
    if (!isValidVendorSessionId(req.threadId) || !req.model) return { ok: false, error: 'not-ready' }
    return askBeside(event, req, JSON.stringify([req.threadId, req.model]), () => openCodexSideCopy(req, { ...side, version: app.getVersion() }))
  })
  ipcMain.handle('stream:add-directory', (_e, sessionId: unknown, folder: unknown) =>
    typeof sessionId === 'string' && chatKind(sessionId) === 'stream' && typeof folder === 'string' && isFullPath(folder) ? streamAddDirectory(sessionId, folder) : false)
  ipcMain.handle('stream:files-to-restore', (_e, sessionId: unknown, messageId: unknown) =>
    typeof sessionId === 'string' && isValidVendorSessionId(messageId) ? streamFilesToRestore(sessionId, messageId) : null)
  ipcMain.handle('stream:context', (_e, sessionId: unknown) => typeof sessionId === 'string' ? streamContext(sessionId) : null)

  // A running Claude chat's MCP servers, and reconnecting or turning one on or off (see streamMcp).
  ipcMain.handle('stream:mcp', (_e, sessionId: unknown, op: unknown) => {
    const o = op && typeof op === 'object' ? (op as Record<string, unknown>) : null
    if (typeof sessionId !== 'string' || chatKind(sessionId) !== 'stream' || !o) return { ok: false, error: 'invalid' }
    if (o.kind === 'status') return streamMcp(sessionId, { kind: 'status' })
    if (o.kind === 'reconnect' && typeof o.name === 'string') return streamMcp(sessionId, { kind: 'reconnect', name: o.name })
    if (o.kind === 'toggle' && typeof o.name === 'string' && typeof o.enabled === 'boolean') return streamMcp(sessionId, { kind: 'toggle', name: o.name, enabled: o.enabled })
    return { ok: false, error: 'invalid' }
  })
  ipcMain.handle('claude:side-question', async (event, req: ClaudeSideQuestion) => {
    if (!req || [req.id, req.sessionId, req.conversationId, req.question].some(value => typeof value !== 'string') ||
        !req.id || !req.sessionId || (req.model !== undefined && (typeof req.model !== 'string' || req.model.length > 200))) return { ok: false, error: 'not-ready' }
    const state = parseState(appState())
    const session = state?.sessions.find(s => s.id === req.sessionId)
    if (!session || session.vendor !== 'claude' || session.draft || session.archived || !session.cwd ||
        session.vendorSessionId !== req.conversationId || chatKind(session.id) !== 'stream') return { ok: false, error: 'not-ready' }
    const side = await sideOf(session)
    if ('error' in side) return { ok: false, error: side.error }
    if (!isValidVendorSessionId(req.conversationId)) return { ok: false, error: 'not-ready' }
    return askBeside(event, req, JSON.stringify([req.conversationId, req.model]), () => openClaudeSideCopy(req.conversationId, req.model, side.start))
  })
  ipcMain.handle('acp:side-question', async (event, req: AcpSideQuestion) => {
    if (!req || [req.id, req.sessionId, req.conversationId, req.question].some(value => typeof value !== 'string') || !req.id || !req.sessionId) return { ok: false, error: 'not-ready' }
    const state = parseState(appState())
    const session = state?.sessions.find(s => s.id === req.sessionId)
    const args = session && acpForksChat(session.vendor) ? acpAgentArgs(session.vendor) : null
    if (!session || !args || session.draft || session.archived || !session.cwd || session.vendorSessionId !== req.conversationId) return { ok: false, error: 'not-ready' }
    const side = await sideOf(session)
    if ('error' in side) return { ok: false, error: side.error }
    if (!isValidVendorSessionId(req.conversationId)) return { ok: false, error: 'not-ready' }
    return askBeside(event, req, req.conversationId, () => openAcpSideCopy(req.conversationId, { ...side, args, version: app.getVersion() }))
  })
  ipcMain.on('codex:side-question:cancel', (_event, sessionId: unknown, id: unknown) => {
    if (typeof sessionId !== 'string' || typeof id !== 'string') return
    closeSideChat(sessionId, id)
  })
  ipcMain.handle('acp:copy-conversation', async (_e, sessionId: unknown) => {
    const state = parseState(appState())
    const session = state?.sessions.find(s => s.id === sessionId)
    if (!session || !acpCopiesForTerminal(session.vendor) || !session.chatOnly || !session.cwd || !isHere(session.cwd) || !session.vendorSessionId) return null
    const line = acpCommandLine(session.vendor, vendorCommand(state?.settings, session.vendor))
    if (!line) return null
    const { env } = agentHere(state?.settings, session.vendor, session.account, line.env)
    if (!(await folderTrusted(state?.settings, session.vendor, session.cwd, env))) return null
    return copyAcpConversation(session.vendor, session.vendorSessionId, { cwd: session.cwd, command: line.command, args: line.args, env, version: app.getVersion() })
  })
  ipcMain.handle('stream:enter-plan', async (_e, sessionId: unknown) => {
    const failed = { error: 'Could not change plan mode.' }
    if (typeof sessionId !== 'string' || !ptys.has(sessionId) || movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return failed
    const kind = chatKind(sessionId)
    if (kind === 'codex') return codexPlanMode(sessionId, 'plan')
    let result: boolean | 'command' | 'busy'
    if (kind === 'stream') result = await streamEnterPlan(sessionId)
    else if (kind === 'acp') {
      const vendor = parseState(appState())?.sessions.find((s) => s.id === sessionId)?.vendor
      if (!vendor || !acpLiveModes(vendor).includes('plan')) return failed
      result = await acpEnterPlan(sessionId)
    } else return failed
    if (result === 'command') return { command: true }
    if (result === 'busy') return { error: 'Wait for the current turn to finish, then try again.' }
    return result ? {} : failed
  })
  ipcMain.handle('codex:plan-mode', (_e, sessionId: unknown, toggle: unknown) => typeof sessionId === 'string' ? codexPlanMode(sessionId, toggle === true) : { enabled: false })
  ipcMain.handle('codex:follow-ups', (_e, sessionId: unknown) => typeof sessionId === 'string' ? codexQueueForPage(sessionId) : [])
  // From what this process holds of the turn, not what a page says it was.
  ipcMain.handle('codex:undo-turn', async (_e, sessionId: unknown, turnId: unknown, unkeptToo: unknown): Promise<UndoTurnResult> => {
    const turn = typeof sessionId === 'string' ? codexTurnDiff(sessionId) : null
    const folder = turn ? sessionById(sessionId as string)?.cwd : undefined
    if (turn?.status !== 'ready' || turn.turnId !== turnId || !folder || !isHere(folder)) return 'gone'
    const result = await undoTurn(folder, sessionId as string, turn.turnId, turn.diff, unkeptToo === true, (path) => shell.trashItem(path)).catch(() => 'failed' as const)
    if (result === 'failed' || (typeof result === 'object' && 'done' in result)) send('files-before:changed')
    return result
  })
  ipcMain.handle('codex:turn-diff', (_e, sessionId: unknown) => typeof sessionId === 'string' ? codexTurnDiff(sessionId) : null)
  ipcMain.handle('codex:goal', (_e, sessionId: unknown) => typeof sessionId === 'string' ? codexGoalOf(sessionId) : null)
  onCodexSandboxChange(() => send('codex:sandbox-changed', codexSandboxNeeds()))
  ipcMain.handle('codex:sandbox', () => codexSandboxNeeds())
  ipcMain.on('codex:set-up-sandbox', (_e, sessionId: unknown, mode: unknown) => {
    if (typeof sessionId === 'string' && (mode === 'elevated' || mode === 'unelevated')) codexSetUpSandbox(sessionId, mode)
  })
  /** Whether nothing the app knows of keeps a Codex chat from being started again now. */
  const mayStartAgain = (sessionId: unknown): sessionId is string => {
    if (typeof sessionId !== 'string' || starting.has(sessionId) || movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return false
    // Its side chat ends with it.
    if (sideChatAsking(sessionId)) return false
    const status = statuses.get(sessionId)?.status
    return status !== 'working' && status !== 'needs-approval' && !pendingApprovals().some((p) => p.sessionId === sessionId)
  }
  ipcMain.handle('codex:reopen-for-sandbox', (_e, sessionId: unknown) => mayStartAgain(sessionId) && codexReopenForSandbox(sessionId))
  ipcMain.handle('codex:start-again-first', (_e, sessionId: unknown) => {
    const session = typeof sessionId === 'string' && sessionById(sessionId)
    return session ? codexStartAgainFirst(session.id, startLaunchOptions(session)?.permission, () => mayStartAgain(session.id)) : null
  })
  ipcMain.on('codex:open-again', (_e, sessionId: unknown) => codexOpenAgain(String(sessionId)))
  ipcMain.handle('codex:take-back-waiting', (_e, sessionId: unknown) => codexTakeBackWaiting(String(sessionId)))
  ipcMain.handle('codex:trust-hooks', (_e, sessionId: unknown, ids: unknown) =>
    codexTrustHooks(String(sessionId), Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []))
  ipcMain.handle('codex:goal-change', (_e, sessionId: unknown, change: unknown) => {
    const clean = cleanCodexGoalChange(change)
    if (typeof sessionId !== 'string' || !clean) return 'Could not change the goal.'
    if (movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return 'Wait for Codex to open the conversation, then try again.'
    goalChanged(sessionId, clean)
    return changeCodexGoal(sessionId, clean)
  })
  // A window closed or loaded again while one is edited there does not say that the edit is over. The
  // queue stays held, as one let go now would send the message as it was: the next page that reads the
  // queue takes up what was written (see queuedEdits.ts), and then lets it go ('release-left'). With no
  // words changed there is nothing to take up. Each window editing holds the queue of its own: it is let
  // go only once no window holds it and nothing left is waiting to be taken up.
  const followUpHolds = new Map<string, Map<WebContents, { changed: boolean; stop: () => void }>>()
  const leftHolds = new Set<string>()
  const letGoIfFree = (sessionId: string): boolean => {
    if (followUpHolds.get(sessionId)?.size) return true
    if (!leftHolds.has(sessionId)) return editCodexFollowUp(sessionId, { kind: 'hold', on: false })
    // The last edit here is over with words still left to take up: the pages read the queue again, as a cancel
    // changes nothing in it, and one that finds no words of its own waiting lets it go ('release-left').
    setTimeout(() => reportCodexFollowUps(sessionId), 100)
    return true
  }
  const holdFollowUps = (page: WebContents, sessionId: string, on: boolean): boolean => {
    const holders = followUpHolds.get(sessionId) ?? new Map<WebContents, { changed: boolean; stop: () => void }>()
    followUpHolds.set(sessionId, holders)
    holders.get(page)?.stop()
    if (!on) {
      if (!holders.size) followUpHolds.delete(sessionId)
      return letGoIfFree(sessionId)
    }
    const over = () => {
      const changed = holders.get(page)?.changed === true
      stop()
      if (!holders.size) followUpHolds.delete(sessionId)
      if (!changed) return void letGoIfFree(sessionId)
      leftHolds.add(sessionId)
      // Told anew, the pages read the queue again, once the page's lock has gone with it (see gonePagesOnceEditsLeft).
      // Not at once: the window of the page gone is still listed then, and is sent nothing.
      setTimeout(() => reportCodexFollowUps(sessionId), 100)
    }
    const stop = () => {
      holders.delete(page)
      page.removeListener('destroyed', over)
      page.removeListener('did-navigate', over)
    }
    holders.set(page, { changed: false, stop })
    page.once('destroyed', over)
    page.once('did-navigate', over)
    return editCodexFollowUp(sessionId, { kind: 'hold', on })
  }
  ipcMain.handle('codex:follow-up-edit', (event, sessionId: unknown, edit: unknown) => {
    if (typeof sessionId !== 'string' || !edit || typeof edit !== 'object') return false
    if ((edit as { kind?: unknown }).kind === 'release-left') return leftHolds.delete(sessionId) && letGoIfFree(sessionId)
    if ((edit as { kind?: unknown }).kind === 'changed') {
      // Only for the hold of that page.
      const mine = followUpHolds.get(sessionId)?.get(event.sender)
      if (!mine) return false
      mine.changed = (edit as { on?: unknown }).on === true
      return true
    }
    if ((edit as { kind?: unknown }).kind === 'hold') return holdFollowUps(event.sender, sessionId, (edit as { on?: unknown }).on === true)
    if (movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return false
    const { kind, text, attachments, id, by } = edit as Record<string, unknown>
    if (kind === 'add' && typeof text === 'string') return editCodexFollowUp(sessionId, { kind, text, attachments: cleanChatAttachments(attachments) })
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return false
    if (kind === 'delete' || kind === 'send') return editCodexFollowUp(sessionId, { kind, id })
    if (kind === 'edit' && typeof text === 'string') return editCodexFollowUp(sessionId, { kind, id, text })
    if (kind === 'move' && (by === -1 || by === 1)) return editCodexFollowUp(sessionId, { kind, id, by })
    return false
  })
  ipcMain.handle('codex:review', (_e, sessionId: unknown, scope: unknown) => {
    if (typeof sessionId !== 'string' || movingSessions.has(sessionId) || unconfirmedCodex.has(sessionId)) return 'failed'
    return codexServerReview(sessionId, scope)
  })
}
