// What scheduled tasks in folders on other machines need of the app (see scheduledTasks.ts).

import { parsePlace, parseState } from '@oyakata/core'
import { appState } from './appState'
import { notifyTaskApart, notifyTaskUntrusted } from './attention'
import { farSessionFolder } from './farSessionFolder'
import { askedForRun } from './farSessionParts'
import { farTaskAsksAbout } from './folderTrust'
import { lookAtPullRequestsSoon } from './pullRequestWatching'
import type { FarTaskParts } from './scheduledTasks'

const WHY = /^oyakata: /
const trusts = (folder: string): boolean => farTaskAsksAbout({ cwd: folder }) === null

export const farTaskParts: FarTaskParts = {
  reach: async (task) => {
    const found = await farSessionFolder(task.cwd, task.vendor, parseState(appState()), askedForRun(trusts))
    return 'error' in found ? { why: found.error.replace(WHY, ''), apart: found.why === 'apart' } : null
  },
  untrusted: (task) => {
    const place = parsePlace(task.cwd)
    // As farSessionFolder says it.
    return trusts(task.cwd) ? null : `the folder is not trusted on ${place?.machine?.name}, so nothing was started: ${place?.path}`
  },
  waits: notifyTaskApart,
  stopped: notifyTaskUntrusted,
  giveNews: lookAtPullRequestsSoon,
}
