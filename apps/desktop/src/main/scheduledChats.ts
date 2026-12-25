// The chats scheduled tasks go on in, as the app has them now (see start in scheduledTasks.ts).

import { isHere, launchToStart, projectFolder, sameAccountFolder, sessionPermissionLevel, toldPermission, unattendedDefaults, type ScheduledChat, type ScheduledTask } from '@oyakata/core'
import { defaultPermission } from './agentCheck'
import { savedSettings, sessionById } from './appState'
import type { ChatNow } from './scheduledTasks'
import { limitHolds, limitSeen } from './sessionLimits'

/**
 * Whether the session a task goes on in (reuseSession) may do more now than a session the task starts
 * itself (its options as useScheduledStarts.ts makes them): the person changed its mode since. One
 * gone, or of another account than the task's, is not: the task starts a new one. The settings of an agent on another machine are not read.
 */
export async function reusedLooser(sessionId: string, task: Pick<ScheduledTask, 'vendor' | 'launch' | 'account'>): Promise<boolean> {
  const before = sessionById(sessionId)
  if (!before || before.archived || before.vendor !== task.vendor || !sameAccountFolder(before.account?.folder, task.account?.folder)) return false
  const here = isHere(before.cwd)
  const defaults = here ? await defaultPermission(before.vendor, before.cwd, before.account?.folder) : undefined
  const session = sessionById(sessionId)
  if (!session || session.archived) return false
  const settings = savedSettings()
  const asked = launchToStart(settings, task.vendor, { ...unattendedDefaults(settings, task.vendor, projectFolder(session)), ...task.launch }, defaults)
  const launch = here ? asked : toldPermission(task.vendor, asked)
  const own = sessionPermissionLevel({ vendor: task.vendor, launch, ...(launch?.permission ? { chosenPermission: launch.permission } : {}) }, defaults)
  return sessionPermissionLevel(session, defaults) > own
}

export async function chatNow({ sessionId, level }: ScheduledChat): Promise<ChatNow> {
  const before = sessionById(sessionId)
  const defaults = before && !before.archived && isHere(before.cwd) ? await defaultPermission(before.vendor, before.cwd, before.account?.folder) : undefined
  // Taken after the wait, as it is now.
  const session = sessionById(sessionId)
  if (!session || session.archived) return 'gone'
  if (!isHere(session.cwd)) return 'elsewhere'
  if (level !== undefined && sessionPermissionLevel(session, defaults) > level) return 'looser'
  return limitHolds(limitSeen(sessionId) ?? session.limitWait, Date.now()) ? 'limit' : 'free'
}
