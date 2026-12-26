// What scheduled tasks in folders on other machines need of the app (see scheduledTasks.ts).

import { parsePlace, parseState, usesAcp } from '@oyakata/core'
import { appState, sessionById } from './appState'
import { notifyTaskApart, notifyTaskExpired, notifyTaskUntrusted } from './attention'
import { farSessionFolder } from './farSessionFolder'
import { askedForRun } from './farSessionParts'
import { farTaskAsksAbout } from './folderTrust'
import { machineName } from './farConversations'
import { timesReplaced } from './machineIdentity'
import { lookAtPullRequestsSoon } from './pullRequestWatching'
import type { FarTaskParts } from './scheduledTasks'
import { ptys, starting } from './mainContext'
import { adoptOnMachine, machineConnection } from './sessionHost'
import { endLeft } from './startParts'

const WHY = /^oyakata: /
const trusts = (folder: string): boolean => farTaskAsksAbout({ cwd: folder }) === null

/**
 * An agent spoken to over ACP that its machine still runs though the connection to it had gone: it is never taken up
 * halfway, so nobody sees what it does or answers what it asks. Restart ends it too (see startAcpOnMachine).
 */
function leftAtWork(task: { cwd: string }, sessionId: string): ReturnType<typeof adoptOnMachine> {
  const machine = parsePlace(task.cwd)?.machine
  const session = sessionById(sessionId)
  if (!machine || !session || !usesAcp(session) || ptys.has(sessionId) || starting.has(sessionId)) return null
  return adoptOnMachine(machine, sessionId, 'hooks')
}

export const farTaskParts: FarTaskParts = {
  reach: async (task) => {
    const found = await farSessionFolder(task.cwd, task.vendor, parseState(appState()), askedForRun(trusts))
    return 'error' in found ? { why: found.error.replace(WHY, ''), apart: found.why === 'apart' } : null
  },
  connected: (task) => {
    const machine = parsePlace(task.cwd)?.machine
    return !!machine && machineConnection(machine) !== null
  },
  untrusted: (task) => {
    const place = parsePlace(task.cwd)
    // As farSessionFolder says it.
    return trusts(task.cwd) ? null : `the folder is not trusted on ${place?.machine?.name}, so nothing was started: ${place?.path}`
  },
  replacedSeen: (task) => {
    const machine = parsePlace(task.cwd)?.machine
    return machine ? timesReplaced(machineName(machine)) : undefined
  },
  endLeft: async (task, sessionId) => {
    const left = leftAtWork(task, sessionId)
    if (left) await endLeft(left)
  },
  waits: notifyTaskApart,
  expired: notifyTaskExpired,
  stopped: notifyTaskUntrusted,
  giveNews: lookAtPullRequestsSoon,
}
