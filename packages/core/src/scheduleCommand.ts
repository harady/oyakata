// `oyakata schedule`: the scheduled tasks from a session's command, the same tasks the app's page
// lists and saves. Here the words are read, a task is found by name and listed in words; what a
// session may set to run is scheduleAccess.ts, and keeping and running the tasks is the app's.

import type { CliReply } from './cli.ts'
import type { VendorId } from './index.ts'
import { cleanLaunchOptions } from './launch.ts'
import { cleanName } from './names.ts'
import { PULL_REQUEST_SIGNALS, type PullRequestSignal } from './pullRequestWatch.ts'
import { cleanPrecheck, nextDue, parseSchedule, SCHEDULED_PRECHECK_MAX, type Schedule, type ScheduledRun, type ScheduledTask } from './scheduled.ts'
import { VENDORS } from './vendors.ts'

/** The agents a task can run: those the app's page offers. */
export const SCHEDULE_AGENTS: readonly VendorId[] = VENDORS.filter((v) => !v.extra).map((v) => v.id)
/** The longest a task's prompt is kept. */
export const SCHEDULE_PROMPT_MAX = 20_000

export interface ScheduleAddRequest {
  kind: 'schedule'
  action: 'add'
  name: string
  agent: VendorId
  schedule: Schedule
  /** Its folder (made absolute, and found to be there, by the app); unset is the caller's. */
  cwd?: string
  /** One of the two is given. */
  prompt?: string
  file?: string
  model?: string
  effort?: string
  permission?: string
  precheck?: string
  /** A pull request of the folder's repository that also starts a run when it changes. */
  pullRequest?: { number: number; signals?: PullRequestSignal[] }
}

export type ScheduleRequest =
  | ScheduleAddRequest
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
  if (action !== 'add') return refuse('use schedule list, add, pause, resume, remove or run')
  return parseAdd(rest)
}

function parseAdd(rest: readonly string[]): ScheduleAddRequest | CliReply {
  const usage = 'as in: oyakata schedule add --name "Morning check" --agent claude --weekdays 09:00 --prompt "Check the open issues"'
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
    if (!VALUE_FLAGS.includes(flag)) return refuse(`unknown option "--${flag}" for schedule add; ${usage}`)
    const value = eq >= 0 ? word.slice(eq + 1) : rest[++i]
    if (value === undefined) return refuse(`--${flag} needs a value, ${usage}`)
    if (given[flag] !== undefined) return refuse(`give --${flag} once`)
    given[flag] = value
  }
  const name = cleanName(given.name ?? '')?.slice(0, 120)
  if (!name) return refuse(`give the task a name with --name, ${usage}`)
  const agent = given.agent as VendorId | undefined
  if (!agent || !SCHEDULE_AGENTS.includes(agent)) return refuse(`give the agent with --agent (${SCHEDULE_AGENTS.join(', ')}), ${usage}`)
  const whens = WHEN_FLAGS.filter((flag) => given[flag] !== undefined)
  if (whens.length + (manual ? 1 : 0) !== 1) return refuse(`say when it runs with one of --hourly, --daily, --weekdays, --weekly, --cron or --manual, ${usage}`)
  const schedule: Schedule | null = manual ? { kind: 'manual' } : scheduleFrom(whens[0]!, given[whens[0]!]!)
  if (!schedule) return refuse(`--${whens[0]} "${given[whens[0]!]}" is not a time it can take (see oyakata help)`)
  if ((given.prompt === undefined) === (given.file === undefined)) return refuse(`give the prompt with --prompt or --file, ${usage}`)
  const request: ScheduleAddRequest = { kind: 'schedule', action: 'add', name, agent, schedule }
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
    if (agent === 'shell') return refuse(`a shell takes no --${flag}`)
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
    if (agent === 'shell') return refuse('a shell task cannot wait for a pull request: give an agent')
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

/** A task by its ID, else by its name in any case; why not, when none or several have it. */
export function findScheduledTask(tasks: readonly ScheduledTask[], wanted: string): ScheduledTask | { error: string } {
  const byId = tasks.find((t) => t.id === wanted)
  if (byId) return byId
  const named = tasks.filter((t) => t.name.toLowerCase() === wanted.toLowerCase())
  if (named.length === 1) return named[0]!
  return { error: named.length ? `oyakata: ${named.length} tasks are named "${wanted}"; give its ID (oyakata schedule list)` : `oyakata: no scheduled task "${wanted}" (oyakata schedule list)` }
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
        `  ${whenWords(task.schedule)} · ${[task.vendor, task.launch?.model, task.launch?.effort, task.launch?.permission].filter(Boolean).join(' ')} · ${task.cwd}`,
        `  ID ${task.id}${task.nextAt !== null ? ` · next ${when(task.nextAt)}` : ''}${task.lastRun ? ` · last ${task.lastRun.status} ${when(task.lastRun.at)}` : ''}`,
        ...(task.precheck ? [`  check: ${task.precheck}`] : []),
        ...(task.pullRequest ? [`  also when #${task.pullRequest.number} changes (${(task.pullRequest.signals ?? PULL_REQUEST_SIGNALS).join(', ')})`] : []),
      ].join('\n'),
    )
    .join('\n')
}
