import { isAcpSession, acpAtRest } from './acpSessions'
import { pendingBrowserAccess } from './agentBrowser'
import { hasUnfinishedWork, runsElsewhere } from './appState'
import { pendingApprovals } from './approvals'
import { isStreamSession, streamAtRest, streamTasks } from './claudeStreamSessions'
import { codexFollowUps, codexServerAtRest, codexTasks, isCodexServerSession } from './codexAppServerSessions'
import { movingSessions, starting, unconfirmedCodex, waitingForTrust } from './mainContext'
import { hasQueuedMessages } from './queuedMessages'
import { openScheduleAsks } from './scheduleHere'
import { pendingSecrets } from './secrets'
import { foundTerminal, hostConfirmsStopped } from './sessionHost'
import { runsHere } from './sessionRuntime'

/** A finished turn can still have cards, background tasks or messages waiting for it. */
export function archiveBlock(id: string, purpose: 'archive' | 'sleep-terminal' = 'archive'): 'asking' | 'pending' | 'stopped' | null {
  if ([...pendingApprovals(), ...pendingSecrets(), ...pendingBrowserAccess(), ...openScheduleAsks()].some((ask) => ask.sessionId === id)) return 'asking'
  if (starting.has(id) || movingSessions.has(id) || waitingForTrust.has(id) || unconfirmedCodex.has(id)) return 'pending'
  if (purpose === 'archive' && foundTerminal(id)) return 'pending'
  if (hasQueuedMessages(id) || hasUnfinishedWork(id)) return 'pending'
  if (streamTasks(id).some((task) => task.status === 'running') || codexTasks(id).some((task) => task.status === 'running')) return 'pending'
  if (isStreamSession(id) && !streamAtRest(id)) return 'pending'
  if (isCodexServerSession(id) && (!codexServerAtRest(id) || codexFollowUps(id).length)) return 'pending'
  if (isAcpSession(id) && !acpAtRest(id)) return 'pending'
  // A session may still be running elsewhere, or on a host that has not answered yet.
  if (!runsElsewhere(id) && !runsHere(id) && hostConfirmsStopped(id)) return 'stopped'
  return null
}
