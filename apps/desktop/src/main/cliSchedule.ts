// `oyakata schedule`, answered here: the tasks are the main process's (scheduledTasks.ts), so a task
// added by a command is the same as one saved on the page, and the page is told of it as of any other.

import {
  allowsSkippingPermissions,
  findScheduledTask,
  newId,
  newSessionDefaults,
  parseState,
  scheduleAddPermission,
  scheduleListText,
  scheduleStartRefusal,
  scheduleStopRefusal,
  sessionNewRefusal,
  type CliReply,
  type ScheduleAddRequest,
  type ScheduleCaller,
  type ScheduleRequest,
  type VendorId,
} from '@oyakata/core'
import { appState, sessionById } from './appState'
import { defaultPermission } from './agentCheck'
import { removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks } from './scheduledTasks'

/** Tasks added and run lately by commands: limited as sessions started are, so a loop cannot flood. */
let recent: { at: number; by: string }[] = []

/** Counts one now, or says why not. */
function counted(by: string): string | null {
  const at = Date.now()
  recent = recent.filter((r) => at - r.at < 60_000)
  const refusal = sessionNewRefusal(recent, by, at)
  if (refusal) return 'oyakata: too many tasks added or run in the last minute; try again shortly'
  recent.push({ at, by })
  return null
}

async function callerFor(sessionId: string, ended: boolean, vendor: VendorId, cwd: string): Promise<ScheduleCaller | null> {
  const asking = sessionById(sessionId)
  if (!asking) return null
  const [caller, started] = await Promise.all([defaultPermission(asking.vendor, asking.cwd, asking.account?.folder), defaultPermission(vendor, cwd)])
  // Taken after the wait, so a setting changed meanwhile counts.
  const state = parseState(appState())
  const session = state?.sessions.find((s) => s.id === sessionId)
  if (!state || !session) return null
  return { session, ended, defaults: newSessionDefaults(state.settings, vendor), agentDefaults: { caller, started }, allowSkipping: allowsSkippingPermissions(state.settings) }
}

const GONE: CliReply = { ok: false, message: 'oyakata: this session is no longer in the app' }

/** `folder`: the folder of a task being added (checked to be there); `prompt`: its prompt, read already. */
export async function scheduleCommand(sessionId: string, request: ScheduleRequest, ended: boolean, folder = '', prompt = ''): Promise<CliReply> {
  const { tasks, runs } = scheduledTasks()
  if (request.action === 'list') return { ok: true, message: scheduleListText(tasks, runs, Date.now(), request.json) }
  if (request.action === 'add') return add(sessionId, request, ended, folder, prompt)
  const found = findScheduledTask(tasks, request.task)
  if ('error' in found) return { ok: false, message: found.error }
  const caller = await callerFor(sessionId, ended, found.vendor, found.cwd)
  if (!caller) return GONE
  // As it is now: removed or changed while the settings were read.
  const task = scheduledTasks().tasks.find((t) => t.id === found.id)
  if (!task) return { ok: false, message: `oyakata: the scheduled task "${found.name}" has been removed` }
  const refusal = request.action === 'pause' || request.action === 'remove' ? scheduleStopRefusal(caller, task, request.action) : scheduleStartRefusal(caller, task, request.action === 'resume')
  if (refusal) return { ok: false, message: refusal }
  if (request.action === 'remove') {
    removeScheduledTask(task.id)
    return { ok: true, message: `Removed the scheduled task "${task.name}"` }
  }
  if (request.action === 'pause') {
    saveScheduledTask({ ...task, enabled: false })
    return { ok: true, message: `Paused "${task.name}"` }
  }
  if (request.action === 'resume') {
    saveScheduledTask({ ...task, enabled: true })
    return { ok: true, message: `Resumed "${task.name}"` }
  }
  const limit = counted(sessionId)
  if (limit) return { ok: false, message: limit }
  const run = await runScheduledTaskNow(task.id)
  if (run?.status === 'started') return { ok: true, message: run.sessionId ? `Started "${task.name}" (session ${run.sessionId})` : `Started "${task.name}" in the background` }
  if (run?.status === 'skipped-running') return { ok: false, message: `oyakata: not started: the previous run of "${task.name}" is still going` }
  return { ok: false, message: `oyakata: "${task.name}" could not be started${run?.detail ? `: ${run.detail}` : ''}` }
}

async function add(sessionId: string, request: ScheduleAddRequest, ended: boolean, folder: string, prompt: string): Promise<CliReply> {
  const caller = await callerFor(sessionId, ended, request.agent, folder)
  if (!caller) return GONE
  if (scheduledTasks().tasks.some((t) => t.name.toLowerCase() === request.name.toLowerCase())) {
    return { ok: false, message: `oyakata: a scheduled task is named "${request.name}" already; remove it first or pick another name` }
  }
  const permission = scheduleAddPermission(caller, { agent: request.agent, prompt, permission: request.permission, precheck: request.precheck })
  if ('error' in permission) return { ok: false, message: permission.error }
  const limit = counted(sessionId)
  if (limit) return { ok: false, message: limit }
  const task = saveScheduledTask({
    id: newId('t'),
    name: request.name,
    enabled: true,
    schedule: request.schedule,
    vendor: request.agent,
    cwd: folder,
    prompt,
    // The mode is always kept, so a later change of the app's default does not loosen the task.
    launch: { model: request.model, effort: request.effort, permission: permission.permission },
    precheck: request.precheck,
    createdAt: Date.now(),
  })
  if (!task) return { ok: false, message: 'oyakata: the task could not be saved' }
  return { ok: true, message: `Added the scheduled task "${task.name}" (${task.id})${permission.note ? `, ${permission.note}` : ''}` }
}
