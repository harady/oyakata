// A session's terminal or chat started or taken up as it runs, and what its page says of the run.
import type { IpcMain } from 'electron'
import { AGENT_REMOVED, isRemovedAgent, FOLDER_NOT_TRUSTED } from '@oyakata/core'
import type { AgentEvent, SpawnReply, SpawnRequest } from '../../shared/api'
import { shownStatus } from '../openCards'
import { pendingApprovals } from '../approvals'
import { stateNamingSessions } from '../appState'
import { dropEarlyKeys } from '../earlyKeysHeld'
import { noteStatus } from '../attention'
import { streamStillAsks } from '../claudeStreamSessions'
import { watchGrokConversation } from '../grokWatch'
import { noteStartedAgain } from '../hostStopped'
import { ending, exitedSessions, movingSessions, ptys, send, starting, statuses, statusSources, stops, unconfirmedCodex, waitingForTrust } from '../mainContext'
import { mobileChanged } from '../mobile'
import { grokRecordSaid } from '../sessionHooks'
import { adoptable, keepOnlySessions } from '../sessionHost'
import { keepTerminalHistoryOf, takeTerminalHistory } from '../terminalHistory'
import { mailNotStartedAgain } from '../sessionMail'
import { agentEndedHere, type createSessionRuntime, STARTED_AGAIN } from '../sessionRuntime'
import { countAgentStart } from '../telemetry'
import { addViewer } from '../viewers'
import { botSessionStarting } from '../bots'

type Starts = Pick<ReturnType<typeof createSessionRuntime>, 'adoptSession' | 'startTerminal' | 'startStream'>

export function registerSessionStartIpc(ipcMain: IpcMain, { adoptSession, startTerminal, startStream }: Starts): void {
  ipcMain.handle('pty:spawn', (e, req: SpawnRequest): SpawnReply | Promise<SpawnReply> => {
    const moving = movingSessions.get(req.sessionId)
    if (moving) {
      addViewer(req.sessionId, e.sender.id, false)
      return moving.then(() => ptys.has(req.sessionId) && !unconfirmedCodex.has(req.sessionId) ? { ok: true, statusSource: 'hooks' } : { ok: false, error: 'The conversation is not running.' })
    }
    const running = ptys.get(req.sessionId)
    if (running) {
      if (unconfirmedCodex.has(req.sessionId)) return { ok: false, error: 'Restart the conversation from its original tab.' }
      // A page that draws it anew (loaded again, a window opened again after it was folded, or
      // another window): what it printed lately comes again to that page alone, and its status.
      addViewer(req.sessionId, e.sender.id, running.replay())
      const status = statuses.get(req.sessionId)
      if (status) send('agent:status', req.sessionId, shownStatus(req.sessionId, status.status), status.source, false, status.end, status.resetsAt)
      return { ok: true, statusSource: statusSources.get(req.sessionId) ?? 'none' }
    }
    // Asked again while it starts (by this page, or another): the same start.
    const pending = starting.get(req.sessionId)
    if (pending) {
      addViewer(req.sessionId, e.sender.id, false)
      return pending
    }
    // Taken up from the session host, it is drawn from what it printed lately.
    addViewer(req.sessionId, e.sender.id, !!req.adopt)
    const start = async (): Promise<SpawnReply> => {
      try {
        if (req.adopt) return await adoptSession(req)
        // A bot's conversation reads its role and memory from its folder as it starts: written now.
        botSessionStarting(req.sessionId)
        // Never a plain shell under the tab of an agent that is gone.
        if (isRemovedAgent(req.vendor)) return { ok: false, error: AGENT_REMOVED }
        return await (req.stream ? startStream(req) : startTerminal(req))
      } catch (err) {
        // Its files could not be written (no room on the disk, say): told as any start that failed,
        // or its tab would say it is starting for good.
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
    // Its last run told to stop and not ended yet: started once that has, never beside it (its
    // files may be being put back meanwhile).
    const last = req.adopt ? undefined : ending.get(req.sessionId)
    // Stopped while it waits: not started at all.
    const stopsAt = stops.get(req.sessionId) ?? 0
    const ended = last && Promise.race([last.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), 10_000))])
    const afterWait = (ok: boolean): Promise<SpawnReply> | SpawnReply =>
      (stops.get(req.sessionId) ?? 0) !== stopsAt
        ? { ok: false, error: 'Stopped before it started.' }
        : ok
          ? start()
          : { ok: false, error: 'Its last run has not ended yet. Try again in a moment.' }
    const started = (ended ? ended.then(afterWait) : start()).finally(() => starting.delete(req.sessionId))
    // Grok Build in a terminal: its status from its record of the conversation, as it grows.
    if (req.vendor === 'grok' && !req.stream && req.conversationId) {
      const conversation = req.conversationId
      void started.then((r) => {
        if (r.ok && ptys.has(req.sessionId)) watchGrokConversation(req.sessionId, conversation, (hook) => grokRecordSaid(req.sessionId, hook))
      })
    }
    starting.set(req.sessionId, started)
    exitedSessions.delete(req.sessionId)
    noteStartedAgain(req.sessionId)
    if (waitingForTrust.delete(req.sessionId)) mobileChanged()
    void started.then((r) => {
      // Taken up, it was given what was typed for it already.
      dropEarlyKeys(req.sessionId)
      if (!r.ok && !ptys.has(req.sessionId) && (stops.get(req.sessionId) ?? 0) === stopsAt) {
        exitedSessions.add(req.sessionId)
        // One waiting for its folder to be trusted starts once it is.
        if (r.error !== FOLDER_NOT_TRUSTED) mailNotStartedAgain(req.sessionId)
        else {
          // Nobody may be looking: one started by a schedule, a bot or a phone waits here too.
          waitingForTrust.add(req.sessionId)
          noteStatus(req.sessionId, 'not-started', 'needs-approval', 'trust')
          mobileChanged()
        }
        // Shown in its pane only: kept for when it is asked about later.
        const which = `${req.sessionId} (${req.vendor}${req.stream ? ', chat' : ''}${req.adopt ? ', taken up' : ''})`
        // Its page starts it at once: nothing went wrong.
        if (r.error === STARTED_AGAIN) console.info(`${which} is started again, to load its conversation`)
        else console.warn(`${which} did not start: ${r.error ?? 'no reason given'}`)
      }
    })
    countAgentStart(req.vendor, !!req.stream, req.freshStart, started)
    return started
  })
  // Running already (in the session host since the app last ran, or started by another window):
  // taken up as it runs.
  ipcMain.handle('host:adoptable', (_e, sessionId: unknown) => (typeof sessionId === 'string' ? ptys.has(sessionId) || starting.has(sessionId) || adoptable(sessionId) : false))
  ipcMain.handle('host:agent-ended', (_e, sessionId: unknown) => typeof sessionId === 'string' && agentEndedHere(sessionId))
  // For a session's status: a shared hook the page matched to the session (Grok Build's names
  // none), and a permission prompt answered from the page.
  ipcMain.on('agent:status-hook', (_e, sessionId: unknown, event: unknown) => {
    const e = event as Partial<AgentEvent> | null
    if (typeof sessionId !== 'string' || !e || typeof e !== 'object' || typeof e.name !== 'string') return
    ptys.get(sessionId)?.statusHook({ ...(e as AgentEvent), sessionId: '' })
  })
  ipcMain.on('agent:approval-answered', (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || pendingApprovals().some((r) => r.sessionId === sessionId)) return
    ptys.get(sessionId)?.approvalAnswered()
    streamStillAsks(sessionId)
  })
  ipcMain.on('host:keep-only', (_e, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return
    // A copy standing in for a list not read lacks what came since: what it does not name is not gone.
    if (!stateNamingSessions()) return
    void keepOnlySessions(ids)
    keepTerminalHistoryOf(ids)
  })
  ipcMain.handle('terminal:history', (_e, sessionId: unknown, rows: unknown) => takeTerminalHistory(sessionId, rows))
}
