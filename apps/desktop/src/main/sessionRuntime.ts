import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { allowsSkippingPermissions, asksTrustForTerminal, CLI_BIN_VAR, isPlaceIn, CLAUDE_FOLDERS_MEMORY_ENV, claudeWordsSkipPermissions, folderArgs, quoteShellArg, terminalTakesFolders, commandWords, SKIPPING_NOT_ALLOWED, acpAgentArgs, acpCommandLine, acpLoadMode, acpSessionConfig, acpSessionMode, CLAUDE_FILE_CHECKPOINTS_ENV, claudeHookSettings, HOOK_TOKEN_VAR, claudeOffersSuggestions, claudeShowsThinking, claudeCarriedStart, claudeStreamArgs, FOLDER_NOT_TRUSTED, folderTrustedHere, isHere, isClaudeProgram, isCustomAgentId, isValidVendorSessionId, parseState, projectKey, readAgentEndedMark, sessionsInLayout, suggestsPrompts, terminalEnv, vendorById, worktreeLabel, type ClaudeStreamEvent, type ClaudeStreamStart, codexFarRelays, type FarRelays, apiKeysIn, KEY_IN_COMMAND, applyStatePatch, type CodexNextTurn, type LaunchOptions, type StatePatch } from '@oyakata/core'
import type { SpawnReply, SpawnRequest, StatusSource } from '../shared/api'
import { noteAgentStarted } from './agentsStarted'
import { acpEnded, type AcpStart, acpStarted } from './acpSessions'
import { forgetApprovalAgent, pendingApprovals, releaseSession } from './approvals'
import { openScheduleAsks, releaseScheduleHere } from './scheduleHere'
import { releaseSecrets } from './secrets'
import { releaseBrowser } from './agentBrowser'
import { agentsWorkingChanged, appState, isWorkingStatus, keepState, noteGoOnTurn, noteRanOn, noteWorking, savedSettings, sessionAccountFolder, sessionById } from './appState'
import { notePrompt, noteStatus } from './attention'
import { botOfSession } from './bots'
import { claudeWrote } from './chatRead'
import { claudeWroteOn, refreshChatFolders } from './chatWatch'
import { streamEnded, streamGiveAgain, streamStarted } from './claudeStreamSessions'
import { claudeVersion } from './claudeVersion'
import { codexServerEnded, type CodexServerStart, codexServerStarted } from './codexAppServerSessions'
import { stopWatchingCodexSession, watchCodexSession } from './codexSessions'
import { closeSideChat } from './sideChats'
import { folderTrusted, personTrusted, previewTrusted, terminalTrusted, TRUST_FIRST } from './folderTrust'
import { startsInMadeFolder } from './madeFolders'
import { foldersRefused, giveFolders } from './givenFolders'
import { stopWatchingGrok } from './grokWatch'
import { sessionEndedForKeepAwake } from './keepAwake'
import { botTurnEvent } from './botWakes'
import { agentInfoSaid, claudeSessions, codexSessions, endedAgents, ending, exitedSessions, lastAgentInfo, markTails, movingSessions, openWindows, ptys, send, sendStatePatch, sessionFolders, starting, statuses, statusSources, stops, terminalSizes, terminalWindows, unconfirmedCodex, viewers, waitingForTrust } from './mainContext'
import { mobileChanged } from './mobile'
import { limitEvent, limitSeen } from './sessionLimits'
import { previewProjectRoot } from './pathChecks'
import { pipeCommand, wordsCommand } from './pipeCommand'
import { previewStart } from './previewStart'
import { previewAddress, projectPreviewLaunch } from './projectPreviews'
import { keepForReturn, noLongerAway, reconnecting, startMachineBack, type AwaySession } from './machineBack'
import { adoptOnMachine, adoptTerminal, agentEndedOnMachine, endFound, foundTerminal, hostHookKeys, machineHookKeys, runsOnMachine, spawnOnMachine, spawnPipe, spawnTerminal, type Terminal } from './sessionHost'
import { madeFarWorktree, missingFarFolders, pathsThere } from './farWorktrees'
import { endReturnsOf } from './signInReturns'
import { farClaudeSettings, farCliEnv, farCliFiles, machinePlace, machineTerminal, machineWindowsTerminal, withFarCliCommand, withFarCliPath } from './machineSessions'
import { machineName } from './farConversations'
import { farSessionCurrent, meantFor, noteStartedThere, noteTakenUpThere, timesReplaced } from './machineIdentity'
import { machineEnv, machineHelper, machineProgram, machineSaidWho, machineSystem, putMachineFiles, readyMachine } from './machineReady'
import { hookEndpoints } from '../host/hookServer'
import type { Machine } from './machineStart'
import { mailSessionStopped, mailStatusChanged, mailTakenUp } from './sessionMail'
import { noteSideloadRefused, saysSideloadRefused, SIDELOAD_WORDS_MAX, sideloadRefused } from './claudeSideload.ts'
import { AGENT_VENDORS, codexGuidePointer, hookSetup, lastContext, lastStatusLine, onStatusLine, removeHookSettings, sessionEnvWithCli, sessionHooksDir, userEnv, withAgentGuide, withFarCodexHooks, withStatusHooks } from './sessionHooks'
import { quitState } from './quit'
import { shellFor, withoutShell } from './shellLaunch'
import { recordCodexRateLimits } from './usage'
import { noteTerminalOutput } from './terminalHistory'
import { terminalOutput } from './viewers'
import { sameFolder, worktreeForSetup } from './worktrees'

/** Junie's own variable: the folder is trusted for this run. https://junie.jetbrains.com/docs/environment-variables.html */
const JUNIE_TRUST = 'JUNIE_TRUST_PROJECT'

/** Why an agent left running was not taken up, when nothing is wrong: its page starts it at once, loading its conversation. */
export const STARTED_AGAIN = 'Started again'

export function stopCodexProcess(p: Terminal): Promise<boolean> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), 5000)
    p.onExit(() => {
      clearTimeout(timer)
      done(true)
    })
    p.kill()
  })
}

/** Ends an agent that was left running, and waits for it to end, up to a limit. */
function endLeft(p: Terminal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, 5000)
    p.onExit(() => {
      clearTimeout(timer)
      done()
    })
    p.kill()
  })
}

/** Starts sessions, or takes them up from the session host, and follows them to their end. */
export function createSessionRuntime() {
  /**
   * An earlier version of the app cleared away the settings files of sessions it left running:
   * written again, as a running agent's status line and hooks run scripts there.
   */
  async function restoreHookSettings(req: SpawnRequest, viaHost: boolean): Promise<void> {
    // A Codex chat has no such files.
    if (!viaHost || !(req.vendor === 'claude' || (req.vendor === 'codex' && !req.stream))) return
    if (existsSync(sessionHooksDir(req.sessionId))) return
    await hookSetup.oldSettingsCleared
    try {
      withStatusHooks({ ...req, command: req.command.trim() || req.vendor })
    } catch (err) {
      console.warn(`Oyakata could not write the settings of ${req.sessionId} again:`, err)
    }
  }

  /** Takes up the terminal a session host left running for the session, as it runs. */
  async function adoptSession(req: SpawnRequest): Promise<SpawnReply> {
    const stopped = stops.get(req.sessionId) ?? 0
    // Its hooks post to the session host's endpoint, which outlived the app: they reach it still.
    const viaHost = !!hostHookKeys() && process.env.OYAKATA_STATUS_SOURCE !== 'activity'
    const fallbackSource: StatusSource = !AGENT_VENDORS.has(req.vendor) ? 'none' : viaHost && (req.vendor === 'claude' || req.vendor === 'codex') ? 'hooks' : 'activity'
    const got = await adoptTerminal(req.sessionId, fallbackSource)
    if (!got) return { ok: false, error: 'The session is not running any more' }
    const statusSource = got.source
    await restoreHookSettings(req, viaHost)
    if (req.stream && req.vendor === 'codex' && (!got.cwd || !sameFolder(got.cwd, req.cwd))) {
      await stopCodexProcess(got.terminal)
      return { ok: false, error: 'The saved conversation is in a different folder' }
    }
    if ((stops.get(req.sessionId) ?? 0) !== stopped) {
      got.terminal.kill()
      return { ok: false, error: 'Stopped before it started' }
    }
    // An ACP agent is not taken up halfway (what was asked and said before is not known here):
    // it is ended, and the session starts again, loading its conversation, which replays it.
    if (req.stream && acpAgentArgs(req.vendor)) {
      await endLeft(got.terminal)
      return { ok: false, error: STARTED_AGAIN }
    }
    // Told to the page again; what the agent was started with stays.
    giveFolders(req, !!req.stream || terminalTakesFolders(req.vendor))
    if (viaHost && req.vendor === 'claude') claudeSessions.add(req.sessionId)
    if (viaHost && req.vendor === 'codex') codexSessions.add(req.sessionId)
    runTerminal(req, got.terminal, statusSource)
    if (got.agentEnded && !req.stream) endedAgents.add(req.sessionId)
    return { ok: true, statusSource }
  }

  /**
   * Claude Code whose command would start it in Bypass permissions, when Settings forbid that, is
   * not started: its pane says why. The mode it reports once running is checked too (see App.tsx),
   * for what its words cannot show (a script that adds the flag, say).
   */
  function startForbidden(req: SpawnRequest, words: readonly string[], cwd: string): boolean {
    if (req.vendor !== 'claude' || allowsSkippingPermissions(savedSettings())) return false
    const read = (value: string): unknown => {
      try {
        return JSON.parse(value.trim().startsWith('{') ? value : readFileSync(resolve(cwd, value), 'utf8'))
      } catch {
        return undefined
      }
    }
    return claudeWordsSkipPermissions(words, read)
  }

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
    const stopped = stops.get(req.sessionId) ?? 0
    const stillTrusted = trustThere(far.machine)
    const unreached = await reachFor(far.machine, req.replaceHost === true)
    if (unreached) return unreached
    if ((stops.get(req.sessionId) ?? 0) !== stopped) return { ok: false, error: 'Stopped before it started' }
    try {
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
      const folder = Object.keys(files).length ? await putMachineFiles(far.machine, req.sessionId, files).catch(() => null) : null
      const claudeHooked = !!settings && !!folder
      if (claudeHooked) command = `${command} --settings ${quoteShellArg(`${folder}/claude-settings.json`, windows ? 'win32' : 'linux')}`
      const codexHooked = codex && folder ? withFarCodexHooks(command, folder, codex.relays, windows ? 'win32' : 'linux') : null
      if (codexHooked) command = codexHooked.command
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
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(found ? { ...req, adopt: true } : req, p, spawn.statusSource ?? 'none')
      return { ok: true, statusSource: spawn.statusSource ?? 'none' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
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
    if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !req.folderTrusted && !folderTrustedHere(savedSettings(), req.cwd)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    const words = commandWords(req.command.trim() || 'claude')
    let stream: ClaudeStreamStart = req.stream
    // Nothing that holds a path of this computer (settings, MCP, the guide), nor what only some
    // versions take: its version there is not asked.
    const plainArgs = claudeStreamArgs({ ...req.stream, showThinking: false, promptSuggestions: false })
    if (startForbidden(req, [...words, ...plainArgs], req.cwd)) return { ok: false, error: SKIPPING_NOT_ALLOWED }
    const stopped = stops.get(req.sessionId) ?? 0
    const stillTrusted = trustThere(far.machine)
    const unreached = await reachFor(far.machine, req.replaceHost === true)
    if (unreached) return unreached
    try {
      const env = await machineEnv(far.machine)
      if (!stillTrusted()) return { ok: false, error: FOLDER_NOT_TRUSTED }
      // The one its host there runs for it still (the app was closed, or the connection gone) is taken
      // up, as a Codex chat there is: a turn under way goes on, rather than being cut off to start again.
      const found = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (found) {
        if ((stops.get(req.sessionId) ?? 0) !== stopped) {
          found.kill()
          return { ok: false, error: 'Stopped before it started' }
        }
        noteTakenUpThere(req.sessionId)
        runTerminal({ ...req, adopt: true, stream: {} }, found, 'hooks')
        return { ok: true, statusSource: 'hooks' }
      }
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
      let cli: Record<string, string> | null = null
      if (keys) {
        const ours: Record<string, unknown> = hooks?.settings ?? claudeHookSettings(hookEndpoints(keys).endpointFor(req.sessionId))
        if (req.fastMode !== undefined) ours.fastMode = req.fastMode
        const settings = farClaudeSettings(words, ours)
        // With the `oyakata` command, for the commands it runs there (see farCli.ts in @oyakata/core).
        const helper = machineHelper(far.machine)
        const windows = machineSystem(far.machine) === 'win32'
        const files = { ...(settings ? { 'claude-settings.json': { text: JSON.stringify(settings, null, 2) } } : {}), ...(helper ? farCliFiles() : {}) }
        const folder = Object.keys(files).length ? await putMachineFiles(far.machine, req.sessionId, files) : null
        if (settings) settingsFile = `${folder}/claude-settings.json`
        cli = helper && folder ? farCliEnv({ sessionId: req.sessionId, url: hookEndpoints(keys).cliEndpoint(req.sessionId), folder, helper, windows, home: env.USERPROFILE }) : null
      }
      const statusSource: StatusSource = settingsFile ? 'hooks' : 'activity'
      const streamArgs = claudeStreamArgs({ ...stream, ...(settingsFile ? { settingsFile } : {}), showThinking: false, promptSuggestions: false })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) return { ok: false, error: 'Stopped before it started' }
      const replacedBefore = timesReplaced(machineName(far.machine))
      const p = await spawnOnMachine(
        far.machine,
        req.sessionId,
        { file: program.file, args: [...program.args, ...streamArgs], cols: 0, rows: 0, cwd: far.path, env: { ...(cli ? withFarCliPath({ ...env, ...cli }, cli[CLI_BIN_VAR]!, machineSystem(far.machine) === 'win32' ? ';' : ':') : env), ...userEnv(req.env), ...CLAUDE_FILE_CHECKPOINTS_ENV, ...(settingsFile && hooks ? hooks.env : {}) }, statusSource },
        'pipe',
      )
      noteStartedThere(req.sessionId, replacedBefore)
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, statusSource)
      return { ok: true, statusSource }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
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
    if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !req.folderTrusted && !folderTrustedHere(savedSettings(), req.cwd)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    const words = commandWords(req.command.trim() || 'codex')
    const stopped = stops.get(req.sessionId) ?? 0
    const stillTrusted = trustThere(far.machine)
    const unreached = await reachFor(far.machine, req.replaceHost === true)
    if (unreached) return unreached
    try {
      const env = await machineEnv(far.machine)
      if (!stillTrusted()) return { ok: false, error: FOLDER_NOT_TRUSTED }
      // The one its host there runs for it still (the app was closed meanwhile) is taken up, as a
      // terminal there is: its thread goes on (see retainedCodexThread), with what it asked asked again.
      const found = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (found) {
        if ((stops.get(req.sessionId) ?? 0) !== stopped) {
          found.kill()
          return { ok: false, error: 'Stopped before it started' }
        }
        noteTakenUpThere(req.sessionId)
        runTerminal({ ...req, adopt: true }, found, 'hooks')
        return { ok: true, statusSource: 'hooks' }
      }
      const gone = await folderGoneThere(req, far.machine, true)
      if (gone) return gone
      // Started without a shell: on Windows, what npm's `.cmd` starts is found there.
      const program = await machineProgram(far.machine, words)
      // With the `oyakata` command, for the commands it runs there (see farCli.ts in @oyakata/core).
      const keys = machineHookKeys(far.machine)
      const helper = machineHelper(far.machine)
      const windows = machineSystem(far.machine) === 'win32'
      // Where the command cannot be put there (a full disk, say), the chat starts without it.
      const folder = keys && helper ? await putMachineFiles(far.machine, req.sessionId, farCliFiles()).catch(() => null) : null
      const cli = keys && helper && folder ? farCliEnv({ sessionId: req.sessionId, url: hookEndpoints(keys).cliEndpoint(req.sessionId), folder, helper, windows, home: env.USERPROFILE }) : null
      if ((stops.get(req.sessionId) ?? 0) !== stopped) return { ok: false, error: 'Stopped before it started' }
      const replacedBefore = timesReplaced(machineName(far.machine))
      const p = await spawnOnMachine(
        far.machine,
        req.sessionId,
        { file: program.file, args: [...program.args, 'app-server'], cols: 0, rows: 0, cwd: far.path, env: { ...(cli ? withFarCliPath({ ...env, ...cli }, cli[CLI_BIN_VAR]!, windows ? ';' : ':') : env), ...userEnv(req.env) }, statusSource: 'hooks', protocol: 'codex-app-server' },
        'pipe',
      )
      noteStartedThere(req.sessionId, replacedBefore)
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      unconfirmedCodex.delete(req.sessionId)
      runTerminal(req, p, 'hooks', {
        cwd: far.path,
        ...(req.stream?.options ? { options: req.stream.options } : {}),
        ...(req.stream?.resume ? { resume: req.stream.resume } : {}),
        ...(req.stream?.fork ? { fork: req.stream.fork } : {}),
        ...(req.stream?.beforeTurn ? { beforeTurn: req.stream.beforeTurn } : {}),
        version: app.getVersion(),
        far: true,
      })
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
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
    if (process.env.OYAKATA_TRUST_ALL_FOLDERS !== '1' && !req.folderTrusted && !folderTrustedHere(savedSettings(), req.cwd)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    const stopped = stops.get(req.sessionId) ?? 0
    const stillTrusted = trustThere(far.machine)
    const unreached = await reachFor(far.machine, req.replaceHost === true)
    if (unreached) return unreached
    const stoppedMeanwhile = () => (stops.get(req.sessionId) ?? 0) !== stopped
    try {
      const env = await machineEnv(far.machine)
      if (!stillTrusted()) return { ok: false, error: FOLDER_NOT_TRUSTED }
      // One its host there runs for it still is not taken up halfway, as here (see adoptSession).
      const left = adoptOnMachine(far.machine, req.sessionId, 'hooks')
      if (left) await endLeft(left)
      const gone = await folderGoneThere(req, far.machine, true)
      if (gone) return gone
      // Started without a shell: on Windows, what npm's `.cmd` starts is found there.
      // One added in the settings is looked for on any system: the page cannot say before that it is not there.
      const program = await machineProgram(far.machine, commandWords(line.command), own)
      if (stoppedMeanwhile()) return { ok: false, error: 'Stopped before it started' }
      const replacedBefore = timesReplaced(machineName(far.machine))
      const p = await spawnOnMachine(
        far.machine,
        req.sessionId,
        { file: program.file, args: [...program.args, ...line.args], cols: 0, rows: 0, cwd: far.path, env: { ...env, ...line.env, ...userEnv(req.env) }, statusSource: 'hooks', protocol: 'acp' },
        'pipe',
      )
      noteStartedThere(req.sessionId, replacedBefore)
      if (stoppedMeanwhile()) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, 'hooks', null, { ...acpStartOf(req, far.path), far: true })
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** How an ACP agent's session is opened in `cwd` (its path where the agent runs), as the request asks. */
  function acpStartOf(req: SpawnRequest, cwd: string): AcpStart {
    const { resume, fork, options } = req.stream ?? {}
    const chosen = resume ? acpLoadMode(req.vendor, options?.permission) : null
    const mode = chosen?.mode ?? acpSessionMode(req.vendor, options?.permission)
    const config = acpSessionConfig(req.vendor, options)
    return { vendor: req.vendor, cwd, ...(resume ? { resume } : {}), ...(fork ? { fork } : {}), ...(mode ? { mode } : {}), ...(chosen && !chosen.required ? { modeOptional: true } : {}), ...(config.length ? { config } : {}), version: app.getVersion() }
  }

  /** Why a Codex chat cannot start as asked: a conversation to fork or a turn to rewind to that is not one. */
  function codexStreamProblem(req: SpawnRequest): { ok: false; error: string } | null {
    const fork = req.stream?.fork
    if (fork !== undefined && !isValidVendorSessionId(fork)) return { ok: false, error: 'Invalid conversation to fork' }
    const beforeTurn = req.stream?.beforeTurn
    if (beforeTurn !== undefined && (!fork || req.stream?.resume || !isValidVendorSessionId(beforeTurn))) return { ok: false, error: 'Invalid turn to rewind to' }
    return null
  }

  /** Starts a session's terminal (see sessionHost.ts). */
  async function startTerminal(req: SpawnRequest): Promise<SpawnReply> {
    const far = req.cwd ? machinePlace(req.cwd) : null
    if (far) return startOnMachine(req, far)
    // A session runs in its folder or not at all: never in another one (the home folder), where
    // its agent would work on other files. Its pane says why, and offers to choose the folder.
    if (!req.cwd || !isHere(req.cwd) || !existsSync(req.cwd)) return { ok: false, error: `The folder is not there: ${req.cwd}` }
    const cwd = req.cwd
    // Read before anything is waited for, so a stop asked meanwhile counts.
    const stopped = stops.get(req.sessionId) ?? 0
    if (!req.folderTrusted && !(await terminalTrusted(savedSettings(), req.vendor, cwd)) && !startsInMadeFolder(cwd)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    noteAgentStarted(req.vendor)
    // Its settings files are written once the old ones have been cleared away, with the addresses
    // of the hooks' endpoint (the session host's, or the app's own).
    await hookSetup.oldSettingsCleared
    const { command: hooked, statusSource } = withStatusHooks(req)
    const folders = req.command ? giveFolders(req, terminalTakesFolders(req.vendor)) : []
    const command = [withAgentGuide(hooked, req), ...folderArgs(req.vendor, folders).map((word) => quoteShellArg(word, process.platform))].join(' ')
    // Read with the settings file Oyakata adds: the last --settings is the one that holds.
    if (startForbidden(req, commandWords(command), cwd)) {
      removeHookSettings(req.sessionId)
      claudeSessions.delete(req.sessionId)
      return { ok: false, error: SKIPPING_NOT_ALLOWED }
    }
    // The user's own variables for this agent, under the app's (its command, the terminal's).
    const env: Record<string, string> = { ...(req.vendor === 'claude' && folders.length ? CLAUDE_FOLDERS_MEMORY_ENV : {}), ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)), ...terminalEnv(app.getVersion()) }
    // Junie asks about the folder itself. Asked about here already, it is told so for this run only:
    // it keeps nothing, and the shell left open after it is not given this. What the user set stays.
    const told = req.vendor === 'junie' && env[JUNIE_TRUST] === undefined && process.env[JUNIE_TRUST] === undefined && (req.folderTrusted || (await personTrusted(savedSettings(), cwd))) ? JUNIE_TRUST : undefined
    if (told) env[told] = 'true'
    if (req.vendor === 'shell' && req.worktreeSetup) {
      const made = await worktreeForSetup(cwd, req.worktreeSetup)
      if (made) {
        env.OYAKATA_ROOT_PATH = made.root
        env.OYAKATA_WORKTREE_PATH = made.path
        env.OYAKATA_WORKTREE_NAME = worktreeLabel(made)
      }
    }
    let reservation: Awaited<ReturnType<typeof previewStart>> | undefined
    let previewUrl: string | undefined
    try {
      let launchCwd = cwd
      let launch: { file: string; args: string[] } | undefined
      if (req.vendor === 'shell' && typeof req.projectPreview === 'string') {
        const root = await previewProjectRoot(cwd)
        // What it runs is written in the folder, so the folder is trusted first, as for an agent.
        if (!req.folderTrusted && !(await previewTrusted(root))) return { ok: false, error: TRUST_FIRST }
        const preview = await projectPreviewLaunch(root, req.projectPreview)
        launchCwd = preview.cwd
        Object.assign(env, preview.env)
        const executable = /[\\/]/.test(preview.executable) ? resolve(launchCwd, preview.executable) : preview.executable
        reservation = await previewStart(preview)
        env.PORT = String(reservation.port)
        launch = wordsCommand([executable, ...reservation.args], { ...process.env, ...env })
        previewUrl = previewAddress(preview, reservation.port)
        if ((stops.get(req.sessionId) ?? 0) !== stopped) {
          reservation.release()
          return { ok: false, error: 'Stopped before it started' }
        }
      }
      const direct = req.vendor === 'shell' ? null : await withoutShell(command, env, told)
      const { file, args } = launch ?? direct ?? shellFor(command, req.vendor === 'shell' ? req.shell : undefined, told)
      const p = await spawnTerminal(req.sessionId, {
        file,
        args,
        cols: Math.max(req.cols, 2),
        rows: Math.max(req.rows, 2),
        cwd: launchCwd,
        env,
        statusSource,
        ...(direct ? { then: direct.then } : {}),
      })
      if (reservation) p.onExit(reservation.release)
      // Stopped while it started: it does not run.
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, statusSource)
      if (req.vendor === 'codex' && req.findVendorSession) {
        watchCodexSession(
          req.sessionId,
          { cwd, startedAt: Date.now(), taken: req.takenVendorSessionIds ?? [], home: env.CODEX_HOME },
          (vendorSessionId) => send('agent:vendor-session', req.sessionId, vendorSessionId),
        )
      }
      return { ok: true, statusSource, ...(previewUrl ? { previewUrl } : {}) }
    } catch (err) {
      reservation?.release()
      removeHookSettings(req.sessionId)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a Claude Code session in its stream mode (see claudeStreamSessions.ts): `claude -p` as
   * a pipe in the session host, with the same hooks as in a terminal, and no shell in between.
   */
  async function startStream(req: SpawnRequest): Promise<SpawnReply> {
    const far = req.cwd ? machinePlace(req.cwd) : null
    if (far) return startStreamOnMachine(req, far)
    if (!req.cwd || !isHere(req.cwd) || !existsSync(req.cwd)) return { ok: false, error: `The folder is not there: ${req.cwd}` }
    if (!req.stream) return { ok: false, error: 'Not started as a chat' }
    noteAgentStarted(req.vendor)
    // Its settings files (the address of its `oyakata` command among them) are written once the old
    // ones have been cleared away, so the clearing never takes away a new one.
    await hookSetup.oldSettingsCleared
    if (req.vendor === 'codex') return startCodexServer(req)
    if (acpAgentArgs(req.vendor)) return startAcp(req)
    if (req.vendor !== 'claude') return { ok: false, error: 'This agent does not run as a chat' }
    // Run as `claude -p`, Claude Code asks nothing before the folder's hooks and MCP servers run.
    // So the folder is asked about first: it starts once Claude Code's own record (only read) or
    // the user here says it is trusted.
    // Read before anything is waited for, so a stop asked meanwhile counts.
    const stopped = stops.get(req.sessionId) ?? 0
    if (!req.folderTrusted && !startsInMadeFolder(req.cwd) && !(await folderTrusted(savedSettings(), 'claude', req.cwd, userEnv(req.env)))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    // Come back from another machine with its conversation in a file: as in startStreamOnMachine.
    const { carried, resume } = req.stream
    const stream = carried && resume && !claudeWrote(resume) ? claudeCarriedStart({ ...req.stream, carried }) : req.stream
    const base = req.command.trim() || 'claude'
    const folders = giveFolders(req, true)
    const { statusSource, settingsFile, mcpConfigFile } = withStatusHooks({ ...req, command: base })
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) }
    try {
      const program = pipeCommand(base, env, { args: [], cwd: req.cwd })
      // Its thoughts written out where it can (an older Claude Code refuses the option). Only
      // Claude Code itself is asked: a command of the user's own runs only as the session.
      const version = isClaudeProgram(base) ? await claudeVersion(program.file, program.args, env, req.cwd) : null
      const showThinking = claudeShowsThinking(version)
      // The next message it predicts, unless turned off in Settings (an older one refuses the option).
      const promptSuggestions = suggestsPrompts(savedSettings()) && claudeOffersSuggestions(version)
      const streamArgs = [...claudeStreamArgs({ ...stream, ...(settingsFile ? { settingsFile } : {}), ...(mcpConfigFile ? { mcpConfigFile } : {}), ...(hookSetup.guidePluginDir && hookSetup.cliBinDir && !sideloadRefused() ? { pluginDir: hookSetup.guidePluginDir } : {}), showThinking, promptSuggestions }), ...folderArgs('claude', folders)]
      // Read as it would start: the command's words, then the mode chosen and its settings file
      // (the last --settings and the last mode are the ones that hold).
      if (startForbidden(req, [...commandWords(base), ...streamArgs], req.cwd)) {
        removeHookSettings(req.sessionId)
        claudeSessions.delete(req.sessionId)
        return { ok: false, error: SKIPPING_NOT_ALLOWED }
      }
      const p = await spawnPipe(req.sessionId, {
        ...pipeCommand(base, env, { args: streamArgs, cwd: req.cwd }),
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        // Its edits kept to be put back (Rewind to here), for this session only.
        env: { ...(folders.length ? CLAUDE_FOLDERS_MEMORY_ENV : {}), ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)), ...CLAUDE_FILE_CHECKPOINTS_ENV },
        statusSource,
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      runTerminal(req, p, statusSource)
      return { ok: true, statusSource }
    } catch (err) {
      removeHookSettings(req.sessionId)
      claudeSessions.delete(req.sessionId)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a Codex session through `codex app-server` (see codexAppServerSessions.ts): a pipe in
   * the session host, its status read from the protocol itself, and no shell in between.
   */
  async function startCodexServer(req: SpawnRequest, ready?: (error?: string) => void): Promise<SpawnReply> {
    const base = req.command.trim() || 'codex'
    const wrong = codexStreamProblem(req)
    if (wrong) return wrong
    const fork = req.stream?.fork
    const beforeTurn = req.stream?.beforeTurn
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) }
    // Read before anything is waited for, so a stop asked meanwhile counts.
    const stopped = stops.get(req.sessionId) ?? 0
    // `codex app-server` does not ask about a folder as Codex's terminal does, so the folder is asked
    // about first: it starts once Codex's own record (only read) or the user here knows it.
    if (!req.folderTrusted && !startsInMadeFolder(req.cwd) && !(await folderTrusted(savedSettings(), 'codex', req.cwd, userEnv(req.env)))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    try {
      const p = await spawnPipe(req.sessionId, {
        ...pipeCommand(base, env, { args: ['app-server'], cwd: req.cwd }),
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        env: { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) },
        statusSource: 'hooks',
        protocol: 'codex-app-server',
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      if (!ready) unconfirmedCodex.delete(req.sessionId)
      const pointer = codexGuidePointer(req.cwd, userEnv(req.env).CODEX_HOME)
      // A bot's conversation: the folders it works in, written in as its own folder is. A project's others too.
      const roots = [...(botOfSession(req.sessionId)?.projects ?? []), ...giveFolders(req, true)]
      runTerminal(req, p, 'hooks', {
        cwd: req.cwd,
        ...(req.stream?.options ? { options: req.stream.options } : {}),
        ...(req.stream?.resume ? { resume: req.stream.resume } : {}),
        ...(ready ? { verifyResume: true } : {}),
        ...(fork ? { fork } : {}),
        ...(beforeTurn ? { beforeTurn } : {}),
        version: app.getVersion(),
        ...(pointer ? { developerInstructions: pointer } : {}),
        ...(roots.length ? { writableRoots: roots } : {}),
      }, null, ready)
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Starts a session over the Agent Client Protocol (see acpSessions.ts): the agent's own ACP
   * command as a pipe in the session host, with no shell in between.
   */
  async function startAcp(req: SpawnRequest): Promise<SpawnReply> {
    const line = acpCommandLine(req.vendor, req.command, req.stream?.options)
    if (!line) return { ok: false, error: 'Not an ACP agent' }
    const agentEnv = { ...line.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) }
    const env = { ...process.env, ...agentEnv }
    // Read before anything is waited for, so a stop asked meanwhile counts.
    const stopped = stops.get(req.sessionId) ?? 0
    // Asked about in the same way for every agent, whatever its own ACP server does.
    if (!req.folderTrusted && !startsInMadeFolder(req.cwd) && !(await folderTrusted(savedSettings(), req.vendor, req.cwd))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    try {
      const p = await spawnPipe(req.sessionId, {
        ...pipeCommand(line.command, env, { args: line.args, cwd: req.cwd }),
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        env: agentEnv,
        statusSource: 'hooks',
        protocol: 'acp',
      })
      if ((stops.get(req.sessionId) ?? 0) !== stopped) {
        p.kill()
        return { ok: false, error: 'Stopped before it started' }
      }
      const fork = req.stream?.fork
      if (fork !== undefined && (!isValidVendorSessionId(fork) || req.stream?.resume)) return { ok: false, error: 'Invalid conversation to fork' }
      runTerminal(req, p, 'hooks', null, { ...acpStartOf(req, req.cwd), folders: giveFolders(req, true) })
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** Why a Codex session's app-server was let go of, to say with its end. */
  const codexFailures = new Map<string, string>()

  /** What waits for a Codex chat's next turn is kept with the session, so that a restart of the app does not lose it. */
  function keepCodexNextTurn(id: string, waits: CodexNextTurn | undefined): void {
    const saved = sessionById(id)
    if (!saved || JSON.stringify(saved.codexNextTurn) === JSON.stringify(waits)) return
    const patch: StatePatch = { sessions: { change: [{ id, set: waits ? { codexNextTurn: waits } : {}, unset: waits ? [] : ['codexNextTurn'] }] } }
    keepState(applyStatePatch(appState(), patch))
    sendStatePatch(patch)
  }

  function retainedCodexThread(req: SpawnRequest): { id: string; cwd: string; far?: true; nextTurn?: CodexNextTurn; launch?: LaunchOptions } | undefined {
    if (!req.adopt) return undefined
    const saved = sessionById(req.sessionId)
    if (!saved || !sameFolder(saved.cwd, req.cwd) || !isValidVendorSessionId(saved.vendorSessionId)) return undefined
    // On another machine, Codex knows the folder by its path there.
    const far = machinePlace(req.cwd)
    const waits = { ...(saved.codexNextTurn ? { nextTurn: saved.codexNextTurn } : {}), ...(saved.launch ? { launch: saved.launch } : {}) }
    return far ? { id: saved.vendorSessionId, cwd: far.path, far: true, ...waits } : { id: saved.vendorSessionId, cwd: req.cwd, ...waits }
  }

  /**
   * A session's process, started or taken up: what it prints goes to the page, and its end too.
   * A chat-only session's output is read here instead (see claudeStreamSessions.ts and
   * codexAppServerSessions.ts); `codexStart` opens a Codex session's conversation.
   */
  function runTerminal(req: SpawnRequest, p: Terminal, statusSource: StatusSource, codexStart: CodexServerStart | null = null, acpStart: AcpStart | null = null, codexReady?: (error?: string) => void): void {
      let acpFailure: string | undefined
      // What the process before said as it went is not this one's: only the folders given for this start are.
      const folders = agentInfoSaid.get(req.sessionId)?.folders
      agentInfoSaid.delete(req.sessionId)
      if (folders) agentInfoSaid.set(req.sessionId, { folders })
      // What a chat's stream says goes to the pages; how a turn the app gave a bot ended is noted here too.
      const page = (channel: string, ...args: unknown[]): void => {
        if (channel === 'stream:event') {
          botTurnEvent(args[0] as string, args[1] as ClaudeStreamEvent)
          limitEvent(args[0] as string, args[1] as ClaudeStreamEvent)
        }
        send(channel, ...args)
      }
      const streamed = !req.stream
        ? null
        : acpStart
          ? acpStarted(req.sessionId, p, acpStart, {
              onSession: (id) => send('agent:vendor-session', req.sessionId, id),
              onStatus: (event) => {
                // Tell the queue how the prompt ended before the host reports an idle session.
                if (event.name === 'Stop' || event.name === 'StopFailure' || event.name === 'Interrupt') {
                  send('stream:event', req.sessionId, {
                    kind: 'turn-end', isError: event.name === 'StopFailure', interrupted: event.name === 'Interrupt', subtype: event.name,
                  } satisfies ClaudeStreamEvent)
                }
                p.statusHook({ ...event, sessionId: '' })
              },
              onInfo: (info) => send('agent:info', req.sessionId, info),
              onFoldersRefused: () => foldersRefused(req.sessionId),
              onCommands: (commands) => send('stream:event', req.sessionId, { kind: 'commands', commands } satisfies ClaudeStreamEvent),
              onQueued: (pending) => send('stream:event', req.sessionId, { kind: 'send-queued', pending } satisfies ClaudeStreamEvent),
              onFailed: (message) => {
                acpFailure = message
                p.kill()
              },
            })
        : req.vendor === 'codex'
          ? codexServerStarted(
              req.sessionId,
              p,
              page,
              codexStart,
              (threadId) => {
                send('agent:vendor-session', req.sessionId, threadId)
                codexReady?.()
              },
              // One on another machine is signed in there: its limits are not those of the account here.
              (rateLimits) => isHere(req.cwd) && recordCodexRateLimits(rateLimits, sessionAccountFolder(req.sessionId)),
              (message) => {
                codexFailures.set(req.sessionId, message)
                if (codexReady) codexReady(message)
                else p.kill()
              },
              (source) => notePrompt(req.sessionId, source),
              (waits) => keepCodexNextTurn(req.sessionId, waits),
              retainedCodexThread(req),
            )
          : streamStarted(req.sessionId, p, page, (payload) => onStatusLine(payload, req.sessionId), req.stream.resume ?? req.stream.sessionId, req.adopt ? undefined : req.stream.options?.permission)
      ptys.set(req.sessionId, p)
      const startedAt = Date.now()
      const stopsAtStart = stops.get(req.sessionId) ?? 0
      exitedSessions.delete(req.sessionId)
      // Started at the page's size; one taken up from the session host is at the size it had.
      if (req.adopt) {
        terminalSizes.delete(req.sessionId)
        noteRanOn(req.sessionId)
      }
      else terminalSizes.set(req.sessionId, { cols: Math.max(req.cols, 2), rows: Math.max(req.rows, 2) })
      statusSources.set(req.sessionId, statusSource)
      sessionFolders.set(req.sessionId, req.cwd)
      refreshChatFolders()
      endedAgents.delete(req.sessionId)
      markTails.delete(req.sessionId)
      /** What a Claude Code just started says first: whether it refuses what the app adds (see claudeSideload.ts). */
      let firstWords: string | null = req.vendor === 'claude' && !req.adopt && !withoutExtras.has(req) ? '' : null
      let replayClaudeTasks = req.adopt && req.vendor === 'claude'
      let replayCodexAsks = req.adopt && req.vendor === 'codex'
      p.onData((data, again, size) => {
        if (streamed) {
          if (!again) streamed(data)
          // When taking over a live Claude process, recover its task rows from the host's recent
          // output without replaying approvals or old replies into the chat. What it still asks
          // comes in its answer to the hello it is sent again (see claudeStreamSessions.ts).
          else if (replayClaudeTasks) {
            replayClaudeTasks = false
            streamed(data, true)
          }
          // A live Codex app-server: what it asked and has not had answered is asked again.
          else if (replayCodexAsks) {
            replayCodexAsks = false
            streamed(data, true)
          }
          return
        }
        if (!again && firstWords !== null && firstWords.length < SIDELOAD_WORDS_MAX) firstWords += data
        // The agent's shell says it has ended: kept here until the agent is started again.
        if (!again && req.vendor !== 'shell' && ptys.get(req.sessionId) === p && !endedAgents.has(req.sessionId)) {
          const read = readAgentEndedMark(markTails.get(req.sessionId) ?? '', data)
          if (read.seen) {
            if (firstWords !== null && saysSideloadRefused(firstWords)) return startWithoutExtras(req)
            endedAgents.add(req.sessionId)
            mailSessionStopped(req.sessionId)
            markTails.delete(req.sessionId)
          } else markTails.set(req.sessionId, read.tail)
        }
        noteTerminalOutput(req.sessionId, data, again)
        terminalOutput(req.sessionId, data, again, size)
      })
      p.onStatus((status) => {
        if (ptys.get(req.sessionId) !== p) return
        // Only its connection went, and it is being made again: it is shown so, and has not ended.
        if (status.status === 'exited' && reconnecting(req.sessionId)) return send('agent:status', req.sessionId, 'exited', status.source, false)
        const before = statuses.get(req.sessionId)?.status ?? 'not-started'
        // A chat's stream says which limit it is at before its turn ends, whatever its hook says.
        if (status.end === 'failed' && limitSeen(req.sessionId)) status = { ...status, end: 'limit' }
        statuses.set(req.sessionId, status)
        // The host reports idle before forwarding the stream result. Its flag covers both
        // failure and interruption: wait for the result to distinguish them.
        const awaitResult = !!(req.stream && req.vendor === 'claude' && status.turnFailed)
        send('agent:status', req.sessionId, status.status, status.source, awaitResult, status.end, status.resetsAt)
        mobileChanged()
        // Only more is known of the turn that ended: it is not over once more.
        if (before === status.status && status.end) return
        noteWorking(req.sessionId, status.status)
        noteStatus(req.sessionId, before, status.status, undefined, status.end)
        // Told once its move is over (see workLocation.ts).
        if (!unconfirmedCodex.has(req.sessionId)) mailStatusChanged(req.sessionId, status.status, status.turnFailed)
      })
      p.onExit(({ exitCode, error: printed, tail }) => {
        // Stopped from the app, killSession did this; another by its ID may be in its place, whose commands still wait.
        if (ptys.get(req.sessionId) === p) endReturnsOf(req.sessionId)
        const error = stripVTControlCharacters(acpFailure ?? printed ?? codexFailures.get(req.sessionId) ?? '').trim() || undefined
        codexReady?.(error ?? 'Codex exited before reopening the conversation.')
        codexFailures.delete(req.sessionId)
        if (streamed && acpStart) acpEnded(req.sessionId, p)
        else if (streamed && req.vendor === 'codex') codexServerEnded(req.sessionId, p)
        const unheard = streamed && !acpStart && req.vendor === 'claude' ? streamEnded(req.sessionId, p) : []
        // A restart may already have replaced this process; only clean up our own.
        if (ptys.get(req.sessionId) !== p) return
        if (streamed && firstWords !== null && saysSideloadRefused(error ?? '')) return startWithoutExtras(req, unheard)
        // An agent that ended without being asked to: kept for when it is asked about later (its
        // pane shows why only while it is open).
        const again = reconnecting(req.sessionId)
        keepForReturn(req)
        if (req.vendor !== 'shell' && !again && !quitState.agreed && (stops.get(req.sessionId) ?? 0) === stopsAtStart) {
          console.warn(`${req.sessionId} (${req.vendor}${req.stream ? ', chat' : ''}) ended after ${Math.round((Date.now() - startedAt) / 1000)} s, code ${exitCode}${error ? `: ${error}` : ''}`)
        }
        ptys.delete(req.sessionId)
        releaseSecrets(req.sessionId)
        releaseBrowser(req.sessionId)
        // A Codex chat's move opens it again itself (see workLocation.ts).
        forgetSession(req.sessionId, unconfirmedCodex.has(req.sessionId) && movingSessions.has(req.sessionId), again)
        exitedSessions.add(req.sessionId)
        for (const { win, pageId } of openWindows()) {
          // An attached page may just have released its view while the terminal ended.
          win.webContents.send('pty:exit', req.sessionId, exitCode, error, viewers.get(req.sessionId)?.has(pageId) ? tail : undefined)
        }
      })
  }

  /** The starts made again without what the app adds: not made a third time. */
  const withoutExtras = new WeakSet<SpawnRequest>()

  /** Claude Code refused what the app adds to its command (see claudeSideload.ts): started again without it, and given what a chat was sent meanwhile. */
  function startWithoutExtras(asked: SpawnRequest, unheard: Parameters<typeof streamGiveAgain>[1] = []): void {
    const { sessionId } = asked
    console.warn(`${sessionId}: an administrator's settings refuse the app's guide and tools (disableSideloadFlags): started again without them`)
    noteSideloadRefused()
    const req = { ...asked }
    withoutExtras.add(req)
    const start = async (): Promise<SpawnReply> => {
      // A chat's process has ended by now; a terminal's shell is still open.
      const ended = req.stream ? killSession(sessionId, true) : stopSession(sessionId, true)
      const stopped = stops.get(sessionId) ?? 0
      await ended
      if ((stops.get(sessionId) ?? 0) !== stopped) return { ok: false, error: 'Stopped before it started' }
      removeHookSettings(sessionId)
      streamGiveAgain(sessionId, unheard)
      const reply = await (req.stream ? startStream(req) : startTerminal(req)).finally(() => streamGiveAgain(sessionId, []))
      if (!reply.ok && (stops.get(sessionId) ?? 0) === stopped) sayEnded(sessionId, reply.error)
      return reply
    }
    const reply = start().catch((err): SpawnReply => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    starting.set(sessionId, reply)
    void reply.finally(() => starting.get(sessionId) === reply && starting.delete(sessionId))
  }

  /**
   * Takes up a session of another machine that went on there while the connection was gone, as
   * adoptSession does one of this computer's.
   */
  function takeUpAgain(away: AwaySession): boolean {
    const { id, req, status, source } = away
    const far = req?.cwd ? machinePlace(req.cwd) : null
    if (!req || !far) return false
    const agentEnded = away.agentEnded || agentEndedOnMachine(far.machine, id)
    const p = adoptOnMachine(far.machine, id, source)
    if (!p) return false
    if (away.claude) claudeSessions.add(id)
    if (away.codex) codexSessions.add(id)
    // A turn that ended meanwhile is one that ended, not a session that was just started.
    if (status && !away.told) {
      statuses.set(id, { status, source })
      mailTakenUp(id, status)
    }
    const { sessionId, vendor, cwd, cols, rows, folders, conversationId } = req
    runTerminal({ sessionId, vendor, cwd, command: '', cols, rows, adopt: true, ...(folders ? { folders } : {}), ...(conversationId ? { conversationId } : {}), ...(req.stream ? { stream: {} } : {}) }, p, source)
    if (agentEnded && !req.stream) endedAgents.add(id)
    return true
  }
  startMachineBack({ takeUp: takeUpAgain, ended: endedAway })

  return { adoptSession, startTerminal, startStream, startCodexServer }
}

export type SessionRuntime = ReturnType<typeof createSessionRuntime>

/** A session cut off from its machine is not waited for any longer: said and done now, as for any that ended. */
function endedAway({ id, status = 'not-started', source }: AwaySession): void {
  statuses.delete(id)
  exitedSessions.add(id)
  send('agent:status', id, 'exited', source, false)
  noteStatus(id, status, 'exited')
  mailStatusChanged(id, 'exited')
  mailSessionStopped(id)
  mobileChanged()
}

/** Tells every window and the phone that a session has ended (`error`: why), when its own exit says nothing. */
function sayEnded(sessionId: string, error?: string): void {
  exitedSessions.add(sessionId)
  send('agent:status', sessionId, 'exited', 'none', false)
  for (const { win, pageId } of openWindows()) {
    win.webContents.send('pty:exit', sessionId, null, error, viewers.get(sessionId)?.has(pageId) ? '' : undefined)
  }
  mobileChanged()
}

/**
 * As stopSession, for a session that stays where it is shown (stopped in the Resource manager): once
 * it has ended, however long that took, every window and the phone say so, and it can be started
 * again there. Its own exit says nothing, as it was stopped from the app (see runTerminal).
 */
export function endSession(sessionId: string): Promise<boolean> {
  const tell = (): void => {
    // Started again meanwhile.
    if (ptys.has(sessionId) || starting.has(sessionId)) return
    sayEnded(sessionId)
  }
  const p = ptys.get(sessionId)
  p?.onExit(tell)
  const stopped = stopSession(sessionId)
  if (!p) tell()
  return stopped
}

/**
 * Whether a session runs, for the oyakata command and the messages it sends: its terminal taken up
 * here, or one the session host left running that no window has taken up yet (a tab behind
 * another, a workbench not shown, after the app started again).
 */
export function runsHere(sessionId: string): boolean {
  return ptys.has(sessionId) || !!foundTerminal(sessionId)
}

/** Whether a session's agent has ended, its shell left open: as its output said, or as the host said when the app found it. */
export function agentEndedHere(sessionId: string): boolean {
  return endedAgents.has(sessionId) || foundTerminal(sessionId)?.agentEnded === true
}

/** Check the entire worktree in the process that dispatches the stops, with no wait between them. */
export function sleepHiddenWorktree(sessionId: string, path: string): string[] {
  const state = parseState(appState())
  const selected = state?.sessions.find((s) => s.id === sessionId && !s.archived)
  const key = projectKey(path, process.platform)
  if (!state || !selected?.worktree || projectKey(selected.worktree.path, process.platform) !== key) return []

  const members = state.sessions.filter((s) => !s.archived && s.worktree && projectKey(s.worktree.path, process.platform) === key)
  const openWorkbenches = new Set(openWindows().map((w) => w.workbenchId))
  const openTabs = new Set(state.workbenches.filter((w) => openWorkbenches.has(w.id)).flatMap((w) => sessionsInLayout(w.layout)))
  const approvals = new Set([...pendingApprovals(), ...openScheduleAsks()].map((p) => p.sessionId))
  if (members.some(({ id }) => {
    if (openTabs.has(id) || terminalWindows.has(id) || starting.has(id)) return true
    // An exited agent may still have a shell and an interrupted turn saved for recovery.
    const status = statuses.get(id)?.status
    return runsHere(id) && status !== 'exited' && (isWorkingStatus(status) || approvals.has(id))
  })) return []

  const stopped = members.map((s) => s.id).filter(runsHere)
  for (const id of stopped) killSession(id)
  if (stopped.length) send('pty:worktree-slept', stopped)
  return stopped
}

/**
 * Forgets what was kept for a session whose process is gone, ended by itself or stopped: the one
 * clean-up for both (see runTerminal and killSession), so neither leaves something behind. What was
 * held for it is not delivered, and the senders are told so; with `again`, the app stopped it only
 * to start it again, and that waits for it, unless work was cut off, which nobody will finish.
 * With `reconnected` it goes on elsewhere, and all of it waits.
 */
function forgetSession(sessionId: string, again = false, reconnected = false): void {
  const status = statuses.get(sessionId)?.status
  const cutOff = isWorkingStatus(status) || status === 'background'
  terminalSizes.delete(sessionId)
  statusSources.delete(sessionId)
  if (statuses.delete(sessionId)) agentsWorkingChanged()
  mailSessionStopped(sessionId, reconnected || (again && !cutOff))
  endedAgents.delete(sessionId)
  markTails.delete(sessionId)
  claudeSessions.delete(sessionId)
  lastAgentInfo.delete(sessionId)
  agentInfoSaid.delete(sessionId)
  lastContext.delete(sessionId)
  lastStatusLine.delete(sessionId)
  codexSessions.delete(sessionId)
  forgetApprovalAgent(sessionId)
  releaseSession(sessionId)
  removeHookSettings(sessionId)
  stopWatchingCodexSession(sessionId)
  stopWatchingGrok(sessionId)
  sessionEndedForKeepAwake()
}

/** Stops a session's process and forgets what was kept for it; `again` when it is to start again (see forgetSession). */
export function killSession(sessionId: string, again = false): void {
  closeSideChat(sessionId)
  stops.set(sessionId, (stops.get(sessionId) ?? 0) + 1)
  noLongerAway(sessionId)
  ptys.get(sessionId)?.kill()
  // Its exit, once ptys no longer holds it, cleans up nothing (see runTerminal): forgotten here.
  ptys.delete(sessionId)
  releaseSecrets(sessionId)
  if (!again) releaseScheduleHere(sessionId)
  releaseBrowser(sessionId)
  endReturnsOf(sessionId)
  // One a host left running runs, that no window took up: ended there.
  endFound(sessionId, again)
  forgetSession(sessionId, again)
  // Stopped from the app (closed, put to sleep, to be started again), not ended: not started.
  waitingForTrust.delete(sessionId)
  exitedSessions.delete(sessionId)
}

/**
 * Stops a session's process and waits for it: true once it has ended (or there was none), false
 * if it had not after 5 s. `again` as in killSession.
 */
export function stopSession(sessionId: string, again = false): Promise<boolean> {
  const p = ptys.get(sessionId)
  // Kept until it has really ended, though it leaves the list now: asked again meanwhile, it is
  // still waited for, not taken as gone.
  if (p && !ending.has(sessionId)) {
    ending.set(
      sessionId,
      new Promise<void>((done) =>
        p.onExit(() => {
          ending.delete(sessionId)
          done()
        }),
      ),
    )
  }
  const exit = ending.get(sessionId)
  killSession(sessionId, again)
  if (!exit) return Promise.resolve(true)
  return Promise.race([exit.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), 5000))])
}
