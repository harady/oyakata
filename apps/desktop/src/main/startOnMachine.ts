// Sessions started on another machine, in the session host there, or taken up from it: their terminals and
// their chats. Those of this computer are started in sessionRuntime.ts, which follows both to their end.

import { app } from 'electron'
import { asksTrustForTerminal, trustedAround, CLI_BIN_VAR, isPlaceIn, quoteShellArg, commandWords, SKIPPING_NOT_ALLOWED, acpAgentArgs, acpCommandLine, CLAUDE_FILE_CHECKPOINTS_ENV, claudeHookSettings, HOOK_TOKEN_VAR, claudeCarriedStart, claudeStreamArgs, FOLDER_NOT_TRUSTED, folderTrustedHere, isCustomAgentId, isValidVendorSessionId, worktreeLabel, type ClaudeStreamStart, codexFarRelays, type FarRelays, apiKeysIn, KEY_IN_COMMAND, withCodexProcessOfItsOwn } from '@oyakata/core'
import type { SpawnReply, SpawnRequest, StatusSource } from '../shared/api'
import { noteGoOnTurn, savedSettings, sessionById } from './appState'
import { claudeWroteOn } from './chatWatch'
import { CODEX_CHAT_ARGS } from './codexChatArgs'
import { terminalTrusted } from './folderTrust'
import { codexSessions, unconfirmedCodex } from './mainContext'
import { giveEarlyKeys } from './earlyKeysHeld'
import { adoptOnMachine, machineHookKeys, runsOnMachine, spawnOnMachine, type Terminal } from './sessionHost'
import { farTrustRecordPlaces, madeFarWorktree, missingFarFolders, pathsThere } from './farWorktrees'
import { farClaudeSettings, farCliEnv, farCliFiles, machinePlace, machineTerminal, machineWindowsTerminal, withFarCliCommand, withFarCliPath } from './machineSessions'
import { machineName } from './farConversations'
import { farSessionCurrent, meantFor, noteStartedThere, noteTakenUpThere, timesReplaced } from './machineIdentity'
import { machineEnv, machineHelper, machineProgram, machineSaidWho, machineSystem, putMachineFiles, readyMachine } from './machineReady'
import { hookEndpoints } from '../host/hookServer'
import type { Machine } from './machineStart'
import type { HostSpawn } from '../shared/hostProtocol'
import { userEnv, withFarCodexHooks } from './sessionHooks'
import { acpStartOf, codexStreamProblem, endLeft, notStarted, type RunTerminal, startForbidden, STOPPED_FIRST, stopsFromNow } from './startParts'
import { drawnFromBefore } from './viewers'

/** What starts sessions on another machine; `runTerminal` follows each once it runs. */
export function createStartsOnMachine(runTerminal: RunTerminal) {
  /**
   * The host on `machine` made ready and reached (one of an earlier version replaced when
   * `replace`); or why not, as a session's pane says it, and when replacing it would end the
   * sessions it runs, how many, for the pane to ask.
   */
  async function reachFor(machine: Machine, replace = false): Promise<Extract<SpawnReply, { ok: false }> | null> {
    const reached = await readyMachine(machine, replace)
    if (reached.ok) return null
    if (!reached.replacing) return { ok: false, error: `${machine.name}: ${reached.error}` }
    return {
      ok: false,
      error: `The session host on ${machine.name} must be replaced first, which ends its ${reached.replacing.sessions} sessions: ${reached.replacing.why}`,
      replacing: { machine: machine.name, sessions: reached.replacing.sessions },
    }
  }

  /**
   * Throws unless the machine that answers now is the one what is started was meant for (see
   * SpawnRequest.replacedSeen), once it has said who it is: asked once it is reached, before files are sent there, and as it starts.
   */
  async function onlyThere(req: SpawnRequest, machine: Machine): Promise<void> {
    if (req.replacedSeen === undefined) return
    const name = machineName(machine)
    if (!(await machineSaidWho(name))) throw new Error(`${machine.name} is not reached`)
    if (timesReplaced(name) !== req.replacedSeen) throw new Error(`${machine.name}: another machine answers to this name now, so nothing was started.`)
  }

  /** A session's files put there: their folder, or null when they could not be written. */
  async function putThere(req: SpawnRequest, machine: Machine, files: Parameters<typeof putMachineFiles>[2]): Promise<string | null> {
    await onlyThere(req, machine)
    return putMachineFiles(machine, req.sessionId, files).catch(() => null)
  }

  /**
   * Why a session does not start on a machine that is reached: its worktree there is gone, which its
   * pane offers to make again, or for a chat (`folderToo`), the folder it starts in. A terminal there
   * says that itself. Not known in time, it is taken to be there, as one here is.
   */
  async function folderGoneThere(req: SpawnRequest, machine: Machine, folderToo: boolean): Promise<Extract<SpawnReply, { ok: false }> | null> {
    const tree = sessionById(req.sessionId)?.worktree?.path
    const path = tree && isPlaceIn(req.cwd, tree) ? tree : folderToo ? req.cwd : null
    if (!path) return null
    const late = new Promise<string[]>((done) => setTimeout(() => done([]), 3000).unref())
    // One just reached says nothing of its folders before its environment is known.
    const asked = machineEnv(machine).then(() => missingFarFolders([path])).catch((): string[] => [])
    return (await Promise.race([asked, late])).length ? { ok: false, error: `The folder is not there: ${path}` } : null
  }

  /**
   * The hooks of a Claude Code session on another machine, by a host that takes their token in a
   * header: the settings there name only the variable it is in (HOOK_TOKEN_VAR), whose value the
   * session is given; null without such a host, and a terminal there then tells no status.
   */
  function farHooks(machine: Machine, sessionId: string): { settings: Record<string, unknown>; env: Record<string, string> } | null {
    const keys = machineHookKeys(machine)
    if (!keys?.byHeader) return null
    const endpoints = hookEndpoints(keys)
    return {
      settings: claudeHookSettings(endpoints.headerEndpointFor(sessionId), true, HOOK_TOKEN_VAR),
      env: { [HOOK_TOKEN_VAR]: endpoints.headerTokenFor(sessionId) },
    }
  }

  /**
   * The relays of a Codex session on another machine (see codexFarRelays), run by the Node the host
   * runs on there, and the token they send, given in a variable; null without a host that takes it
   * in a header, and the terminal then tells its status from what it prints.
   */
  function farCodexRelays(machine: Machine, sessionId: string, windows: boolean, home: string | undefined): { relays: FarRelays; env: Record<string, string> } | null {
    const keys = machineHookKeys(machine)
    const helper = machineHelper(machine)?.[0]
    if (!keys?.byHeader || !helper || (windows && !home)) return null
    const endpoints = hookEndpoints(keys)
    const node = windows ? `${home!.replace(/\\+$/, '')}\\${helper}` : helper
    const relays = codexFarRelays(endpoints.headerEndpointFor(sessionId), windows ? 'win32' : 'linux', node, HOOK_TOKEN_VAR)
    return relays && { relays, env: { ...relays.env, [HOOK_TOKEN_VAR]: endpoints.headerTokenFor(sessionId) } }
  }

  /**
   * Starts a session's terminal on another machine, in its session host there (see machineSessions.ts):
   * the one its host runs for it still, if any and it is that machine still; else a new one, in the
   * user's login shell there.
   * Claude Code is given its hooks there, by a host that takes them (see farHooks); else, and for
   * other agents, its status is read from what it prints.
   */
  async function startOnMachine(req: SpawnRequest, far: { machine: Machine; path: string }): Promise<SpawnReply> {
    // Read as it would start there, as a chat's is.
    if (req.vendor !== 'shell' && req.command.trim() && startForbidden(req, commandWords(req.command), req.cwd)) return { ok: false, error: SKIPPING_NOT_ALLOWED }
    const stop = stopsFromNow(req.sessionId)
    const stillTrusted = trustThere(far.machine)
    const unreached = await reachFor(far.machine, req.replaceHost === true)
    if (unreached) return unreached
    if (stop.stopped()) return STOPPED_FIRST
    try {
      await onlyThere(req, far.machine)
      let command = req.vendor === 'shell' ? '' : req.command
      // A setup command runs only in the worktree the app made for it.
      const setup = req.vendor === 'shell' && req.setupCommand?.trim() && req.worktreeSetup ? madeFarWorktree(req.worktreeSetup.root, req.worktreeSetup.path, req.worktreeSetup.branch) : null
      if (req.vendor === 'shell' && req.setupCommand && !(setup && isPlaceIn(req.cwd, setup.path))) return { ok: false, error: 'Not a worktree of a session' }
      const { root, path } = setup ? pathsThere(setup) : { root: '', path: '' }
      const run = setup ? { command: req.setupCommand!, env: { OYAKATA_ROOT_PATH: root, OYAKATA_WORKTREE_PATH: path, OYAKATA_WORKTREE_NAME: worktreeLabel(setup) } } : undefined
      const windows = machineSystem(far.machine) === 'win32'
      // What runs on the person's trust waits till that machine has said who it is.
      const onTrust = !!run || (!!command.trim() && asksTrustForTerminal(req.vendor))
      const env = windows || onTrust ? await machineEnv(far.machine) : {}
      // Its hooks' settings, written there, joined with those its command gives (see farClaudeSettings).
      const hooks = req.vendor === 'claude' && command.trim() ? farHooks(far.machine, req.sessionId) : null
      const ours = hooks ? { ...hooks.settings, ...(req.fastMode !== undefined ? { fastMode: req.fastMode } : {}) } : null
      const settings = ours ? farClaudeSettings(commandWords(command), ours) : null
      // The `oyakata` command, for what runs there (see farCli.ts in @oyakata/core): not for a setup command,
      // nor a shell alone on Linux, which has it only once its profile is read (see withFarCliCommand).
      const cliKeys = run || (!windows && !command.trim()) ? null : machineHookKeys(far.machine)
      const helper = machineHelper(far.machine)
      // Codex's hooks there post through relays put beside its session's files.
      const codex = req.vendor === 'codex' && command.trim() ? farCodexRelays(far.machine, req.sessionId, windows, env.USERPROFILE) : null
      const files = { ...(settings ? { 'claude-settings.json': { text: JSON.stringify(settings, null, 2) } } : {}), ...(cliKeys && helper ? farCliFiles() : {}), ...(codex?.relays.files ?? {}) }
      // Where they cannot be written there (a full disk), it starts without them: no command, and its status from what it prints.
      const folder = Object.keys(files).length ? await putThere(req, far.machine, files) : null
      const claudeHooked = !!settings && !!folder
      if (claudeHooked) command = `${command} --settings ${quoteShellArg(`${folder}/claude-settings.json`, windows ? 'win32' : 'linux')}`
      const codexHooked = codex && folder ? withFarCodexHooks(command, folder, codex.relays, windows ? 'win32' : 'linux') : null
      if (codexHooked) command = codexHooked.command
      else if (req.vendor === 'codex' && command.trim()) command = withCodexProcessOfItsOwn(command, windows ? 'win32' : 'linux')
      const farEnv = windows ? env : null
      const cli = cliKeys && helper && folder ? farCliEnv({ sessionId: req.sessionId, url: hookEndpoints(cliKeys).cliEndpoint(req.sessionId), folder, helper, windows, home: farEnv?.USERPROFILE }) : null
      // Known once it is reached: a Windows machine runs it in PowerShell, with its own variables.
      const made = farEnv
        ? machineWindowsTerminal(far.path, command, req, app.getVersion(), cli ? withFarCliPath({ ...farEnv, ...cli }, cli[CLI_BIN_VAR]!) : farEnv, helper, run)
        : machineTerminal(far.path, cli ? withFarCliCommand(command) : command, req, app.getVersion(), run)
      if (cli && !farEnv) made.env = { ...made.env, ...cli }
      const hooked = claudeHooked && hooks ? { env: hooks.env, statusSource: 'hooks' as const } : codex && codexHooked ? { env: codex.env, statusSource: codexHooked.statusSource } : null
      const spawn = hooked ? { ...made, env: { ...made.env, ...hooked.env }, statusSource: hooked.statusSource } : made
      const trusted = async (): Promise<boolean> => stillTrusted() && (req.folderTrusted || (await terminalTrusted(savedSettings(), req.vendor, req.cwd)))
      // What its host runs still is taken up once that machine has said who it is: only then is this waited for.
      const runs = runsOnMachine(far.machine, req.sessionId)
      if (runs) {
        await machineEnv(far.machine)
        if (!(await machineSaidWho(machineName(far.machine)))) throw new Error(`${far.machine.name} is not reached`)
      }
      // What another machine by the same name says it runs is taken up only on the person's word, as a start is;
      // where the app does not ask for it (a shell, an agent that asks by itself), it starts anew instead.
      const current = farSessionCurrent(req.sessionId, machineName(far.machine))
      if (onTrust && !run && !current && !(await trusted())) return { ok: false, error: FOLDER_NOT_TRUSTED }
      const found = runs && (current || (onTrust && !run)) ? adoptOnMachine(far.machine, req.sessionId, spawn.statusSource ?? 'none') : null
      if (!found && onTrust && !stillTrusted()) return { ok: false, error: run ? `${far.machine.name}: another machine answers to this name now, so the setup command was not run.` : FOLDER_NOT_TRUSTED }
      if (!found && !req.folderTrusted && !(await terminalTrusted(savedSettings(), req.vendor, req.cwd))) return { ok: false, error: FOLDER_NOT_TRUSTED }
      if (!found && isCustomAgentId(req.vendor) && apiKeysIn(req.command).length) return { ok: false, error: KEY_IN_COMMAND }
      const gone = found ? null : await folderGoneThere(req, far.machine, false)
      if (gone) return gone
      if (!found) await onlyThere(req, far.machine)
      const replacedBefore = timesReplaced(machineName(far.machine))
      // Its hooks' permission questions are held as a Codex session's are, once it is known to start.
      if (codexHooked) codexSessions.add(req.sessionId)
      const p = found ?? (await spawnOnMachine(far.machine, req.sessionId, spawn))
      if (found) noteTakenUpThere(req.sessionId)
      else {
        noteStartedThere(req.sessionId, replacedBefore, onTrust)
        // Cut off on the machine before: it is not asked to go on on this one, nor after another start of the app.
        if (meantFor(req.sessionId, machineName(far.machine), 0, true) === 'another') noteGoOnTurn(req.sessionId, true)
      }
      if (stop.ends(p)) return STOPPED_FIRST
      if (found) drawnFromBefore(req.sessionId)
      runTerminal(found ? { ...req, adopt: true } : req, p, spawn.statusSource ?? 'none')
      if (found) giveEarlyKeys(req.sessionId)
      return { ok: true, statusSource: spawn.statusSource ?? 'none' }
    } catch (err) {
      codexSessions.delete(req.sessionId)
      return notStarted(err)
    }
  }

  /**
   * Whether what was trusted on `machine` still is, asked once it has said who it is: another one that
   * answers to its name is not the one the person was asked about, nor the one the page took it for.
   */
  function trustThere(machine: Machine): () => boolean {
    const before = timesReplaced(machineName(machine))
    return () => process.env.OYAKATA_TRUST_ALL_FOLDERS === '1' || timesReplaced(machineName(machine)) === before
  }

  /** Whether the person said here that a chat's folder on another machine is trusted: the agent's own record is there, and not read. */
  const saidTrusted = (req: SpawnRequest): boolean => process.env.OYAKATA_TRUST_ALL_FOLDERS === '1' || !!req.folderTrusted || folderTrustedHere(savedSettings(), req.cwd)

  /** A chat its host there runs still goes on here, unless it was stopped meanwhile. */
  function goesOnThere(req: SpawnRequest, p: Terminal, stop: ReturnType<typeof stopsFromNow>): SpawnReply {
    if (stop.ends(p)) return STOPPED_FIRST
    noteTakenUpThere(req.sessionId)
    runTerminal({ ...req, adopt: true }, p, 'hooks')
    return { ok: true, statusSource: 'hooks' }
  }

  /**
   * What every chat on `machine` begins with: it is reached, has said who it is, its environment is known
   * and its folder is trusted. Then `start` goes on with it; else what this answers says why not.
   */
  async function onceReached(req: SpawnRequest, machine: Machine, start: (env: Record<string, string>, stop: ReturnType<typeof stopsFromNow>) => Promise<SpawnReply>): Promise<SpawnReply> {
    const stop = stopsFromNow(req.sessionId)
    const stillTrusted = trustThere(machine)
    const unreached = await reachFor(machine, req.replaceHost === true)
    if (unreached) return unreached
    try {
      await onlyThere(req, machine)
      const env = await machineEnv(machine)
      if (!stillTrusted()) return { ok: false, error: FOLDER_NOT_TRUSTED }
      return await start(env, stop)
    } catch (err) {
      return notStarted(err)
    }
  }

  /** A chat's environment there: the person's programs', with the `oyakata` command where its files were put (`folder`). */
  function chatEnv(req: SpawnRequest, machine: Machine, env: Record<string, string>, keys: ReturnType<typeof machineHookKeys>, helper: ReturnType<typeof machineHelper>, folder: string | null): Record<string, string> {
    if (!keys || !helper || !folder) return env
    const windows = machineSystem(machine) === 'win32'
    const cli = farCliEnv({ sessionId: req.sessionId, url: hookEndpoints(keys).cliEndpoint(req.sessionId), folder, helper, windows, home: env.USERPROFILE })
    if (!cli) return env
    return withFarCliPath({ ...env, ...cli }, cli[CLI_BIN_VAR]!, windows ? ';' : ':')
  }

  /** Starts a chat's agent there; null when it was stopped before that or meanwhile. */
  async function startThere(req: SpawnRequest, machine: Machine, stop: ReturnType<typeof stopsFromNow>, spawn: HostSpawn): Promise<Terminal | null> {
    await onlyThere(req, machine)
    if (stop.stopped()) return null
    const replacedBefore = timesReplaced(machineName(machine))
    const p = await spawnOnMachine(machine, req.sessionId, spawn, 'pipe')
    noteStartedThere(req.sessionId, replacedBefore)
    return stop.ends(p) ? null : p
  }

  /**
   * A chat on another machine: Claude Code, run there in its stream mode, with the environment the
   * person's programs have there. Its hooks post to the host there, which passes them on: its
   * settings file with their addresses is written there. Its conversation is read there (see chatWatch.ts).
   */
  async function startStreamOnMachine(req: SpawnRequest, far: { machine: Machine; path: string }): Promise<SpawnReply> {
    if (!req.stream) return { ok: false, error: 'Not started as a chat' }
    if (req.vendor === 'codex') return startCodexServerOnMachine(req, far)
    if (acpAgentArgs(req.vendor)) return startAcpOnMachine(req, far)
    if (req.vendor !== 'claude') return { ok: false, error: 'This agent does not run as a chat' }
    // Claude Code's own record of the folders trusted is there, and not read: the folder is asked about here.
    if (!saidTrusted(req)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    const words = commandWords(req.command.trim() || 'claude')
    let stream: ClaudeStreamStart = req.stream
    // Nothing that holds a path of this computer (settings, MCP, the guide), nor what only some
    // versions take: its version there is not asked.
    const plainArgs = claudeStreamArgs({ ...req.stream, showThinking: false, promptSuggestions: false })
    if (startForbidden(req, [...words, ...plainArgs], req.cwd)) return { ok: false, error: SKIPPING_NOT_ALLOWED }
    return onceReached(req, far.machine, async (env, stop) => {
      // The one its host there runs for it still (the app was closed, or the connection gone) is taken
      // up, as a Codex chat there is: a turn under way goes on, rather than being cut off to start again.
      const found = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (found) return goesOnThere({ ...req, stream: {} }, found, stop)
      const gone = await folderGoneThere(req, far.machine, true)
      if (gone) return gone
      // Moved there with its conversation in a file (see workLocation.ts), which is gone on from only while it
      // has no record of its own there: begun from the file again, what was said there since would be left out.
      if (stream.carried && stream.resume) {
        const wrote = await claudeWroteOn(far.machine, stream.resume)
        if (wrote === null) return { ok: false, error: 'Whether the conversation went on there could not be read. Try again.' }
        if (!wrote) stream = claudeCarriedStart({ ...stream, carried: stream.carried })
      }
      // Started without a shell: on Windows, what npm's `.cmd` starts is found there.
      const program = await machineProgram(far.machine, words)
      // Without the host's hooks there (an older host), its status is told by what it does.
      const keys = machineHookKeys(far.machine)
      // By a host that takes it so, its hooks' token is in a variable, not in the file there.
      const hooks = farHooks(far.machine, req.sessionId)
      let settingsFile: string | undefined
      let withCli = env
      if (keys) {
        const ours: Record<string, unknown> = hooks?.settings ?? claudeHookSettings(hookEndpoints(keys).endpointFor(req.sessionId))
        if (req.fastMode !== undefined) ours.fastMode = req.fastMode
        const settings = farClaudeSettings(words, ours)
        // With the `oyakata` command, for the commands it runs there (see farCli.ts in @oyakata/core).
        const helper = machineHelper(far.machine)
        const files = { ...(settings ? { 'claude-settings.json': { text: JSON.stringify(settings, null, 2) } } : {}), ...(helper ? farCliFiles() : {}) }
        // Where they cannot be written there (a full disk), it starts without them, as a terminal does.
        const folder = Object.keys(files).length ? await putThere(req, far.machine, files) : null
        if (settings && folder) settingsFile = `${folder}/claude-settings.json`
        withCli = chatEnv(req, far.machine, env, keys, helper, folder)
      }
      const statusSource: StatusSource = settingsFile ? 'hooks' : 'activity'
      const streamArgs = claudeStreamArgs({ ...stream, ...(settingsFile ? { settingsFile } : {}), showThinking: false, promptSuggestions: false })
      const p = await startThere(req, far.machine, stop, { file: program.file, args: [...program.args, ...streamArgs], cols: 0, rows: 0, cwd: far.path, env: { ...withCli, ...userEnv(req.env), ...CLAUDE_FILE_CHECKPOINTS_ENV, ...(settingsFile && hooks ? hooks.env : {}) }, statusSource })
      if (!p) return STOPPED_FIRST
      runTerminal(req, p, statusSource)
      return { ok: true, statusSource }
    })
  }

  /**
   * A Codex chat on another machine: `codex app-server` run there, spoken to from here as one here
   * is (see startCodexServer), with the environment the person's programs have there. Its
   * conversation is read there (see chatWatch.ts). Nothing that holds a path of this computer is
   * given: no folders to write in, and no guide.
   */
  async function startCodexServerOnMachine(req: SpawnRequest, far: { machine: Machine; path: string }): Promise<SpawnReply> {
    const wrong = codexStreamProblem(req)
    if (wrong) return wrong
    // Codex's own record of the folders it knows is there, and not read: the folder is asked about here.
    if (!saidTrusted(req)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    const words = commandWords(req.command.trim() || 'codex')
    return onceReached(req, far.machine, async (env, stop) => {
      // The one its host there runs for it still (the app was closed meanwhile) is taken up, as a
      // terminal there is: its thread goes on (see retainedCodexThread), with what it asked asked again.
      const found = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (found) return goesOnThere(req, found, stop)
      const gone = await folderGoneThere(req, far.machine, true)
      if (gone) return gone
      // Started without a shell: on Windows, what npm's `.cmd` starts is found there.
      const program = await machineProgram(far.machine, words)
      // With the `oyakata` command, for the commands it runs there (see farCli.ts in @oyakata/core).
      const keys = machineHookKeys(far.machine)
      const helper = machineHelper(far.machine)
      // Where the command cannot be put there (a full disk, say), the chat starts without it.
      const folder = keys && helper ? await putThere(req, far.machine, farCliFiles()) : null
      const workspaceIfTrusted = req.stream?.workspaceIfTrusted && !req.stream.resume && !req.stream.fork && (req.folderTrusted || folderTrustedHere(savedSettings(), req.cwd))
        ? await farTrustRecordPlaces(req.cwd) : undefined
      if (stop.stopped()) return STOPPED_FIRST
      const p = await startThere(req, far.machine, stop, { file: program.file, args: [...program.args, ...CODEX_CHAT_ARGS], cols: 0, rows: 0, cwd: far.path, env: { ...chatEnv(req, far.machine, env, keys, helper, folder), ...userEnv(req.env) }, statusSource: 'hooks', protocol: 'codex-app-server' })
      if (!p) return STOPPED_FIRST
      unconfirmedCodex.delete(req.sessionId)
      runTerminal(req, p, 'hooks', {
        cwd: far.path,
        ...(req.stream?.options ? { options: req.stream.options } : {}),
        ...(req.stream?.resume ? { resume: req.stream.resume } : {}),
        ...(req.stream?.fork ? { fork: req.stream.fork } : {}),
        ...(req.stream?.beforeTurn ? { beforeTurn: req.stream.beforeTurn } : {}),
        version: app.getVersion(),
        far: true,
        // The folders as they are written there. Whether this one has settings of its own is for Codex there to say.
        folderTrust: [...new Set([far.path, ...trustedAround(savedSettings(), req.cwd).flatMap((folder) => machinePlace(folder)?.path ?? [])])],
        ...(workspaceIfTrusted !== undefined ? { workspaceIfTrusted } : {}),
      })
      return { ok: true, statusSource: 'hooks' }
    })
  }

  /**
   * A chat with an ACP agent on another machine: its ACP command run there, spoken to from here as
   * one here is (see startAcp), with the environment the person's programs have there. Nothing that
   * holds a path of this computer is given, and what it asks to read or write is declined as here.
   * Of an agent added in the settings its chat command goes there, as its command does for a terminal:
   * not the variables set for it here, and not with an API key in it.
   */
  async function startAcpOnMachine(req: SpawnRequest, far: { machine: Machine; path: string }): Promise<SpawnReply> {
    const line = acpCommandLine(req.vendor, req.command, req.stream?.options)
    if (!line) return { ok: false, error: 'This agent does not run as a chat' }
    const own = isCustomAgentId(req.vendor)
    if (own && apiKeysIn(line.command).length) return { ok: false, error: KEY_IN_COMMAND }
    const { resume, fork } = req.stream ?? {}
    if (fork !== undefined && (!isValidVendorSessionId(fork) || resume)) return { ok: false, error: 'Invalid conversation to fork' }
    // The agent's own record of the folders trusted is there, and not read: the folder is asked about here.
    if (!saidTrusted(req)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    return onceReached(req, far.machine, async (env, stop) => {
      // One its host there runs for it still is not taken up halfway, as here (see adoptSession).
      const left = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (left) await endLeft(left)
      const gone = await folderGoneThere(req, far.machine, true)
      if (gone) return gone
      // Started without a shell: on Windows, what npm's `.cmd` starts is found there.
      // One added in the settings is looked for on any system: the page cannot say before that it is not there.
      const program = await machineProgram(far.machine, commandWords(line.command), own)
      const p = await startThere(req, far.machine, stop, { file: program.file, args: [...program.args, ...line.args], cols: 0, rows: 0, cwd: far.path, env: { ...env, ...line.env, ...userEnv(req.env) }, statusSource: 'hooks', protocol: 'acp' })
      if (!p) return STOPPED_FIRST
      runTerminal(req, p, 'hooks', null, { ...acpStartOf(req, far.path), far: true })
      return { ok: true, statusSource: 'hooks' }
    })
  }

  return { startOnMachine, startStreamOnMachine }
}
