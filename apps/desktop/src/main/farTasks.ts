// What scheduled tasks in folders on other machines need of the app (see scheduledTasks.ts).

import { parsePlace, parseState } from '@oyakata/core'
import { appState } from './appState'
import { notifyTaskApart, notifyTaskExpired, notifyTaskUntrusted } from './attention'
import { farSessionFolder } from './farSessionFolder'
import { askedForRun } from './farSessionParts'
import { farTaskAsksAbout } from './folderTrust'
import { machineName } from './farConversations'
import { timesReplaced } from './machineIdentity'
import { lookAtPullRequestsSoon } from './pullRequestWatching'
import type { FarTaskParts } from './scheduledTasks'
import { machineConnection } from './sessionHost'

const WHY = /^oyakata: /
const trusts = (folder: string): boolean => farTaskAsksAbout({ cwd: folder }) === null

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
  waits: notifyTaskApart,
  expired: notifyTaskExpired,
  stopped: notifyTaskUntrusted,
  giveNews: lookAtPullRequestsSoon,
}
