// `oyakata schedule`, answered here: the tasks are the main process's (scheduledTasks.ts), so a task
// added by a command is the same as one saved on the page, and the page is told of it as of any other.

import {
  accountSaid,
  allowsSkippingPermissions,
  botSendPermission,
  editedTask,
  findScheduledTask,
  hasAccounts,
  isHere,
  newId,
  projectAccount,
  projectFolder,
  parseState,
  scheduleAddPermission,
  scheduleListText,
  scheduleStartRefusal,
  scheduleStopRefusal,
  sessionNewLaunch,
  vendorCommand,
  minuteRefusal, SESSION_NEW_LIMITS,
  unattendedDefaults,
  type CliReply,
  type PullRequestSnapshot,
  type ScheduledTask,
  type ScheduleAddRequest,
  type ScheduleCaller,
  type ScheduleEditRequest,
  type ScheduleRequest,
  type VendorAccount,
  type VendorId,
  WATCH_LONGEST_MS,
} from '@oyakata/core'
import { appState, savedSettings, sessionById } from './appState'
import { listBots } from './bots'
import { checkAgent, defaultPermission } from './agentCheck'
import { taskAsksAbout } from './folderTrust'
import { readWatchedPullRequests } from './pullRequests'
import { pullRequestWatches, pullRequestWatchesRemoved } from './pullRequestWatching'
import { taskWatcher } from './pullRequestWatches'
import { repositoryRoot, worktreeOf } from './worktrees'
import { askScheduleHere } from './scheduleHere'
import { removeScheduledTask, runScheduledTaskNow, saveScheduledTask, scheduledTasks } from './scheduledTasks'

/** Tasks added and run lately by commands: limited as sessions started are, so a loop cannot flood. */
let recent: { at: number; by: string }[] = []

/** Counts one now, or says why not. */
function counted(by: string): string | null {
  const at = Date.now()
  recent = recent.filter((r) => at - r.at < 60_000)
  const refusal = minuteRefusal(recent, by, at, SESSION_NEW_LIMITS, { own: `this session has added or run ${SESSION_NEW_LIMITS.perSession} tasks`, all: `${SESSION_NEW_LIMITS.overall} tasks were added or run` })
  if (refusal) return refusal
  recent.push({ at, by })
  return null
}

async function callerFor(sessionId: string, ended: boolean, vendor: VendorId, cwd: string, botId?: string, account?: string): Promise<ScheduleCaller | null> {
  const asking = sessionById(sessionId)
  if (!asking) return null
  const givenTo = botId ? listBots().find((b) => b.id === botId) : undefined
  const its = givenTo?.homeSessionId ? sessionById(givenTo.homeSessionId) : undefined
  const botDefault = givenTo ? await defaultPermission(givenTo.vendor, givenTo.folder, its?.account?.folder) : undefined
  const [caller, started, tree] = await Promise.all([defaultPermission(asking.vendor, asking.cwd, asking.account?.folder), defaultPermission(vendor, cwd, account), worktreeOf(cwd)])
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

/** The account of a task a session makes: as of a session it starts, its own for the same agent, else the one last chosen in the project. */
function accountFor(sessionId: string, vendor: VendorId, folder: string): VendorAccount | undefined {
  const state = parseState(appState())
  const by = state?.sessions.find((s) => s.id === sessionId)
  if (!state || !by || !isHere(folder) || !hasAccounts(vendor)) return undefined
  return by.vendor === vendor ? by.account : (projectAccount(state, vendor, folder) ?? undefined)
}

/** Tasks that wait for a pull request at one time: each is read every couple of minutes while it waits. */
export const PULL_REQUEST_TASKS_MAX = 10

const GONE: CliReply = { ok: false, message: 'oyakata: this session is no longer in the app' }

/** `folder`: the folder given for a task being added or changed (checked to be there); `prompt`: its prompt, read already. */
export async function scheduleCommand(sessionId: string, request: ScheduleRequest, ended: boolean, folder?: string, prompt?: string): Promise<CliReply> {
  const { tasks, runs } = scheduledTasks()
  if (request.action === 'list') return { ok: true, message: scheduleListText(tasks, runs, Date.now(), request.json) }
  if (request.action === 'add-here') return askScheduleHere(sessionId, request, prompt ?? '')
  if (request.action === 'add') return add(sessionId, request, ended, folder ?? '', prompt ?? '')
  const found = findScheduledTask(tasks, request.task)
  if ('error' in found) return { ok: false, message: found.error }
  if (request.action === 'edit') return change(sessionId, found, request, ended, folder, prompt)
  const caller = await callerFor(sessionId, ended, found.vendor, found.cwd, found.botId, found.account?.folder)
  if (!caller) return GONE
  // As it is now: removed or changed while the settings were read.
  const task = scheduledTasks().tasks.find((t) => t.id === found.id)
  if (!task) return { ok: false, message: `oyakata: the scheduled task "${found.name}" has been removed` }
  const refusal = request.action === 'pause' || request.action === 'remove' ? scheduleStopRefusal(caller, task, request.action) : scheduleStartRefusal(caller, task, request.action === 'resume')
  if (refusal) return { ok: false, message: refusal }
  if (request.action === 'remove') {
    if (!removeScheduledTask(task.id)) return { ok: false, message: 'oyakata: the task could not be removed' }
    return { ok: true, message: `Removed the scheduled task "${task.name}"` }
  }
  if (request.action === 'pause') {
    if (!saveScheduledTask({ ...task, enabled: false })) return { ok: false, message: 'oyakata: the task could not be paused' }
    return { ok: true, message: `Paused "${task.name}"` }
  }
  if (request.action === 'resume') {
    if (!saveScheduledTask({ ...task, enabled: true })) return { ok: false, message: 'oyakata: the task could not be resumed' }
    return { ok: true, message: `Resumed "${task.name}"` }
  }
  const limit = counted(sessionId)
  if (limit) return { ok: false, message: limit }
  const run = await runScheduledTaskNow(task.id)
  if (run?.status === 'started') return { ok: true, message: run.sessionId ? `Started "${task.name}" (session ${run.sessionId})` : `Started "${task.name}" in the background` }
  // A task for a bot starts nothing: the bot has its prompt now.
  if (run?.status === 'completed' && task.botId) return { ok: true, message: `Gave the prompt of "${task.name}" to its bot` }
  if (task.chat && !run) return scheduledTasks().tasks.some((t) => t.id === task.id && t.enabled) ? { ok: true, message: `"${task.name}" is sent in this chat once it is free` } : { ok: false, message: `oyakata: "${task.name}" is paused` }
  if (run?.status === 'skipped-running') return { ok: false, message: `oyakata: not started: the previous run of "${task.name}" is still going` }
  return { ok: false, message: `oyakata: "${task.name}" could not be started${run?.detail ? `: ${run.detail}` : ''}` }
}

/**
 * Why a task may not have the model or effort asked for, or null: they are those `session new` takes.
 * A task runs later with nobody there, so a wrong name is said now. While the CLI's own list is still
 * being read, a model only it knows would be refused, so it is asked again, a few times.
 */
async function launchRefusal(request: { agent: VendorId; model?: string; effort?: string }, folder: string, defaults: ScheduleCaller['defaults'], account?: string): Promise<string | null> {
  if (request.model === undefined && request.effort === undefined) return null
  const command = vendorCommand(savedSettings(), request.agent)
  let list = await checkAgent(request.agent, command, false, folder, false, account)
  for (let round = 0; list.renewing && round < 5; round++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    list = await checkAgent(request.agent, command, false, folder, false, account)
  }
  const options = sessionNewLaunch({ agent: request.agent, model: request.model, effort: request.effort }, defaults, list)
  return 'error' in options ? options.error : null
}

async function add(sessionId: string, request: ScheduleAddRequest, ended: boolean, folder: string, prompt: string): Promise<CliReply> {
  const account = accountFor(sessionId, request.agent, folder)
  const caller = await callerFor(sessionId, ended, request.agent, folder, undefined, account?.folder)
  if (!caller) return GONE
  if (scheduledTasks().tasks.some((t) => t.name.toLowerCase() === request.name.toLowerCase())) {
    return { ok: false, message: `oyakata: a scheduled task is named "${request.name}" already; remove it first or pick another name` }
  }
  const permission = scheduleAddPermission(caller, { agent: request.agent, prompt, permission: request.permission, precheck: request.precheck })
  if ('error' in permission) return { ok: false, message: permission.error }
  // Nobody is asked here: the person trusts the folder first.
  const asks = await taskAsksAbout({ vendor: request.agent, precheck: request.precheck, schedule: request.schedule, pullRequest: request.pullRequest, cwd: folder })
  if (asks) return { ok: false, message: `oyakata: ${asks} is not trusted yet, so a task with a check is not added there. Ask the person to start a chat in it and trust it first.` }
  const wrong = await launchRefusal(request, folder, caller.defaults, account?.folder)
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
    account,
    precheck: request.precheck,
    pullRequest: request.pullRequest,
    createdAt: Date.now(),
  })
  if (!task) return { ok: false, message: 'oyakata: the task could not be saved' }
  if (request.pullRequest && waitsFor) {
    const added = pullRequestWatches()?.add({ root: waitsFor.root, number: request.pullRequest.number, by: taskWatcher(task.id), signals: request.pullRequest.signals, forMs: WATCH_LONGEST_MS, baseline: waitsFor.baseline })
    if (!added?.ok) {
      if (!removeScheduledTask(task.id)) return { ok: false, message: `oyakata: the watch failed and the task "${task.name}" (${task.id}) could not be removed` }
      return { ok: false, message: `oyakata: ${added ? added.error : 'the app is still loading'}` }
    }
  }
  const said = accountSaid(savedSettings(), request.agent, account, folder)
  return { ok: true, message: `Added the scheduled task "${task.name}" (${task.id})${said ? `, ${said}` : ''}${permission.note ? `, ${permission.note}` : ''}` }
}

/**
 * Changes a task there, keeping its ID and so its history. The session must be one that could have
 * added it as it is and as it becomes; nothing is saved when it was changed or removed meanwhile.
 */
async function change(sessionId: string, task: ScheduledTask, request: ScheduleEditRequest, ended: boolean, folder?: string, prompt?: string): Promise<CliReply> {
  const as = JSON.stringify(task)
  const next = editedTask(task, request, folder, prompt)
  if ('error' in next) return { ok: false, message: next.error }
  if (next.vendor !== task.vendor) next.account = accountFor(sessionId, next.vendor, next.cwd)
  const [before, caller] = await Promise.all([callerFor(sessionId, ended, task.vendor, task.cwd, task.botId, task.account?.folder), callerFor(sessionId, ended, next.vendor, next.cwd, next.botId, next.account?.folder)])
  if (!before || !caller) return GONE
  const refusal = scheduleStopRefusal(before, task, 'change')
  if (refusal) return { ok: false, message: refusal }
  let note: string | undefined
  // Another time or name alone leaves what it runs as it is, its mode too.
  const { kind: _kind, action: _action, task: _task, name: _name, schedule: _schedule, clear, ...what } = request
  if (!next.botId && (clear.length || Object.keys(what).length)) {
    const permission = scheduleAddPermission(caller, { agent: next.vendor, prompt: next.prompt, permission: next.launch?.permission, precheck: next.precheck })
    if ('error' in permission) return { ok: false, message: permission.error }
    next.launch = { ...next.launch, permission: permission.permission }
    note = permission.note
  }
  const looser = scheduleStopRefusal(caller, next, 'change')
  if (looser) return { ok: false, message: looser }
  const asks = await taskAsksAbout(next)
  if (asks) return { ok: false, message: `oyakata: ${asks} is not trusted yet, so a task with a check is not set to run there. Ask the person to start a chat in it and trust it first.` }
  if (request.model !== undefined || request.effort !== undefined) {
    const wrong = await launchRefusal({ agent: next.vendor, model: next.launch?.model, effort: next.launch?.effort }, next.cwd, caller.defaults, next.account?.folder)
    if (wrong) return { ok: false, message: wrong }
  }
  let waitsFor: { root: string; baseline: PullRequestSnapshot } | undefined
  if (request.pullRequest) {
    const wait = await pullRequestToWaitFor(next.cwd, request.pullRequest.number, task.id)
    if ('error' in wait) return { ok: false, message: `oyakata: ${wait.error}` }
    waitsFor = wait
  }
  const now = scheduledTasks().tasks
  const current = now.find((t) => t.id === task.id)
  if (!current) return { ok: false, message: `oyakata: the scheduled task "${task.name}" has been removed` }
  if (JSON.stringify(current) !== as) return { ok: false, message: `oyakata: "${task.name}" was changed meanwhile, so nothing was changed; look at it again (oyakata schedule list)` }
  if (now.some((t) => t.id !== task.id && t.name.toLowerCase() === next.name.toLowerCase() && request.name !== undefined)) {
    return { ok: false, message: `oyakata: a scheduled task is named "${next.name}" already; pick another name` }
  }
  const saved = saveScheduledTask(next, true)
  if (!saved) return { ok: false, message: 'oyakata: the task could not be saved' }
  if (request.pullRequest && waitsFor) {
    // One watch a task: the one it had may be of another repository.
    pullRequestWatchesRemoved(taskWatcher(task.id))
    const added = pullRequestWatches()?.add({ root: waitsFor.root, number: request.pullRequest.number, by: taskWatcher(task.id), signals: request.pullRequest.signals, forMs: WATCH_LONGEST_MS, baseline: waitsFor.baseline })
    if (!added?.ok) {
      const { pullRequest: _none, ...without } = saved
      if (!saveScheduledTask(without, true)) return { ok: false, message: `oyakata: the watch failed and the pull request setting could not be cleared from "${saved.name}"` }
      return { ok: false, message: `oyakata: "${saved.name}" was changed, but does not wait for the pull request: ${added ? added.error : 'the app is still loading'}` }
    }
  }
  return { ok: true, message: `Changed the scheduled task${note ? `, ${note}` : ''}:\n${scheduleListText([saved], scheduledTasks().runs, Date.now(), false)}` }
}

/** The repository and the state of a pull request a task is to wait for, or why it cannot (`own`: the task, when it is there already). */
async function pullRequestToWaitFor(folder: string, number: number, own?: string): Promise<{ root: string; baseline: PullRequestSnapshot } | { error: string }> {
  if (!pullRequestWatches()) return { error: 'the app is still loading' }
  if (scheduledTasks().tasks.filter((t) => t.pullRequest && t.id !== own).length >= PULL_REQUEST_TASKS_MAX) return { error: `${PULL_REQUEST_TASKS_MAX} tasks wait for a pull request already; remove one first` }
  const root = await repositoryRoot(folder)
  if (!root) return { error: 'the folder is not in a git repository, so --on-pr has no pull request to look at' }
  const read = (await readWatchedPullRequests(root, [number])).get(number)
  if (!read) return { error: `#${number} was not found in this repository (is gh installed and signed in?)` }
  if (read.snapshot.state === 'merged' || read.snapshot.state === 'closed') return { error: `#${number} is ${read.snapshot.state} already` }
  return { root, baseline: read.snapshot }
}
