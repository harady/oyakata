// The scheduled tasks' page, a tab of a pane: the tasks down the left, and the one chosen on the
// right, to change, run now, pause or remove, with its latest runs. When each runs is the main
// process's (scheduledTasks.ts); this only lists and saves them.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  cleanCatchUpMinutes,
  cleanLaunchOptions,
  folderName,
  worktreeLabel,
  hasLaunchOptions,
  isHere,
  lastRunGivenToBot,
  newId,
  nextDue,
  parseCron,
  parsePlace,
  placeText,
  SCHEDULED_CATCH_UP_MAX_MINUTES,
  scheduledTaskChanges,
  VENDORS,
  whyUnreachedLine,
  type LaunchOptions,
  type Schedule,
  type ScheduledRun,
  type ScheduledTask,
  type VendorAccount,
  type VendorId,
} from '@oyakata/core'
import type { MachineConnected, WorktreeList } from '../../shared/api'
import { FarFolder, farFolderLabel, machineProblemText, notInWslText, wslFolder, type WslFolder } from './farFolder'
import { FolderTrustPath, trustWords } from './folderTrustPath'
import { MissingAgentNote, useMissingAgent } from './missingAgent'
import { trustFolderHere } from './terminalPool'
import { LaunchOptionFields, useAgentCheck } from './agents'
import { dateLocale, t } from './i18n'
import { runDetail } from './ownWords'
import { DAY_NAMES, pad, scheduleWords } from './scheduleWords'
import { PlusIcon, StatusBadge } from './badges'
import * as terminals from './terminalPool'
import { useBots, useBotWakes } from './bots'
import { machineOf } from './moveSends'

type Kind = Schedule['kind']
const KINDS: Kind[] = ['hourly', 'daily', 'weekdays', 'weekly', 'cron', 'manual']
/** The agents a task can run: those known well (other CLIs and a plain shell are left out). */
const AGENTS = VENDORS.filter((v) => !v.extra)
const RUNS_PER_PAGE = 10
type TaskStatusFilter = 'all' | 'enabled' | 'paused'
type LastRunFilter = 'all' | 'started' | 'failed' | 'skipped' | 'never'
type TaskOrder = 'added' | 'name' | 'last-run'
const EMPTY_TASKS: Awaited<ReturnType<typeof window.oyakata.scheduledTasks>> = { tasks: [], runs: {}, apart: {} }
/** The entry of the folder list that picks one on another machine: no folder is written so. */
const PICK_FAR = '?'

/** When it runs next, in words; or that it does not. */
function nextWords(task: ScheduledTask): string {
  if (!task.enabled) return t('Paused')
  if (task.schedule.kind === 'manual') return t('Runs when you press Run now')
  const at = nextDue(task.schedule, Date.now())
  return at === null ? t('Never') : t('Next: {when}', { when: new Date(at).toLocaleString(dateLocale(), { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })
}

const RUN_WORDS: Record<ScheduledRun['status'], string> = {
  started: 'Ran',
  'skipped-running': 'Skipped: the previous run was still going',
  'skipped-missed': 'Skipped: missed while Oyakata was not running or the computer slept',
  'skipped-check': 'Skipped by its check before the run',
  'skipped-apart': 'Skipped: could not connect to {machine}',
  'skipped-limit': 'Skipped: usage limit reached',
  limited: 'Limit reached',
  'skipped-canceled': 'Skipped: canceled while it waited to be sent',
  completed: 'Completed',
  failed: 'Failed',
}

/** A run that was handed to a bot, and nothing went wrong since: recorded as completed, though the bot's work is its own. */
const wasGiven = (run: ScheduledRun): boolean => run.status === 'completed' && !run.sessionId && !!run.detail?.startsWith('Given to the bot')

function lastRunWords(run: ScheduledRun): string {
  const status = t(wasGiven(run) ? 'Given to the bot' : run.status === 'started' ? 'Started' : run.status === 'completed' ? 'Completed' : run.status === 'failed' ? 'Failed' : run.status === 'limited' ? 'Limit reached' : 'Skipped')
  return t('Last run: {status} · {when}', { status, when: new Date(run.at).toLocaleString(dateLocale()) })
}

/** A task's run waits for its machine: said above the task, with a way to connect now. */
function ApartNote({ cwd, dueAt }: { cwd: string; dueAt: number }) {
  const machine = parsePlace(cwd)?.machine
  const [connecting, setConnecting] = useState(false)
  const [problem, setProblem] = useState('')
  if (!machine) return null
  const connect = async () => {
    setProblem('')
    setConnecting(true)
    const answer = await window.oyakata.connectMachine(machine, false).catch((err: unknown): MachineConnected => ({ ok: false, problem: 'unreachable', message: String(err) }))
    setConnecting(false)
    // Connected, the run starts by itself, and this goes with the wait.
    if (!answer.ok) setProblem(machineProblemText(machine.name, { ...answer, message: whyUnreachedLine(answer.message) }))
  }
  return (
    <>
      <div className="composer-note scheduled-apart" role="status">
        {t('Could not connect to {machine}, so the {time} run is waiting. It starts once connected.', { machine: machine.name, time: new Date(dueAt).toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' }) })}
        <button type="button" className="primary" disabled={connecting} onClick={() => void connect()}>{t(connecting ? 'Connecting…' : 'Connect')}</button>
      </div>
      {problem && <p className="scheduled-problem" role="alert">{problem}</p>}
    </>
  )
}

/** The accounts to choose from, with the one a task has when it is no longer in the settings. */
function withOwn(accounts: readonly VendorAccount[], own: VendorAccount | undefined): readonly VendorAccount[] {
  return own && !accounts.some((a) => a.folder === own.folder) ? [...accounts, own] : accounts
}

/** What the session a run is in is doing now; nothing for one that says nothing of the run: not taken up, or gone. */
function RunState({ sessionId }: { sessionId: string }) {
  const read = () => (terminals.needsFolderTrust(sessionId) ? 'needs-approval' : terminals.statusOf(sessionId))
  const [status, setStatus] = useState(read)
  useEffect(() => {
    setStatus(read())
    return terminals.onStatus((id) => { if (id === sessionId) setStatus(read()) })
  }, [sessionId])
  return status === 'not-started' || status === 'running' || status === 'exited' ? null : <StatusBadge status={status} session={sessionId} short />
}

/** Chosen on the page as this and a bot's id: a new task for that bot. */
export const NEW_FOR_BOT = 'new:'

/** A new task's starting values: this folder, the first agent, every weekday at 9:00. */
function blankTask(cwd: string): ScheduledTask {
  return { id: newId('t'), name: '', enabled: true, schedule: { kind: 'weekdays', hour: 9, minute: 0 }, vendor: 'claude', cwd, prompt: '', createdAt: Date.now() }
}

/** A task's model, effort and permission mode: the fields a new session has, as typed here and cleaned when saved. */
function TaskLaunchFields(props: { vendor: VendorId; command: string; cwd: string; account?: string; startsIn?: string; value: LaunchOptions; onChange: (value: LaunchOptions) => void }) {
  const { check } = useAgentCheck(props.vendor, props.command, isHere(props.cwd) && props.cwd ? props.cwd : undefined, false, props.account)
  // What the agent on another machine is set to is not known here: this computer's own is not it.
  const known = check && !isHere(props.cwd) ? { ...check, defaults: {} } : check
  return <LaunchOptionFields vendor={props.vendor} check={known} startsIn={props.startsIn} value={props.value} onChange={props.onChange} />
}

/** The sessions a task's prompt waits for. */
function useWaitingSessions(): string[] {
  const [sessions, setSessions] = useState<string[]>([])
  useEffect(() => {
    let asked = 0
    const read = () => {
      const n = ++asked
      void window.oyakata.waitingTaskPrompts().then((list) => { if (n === asked) setSessions(list.map((p) => p.sessionId)) }, () => {})
    }
    read()
    const stop = window.oyakata.onWaitingTaskPromptsChanged(read)
    return () => {
      asked = -1
      stop()
    }
  }, [])
  return sessions
}

function useScheduledList() {
  const [list, setList] = useState<typeof EMPTY_TASKS>()
  useEffect(() => {
    let latest = 0
    const load = () => {
      const request = ++latest
      void window.oyakata.scheduledTasks().then((next) => {
        if (request === latest) setList(next)
      }, () => {})
    }
    const off = window.oyakata.onScheduledChanged(load)
    load()
    return () => {
      ++latest
      off()
    }
  }, [])
  return list
}

/** The sidebar asks for task rows when expanded and opens the existing task page. */
export function ScheduledTaskLinks(props: { chosen: string | null; onChoose: (id: string) => void }) {
  const list = useScheduledList()
  if (!list) return null
  if (!list.tasks.length) return <p className="scheduled-empty">{t('No scheduled tasks')}</p>
  return (
    <ul className="sessions scheduled-task-links" aria-label={t('Scheduled tasks')}>
      {list.tasks.map((task) => (
        <li key={task.id}>
          <button className="side-nav" title={task.name} aria-current={task.id === props.chosen ? 'true' : undefined}
            onClick={() => props.onChoose(task.id)}>
            <span className="s-title">{task.name}</span>
            {!task.enabled && <span className="si-when">{t('Paused')}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function ScheduledPage(props: {
  folders: string[]
  /** Folders sessions were started in on other machines. */
  foldersThere: string[]
  /** The permission mode an agent is told in a folder on another machine when the task has none (see toldPermission). */
  toldThere: (vendor: VendorId, folder: string) => string | undefined
  /** Opens a terminal with a command typed, which the person enters. */
  onTerminal: (title: string, line: string) => void
  chosen: string | null
  onChoose: (id: string | null) => void
  onOpenSession: (sessionId: string) => void
  /** Whether a session is there still, to be opened. */
  hasSession: (sessionId: string) => boolean
  /** An agent's accounts beside its usual one, and the one last chosen for it in a folder's project (none: the usual one). */
  accountsOf: (vendor: VendorId, folder: string) => { accounts: readonly VendorAccount[]; chosen?: VendorAccount }
  /** The command an agent starts with (as the settings say), for its models. */
  commandFor: (vendor: VendorId) => string
}) {
  const list = useScheduledList() ?? EMPTY_TASKS
  const bots = useBots()
  const botWakes = useBotWakes()
  const waiting = useWaitingSessions()
  const [draft, setDraft] = useState<ScheduledTask | null>(null)
  const [opened, setOpened] = useState<ScheduledTask | null>(null)
  const [problem, setProblem] = useState('')
  /** The folder asked about before the draft is saved, and the draft it was asked for. */
  const [trust, setTrust] = useState<{ folder: string; draft: ScheduledTask } | null>(null)
  const [search, setSearch] = useState('')
  const taskRows = useRef<HTMLUListElement>(null)
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>('all')
  const [agentFilter, setAgentFilter] = useState('')
  const [runFilter, setRunFilter] = useState<LastRunFilter>('all')
  const [order, setOrder] = useState<TaskOrder>('added')
  const [history, setHistory] = useState<{ taskId: string; limit: number }>()
  // The task chosen (from the sidebar or the list) is the one edited; "new" starts a blank one.
  const saved = list.tasks.find((x) => x.id === props.chosen) ?? null
  // One on another machine is looked for there, as its run starts.
  const agent = useMissingAgent(saved && isHere(saved.cwd) ? saved.vendor : undefined, saved ? props.commandFor(saved.vendor) : '')
  const [picksFar, setPicksFar] = useState<WslFolder | boolean>(false)
  useEffect(() => {
    // "new:<id>" starts one for that bot. A plain new one begun in a bot's folder is for that bot too:
    // the folder alone would not say whose it is, and would run without the bot's role.
    const forBot = !!props.chosen?.startsWith(NEW_FOR_BOT)
    if (props.chosen === 'new' || forBot) {
      const bot = forBot ? bots.find((b) => `${NEW_FOR_BOT}${b.id}` === props.chosen) : bots.find((b) => b.folder === props.folders[0])
      setDraft((d) => {
        const unsaved = d && !list.tasks.some((x) => x.id === d.id) ? d : null
        // One with something written is kept, as New task keeps it. An untouched one is kept too, unless
        // another bot is asked for, or the bots, read after the page is shown, now say whose folder it is in.
        if (unsaved && (unsaved.name || unsaved.prompt || (forBot ? unsaved.botId === bot?.id : !bot || unsaved.botId))) return unsaved
        if (bot) return { ...blankTask(bot.folder), botId: bot.id, vendor: bot.vendor }
        return forBot ? d : withAccount(blankTask(props.folders[0] ?? ''))
      })
    } else setDraft(saved)
    setOpened(saved)
    setProblem('')
    setPicksFar(false)
    // Not again when the saved list changes under an edit in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.chosen, saved?.id, saved ? 0 : bots.length])
  // Whether the folder is in a git repository: a new worktree per run is only offered there.
  const [checkouts, setCheckouts] = useState<{ folder: string; list: WorktreeList | null }>()
  const draftFolder = draft?.cwd ?? ''
  useEffect(() => {
    if (!draftFolder) return
    let current = true
    void window.oyakata.listWorktrees(draftFolder).catch(() => null).then((list) => {
      if (current) setCheckouts({ folder: draftFolder, list })
    })
    return () => {
      current = false
    }
  }, [draftFolder])
  const checkoutList = checkouts?.folder === draftFolder ? checkouts.list : null
  const existingWorktrees = checkoutList?.worktrees ?? []
  const existingPaths = new Set(existingWorktrees.map((tree) => tree.path))
  const folders = [...new Set([draftFolder, checkoutList?.root ?? '', ...props.folders])]
    .filter((folder) => folder && isHere(folder) && !existingPaths.has(folder))
  const there = draftFolder && !isHere(draftFolder) ? machineOf(draftFolder) : null
  /** Those on other machines, by machine. */
  const farFolders = new Map<string, string[]>()
  for (const folder of new Set([draftFolder, checkoutList?.root ?? '', ...props.foldersThere])) {
    const machine = folder && !existingPaths.has(folder) ? machineOf(folder)?.label : undefined
    if (machine) farFolders.set(machine, [...(farFolders.get(machine) ?? []), folder])
  }
  const waitsSince = saved ? list.apart[saved.id] : undefined
  const runs = draft ? (list.runs[draft.id] ?? []).slice().reverse() : []
  const botWork = draft?.botId ? bots.find((b) => b.id === draft.botId)?.workSessionId : undefined
  const lastGiven = botWork && props.hasSession(botWork) ? lastRunGivenToBot(runs) : undefined
  // While a run has yet to reach its agent (a bot gathers what comes in for a while, a session's prompt
  // waits for what is typed there), what the session shows is of the work before.
  const botKept = !!botWakes[draft?.botId ?? '']?.kept
  // The work conversation shows what was given to it last: by this task, unless another of the bot's gave it since.
  const givenSince = !!lastGiven && list.tasks.some((x) => x.id !== draft!.id && x.botId === draft!.botId && (lastRunGivenToBot((list.runs[x.id] ?? []).slice().reverse())?.at ?? 0) > lastGiven.at)
  const runLimit = history && history.taskId === draft?.id ? history.limit : RUNS_PER_PAGE
  const isNew = !!draft && !list.tasks.some((x) => x.id === draft.id)
  const query = search.trim().toLocaleLowerCase()
  const filteredTasks = list.tasks.filter((task) => {
    const status = list.runs[task.id]?.at(-1)?.status
    const outcome = status?.startsWith('skipped-') ? 'skipped' : status === 'completed' || status === 'limited' ? 'started' : status ?? 'never'
    return (statusFilter === 'all' || (statusFilter === 'enabled') === task.enabled) &&
      (!agentFilter || task.vendor === agentFilter) &&
      (runFilter === 'all' || runFilter === outcome) &&
      (!query || [task.name, task.cwd, task.prompt].some((value) => value.toLocaleLowerCase().includes(query)))
  })
  if (order !== 'added') {
    filteredTasks.sort((a, b) => {
      if (order === 'last-run') {
        const timeA = list.runs[a.id]?.at(-1)?.at ?? -Infinity
        const timeB = list.runs[b.id]?.at(-1)?.at ?? -Infinity
        if (timeA !== timeB) return timeB - timeA
      }
      return a.name.localeCompare(b.name)
    })
  }
  const accounts = draft ? withOwn(props.accountsOf(draft.vendor, draft.cwd).accounts, draft.account) : []
  const filterCount = Number(statusFilter !== 'all') + Number(!!agentFilter) + Number(runFilter !== 'all')
  const moveFromSearch = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || !filteredTasks.length) return
    const selected = filteredTasks.findIndex((task) => task.id === props.chosen)
    const last = filteredTasks.length - 1
    const next = event.key === 'ArrowDown' ? Math.min(last, selected + 1) : selected < 0 ? last : Math.max(0, selected - 1)
    event.preventDefault()
    props.onChoose(filteredTasks[next]!.id)
    taskRows.current?.children.item(next)?.scrollIntoView({ block: 'nearest' })
  }
  // One being made follows its project's account until one is picked; a saved one keeps its own while its agent is the same.
  const accountPicked = useRef(false)
  const withAccount = (task: ScheduledTask): ScheduledTask => {
    accountPicked.current = false
    return { ...task, account: props.accountsOf(task.vendor, task.cwd).chosen }
  }
  const change = (patch: Partial<ScheduledTask>) => {
    // From a bot back to an agent is another agent too, also the bot's own.
    const otherAgent = !!draft && patch.vendor !== undefined && (patch.vendor !== draft.vendor || !!draft.botId)
    if (otherAgent) accountPicked.current = false
    const follows = otherAgent || (patch.cwd !== undefined && isNew && !accountPicked.current)
    setDraft((d) => {
      if (!d) return d
      const next = { ...d, ...patch }
      if (next.botId) next.account = undefined
      // Back at the agent it was saved with, a task has the account it was saved with.
      else if (follows) next.account = saved && !saved.botId && saved.vendor === next.vendor ? saved.account : props.accountsOf(next.vendor, next.cwd).chosen
      return next
    })
  }
  const otherFolder = async () => {
    const folder = await window.oyakata.pickFolder()
    if (!folder) return
    const wsl = await wslFolder(folder)
    setProblem(typeof wsl === 'string' ? notInWslText(wsl) : '')
    if (typeof wsl === 'string') return
    if (wsl) return setPicksFar(wsl)
    setPicksFar(false)
    change({ cwd: folder })
  }
  const changeSchedule = (s: Schedule) => change({ schedule: s })
  const s = draft?.schedule
  const at = s && 'hour' in s ? `${pad(s.hour)}:${pad(s.minute)}` : '09:00'
  const setTime = (value: string) => {
    const [h, m] = value.split(':').map(Number)
    if (!s || !Number.isInteger(h) || !Number.isInteger(m)) return
    if (s.kind === 'daily' || s.kind === 'weekdays' || s.kind === 'weekly') changeSchedule({ ...s, hour: h!, minute: m! })
  }
  const setKind = (kind: Kind) => {
    const [hour, minute] = at.split(':').map(Number) as [number, number]
    if (kind === 'hourly') changeSchedule({ kind, minute: s?.kind === 'hourly' ? s.minute : 0 })
    else if (kind === 'weekly') changeSchedule({ kind, days: [1], hour, minute })
    else if (kind === 'cron') changeSchedule({ kind, expression: `${minute} ${hour} * * 1-5` })
    else if (kind === 'manual') changeSchedule({ kind })
    else changeSchedule({ kind, hour, minute })
  }
  const save = async (trusted?: string) => {
    if (!draft) return
    if (!draft.prompt.trim()) return setProblem(t('Write what the agent is to do.'))
    if (!draft.cwd) return setProblem(t('Choose a folder.'))
    if (draft.schedule.kind === 'cron' && !parseCron(draft.schedule.expression)) return setProblem(t('That is not a cron line of five fields.'))
    if (draft.catchUpMinutes !== undefined && cleanCatchUpMinutes(draft.catchUpMinutes) === undefined) {
      return setProblem(t('Enter catch-up minutes from 1 to {max}, or leave blank for one week.', { max: SCHEDULED_CATCH_UP_MAX_MINUTES }))
    }
    if (trusted) trustFolderHere(trusted)
    // Neither its check nor a run in the background is offered on another machine: they would run here.
    const task = there ? { ...draft, precheck: undefined, background: undefined } : draft
    const asks = trusted ? null : await window.oyakata.scheduledTaskTrust(task)
    setTrust(asks ? { folder: asks, draft } : null)
    if (asks) return setProblem('')
    // Whether it is paused is changed by Pause and Resume, not by saving the rest.
    // Looked at again now: the earlier look may not have ended (or was for another folder).
    // On a machine that is not connected now it is not known; the run says so then.
    const repository = draft.worktree ? !!there || (await window.oyakata.listWorktrees(draft.cwd).catch(() => null)) !== null : false
    const next = { ...task, launch: cleanLaunchOptions(draft.launch), worktree: repository ? true : undefined }
    const changes = opened ? scheduledTaskChanges(opened, next) : next
    const done = await window.oyakata.saveScheduledTask(changes, opened ? 'patch' : undefined).catch(() => null)
    if (!done) return setProblem(t('It could not be saved.'))
    // Start the next edit from the saved result. Leave typing during the save alone.
    setDraft((d) => {
      if (!d || d.id !== draft.id) return d
      return d === draft ? done : { ...done, ...scheduledTaskChanges(draft, d).fields }
    })
    setOpened((o) => o === opened ? done : o)
    setProblem('')
    props.onChoose(done.id)
  }
  /** Pauses or resumes the saved task at once, with no edit of the form to save. */
  const togglePaused = async () => {
    if (!saved) return
    const done = await window.oyakata.saveScheduledTask({ id: saved.id, enabled: !saved.enabled }, 'enabled').catch(() => null)
    setProblem(done ? '' : t('It could not be saved.'))
  }
  const remove = async () => {
    if (!draft || !confirm(t('Remove the scheduled task "{name}"? Its sessions stay.', { name: draft.name || draft.prompt.slice(0, 40) }))) return
    const removed = await window.oyakata.removeScheduledTask(draft.id).catch(() => false)
    if (!removed) return setProblem(t('It could not be saved.'))
    props.onChoose(null)
  }

  return (
    <div className="scheduled-page">
      <nav className="scheduled-list" aria-label={t('Scheduled tasks')}>
        <button className="primary block" onClick={() => props.onChoose('new')}>
          <PlusIcon /> {t('New task')}
        </button>
        {!list.tasks.length && <p className="scheduled-empty">{t('Run an agent at set times: every morning, every Monday, every hour. It runs while Oyakata does, with its window closed too.')}</p>}
        {!!list.tasks.length && <>
          <div className="scheduled-filters">
            <input type="search" value={search} aria-label={t('Search tasks')} placeholder={t('Search tasks')} onChange={(e) => setSearch(e.target.value)} onKeyDown={moveFromSearch} />
            <details className="scheduled-filter-menu">
              <summary>{filterCount ? t('Filters ({count})', { count: filterCount }) : t('Filters')}</summary>
              <div className="scheduled-filter-options">
                <label>
                  {t('Status')}
                  <select aria-label={t('Filter tasks by status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TaskStatusFilter)}>
                    <option value="all">{t('All tasks')}</option>
                    <option value="enabled">{t('Active tasks')}</option>
                    <option value="paused">{t('Paused tasks')}</option>
                  </select>
                </label>
                <label>
                  {t('Agent')}
                  <select aria-label={t('Filter tasks by agent')} value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
                    <option value="">{t('All agents')}</option>
                    {AGENTS.map((agent) => <option key={agent.id} value={agent.id}>{agent.label}</option>)}
                  </select>
                </label>
                <label>
                  {t('Last run')}
                  <select aria-label={t('Filter tasks by last run')} value={runFilter} onChange={(e) => setRunFilter(e.target.value as LastRunFilter)}>
                    <option value="all">{t('Any result')}</option>
                    <option value="started">{t('Started')}</option>
                    <option value="failed">{t('Failed')}</option>
                    <option value="skipped">{t('Skipped')}</option>
                    <option value="never">{t('Never run')}</option>
                  </select>
                </label>
              </div>
            </details>
            <select aria-label={t('Sort tasks')} value={order} onChange={(e) => setOrder(e.target.value as TaskOrder)}>
              <option value="added">{t('Order added')}</option>
              <option value="name">{t('By name')}</option>
              <option value="last-run">{t('Last run first')}</option>
            </select>
          </div>
          {!filteredTasks.length && <p className="scheduled-empty" role="status">{t('No matching tasks')}</p>}
        </>}
        <ul ref={taskRows}>
          {filteredTasks.map((task) => {
            const last = list.runs[task.id]?.at(-1)
            return (
              <li key={task.id}>
                <button className={`scheduled-item ${task.id === props.chosen ? 'on' : ''} ${task.enabled ? '' : 'paused'}`} onClick={() => props.onChoose(task.id)}>
                  <span className="si-name">{task.name}</span>
                  <span className="si-when">{scheduleWords(task.schedule)}</span>
                  <span className="si-next">{nextWords(task)}</span>
                  {last && <span className="si-last">{lastRunWords(last)}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>
      {draft ? (
        <section className="scheduled-edit" aria-label={isNew ? t('New task') : draft.name}>
          {saved && waitsSince !== undefined && <ApartNote key={saved.id} cwd={saved.cwd} dueAt={waitsSince} />}
          <label>
            {t('Name')}
            <input value={draft.name} placeholder={t('Morning check')} onChange={(e) => change({ name: e.target.value })} />
          </label>
          <label>
            {t('What to do')}
            <textarea rows={5} value={draft.prompt} placeholder={t('The message the agent is given each time')} onChange={(e) => change({ prompt: e.target.value })} />
          </label>
          <div className="scheduled-row">
            <label>
              {t('Agent')}
              <select value={draft.botId ? `bot:${draft.botId}` : draft.vendor} onChange={(e) => {
                const bot = e.target.value.startsWith('bot:') ? bots.find((b) => `bot:${b.id}` === e.target.value) : undefined
                // A bot runs on its own agent and in its own folder, as a conversation it already has.
                if (bot) change({ botId: bot.id, vendor: bot.vendor, cwd: bot.folder, launch: undefined, worktree: undefined, reuseSession: undefined })
                else {
                  // Away from a bot, its folder goes too: the next one that is not a bot's.
                  const leaves = bots.find((b) => b.id === draft.botId && b.folder === draft.cwd)
                  const plain = leaves && props.folders.find((f) => !bots.some((b) => b.folder === f))
                  change({ botId: undefined, vendor: e.target.value as VendorId, launch: undefined, ...(plain !== undefined ? { cwd: plain } : {}) })
                }
              }}>
                {AGENTS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
                {(!!bots.length || !!draft.botId) && (
                  <optgroup label={t('Bots')}>
                    {bots.map((b) => <option key={b.id} value={`bot:${b.id}`}>{b.name}</option>)}
                  </optgroup>
                )}
              </select>
            </label>
            {!there && !draft.botId && !draft.chat && (accounts.length > 0 || draft.account) && (
              <label>
                {t('Account')}
                <select value={draft.account?.folder ?? ''} onChange={(e) => {
                  accountPicked.current = true
                  change({ account: accounts.find((a) => a.folder === e.target.value) })
                }}>
                  <option value="">{t('Default account')}</option>
                  {accounts.map((a) => <option key={a.folder} value={a.folder} title={a.folder}>{a.name}</option>)}
                </select>
              </label>
            )}
          </div>
          {hasLaunchOptions(draft.vendor) && !draft.botId && (
            <TaskLaunchFields vendor={draft.vendor} command={props.commandFor(draft.vendor)} cwd={draft.cwd} account={there ? undefined : draft.account?.folder} startsIn={there ? props.toldThere(draft.vendor, draft.cwd) : undefined} value={draft.launch ?? {}} onChange={(launch) => change({ launch })} />
          )}
          {draft.botId ? (
            <p className="scheduled-empty">{t('The bot is given this when it is due, and wakes as for anything that comes in for it. Its own limits apply.')}</p>
          ) : (
          <div className="scheduled-row">
            <label className="grow">
              {t('Folder')}
              <select value={draft.cwd} onChange={(e) => {
                const cwd = e.target.value
                setPicksFar(cwd === PICK_FAR)
                if (cwd === PICK_FAR) return
                change(existingPaths.has(cwd) ? { cwd, worktree: undefined } : { cwd })
              }}>
                {!draft.cwd && <option value="">{t('Choose a folder…')}</option>}
                {folders.map((f) => (
                  <option key={f} value={f} title={f}>
                    {folderName(f)}
                  </option>
                ))}
                {[...farFolders].map(([machine, those]) => (
                  <optgroup key={machine} label={machine}>
                    {those.map((f) => (
                      // The one chosen is all the closed list shows: its machine is named with it.
                      <option key={f} value={f} title={f}>{f === draft.cwd ? `${folderName(f)} — ${machineOf(f)!.name}` : folderName(f)}</option>
                    ))}
                  </optgroup>
                ))}
                {!!existingWorktrees.length && (
                  <optgroup label={t('Existing worktrees')}>
                    {existingWorktrees.map((tree) => <option key={tree.path} value={tree.path} title={tree.path}>{tree.branch || worktreeLabel(tree)}</option>)}
                  </optgroup>
                )}
                <option value={PICK_FAR}>{farFolderLabel()}</option>
              </select>
            </label>
            <button onClick={() => void otherFolder()}>{t('Other folder…')}</button>
          </div>
          )}
          {picksFar && !draft.botId && (
            <FarFolder
              key={picksFar === true ? '' : placeText(picksFar.machine, picksFar.path)}
              start={picksFar === true ? undefined : picksFar}
              onClose={() => setPicksFar(false)}
              onDone={(cwd) => {
                setPicksFar(false)
                change({ cwd })
              }}
              onTerminal={props.onTerminal}
            />
          )}
          {draft.vendor === 'shell' && !there && (
          <label className="check">
            <input type="checkbox" checked={draft.background === true} onChange={(e) => change({ background: e.target.checked || undefined, ...(e.target.checked ? { worktree: undefined } : {}) })} />
            {t('Run in the background, without a tab')}
          </label>
          )}
          {draft.vendor !== 'shell' && draft.worktree !== true && !draft.botId && (
          <label className="check">
            <input type="checkbox" checked={draft.reuseSession === true} onChange={(e) => change({ reuseSession: e.target.checked || undefined })} />
            {t('Go on in the previous run\'s session')}
          </label>
          )}
          {(draft.background !== true || there) && draft.reuseSession !== true && !draft.botId && (checkoutList !== null || draft.worktree === true) && (
          <label className="check">
            <input type="checkbox" checked={draft.worktree === true} onChange={(e) => change({ worktree: e.target.checked || undefined })} />
            {t('Each run in a new worktree')}
          </label>
          )}
          {draft.schedule.kind !== 'manual' && !there && (
            <label>
              {t('Check before each run')}
              <input
                value={draft.precheck ?? ''}
                placeholder={t('A command: if it fails, the run is skipped (optional)')}
                onChange={(e) => change({ precheck: e.target.value || undefined })}
              />
            </label>
          )}
          <fieldset className="scheduled-when">
            <legend>{t('When')}</legend>
            <div className="scheduled-row">
              <select aria-label={t('How often')} value={draft.schedule.kind} onChange={(e) => setKind(e.target.value as Kind)}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t({ hourly: 'Every hour', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Chosen days', cron: 'Custom (cron)', manual: 'Manual' }[k])}
                  </option>
                ))}
              </select>
              {s?.kind === 'hourly' && (
                <label className="inline">
                  {t('at minute')}
                  <input type="number" min={0} max={59} value={s.minute} onChange={(e) => changeSchedule({ kind: 'hourly', minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)) })} />
                </label>
              )}
              {s && (s.kind === 'daily' || s.kind === 'weekdays' || s.kind === 'weekly') && <input type="time" aria-label={t('Time')} value={at} onChange={(e) => setTime(e.target.value)} />}
              {s?.kind === 'cron' && <input className="grow" aria-label={t('Cron line')} value={s.expression} onChange={(e) => changeSchedule({ kind: 'cron', expression: e.target.value })} />}
            </div>
            {s?.kind === 'weekly' && (
              <div className="scheduled-days" role="group" aria-label={t('Days')}>
                {DAY_NAMES.map((d, i) => (
                  <label key={d} className="check">
                    <input
                      type="checkbox"
                      checked={s.days.includes(i)}
                      onChange={(e) => {
                        const days = e.target.checked ? [...s.days, i].sort() : s.days.filter((x) => x !== i)
                        if (days.length) changeSchedule({ ...s, days })
                      }}
                    />
                    {t(d)}
                  </label>
                ))}
              </div>
            )}
            {s?.kind === 'cron' && <p className="hint">{t('Minute, hour, day of the month, month, day of the week (0 is Sunday), in this computer’s time.')}</p>}
            {s?.kind === 'manual' && <p className="hint">{t('No time is set: it runs only when you press Run now.')}</p>}
            {s?.kind !== 'manual' && (
              <details className="scheduled-catch-up">
                <summary>{t('Catch-up settings')}</summary>
                <label>
                  {t('Catch up within (minutes)')}
                  <input type="number" min={1} max={SCHEDULED_CATCH_UP_MAX_MINUTES} step={1} placeholder={t('One week (default)')}
                    value={draft.catchUpMinutes ?? ''}
                    onChange={(event) => change({ catchUpMinutes: event.target.value === '' ? undefined : Number(event.target.value) })} />
                </label>
              </details>
            )}
          </fieldset>
          {isNew && (
            <label className="check">
              <input type="checkbox" checked={!draft.enabled} onChange={(e) => change({ enabled: !e.target.checked })} />
              {t('Create it paused')}
            </label>
          )}
          {problem &&<p className="scheduled-problem">{problem}</p>}
          {trust?.draft === draft && (
            <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
              <strong>{t('Do you trust the files in this folder?')}</strong>
              <FolderTrustPath folder={trust.folder} />
              <span>{there && draft.vendor !== 'shell' ? trustWords(draft.vendor) : t('This scheduled task runs a command in this folder. Trust it only if you know where it came from.')}</span>
              <span className="folder-trust-answers">
                <button type="button" className="mini" onClick={() => setTrust(null)}>{t('Cancel')}</button>
                <button type="button" className="primary" onClick={() => void save(trust.folder)}>{t('Trust and save')}</button>
              </span>
            </div>
          )}
          <div className="scheduled-actions">
            <button className="primary" onClick={() => void save()}>
              {t('Save')}
            </button>
            {saved && agent.missing && <MissingAgentNote vendor={saved.vendor} onCheck={() => void agent.check(true)} />}
            {!isNew && <button disabled={agent.missing} onClick={() => void window.oyakata.runScheduledTaskNow(draft.id)}>{t('Run now')}</button>}
            {!isNew && saved && <button onClick={() => void togglePaused()}>{saved.enabled ? t('Pause task') : t('Resume task')}</button>}
            {!isNew && (
              <button className="danger" onClick={() => void remove()}>
                {t('Remove')}
              </button>
            )}
          </div>
          {!isNew && (
            <section className="scheduled-runs" aria-label={t('Runs')}>
              <h3>{t('Runs')}</h3>
              {!runs.length && waitsSince === undefined && <p className="hint">{t('None yet.')}</p>}
              <ul>
                {waitsSince !== undefined && saved && (
                  <li>
                    <span className="sr-when">{new Date(waitsSince).toLocaleString(dateLocale())}</span>
                    <span className="sr-what">{t('Waiting: could not connect to {machine}', { machine: machineOf(saved.cwd)?.name ?? '' })}</span>
                  </li>
                )}
                {runs.slice(0, runLimit).map((r) => (
                  // A run its own check held back is working as set: its reason (the check's exit code) is on hover, not in the line.
                  <li key={`${r.dueAt}-${r.at}-${r.status}`} className={r.status} title={r.status === 'skipped-check' && r.detail ? runDetail(r.detail, t) : undefined}>
                    <span className="sr-when">{new Date(r.dueAt).toLocaleString(dateLocale())}</span>
                    <span className="sr-what">
                      {/* One a later version kept, of a kind it added, is shown as skipped. */}
                      {wasGiven(r) ? runDetail(r.detail!, t) : <>
                        {t(RUN_WORDS[r.status] ?? 'Skipped', { machine: r.detail ?? '' })}
                        {r.detail && r.status !== 'skipped-check' && r.status !== 'skipped-apart' ? ` (${runDetail(r.detail, t)})` : ''}
                      </>}
                    </span>
                    {/* On the newest run of a session alone: an earlier one in it is over. */}
                    {r.sessionId && props.hasSession(r.sessionId) && runs.find((x) => x.sessionId === r.sessionId) === r && !waiting.includes(r.sessionId) && <RunState sessionId={r.sessionId} />}
                    {botWork && r === lastGiven && !givenSince && !botKept && <RunState sessionId={botWork} />}
                    {r.sessionId && (
                      <button className="link-button" onClick={() => props.onOpenSession(r.sessionId!)}>
                        {t('Open session')}
                      </button>
                    )}
                    {/* A bot's runs start no session: the last one was given to its work conversation (an earlier one may be another by now). */}
                    {botWork && r === lastGiven && (
                      <button className="link-button" onClick={() => props.onOpenSession(botWork)}>
                        {t('Open session')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {runs.length > runLimit && <button className="link-button" onClick={() => setHistory({ taskId: draft.id, limit: runLimit + RUNS_PER_PAGE })}>{t('Show more')}</button>}
            </section>
          )}
        </section>
      ) : (
        <section className="scheduled-edit empty">
          <p className="hint">{list.tasks.length ? t('Choose a task, or make a new one.') : ''}</p>
        </section>
      )}
    </div>
  )
}
