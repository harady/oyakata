// The `oyakata` command inside sessions (see cli.ts in @oyakata/core).
//
// The launchers are written to the data folder on every start. They hold no
// paths: the app's executable reaches them through the session's environment
// (see `withCliEnv`). A request is checked here, then handed to the window,
// which owns the app state, and its answer goes back to the command.

import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  CLI_SCRIPT,
  CLI_SCRIPT_NAME,
  claudeGuidePluginFiles,
  SESSION_SEND_FILE_MAX_BYTES,
  checkedMessage,
  cliLauncherFiles,
  farCliArgs,
  FAR_CLI_NAME_TAKEN,
  sessionNameTakenRefusal,
  machineKey,
  type AppState,
  isHere,
  isNetworkPath,
  parseCliArgs,
  placeText,
  wslFolderOf,
  type CliReply,
  type CliInventoryRequest,
  type ConversationSearchRequest,
  type ScheduleAddRequest,
  type ScheduleEditRequest,
  type ScheduleHereRequest,
  type SessionListRequest,
  type SessionRenameOtherRequest,
  type WorkbenchWriteRequest,
  type SessionReadRequest, type TerminalReadRequest,
  type SessionWatchRequest,
  type SessionCompactRequest,
  type SessionArchiveRequest,
  type SessionNewRequest,
  type SecretCommand,
  type SessionSendRequest,
  type WindowCliRequest,
  type BrowserCommand,
} from '@oyakata/core'
import { installWindowsLauncher } from '../shared/windowsLauncher'
import { START_WAIT_MS } from '../shared/worktreeWaits'
import { runAsk } from './ask'
import { asSessionNames } from './changes'
import { typedPath, whatIsAt } from './folderLaunch'
import { inspectWorktrees } from './cliWorktrees'
import { prepareFileCommand } from './cliFiles'
import { scheduleCommand } from './cliSchedule'
import { itemCommand, itemLinkDropped, itemLinkRefusal, linkStartedToItem } from './cliItems'
import { pullRequestLinkCheck, pullRequestWatchCommand } from './cliPullRequest'
import { isFullPath } from './pathChecks'

/** Writes the launchers and the script. Returns the folder to put on PATH, or null if it cannot be written. */
export function installCli(userData: string, platform: string): string | null {
  const dir = join(userData, 'cli')
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, CLI_SCRIPT_NAME), CLI_SCRIPT, 'utf8')
    for (const file of cliLauncherFiles()) {
      const path = join(dir, file.name)
      writeFileSync(path, file.content, 'utf8')
      if (platform !== 'win32') chmodSync(path, 0o755)
    }
    // Windows shells run the program built with the app (see electron.vite.config.ts).
    if (platform === 'win32' && !installWindowsLauncher(dir, join(__dirname, 'oyakata.exe'))) {
      console.error(`The oyakata command is not set up for PowerShell and cmd: oyakata.exe could not be written to ${dir}`)
    }
    return dir
  } catch {
    return null
  }
}

/**
 * Writes the app's Claude Code plugin with the guide to the `oyakata` command (see agentGuide.ts in
 * @oyakata/core), loaded only by the sessions the app starts (`--plugin-dir`). Written on every
 * start, so it follows the app's version. Returns its folder, or null if it cannot be written.
 */
export function installGuidePlugin(userData: string): string | null {
  const dir = join(userData, 'agent-guide', 'claude-plugin')
  try {
    for (const file of claudeGuidePluginFiles()) {
      const path = join(dir, file.path)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, file.content, 'utf8')
    }
    return dir
  } catch {
    return null
  }
}

const ANSWER_MS = 5000
const waiting = new Map<string, (reply: CliReply) => void>()

/**
 * Answers one command. `isSession` says whether the session is running here;
 * `ask` hands a request to the window, which answers through `cliAnswered`.
 */
export function handleCli(
  payload: unknown,
  /** The session the request's token belongs to (see hookServer.ts); the body cannot name another. */
  sessionId: string,
  isSession: (sessionId: string) => boolean,
  ask: (id: string, sessionId: string, request: WindowCliRequest) => boolean,
  /** Whether the session's agent has ended, its shell left open (see AGENT_ENDED_MARK). */
  agentEnded: (sessionId: string) => boolean = () => false,
  /** The folder the session was started in (see `oyakata ask`). */
  folderOf: (sessionId: string) => string | undefined = () => undefined,
  /** `oyakata session list` and `send`, answered by the main process (see sessionMail.ts). */
  sessions: (sessionId: string, request: SessionListRequest | SessionRenameOtherRequest | WorkbenchWriteRequest | SessionReadRequest | SessionWatchRequest | SessionArchiveRequest | SessionCompactRequest | (SessionSendRequest & { message: string })) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** A session `oyakata session new` started, with what was asked of it (see sessionMail.ts). */
  started: (startedId: string, callerId: string, request: SessionNewRequest) => void = () => {},
  /** `oyakata debug profile`: starts measuring, answering at once (see debugProfile.ts). */
  profile: (seconds: number) => CliReply = () => ({ ok: false, message: 'oyakata: not available' }),
  inventory: (request: CliInventoryRequest, home: string | undefined, from: string | undefined) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** `oyakata secret request`: held until the person answers the card (see secrets.ts). */
  secret: (sessionId: string, request: SecretCommand, polls: boolean) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** `oyakata browser …`: works the session's one browser tab (see agentBrowser.ts). */
  browser: (sessionId: string, request: BrowserCommand) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** `oyakata terminal read` (see terminalRead.ts). */
  readTerminal: (request: TerminalReadRequest) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** `oyakata pr list` (see cliPullRequest.ts). */
  listPullRequests: (json: boolean) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** `oyakata search` (see cliSearch.ts). */
  searchConversations: (sessionId: string, request: ConversationSearchRequest, home: string | undefined) => Promise<CliReply> = async () => ({ ok: false, message: 'oyakata: not available' }),
  /** The folder `oyakata session new --cwd` names on another machine, or why nothing starts in it (see farSessionFolder.ts). */
  farFolder: (place: string, vendor: SessionNewRequest['agent']) => Promise<{ folder: string; replacedSeen?: number } | { error: string }> = async () => ({ error: 'oyakata: --cwd cannot be on another machine' }),
): Promise<CliReply> {
  const body = (payload ?? {}) as { session?: unknown; args?: unknown; clear?: unknown; polls?: unknown; cwd?: unknown }
  if (!sessionId || !isSession(sessionId)) return Promise.resolve({ ok: false, message: 'oyakata: this session is not running in the app' })
  if (body.session !== undefined && body.session !== sessionId) return Promise.resolve({ ok: false, message: 'oyakata: a session can only change itself' })
  const args: unknown[] = Array.isArray(body.args) ? body.args : []
  // A waiting send's --clear comes beside the arguments (see CLI_SCRIPT); it goes after "session send".
  const read = parseCliArgs((body.clear === true ? [...args.slice(0, 2), '--clear', ...args.slice(2)] : args) as string[])
  if ('ok' in read) return Promise.resolve(read)
  if (read.kind === 'ask') {
    // Answered here; the window is not asked. Only in the session's own folder, or one inside it:
    // a vendor's CLI reads the settings of the folder it runs in (its own servers and hooks among
    // them), and the session's is the one a person chose for it.
    const home = folderOf(sessionId)
    if (!home) return Promise.resolve({ ok: false, message: 'oyakata: the folder of this session is not known' })
    const from = isFullPath(body.cwd) ? body.cwd : home
    const folder = read.cwd === undefined ? resolve(home) : resolve(from, read.cwd)
    if (isNetworkPath(folder)) return Promise.resolve({ ok: false, message: 'oyakata: the folder cannot be on the network' })
    return within(folder, home).then((inside) =>
      inside === null
        ? { ok: false, message: `oyakata: the folder is not there: ${folder}` }
        : inside
          ? runAsk({ ...read, cwd: folder }, sessionId)
          : { ok: false, message: `oyakata: ask only in this session's folder (${home}) or a folder inside it` },
    )
  }
  if (read.kind === 'secret-request' || read.kind === 'secret-wait') return secret(sessionId, read, body.polls === true)
  if (read.kind === 'browser') return browser(sessionId, read)
  if (read.kind === 'terminal-read') return readTerminal(read)
  if (read.kind === 'debug-profile') return Promise.resolve(profile(read.seconds))
  if (read.kind === 'item') return Promise.resolve(itemCommand(sessionId, read))
  if (read.kind === 'pr-list') return listPullRequests(read.json)
  if (read.kind === 'conversation-search') return searchConversations(sessionId, read, folderOf(sessionId))
  if (read.kind === 'pr-link') return pullRequestLinkCheck(read).then((checked) => ('ok' in checked ? checked : askWindow(checked, sessionId, ask).then((r) => ({ ok: r.ok, message: r.message }))))
  if (read.kind === 'pr-watch') return pullRequestWatchCommand(sessionId, read, folderOf(sessionId))
  if (read.kind === 'schedule') {
    if (read.action !== 'add' && read.action !== 'add-here' && read.action !== 'edit') return scheduleCommand(sessionId, read, agentEnded(sessionId))
    return askedTask(read, folderOf(sessionId), isFullPath(body.cwd) ? body.cwd : undefined).then((ready) =>
      'ok' in ready ? ready : scheduleCommand(sessionId, read, agentEnded(sessionId), ready.folder, ready.prompt),
    )
  }
  if (read.kind === 'inventory') {
    const home = folderOf(sessionId)
    const from = isFullPath(body.cwd) ? body.cwd : home
    return inventory(read, home, from)
  }
  if (read.kind === 'worktree-inspect') {
    const home = folderOf(sessionId)
    if (!home) return Promise.resolve({ ok: false, message: 'oyakata: the folder of this session is not known' })
    const from = isFullPath(body.cwd) ? body.cwd : home
    return inspectWorktrees(home, from, read)
  }
  if (read.kind === 'file-command') {
    const home = folderOf(sessionId)
    if (!home) return Promise.resolve({ ok: false, message: 'oyakata: the folder of this session is not known' })
    const from = isFullPath(body.cwd) ? body.cwd : home
    return prepareFileCommand(home, from, read).then((prepared) =>
      'ok' in prepared ? prepared : askWindow(prepared, sessionId, ask),
    )
  }
  if (read.kind === 'session-list' || read.kind === 'session-read' || read.kind === 'session-watch' || read.kind === 'session-compact') return sessions(sessionId, read)
  if (read.kind === 'session-send') {
    if (read.message !== undefined) return sessions(sessionId, { ...read, message: read.message })
    // A file named as it is typed in a shell: from where the command runs.
    const from = isFullPath(body.cwd) ? body.cwd : undefined
    if (!isAbsolute(read.file!) && !from) return Promise.resolve({ ok: false, message: 'oyakata: give --file as a full path' })
    const file = isAbsolute(read.file!) ? resolve(read.file!) : resolve(from!, read.file!)
    if (isNetworkPath(file)) return Promise.resolve({ ok: false, message: 'oyakata: --file cannot be on the network' })
    return readMessageFile(file).then((message) => (typeof message === 'string' ? sessions(sessionId, { ...read, message }) : message))
  }
  if (read.kind === 'session-archive') {
    return sessions(sessionId, read).then((checked) =>
      checked.ok && checked.archive ? askWindow(checked.archive, sessionId, ask) : checked,
    )
  }
  // Another session's name: checked by the main process, then changed by the window.
  if (read.kind === 'session-rename-other') {
    return sessions(sessionId, read).then((checked) =>
      checked.ok && checked.target ? askWindow({ kind: 'session-rename', name: read.name, session: checked.target }, sessionId, ask).then((r) => ({ ok: r.ok, message: r.message })) : checked,
    )
  }
  // Sessions put on a workbench: checked by the main process, then placed by the window.
  if (read.kind === 'workbench-write') {
    return sessions(sessionId, read).then((checked) =>
      checked.ok && checked.place ? askWindow(checked.place, sessionId, ask).then((r) => ({ ok: r.ok, message: r.message })) : checked,
    )
  }
  // Run in the shell an agent left (see AGENT_ENDED_MARK): only ever lowers what it may.
  const parsed: WindowCliRequest = read.kind === 'session-new' && agentEnded(sessionId) ? { ...read, callerEnded: true } : read
  // The window's answer; a session it started is then told of (its report, its first message).
  const fromWindow = (request: WindowCliRequest): Promise<CliReply> => {
    // Checked as it is asked for: a session is not started for an item it could not be linked to.
    if (request.kind === 'session-new' && request.item !== undefined) {
      const refused = itemLinkRefusal(sessionId, request.item)
      if (refused) return Promise.resolve(refused)
    }
    // The place held for its link is let go once, however the asking ends, unless it is linked.
    let linked = false
    return askWindow(request, sessionId, ask).then((reply) => {
      if (request.kind === 'session-new' && reply.ok && reply.started) {
        started(reply.started, sessionId, request)
        if (request.item !== undefined) {
          linked = true
          return { ok: true, message: `${reply.message}\n${linkStartedToItem(sessionId, reply.started, request.item)}` }
        }
      }
      return { ok: reply.ok, message: reply.message }
    }).finally(() => {
      if (request.kind === 'session-new' && request.item !== undefined && !linked) itemLinkDropped(request.item)
    })
  }
  if (parsed.kind === 'open') {
    // Named as it is typed in a shell: from where the command runs. It must be there.
    const file = typedPath(parsed.file, isFullPath(body.cwd) ? body.cwd : undefined)
    if (!file) return Promise.resolve({ ok: false, message: 'oyakata: give the file or folder as a full path' })
    const wsl = wslFolderOf(file)
    if (wsl) return Promise.resolve({ ok: false, message: 'oyakata: a file or folder in WSL cannot be opened from here' })
    return whatIsAt(file).then(async (found) => {
      if (found === 'network') return { ok: false, message: 'oyakata: the file or folder cannot be on the network' }
      if (found === 'file') return fromWindow({ ...parsed, file: await asSessionNames(file) })
      return found === 'folder' ? fromWindow({ ...parsed, file, folder: true }) : { ok: false, message: `oyakata: not a file or folder that is there: ${file}` }
    })
  }
  if (parsed.kind === 'session-new' && parsed.cwd !== undefined && !isHere(parsed.cwd)) {
    // Asked of that machine alone: such a text is no path of this computer.
    return farFolder(parsed.cwd, parsed.agent).then((found) => ('error' in found ? { ok: false, message: found.error } : fromWindow({ ...parsed, cwd: found.folder, ...(found.replacedSeen === undefined ? {} : { replacedSeen: found.replacedSeen }) })))
  }
  if (parsed.kind === 'session-new' && parsed.cwd !== undefined) {
    // A folder given as it is typed in a shell: from where the command runs. It must be there.
    const from = isFullPath(body.cwd) ? body.cwd : undefined
    if (!isAbsolute(parsed.cwd) && !from) return Promise.resolve({ ok: false, message: 'oyakata: give --cwd as a full path' })
    const folder = isAbsolute(parsed.cwd) ? resolve(parsed.cwd) : resolve(from!, parsed.cwd)
    // Never looked for across the network (a share that does not answer would hold the command).
    const wsl = wslFolderOf(folder)
    if (wsl) return Promise.resolve({ ok: false, message: `oyakata: give a folder in WSL as ${placeText(wsl.machine, wsl.path)}` })
    if (isNetworkPath(folder)) return Promise.resolve({ ok: false, message: 'oyakata: --cwd cannot be a folder on the network' })
    return isFolder(folder).then((there) => (there ? fromWindow({ ...parsed, cwd: folder }) : { ok: false, message: `oyakata: the folder is not there: ${folder}` }))
  }
  return fromWindow(parsed)
}

/**
 * Answers the `oyakata` command in a session on another machine (`machine`, as machineKey names
 * it), from the connection that runs it: only what farCliArgs lets through, about the sessions on
 * that machine only. Nothing it names is looked for here: no folder, no file.
 */
export function farCliCommand(
  payload: unknown,
  sessionId: string,
  machine: string,
  parts: {
    runsHere: (sessionId: string) => boolean
    ask: (id: string, sessionId: string, request: WindowCliRequest) => boolean
    agentEnded: (sessionId: string) => boolean
    sessions: (sessionId: string, request: Parameters<NonNullable<Parameters<typeof handleCli>[6]>>[1], onMachine: string) => Promise<CliReply>
    state: () => AppState | null
    /** Whether the machine that answers to its name now is the one the session was started on (see farSessionCurrent). */
    current: (sessionId: string, machine: string) => boolean
  },
): Promise<CliReply> {
  const body = (payload ?? {}) as { session?: unknown; args?: unknown }
  // On that machine, as the app has it: else not one a session there may speak for.
  const caller = parts.state()?.sessions.find((s) => s.id === sessionId)
  if (!caller || machineKey(caller.cwd) !== machine || !parts.current(sessionId, machine)) return Promise.resolve({ ok: false, message: 'oyakata: this session is not running in the app' })
  const read = farCliArgs(Array.isArray(body.args) ? body.args : [])
  if ('ok' in read) return Promise.resolve(read)
  // A name another session has, wherever it is, is refused, as here; without saying which, or where.
  if (read.request.kind === 'session-rename') {
    const state = parts.state()
    if (state && sessionNameTakenRefusal(state, sessionId, read.request.name)) return Promise.resolve({ ok: false, message: FAR_CLI_NAME_TAKEN })
  }
  return handleCli({ session: body.session, args: read.args }, sessionId, parts.runsHere, parts.ask, parts.agentEnded, () => undefined, (id, request) => parts.sessions(id, request, machine)).then((reply) =>
    // Taken meanwhile: the window says by whom, which is not for there.
    !reply.ok && reply.message.startsWith('oyakata: another session is named') ? { ok: false, message: FAR_CLI_NAME_TAKEN } : reply,
  )
}

/**
 * The folder and prompt of `oyakata schedule add` or `edit`, as typed in a shell (from where the
 * command runs), both found to be there; or why not. `home`: the session's folder, the default of a
 * task being added. One not given of a task being changed is not given here either.
 */
async function askedTask(request: ScheduleAddRequest | ScheduleEditRequest | ScheduleHereRequest, home: string | undefined, from: string | undefined): Promise<{ folder?: string; prompt?: string } | CliReply> {
  const full = (path: string) => (isAbsolute(path) ? resolve(path) : from ? resolve(from, path) : null)
  let folder: string | undefined
  if (request.cwd !== undefined || request.action === 'add') {
    folder = (request.cwd === undefined ? home && resolve(home) : full(request.cwd)) || undefined
    if (!folder) return { ok: false, message: 'oyakata: give --cwd as a full path' }
    if (isNetworkPath(folder)) return { ok: false, message: 'oyakata: --cwd cannot be a folder on the network' }
    if (!(await isFolder(folder))) return { ok: false, message: `oyakata: the folder is not there: ${folder}` }
  }
  if (request.file === undefined) return { folder, prompt: request.prompt }
  const file = full(request.file)
  if (!file) return { ok: false, message: 'oyakata: give --file as a full path' }
  if (isNetworkPath(file)) return { ok: false, message: 'oyakata: --file cannot be on the network' }
  const prompt = await readMessageFile(file)
  return typeof prompt === 'string' ? { folder, prompt } : prompt
}

/**
 * Whether a folder is `home` or inside it, as they really are (a link leading out does not count).
 * Null when the folder is not there.
 */
async function within(folder: string, home: string): Promise<boolean | null> {
  if (!(await isFolder(folder))) return null
  try {
    const [real, realHome] = await Promise.all([realpath(folder), realpath(home)])
    const rel = relative(realHome, real)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  } catch {
    return false
  }
}

/** The message in a file (`oyakata session send --file`), read as UTF-8, or why it cannot be. */
async function readMessageFile(file: string): Promise<string | CliReply> {
  try {
    const info = await stat(file)
    if (!info.isFile()) return { ok: false, message: `oyakata: not a file: ${file}` }
    if (info.size > SESSION_SEND_FILE_MAX_BYTES) return { ok: false, message: `oyakata: the file is bigger than ${SESSION_SEND_FILE_MAX_BYTES / 1024} KB` }
    return checkedMessage(await readFile(file, 'utf8'))
  } catch {
    return { ok: false, message: `oyakata: the file cannot be read: ${file}` }
  }
}

/** Whether a path is a folder that is there. */
async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Hands a request to the window and waits for its answer, for a while. */
function askWindow(request: WindowCliRequest, sessionId: string, ask: (id: string, sessionId: string, request: WindowCliRequest) => boolean): Promise<CliReply> {
  const id = randomBytes(8).toString('hex')
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish({ ok: false, message: 'oyakata: the app did not answer' }), request.kind === 'session-new' ? START_WAIT_MS : ANSWER_MS)
    const finish = (reply: CliReply) => {
      clearTimeout(timer)
      waiting.delete(id)
      resolve(reply)
    }
    waiting.set(id, finish)
    if (!ask(id, sessionId, request)) finish({ ok: false, message: 'oyakata: the app window is not open' })
  })
}

/** The window's answer to a request from `handleCli`. */
export function cliAnswered(id: unknown, reply: unknown): void {
  const finish = typeof id === 'string' ? waiting.get(id) : undefined
  const r = reply as Partial<CliReply> | null
  if (finish) finish({ ok: r?.ok === true, message: typeof r?.message === 'string' ? r.message : 'oyakata: no answer', ...(typeof r?.started === 'string' ? { started: r.started } : {}) })
}
