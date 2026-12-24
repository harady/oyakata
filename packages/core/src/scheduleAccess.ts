// What a session may set to run with `oyakata schedule`. A task runs later with nobody asking, so a
// session may never use one to do more than it may now: the rules are those of `oyakata session new`
// (see sessionNewPermission), and a task's check, a shell command, counts as a shell's command does.

import { chatInput } from './chat.ts'
import { sessionNewPermission, sessionPermissionLevel, type DefaultPermission } from './cli.ts'
import type { Session, VendorId } from './index.ts'
import { PERMISSION_LEVELS, permissionChoices, VENDOR_DEFAULT_PERMISSION, type LaunchOptions } from './launch.ts'
import type { ScheduledTask } from './scheduled.ts'

/** What the session running a command may do, and where the task would run. */
export interface ScheduleCaller {
  session: Pick<Session, 'vendor' | 'launch' | 'chosenPermission'> & { id?: string }
  /** Its agent has ended, its shell left open. */
  ended: boolean
  /** The options the app starts the task's agent with. */
  defaults: LaunchOptions
  agentDefaults: { caller?: DefaultPermission; started?: DefaultPermission }
  allowSkipping: boolean
  /** For a task for a bot: why the session may not send to that bot, or null (see botSendPermission). */
  sendToBot?: string | null
}

const ended = (caller: ScheduleCaller) => (caller.ended ? { callerEnded: true as const } : {})

/** Whether the session may set something to run that asks nobody (a shell's command). */
function mayRunUnasked(caller: ScheduleCaller): boolean {
  return !('error' in sessionNewPermission(caller.session, { agent: 'shell', message: 'x', ...ended(caller) }, {}, caller.agentDefaults, caller.allowSkipping))
}

const UNASKED = 'runs without asking, so only a session that never asks can'

/** The permission mode a task being added keeps (none for a shell), or why it may not be added. */
export function scheduleAddPermission(
  caller: ScheduleCaller,
  task: { agent: VendorId; prompt: string; permission?: string; precheck?: string },
): { permission?: string; note?: string } | { error: string } {
  if (task.precheck && !mayRunUnasked(caller)) return { error: `oyakata: --precheck ${UNASKED} give one` }
  // A shell, or an agent whose modes the app does not know, takes the prompt unasked.
  if (!permissionChoices(task.agent).length && !task.permission && !mayRunUnasked(caller)) return { error: `oyakata: a task for ${task.agent} ${UNASKED} add one` }
  return sessionNewPermission(
    caller.session,
    { agent: task.agent, message: task.prompt, ...(task.permission ? { permission: task.permission } : {}), ...ended(caller) },
    caller.defaults,
    caller.agentDefaults,
    caller.allowSkipping,
  )
}

/**
 * Why a session may not start a task there already (`run`, or `resume` with its check too), or null.
 * Looked at as it would start: its own permission mode, else the app's, else the agent's. One for a
 * bot starts nothing: its prompt is given to the bot, as a message sent to it is, so the same holds.
 */
export function scheduleStartRefusal(caller: ScheduleCaller, task: KeptTask, withCheck: boolean): string | null {
  // What is said in a chat is the person's, or its own.
  if (task.chat) return withCheck || !ofOwnChat(caller, task) ? `oyakata: "${task.name}" goes on in a chat; the person can ${withCheck ? 'resume' : 'start'} it, on the Scheduled page` : null
  return mayDoAsMuch(caller, task, withCheck) ? null : `oyakata: "${task.name}" may do more than this session may, so it cannot start it`
}

/**
 * Why a session may not pause, remove or change a task, or null: it may where it could have added it
 * (its check too). The person can do any of these to any task, on the page.
 */
export function scheduleStopRefusal(caller: ScheduleCaller, task: KeptTask, doing: 'pause' | 'remove' | 'change'): string | null {
  if (task.chat) return ofOwnChat(caller, task) && doing !== 'change' ? null : `oyakata: "${task.name}" goes on in ${doing === 'change' ? 'a' : 'another'} chat; the person can ${doing} it, on the Scheduled page`
  return mayDoAsMuch(caller, task, true) ? null : `oyakata: "${task.name}" may do more than this session may, so it cannot ${doing} it; the person can, on the Scheduled page`
}

type KeptTask = Pick<ScheduledTask, 'name' | 'vendor' | 'launch' | 'prompt' | 'precheck' | 'botId' | 'chat'>

const ofOwnChat = (caller: ScheduleCaller, task: KeptTask): boolean => !!task.chat && task.chat.sessionId === caller.session.id

/** Whether the session may do all that a task may. */
function mayDoAsMuch(caller: ScheduleCaller, task: KeptTask, withCheck: boolean): boolean {
  if (withCheck && task.precheck && !mayRunUnasked(caller)) return false
  if (task.botId && caller.sendToBot !== undefined) return caller.sendToBot === null
  const mode = task.launch?.permission ?? caller.defaults.permission ?? caller.agentDefaults.started?.runs ?? VENDOR_DEFAULT_PERMISSION[task.vendor]
  const level = permissionChoices(task.vendor).length && mode !== undefined ? PERMISSION_LEVELS[mode] : undefined
  // A mode not known, or a prompt a chat would run as a shell command: as much as anything may do.
  if (level === undefined || chatInput(task.prompt)?.trimStart().startsWith('!')) return mayRunUnasked(caller)
  const own = sessionPermissionLevel(caller.session, caller.agentDefaults.caller)
  const limit = Math.min(caller.ended ? Math.min(own, 1) : own, caller.allowSkipping ? 4 : 3)
  return level <= limit
}
