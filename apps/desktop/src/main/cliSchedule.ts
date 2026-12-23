// `oyakata schedule`, answered here: the tasks are the main process's (scheduledTasks.ts), so a task
// added by a command is the same as one saved on the page, and the page is told of it as of any other.

import {
  allowsSkippingPermissions,
  botSendPermission,
  findScheduledTask,
  newId,
  projectFolder,
  parseState,
  scheduleAddPermission,
  scheduleListText,
  scheduleStartRefusal,
  scheduleStopRefusal,
  sessionNewLaunch,
  vendorCommand,
  sessionNewRefusal,
  unattendedDefaults,
  type CliReply,
  type PullRequestSnapshot,
  type ScheduleAddRequest,
  type ScheduleCaller,
  type ScheduleRequest,
  type VendorId,
  WATCH_LONGEST_MS,
} from '@oyakata/core'
import { appState, savedSettings, sessionById } from './appState'
import { listBots } from './bots'
import { checkAgent, defaultPermission } from './agentCheck'
import { taskAsksAbout } from './folderTrust'
import { readWatchedPullRequests } from './pullRequests'
import { pullRequestWatches } from './pullRequestWatching'
import { taskWatcher } from './pullRequestWatches'
import { repositoryRoot, worktreeOf } from './worktrees'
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

async function callerFor(sessionId: string, ended: boolean, vendor: VendorId, cwd: string, botId?: string): Promise<ScheduleCaller | null> {
  const asking = sessionById(sessionId)
  if (!asking) return null
  const givenTo = botId ? listBots().find((b) => b.id === botId) : undefined
  const its = givenTo?.homeSessionId ? sessionById(givenTo.homeSessionId) : undefined
  const botDefault = givenTo ? await defaultPermission(givenTo.vendor, givenTo.folder, its?.account?.folder) : undefined
  const [caller, started, tree] = await Promise.all([defaultPermission(asking.vendor, asking.cwd, asking.account?.folder), defaultPermission(vendor, cwd), worktreeOf(cwd)])
  const project = projectFolder({ cwd, worktree: tree ?? undefined })
  // Taken after the wait, so a setting changed meanwhile counts.
  const state = parseState(appState())
  const session = state?.sessions.find((s) => s.id === sessionId)
  if (!state || !session) return null
  const bot = givenTo && listBots().find((b) => b.id === givenTo.id)
  const conversation = bot && state.sessions.find((s) => s.id === bot.homeSessionId)
  const sendToBot = bot ? botSendPermission(state, session, conversation ?? { vendor: bot.vendor, launch: bot.launch, title: bot.name }, bot, ended, { caller, bot: botDefault }) : undefined
  return { session, ended, sendToBot, defaults: unattendedDefaults(state.settings, vendor, project), agentDefaults: { caller, started }, allowSkipping: allowsSkippingPermissions(state.settings) }
}

/** Tasks that wait for a pull request at one time: each is read every couple of minutes while it waits. */
export const PULL_REQUEST_TASKS_MAX = 10

const GONE: CliReply = { ok: false, message: 'oyakata: this session is no longer in the app' }

/** `folder`: the folder of a task being added (checked to be there); `prompt`: its prompt, read already. */
export async function scheduleCommand(sessionId: string, request: ScheduleRequest, ended: boolean, folder = '', prompt = ''): Promise<CliReply> {
  const { tasks, runs } = scheduledTasks()
  if (request.action === 'list') return { ok: true, message: scheduleListText(tasks, runs, Date.now(), request.json) }
  if (request.action === 'add') return add(sessionId, request, ended, folder, prompt)
  const found = findScheduledTask(tasks, request.task)
  if ('error' in found) return { ok: false, message: found.error }
  const caller = await callerFor(sessionId, ended, found.vendor, found.cwd, found.botId)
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
  // A task for a bot starts nothing: the bot has its prompt now.
  if (run?.status === 'completed' && task.botId) return { ok: true, message: `Gave the prompt of "${task.name}" to its bot` }
  if (run?.status === 'skipped-running') return { ok: false, message: `oyakata: not started: the previous run of "${task.name}" is still going` }
  return { ok: false, message: `oyakata: "${task.name}" could not be started${run?.detail ? `: ${run.detail}` : ''}` }
}

/**
 * Why a task may not have the model or effort asked for, or null: they are those `session new` takes.
 * A task runs later with nobody there, so a wrong name is said now. While the CLI's own list is still
 * being read, a model only it knows would be refused, so it is asked again, a few times.
 */
async function launchRefusal(request: ScheduleAddRequest, folder: string, defaults: ScheduleCaller['defaults']): Promise<string | null> {
  if (request.model === undefined && request.effort === undefined) return null
  const command = vendorCommand(savedSettings(), request.agent)
  let list = await checkAgent(request.agent, command, false, folder)
  for (let round = 0; list.renewing && round < 5; round++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    list = await checkAgent(request.agent, command, false, folder)
  }
  const options = sessionNewLaunch({ agent: request.agent, model: request.model, effort: request.effort }, defaults, list)
  return 'error' in options ? options.error : null
}

async function add(sessionId: string, request: ScheduleAddRequest, ended: boolean, folder: string, prompt: string): Promise<CliReply> {
  const caller = await callerFor(sessionId, ended, request.agent, folder)
  if (!caller) return GONE
  if (scheduledTasks().tasks.some((t) => t.name.toLowerCase() === request.name.toLowerCase())) {
    return { ok: false, message: `oyakata: a scheduled task is named "${request.name}" already; remove it first or pick another name` }
  }
  const permission = scheduleAddPermission(caller, { agent: request.agent, prompt, permission: request.permission, precheck: request.precheck })
  if ('error' in permission) return { ok: false, message: permission.error }
  // Nobody is asked here: the person trusts the folder first.
  const asks = await taskAsksAbout({ vendor: request.agent, precheck: request.precheck, schedule: request.schedule, pullRequest: request.pullRequest, cwd: folder })
  if (asks) return { ok: false, message: `oyakata: ${asks} is not trusted yet, so a task with a check is not added there. Ask the person to start a chat in it and trust it first.` }
  const wrong = await launchRefusal(request, folder, caller.defaults)
  if (wrong) return { ok: false, message: wrong }
  const limit = counted(sessionId)
  if (limit) return { ok: false, message: limit }
  // The pull request is looked at once now: it must be there (in the task's repository), and not over.
  let waitsFor: { root: string; baseline: PullRequestSnapshot } | undefined
  if (request.pullRequest) {
    const wait = await pullRequestToWaitFor(folder, request.pullRequest.number)
    if ('error' in wait) return { ok: false, message: `oyakata: ${wait.error}` }
    waitsFor = wait
  }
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
    pullRequest: request.pullRequest,
    createdAt: Date.now(),
  })
  if (!task) return { ok: false, message: 'oyakata: the task could not be saved' }
  if (request.pullRequest && waitsFor) {
    const added = pullRequestWatches()?.add({ root: waitsFor.root, number: request.pullRequest.number, by: taskWatcher(task.id), signals: request.pullRequest.signals, forMs: WATCH_LONGEST_MS, baseline: waitsFor.baseline })
    if (!added?.ok) {
      removeScheduledTask(task.id)
      return { ok: false, message: `oyakata: ${added ? added.error : 'the app is still loading'}` }
    }
  }
  return { ok: true, message: `Added the scheduled task "${task.name}" (${task.id})${permission.note ? `, ${permission.note}` : ''}` }
}

/** The repository and the state of a pull request a task is to wait for, or why it cannot. */
async function pullRequestToWaitFor(folder: string, number: number): Promise<{ root: string; baseline: PullRequestSnapshot } | { error: string }> {
  if (!pullRequestWatches()) return { error: 'the app is still loading' }
  if (scheduledTasks().tasks.filter((t) => t.pullRequest).length >= PULL_REQUEST_TASKS_MAX) return { error: `${PULL_REQUEST_TASKS_MAX} tasks wait for a pull request already; remove one first` }
  const root = await repositoryRoot(folder)
  if (!root) return { error: 'the folder is not in a git repository, so --on-pr has no pull request to look at' }
  const read = (await readWatchedPullRequests(root, [number])).get(number)
  if (!read) return { error: `#${number} was not found in this repository (is gh installed and signed in?)` }
  if (read.snapshot.state === 'merged' || read.snapshot.state === 'closed') return { error: `#${number} is ${read.snapshot.state} already` }
  return { root, baseline: read.snapshot }
}
