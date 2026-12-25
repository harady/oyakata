// `oyakata schedule`: the scheduled tasks from a session's command, the same tasks the app's page
// lists and saves. Here the words are read, a task is found by name and listed in words; what a
// session may set to run is scheduleAccess.ts, and keeping and running the tasks is the app's.

import { chatInput } from './chat.ts'
import type { CliReply } from './cli.ts'
import type { VendorId } from './index.ts'
import { cleanLaunchOptions } from './launch.ts'
import { cleanName } from './names.ts'
import { PULL_REQUEST_SIGNALS, type PullRequestSignal } from './pullRequestWatch.ts'
import { cleanPrecheck, nextDue, parseSchedule, SCHEDULED_CHAT_DAYS, SCHEDULED_PRECHECK_MAX, type ChatPause, type Schedule, type ScheduledRun, type ScheduledTask } from './scheduled.ts'
import { VENDORS } from './vendors.ts'

/** The agents a task can run: those the app's page offers. */
export const SCHEDULE_AGENTS: readonly VendorId[] = VENDORS.filter((v) => !v.extra).map((v) => v.id)
/** The longest a task's prompt is kept. */
export const SCHEDULE_PROMPT_MAX = 20_000

/** What the options say of a task: of a new one, or what changes of one there. */
export interface ScheduleOptions {
  name?: string
  agent?: VendorId
  schedule?: Schedule
  /** Its folder (made absolute, and found to be there, by the app); unset is the caller's, or the one it has. */
  cwd?: string
  /** One of the two at most. */
  prompt?: string
  file?: string
  model?: string
  effort?: string
  permission?: string
  precheck?: string
  /** A pull request of the folder's repository that also starts a run when it changes. */
  pullRequest?: { number: number; signals?: PullRequestSignal[] }
}

/** What `schedule edit --clear` takes away from a task. */
export const SCHEDULE_CLEARS = ['precheck', 'on-pr', 'model', 'effort'] as const
export type ScheduleClear = (typeof SCHEDULE_CLEARS)[number]

export type ScheduleAddRequest = ScheduleOptions & { kind: 'schedule'; action: 'add'; name: string; agent: VendorId; schedule: Schedule }
/** One that goes on in the chat asking (`--here`): the person is asked with a card first. */
export type ScheduleHereRequest = ScheduleOptions & { kind: 'schedule'; action: 'add-here'; name: string; schedule: Schedule }
export type ScheduleEditRequest = ScheduleOptions & { kind: 'schedule'; action: 'edit'; task: string; clear: ScheduleClear[] }

export type ScheduleRequest =
  | ScheduleAddRequest
  | ScheduleHereRequest
  | ScheduleEditRequest
  | { kind: 'schedule'; action: 'list'; json: boolean }
  /** `task`: its name or ID. */
  | { kind: 'schedule'; action: 'pause' | 'resume' | 'remove' | 'run'; task: string }

export const SCHEDULE_HELP = [
  '  schedule list [--json]    List the scheduled tasks, with when each runs next',
  `  schedule add --name <name> --agent <${SCHEDULE_AGENTS.join('|')}> <when> --prompt <text> [options]`,
  '                            Add a task: an agent started at set times with a prompt',
  '      <when>                One of --hourly <minute>, --daily <HH:MM>, --weekdays <HH:MM>,',
  '                            --weekly "<mon,thu> <HH:MM>", --cron "<five fields>", --manual',
  '      --file <path>         Read the prompt from a file (UTF-8), instead of --prompt',
  '      --cwd <folder>        Its folder (default: this session\'s)',
  '      --model <model>       --effort <level>   --permission <mode> (never looser than yours)',
  '      --precheck <command>  Run before each scheduled run; an error skips that run (only from',
  '                            a session that never asks)',
  '      --on-pr <number>      Also run when that pull request changes (a check fails, a review comes,',
  '                            it is merged or closed); with --manual, only then. What came is added',
  '                            to the prompt as written by others',
  '      --on <list>           With --on-pr: which changes, from checks,review,merged (default all)',
  '  schedule add --here --name <name> <when> --prompt <text>',
  '                            Have this chat go on at set times: each time the prompt is sent here.',
  `                            The person confirms it on a card first; it stops after ${SCHEDULED_CHAT_DAYS} days and asks`,
  '  schedule edit <name or ID> [options]',
  '                            Change a task that is there: only what is given, with the options of',
  '                            schedule add; its history stays, and a run going on is left as it is',
  `      --clear <list>        Take these away: ${SCHEDULE_CLEARS.join(',')}`,
  '  schedule pause|resume|remove|run <name or ID>',
  '                            Pause, resume or remove a task, or run it now',
]

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const WHEN_FLAGS = ['hourly', 'daily', 'weekdays', 'weekly', 'cron'] as const
const VALUE_FLAGS = ['name', 'agent', 'prompt', 'file', 'cwd', 'model', 'effort', 'permission', 'precheck', 'on-pr', 'on', ...WHEN_FLAGS] as const
type ValueFlag = (typeof VALUE_FLAGS)[number]

const refuse = (message: string): CliReply => ({ ok: false, message: `oyakata: ${message}` })

function timeOfDay(text: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null
}

/** A `<when>` option's value as a schedule, or null when it is not one. */
function scheduleFrom(flag: (typeof WHEN_FLAGS)[number], value: string): Schedule | null {
  if (flag === 'hourly') return /^\d{1,2}$/.test(value) ? parseSchedule({ kind: flag, minute: Number(value) }) : null
  if (flag === 'cron') return parseSchedule({ kind: flag, expression: value })
  if (flag === 'daily' || flag === 'weekdays') {
    const at = timeOfDay(value)
    return at ? parseSchedule({ kind: flag, ...at }) : null
  }
  const [list, time, ...more] = value.trim().split(/\s+/)
  const at = time && !more.length ? timeOfDay(time) : null
  const days = (list ?? '').toLowerCase().split(',').map((d) => DAYS.indexOf(d))
  return at && days.every((d) => d >= 0) ? parseSchedule({ kind: flag, days, ...at }) : null
}

/** Reads `oyakata schedule <args>`. */
export function parseScheduleCommand(action: string | undefined, rest: readonly string[]): ScheduleRequest | CliReply {
  if (action === 'list') {
    if (rest.some((w) => w !== '--json') || rest.length > 1) return refuse('schedule list takes only --json')
    return { kind: 'schedule', action, json: rest.length === 1 }
  }
  if (action === 'pause' || action === 'resume' || action === 'remove' || action === 'run') {
    const task = rest.length === 1 ? rest[0]!.trim() : ''
    if (!task || task.startsWith('--')) return refuse(`give one task by its name or ID, as in: oyakata schedule ${action} "Morning check"`)
    return { kind: 'schedule', action, task }
  }
  if (action === 'edit') return parseEdit(rest)
  if (action !== 'add') return refuse('use schedule list, add, edit, pause, resume, remove or run')
  return parseAdd(rest)
}

/** Why a chat may not be sent this at set times, or null: a prompt a chat runs as a command of the shell asks nobody. */
export function chatPromptRefusal(prompt: string): string | null {
  return chatInput(prompt)?.trimStart().startsWith('!') ? 'oyakata: a chat is not sent a shell command at set times; say in words what to do' : null
}

function parseHere(rest: readonly string[]): ScheduleHereRequest | CliReply {
  const usage = 'as in: oyakata schedule add --here --name "Morning review" --daily 09:00 --prompt "Look at the reviews that came overnight"'
  const read = parseOptions('add', rest, usage)
  if ('ok' in read) return read
  const { name, schedule, prompt, file, ...others } = read
  const other = Object.keys(others)[0]
  if (other) return refuse(`--here goes on in this chat, with its own agent, folder and options: it does not take --${other === 'pullRequest' ? 'on-pr' : other}`)
  if (!name) return refuse(`give the task a name with --name, ${usage}`)
  if (!schedule || schedule.kind === 'manual') return refuse(`say when it runs with one of --hourly, --daily, --weekdays, --weekly or --cron, ${usage}`)
  if (prompt === undefined && file === undefined) return refuse(`give the prompt with --prompt or --file, ${usage}`)
  return { kind: 'schedule', action: 'add-here', name, schedule, ...(prompt !== undefined ? { prompt } : {}), ...(file !== undefined ? { file } : {}) }
}

function parseAdd(rest: readonly string[]): ScheduleAddRequest | ScheduleHereRequest | CliReply {
  // First, or after an option with its value: "--prompt --here" is a prompt.
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--here') return parseHere([...rest.slice(0, i), ...rest.slice(i + 1)])
    if (rest[i]!.startsWith('--') && !rest[i]!.includes('=') && rest[i] !== '--manual') i++
  }
  const usage = 'as in: oyakata schedule add --name "Morning check" --agent claude --weekdays 09:00 --prompt "Check the open issues"'
  const read = parseOptions('add', rest, usage)
  if ('ok' in read) return read
  const { name, agent, schedule, ...more } = read
  if (!name) return refuse(`give the task a name with --name, ${usage}`)
  if (!agent) return refuse(`give the agent with --agent (${SCHEDULE_AGENTS.join(', ')}), ${usage}`)
  if (!schedule) return refuse(`say when it runs with one of --hourly, --daily, --weekdays, --weekly, --cron or --manual, ${usage}`)
  if (more.prompt === undefined && more.file === undefined) return refuse(`give the prompt with --prompt or --file, ${usage}`)
  const forShell = agent === 'shell' ? shellRefusal(more) : null
  return forShell ? refuse(forShell) : { kind: 'schedule', action: 'add', name, agent, schedule, ...more }
}

function parseEdit(rest: readonly string[]): ScheduleEditRequest | CliReply {
  const usage = 'as in: oyakata schedule edit "Morning check" --weekdays 10:00'
  const task = rest[0]?.trim() ?? ''
  if (!task || task.startsWith('--')) return refuse(`give one task by its name or ID first, ${usage}`)
  const clear = new Set<ScheduleClear>()
  const others: string[] = []
  for (let i = 1; i < rest.length; i++) {
    const word = rest[i]!
    if (word !== '--clear' && !word.startsWith('--clear=')) {
      others.push(word)
      // Its value goes with it: "--prompt --clear" is a prompt.
      if (word.startsWith('--') && !word.includes('=') && word !== '--manual' && i + 1 < rest.length) others.push(rest[++i]!)
      continue
    }
    const words = (word === '--clear' ? rest[++i] ?? '' : word.slice('--clear='.length)).split(',').map((w) => w.trim())
    const bad = words.find((w) => !(SCHEDULE_CLEARS as readonly string[]).includes(w))
    if (bad !== undefined) return refuse(`--clear takes ${SCHEDULE_CLEARS.join(', ')}${bad ? `, not "${bad}"` : ''}`)
    for (const w of words) clear.add(w as ScheduleClear)
  }
  const options = parseOptions('edit', others, usage)
  if ('ok' in options) return options
  if (!clear.size && !Object.keys(options).length) return refuse(`say what to change, ${usage}`)
  const both = [...clear].find((w) => options[w === 'on-pr' ? 'pullRequest' : w] !== undefined)
  if (both) return refuse(`--${both} is given and cleared at once`)
  return { kind: 'schedule', action: 'edit', task, clear: [...clear], ...options }
}

/** Why a shell task cannot have what is asked, or null. */
function shellRefusal(asked: ScheduleOptions): string | null {
  const flag = (['model', 'effort', 'permission'] as const).find((f) => asked[f] !== undefined)
  if (flag) return `a shell takes no --${flag}`
  return asked.pullRequest ? 'a shell task cannot wait for a pull request: give an agent' : null
}

/** The options given, each as a task can have it; or what is wrong with one. */
function parseOptions(action: 'add' | 'edit', rest: readonly string[], usage: string): ScheduleOptions | CliReply {
  const given: Partial<Record<ValueFlag, string>> = {}
  let manual = false
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    if (word === '--manual') {
      if (manual) return refuse('give --manual once')
      manual = true
      continue
    }
    if (!word.startsWith('--')) return refuse(`unexpected "${word}"; give each option after its flag, ${usage}`)
    const eq = word.indexOf('=')
    const flag = (eq >= 0 ? word.slice(2, eq) : word.slice(2)) as ValueFlag
    if (!VALUE_FLAGS.includes(flag)) return refuse(`unknown option "--${flag}" for schedule ${action}; ${usage}`)
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return refuse(`--${flag} needs a value, ${usage}`)
    if (given[flag] !== undefined) return refuse(`give --${flag} once`)
    given[flag] = value
  }
  const request: ScheduleOptions = {}
  if (given.name !== undefined) {
    const name = cleanName(given.name)?.slice(0, 120)
    if (!name) return refuse(`give the task a name with --name, ${usage}`)
    request.name = name
  }
  if (given.agent !== undefined) {
    const agent = given.agent as VendorId
    if (!SCHEDULE_AGENTS.includes(agent)) return refuse(`give the agent with --agent (${SCHEDULE_AGENTS.join(', ')}), ${usage}`)
    request.agent = agent
  }
  const whens = WHEN_FLAGS.filter((flag) => given[flag] !== undefined)
  if (whens.length + (manual ? 1 : 0) > 1) return refuse(`say when it runs with one of --hourly, --daily, --weekdays, --weekly, --cron or --manual, ${usage}`)
  if (manual || whens.length) {
    const schedule: Schedule | null = manual ? { kind: 'manual' } : scheduleFrom(whens[0]!, given[whens[0]!]!)
    if (!schedule) return refuse(`--${whens[0]} "${given[whens[0]!]}" is not a time it can take (see oyakata help)`)
    request.schedule = schedule
  }
  if (given.prompt !== undefined && given.file !== undefined) return refuse(`give the prompt with --prompt or --file, ${usage}`)
  if (given.prompt !== undefined) {
    if (!given.prompt.trim()) return refuse(`--prompt is empty, ${usage}`)
    if (given.prompt.length > SCHEDULE_PROMPT_MAX) return refuse(`--prompt is longer than ${SCHEDULE_PROMPT_MAX} characters`)
    request.prompt = given.prompt
  }
  for (const flag of ['file', 'cwd'] as const) {
    const value = given[flag]
    if (value === undefined) continue
    if (!value.trim() || /[\0\r\n]/.test(value)) return refuse(`--${flag} needs a path`)
    request[flag] = value
  }
  for (const flag of ['model', 'effort', 'permission'] as const) {
    const value = given[flag]
    if (value === undefined) continue
    const clean = cleanLaunchOptions({ [flag]: value })?.[flag]
    if (!clean) return refuse(`--${flag} "${value}" is not a value it can take`)
    request[flag] = clean
  }
  if (given.precheck !== undefined) {
    if (given.precheck.length > SCHEDULED_PRECHECK_MAX) return refuse(`--precheck is longer than ${SCHEDULED_PRECHECK_MAX} characters`)
    const precheck = cleanPrecheck(given.precheck)
    if (!precheck) return refuse('--precheck is empty')
    request.precheck = precheck
  }
  if (given.on !== undefined && given['on-pr'] === undefined) return refuse('--on says which changes of a pull request to run for; give the pull request with --on-pr <number>')
  if (given['on-pr'] !== undefined) {
    if (!/^#?\d{1,7}$/.test(given['on-pr'].trim())) return refuse(`--on-pr "${given['on-pr']}" is not a pull request number`)
    const number = Number(given['on-pr'].trim().replace('#', ''))
    if (number <= 0) return refuse('--on-pr needs a pull request number')
    let signals: PullRequestSignal[] | undefined
    if (given.on !== undefined) {
      const words = given.on.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean)
      const bad = words.find((w) => !(PULL_REQUEST_SIGNALS as readonly string[]).includes(w))
      if (!words.length || bad) return refuse(`--on takes ${PULL_REQUEST_SIGNALS.join(', ')}${bad ? `, not "${bad}"` : ''}`)
      signals = [...new Set(words)] as PullRequestSignal[]
    }
    request.pullRequest = { number, ...(signals ? { signals } : {}) }
  }
  return request
}

/**
 * A task as `schedule edit` leaves it, or why it cannot be so. `folder` and `prompt` are those
 * asked for, read already. What it may do is looked at after this (see scheduleAccess.ts).
 */
export function editedTask(task: ScheduledTask, asked: ScheduleEditRequest, folder?: string, prompt?: string): ScheduledTask | { error: string } {
  // The person confirmed it as it is.
  if (task.chat) return { error: `oyakata: "${task.name}" goes on in a chat, as the person confirmed it; the person can change it, on the Scheduled page` }
  const vendor = asked.agent ?? task.vendor
  const cleared = (what: ScheduleClear) => asked.clear.includes(what)
  if (task.botId && (asked.agent ?? asked.cwd ?? asked.model ?? asked.effort ?? asked.permission) !== undefined) {
    return { error: `oyakata: "${task.name}" is for a bot, which has its own agent, folder and options` }
  }
  const forShell = vendor === 'shell' ? shellRefusal({ ...asked, pullRequest: asked.pullRequest ?? (cleared('on-pr') ? undefined : task.pullRequest) }) : null
  if (forShell) return { error: `oyakata: ${forShell}` }
  // Its number is of the repository it was given in.
  if (folder !== undefined && folder !== task.cwd && task.pullRequest && !asked.pullRequest && !cleared('on-pr')) {
    return { error: `oyakata: "${task.name}" waits for #${task.pullRequest.number} of the repository of its folder; give --on-pr again with --cwd, or --clear on-pr` }
  }
  // Another agent's options are not this one's.
  const kept = vendor === task.vendor ? task.launch : undefined
  const { precheck, pullRequest, account, ...rest } = task
  const check = asked.precheck ?? (cleared('precheck') ? undefined : precheck)
  const waits = asked.pullRequest ?? (cleared('on-pr') ? undefined : pullRequest)
  return {
    ...rest,
    ...(account && vendor === task.vendor ? { account } : {}),
    name: asked.name ?? task.name,
    schedule: asked.schedule ?? task.schedule,
    vendor,
    cwd: folder ?? task.cwd,
    prompt: prompt ?? task.prompt,
    launch: {
      ...kept,
      model: asked.model ?? (cleared('model') ? undefined : kept?.model),
      effort: asked.effort ?? (cleared('effort') ? undefined : kept?.effort),
      permission: asked.permission ?? kept?.permission,
    },
    ...(check ? { precheck: check } : {}),
    ...(waits ? { pullRequest: waits } : {}),
  }
}

/** A task by its ID, else by its name in any case; why not, when none or several have it. */
export function findScheduledTask(tasks: readonly ScheduledTask[], wanted: string): ScheduledTask | { error: string } {
  const byId = tasks.find((t) => t.id === wanted)
  if (byId) return byId
  const named = tasks.filter((t) => t.name.toLowerCase() === wanted.toLowerCase())
  if (named.length === 1) return named[0]!
  return { error: named.length ? `oyakata: ${named.length} tasks are named "${wanted}"; give its ID (oyakata schedule list)` : `oyakata: no scheduled task "${wanted}" (oyakata schedule list)` }
}

const CHAT_PAUSE_WORDS: Record<ChatPause, string> = {
  over: 'its time is over, and the person has not said to go on',
  gone: 'the chat was put away or removed',
  elsewhere: 'the chat is on another machine now',
  looser: 'the chat may do more now than when the person confirmed it',
}

const two = (n: number) => String(n).padStart(2, '0')
const clock = (s: { hour: number; minute: number }) => `${two(s.hour)}:${two(s.minute)}`

function whenWords(s: Schedule): string {
  switch (s.kind) {
    case 'hourly':
      return `hourly at :${two(s.minute)}`
    case 'daily':
    case 'weekdays':
      return `${s.kind} ${clock(s)}`
    case 'weekly':
      return `weekly ${s.days.map((d) => DAYS[d]).join(',')} ${clock(s)}`
    case 'cron':
      return `cron "${s.expression}"`
    case 'manual':
      return 'manual'
  }
}

/** A time in the computer's local time, as `2026-01-31 09:00`. */
const when = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock({ hour: d.getHours(), minute: d.getMinutes() })}`
}

/** `oyakata schedule list`: the tasks in words, or as JSON for a script. */
export function scheduleListText(tasks: readonly ScheduledTask[], runs: Readonly<Record<string, readonly ScheduledRun[]>>, now: number, json: boolean): string {
  const rows = tasks.map((task) => ({ ...task, nextAt: task.enabled ? nextDue(task.schedule, now) : null, lastRun: runs[task.id]?.at(-1) ?? null }))
  if (json) return JSON.stringify(rows, null, 2)
  if (!rows.length) return 'No scheduled tasks'
  return rows
    .map((task) =>
      [
        `${task.name}${task.enabled ? '' : ' (paused)'}`,
        `  ${whenWords(task.schedule)} · ${[task.vendor, task.account && `(${task.account.name})`, task.launch?.model, task.launch?.effort, task.launch?.permission].filter(Boolean).join(' ')} · ${task.cwd}`,
        `  ID ${task.id}${task.nextAt !== null ? ` · next ${when(task.nextAt)}` : ''}${task.lastRun ? ` · last ${task.lastRun.status} ${when(task.lastRun.at)}` : ''}`,
        ...(task.chat ? [`  goes on in the chat ${task.chat.sessionId}${task.chat.until !== undefined ? ` until ${when(task.chat.until)}` : ''}${task.chat.paused ? ` · paused: ${CHAT_PAUSE_WORDS[task.chat.paused]}` : ''}`] : []),
        ...(task.precheck ? [`  check: ${task.precheck}`] : []),
        ...(task.pullRequest ? [`  also when #${task.pullRequest.number} changes (${(task.pullRequest.signals ?? PULL_REQUEST_SIGNALS).join(', ')})`] : []),
      ].join('\n'),
    )
    .join('\n')
}
