import { app } from 'electron'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { CLAUDE_FOLDERS_MEMORY_ENV, folderArgs, quoteShellArg, terminalTakesFolders, commandWords, SKIPPING_NOT_ALLOWED, acpAgentArgs, acpCommandLine, CLAUDE_FILE_CHECKPOINTS_ENV, claudeOffersSuggestions, claudeShowsThinking, claudeTellsUpdates, claudeCarriedStart, claudeStreamArgs, FOLDER_NOT_TRUSTED, isHere, isClaudeProgram, isValidVendorSessionId, parseState, projectKey, readAgentEndedMark, sessionsInLayout, suggestsPrompts, terminalEnv, worktreeLabel, type ClaudeStreamEvent, applyStatePatch, type AgentInfo, type CodexNextTurn, type LaunchOptions, type StatePatch } from '@oyakata/core'
import type { SpawnReply, SpawnRequest, StatusSource } from '../shared/api'
import { noteAgentStarted } from './agentsStarted'
import { acpEnded, type AcpStart, acpStarted } from './acpSessions'
import { forgetApprovalAgent, pendingApprovals, releaseSession } from './approvals'
import { openScheduleAsks, releaseScheduleHere } from './scheduleHere'
import { releaseSecrets } from './secrets'
import { releaseBrowser } from './agentBrowser'
import { agentsWorkingChanged, appState, forgetStoppedWork, isWorkingStatus, keepState, noteGoOnTurn, noteRanOn, noteWorking, savedSettings, sessionAccountFolder, sessionById } from './appState'
import { endAsKept, notePrompt, noteStatus } from './attention'
import { shownStatus } from './openCards'
import { botOfSession } from './bots'
import { claudeWrote } from './chatRead'
import { codexInfoOf, refreshChatFolders } from './chatWatch'
import { streamEnded, streamGiveAgain, streamShowsThoughts, streamStarted, streamStarting } from './claudeStreamSessions'
import { claudeVersion } from './claudeVersion'
import { CODEX_CHAT_ARGS } from './codexChatArgs'
import { codexServerEnded, type CodexServerStart, codexServerStarted } from './codexAppServerSessions'
import { stopWatchingCodexSession, watchCodexSession } from './codexSessions'
import { closeSideChat } from './sideChats'
import { mayBringCodexSettings, personTrusted, previewTrusted, terminalTrusted, TRUST_FIRST, trustedFoldersAround } from './folderTrust'
import { runStatus } from './finishedRuns'
import { startsInMadeFolder } from './madeFolders'
import { foldersRefused, giveFolders } from './givenFolders'
import { stopWatchingGrok } from './grokWatch'
import { sessionEndedForKeepAwake } from './keepAwake'
import { botTurnEvent } from './botWakes'
import { agentInfoSaid, claudeSessions, codexSessions, endedAgents, ending, exitedSessions, lastAgentInfo, markTails, movingSessions, openWindows, ptys, send, sendStatePatch, sessionFolders, starting, statuses, statusSources, stops, terminalSizes, terminalWindows, unconfirmedCodex, viewers, waitingForTrust } from './mainContext'
import { mobileChanged } from './mobile'
import { endWithLimit, limitEvent } from './sessionLimits'
import { previewProjectRoot } from './pathChecks'
import { pipeCommand, wordsCommand } from './pipeCommand'
import { previewStart } from './previewStart'
import { previewAddress, projectPreviewLaunch } from './projectPreviews'
import { dropEarlyKeys, forgetEarlyKeys, giveEarlyKeys } from './earlyKeysHeld'
import { keepForReturn, noLongerAway, reconnecting, startMachineBack, type AwaySession } from './machineBack'
import { adoptOnMachine, adoptTerminal, agentEndedOnMachine, agentInTerminalEnded, endFound, foundTerminal, hostAwaited, hostHookKeys, spawnPipe, spawnTerminal, type Terminal } from './sessionHost'
import { endReturnsOf } from './signInReturns'
import { machinePlace } from './machineSessions'
import { mailSessionStopped, mailStatusChanged, mailTakenUp } from './sessionMail'
import { noteSideloadRefused, saysSideloadRefused, SIDELOAD_WORDS_MAX, sideloadRefused } from './claudeSideload.ts'
import { AGENT_VENDORS, codexGuidePointer, hookSetup, lastContext, lastStatusLine, onStatusLine, removeHookSettings, sessionEnvWithCli, sessionHooksDir, userEnv, withAgentGuide, withStatusHooks } from './sessionHooks'
import { quitState } from './quit'
import { noteStartedAgain } from './hostStopped'
import { forgetQuiet, noteChatOutput, noteMoved, noteTerminalMoved } from './quietSessions'
import { shellFor, withoutShell } from './shellLaunch'
import { recordCodexRateLimits } from './usage'
import { noteTerminalOutput, noteTerminalStarted, noteTerminalTakenUp } from './terminalHistory'
import { terminalOutput } from './viewers'
import { trustRecordPlaces } from './trustRecords'
import { sameFolder, worktreeForSetup } from './worktrees'
import { createStartsOnMachine } from './startOnMachine'
import { acpStartOf, chatFolderTrusted, codexStreamProblem, endLeft, notStarted, startForbidden, STOPPED_FIRST, stopsFromNow } from './startParts'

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

/** Starts sessions, or takes them up from the session host, and follows them to their end. */
export function createSessionRuntime() {
  const { startOnMachine, startStreamOnMachine } = createStartsOnMachine(runTerminal)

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
    const stop = stopsFromNow(req.sessionId)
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
    if (stop.ends(got.terminal)) return STOPPED_FIRST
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
    giveEarlyKeys(req.sessionId)
    return { ok: true, statusSource }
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
    const stop = stopsFromNow(req.sessionId)
    if (!req.folderTrusted && !(await terminalTrusted(savedSettings(), req.vendor, cwd)) && !startsInMadeFolder(cwd)) return { ok: false, error: FOLDER_NOT_TRUSTED }
    noteAgentStarted(req.vendor)
    // Its settings files are written once the old ones have been cleared away, with the addresses
    // of the hooks' endpoint (the session host's, or the app's own).
    await hookSetup.oldSettingsCleared
    // Stopped meanwhile: what it would be given is not written, as nothing would take it away.
    if (stop.stopped()) return STOPPED_FIRST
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
        if (stop.stopped()) {
          reservation.release()
          return STOPPED_FIRST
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
      if (stop.ends(p)) return STOPPED_FIRST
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
      claudeSessions.delete(req.sessionId)
      codexSessions.delete(req.sessionId)
      return notStarted(err)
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
    // Read before anything is waited for, so a stop asked meanwhile counts.
    const stop = stopsFromNow(req.sessionId)
    noteAgentStarted(req.vendor)
    // Its settings files (the address of its `oyakata` command among them) are written once the old
    // ones have been cleared away, so the clearing never takes away a new one.
    await hookSetup.oldSettingsCleared
    if (req.vendor === 'codex') return startCodexServer(req, undefined, stop)
    if (acpAgentArgs(req.vendor)) return startAcp(req, stop)
    if (req.vendor !== 'claude') return { ok: false, error: 'This agent does not run as a chat' }
    // Run as `claude -p`, Claude Code asks nothing before the folder's hooks and MCP servers run.
    // So the folder is asked about first: it starts once Claude Code's own record (only read) or
    // the user here says it is trusted.
    if (!(await chatFolderTrusted(req, userEnv(req.env)))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    // Before its settings are written, as for a terminal.
    if (stop.stopped()) return STOPPED_FIRST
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
      // One that tells how the work goes by itself writes its thoughts out only while the view shows
      // them: with summaries, what it tells the person cannot be told from what it thinks.
      const showThinking = claudeShowsThinking(version) && (!claudeTellsUpdates(version) || streamShowsThoughts(req.sessionId))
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
      if (stop.ends(p)) return STOPPED_FIRST
      streamStarting(req.sessionId, { version, summaries: showThinking })
      runTerminal(req, p, statusSource)
      return { ok: true, statusSource }
    } catch (err) {
      removeHookSettings(req.sessionId)
      claudeSessions.delete(req.sessionId)
      return notStarted(err)
    }
  }

  /**
   * Starts a Codex session through `codex app-server` (see codexAppServerSessions.ts): a pipe in
   * the session host, its status read from the protocol itself, and no shell in between.
   */
  async function startCodexServer(req: SpawnRequest, ready?: (error?: string) => void, stop = stopsFromNow(req.sessionId)): Promise<SpawnReply> {
    const base = req.command.trim() || 'codex'
    const wrong = codexStreamProblem(req)
    if (wrong) return wrong
    const fork = req.stream?.fork
    const beforeTurn = req.stream?.beforeTurn
    const env = { ...process.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) }
    // `codex app-server` does not ask about a folder as Codex's terminal does, so the folder is asked
    // about first: it starts once Codex's own record (only read) or the user here knows it.
    if (!(await chatFolderTrusted(req, userEnv(req.env)))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    // Just trusted, it may not be among the settings yet.
    const folderTrust = mayBringCodexSettings(req.cwd, env.CODEX_HOME) ? [...new Set([...(await trustedFoldersAround(savedSettings(), req.cwd)), ...(req.folderTrusted ? [req.cwd] : [])])] : undefined
    // Said by the person, here: Codex's own record needs nothing of the app, and a folder that needed no answer is not one they trust.
    const workspaceIfTrusted = req.stream?.workspaceIfTrusted && !req.stream.resume && !fork && (req.folderTrusted || (await personTrusted(savedSettings(), req.cwd)))
      ? await trustRecordPlaces(req.cwd) : undefined
    if (stop.stopped()) return STOPPED_FIRST
    try {
      const p = await spawnPipe(req.sessionId, {
        ...pipeCommand(base, env, { args: CODEX_CHAT_ARGS, cwd: req.cwd }),
        cols: 0,
        rows: 0,
        cwd: req.cwd,
        env: { ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) },
        statusSource: 'hooks',
        protocol: 'codex-app-server',
      })
      if (stop.ends(p)) return STOPPED_FIRST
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
        ...(folderTrust ? { folderTrust } : {}),
        ...(workspaceIfTrusted !== undefined ? { workspaceIfTrusted } : {}),
      }, null, ready)
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return notStarted(err)
    }
  }

  /**
   * Starts a session over the Agent Client Protocol (see acpSessions.ts): the agent's own ACP
   * command as a pipe in the session host, with no shell in between.
   */
  async function startAcp(req: SpawnRequest, stop: ReturnType<typeof stopsFromNow>): Promise<SpawnReply> {
    const line = acpCommandLine(req.vendor, req.command, req.stream?.options)
    if (!line) return { ok: false, error: 'Not an ACP agent' }
    const fork = req.stream?.fork
    if (fork !== undefined && (!isValidVendorSessionId(fork) || req.stream?.resume)) return { ok: false, error: 'Invalid conversation to fork' }
    const agentEnv = { ...line.env, ...userEnv(req.env), ...sessionEnvWithCli(req.sessionId, userEnv(req.env)) }
    const env = { ...process.env, ...agentEnv }
    // Asked about in the same way for every agent, whatever its own ACP server does.
    if (!(await chatFolderTrusted(req))) return { ok: false, error: FOLDER_NOT_TRUSTED }
    if (stop.stopped()) return STOPPED_FIRST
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
      if (stop.ends(p)) return STOPPED_FIRST
      runTerminal(req, p, 'hooks', null, { ...acpStartOf(req, req.cwd), folders: giveFolders(req, true) })
      return { ok: true, statusSource: 'hooks' }
    } catch (err) {
      return notStarted(err)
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

  function retainedCodexThread(req: SpawnRequest): { id: string; cwd: string; far?: true; nextTurn?: CodexNextTurn; launch?: LaunchOptions; recorded: () => Promise<AgentInfo | null> } | undefined {
    if (!req.adopt) return undefined
    const saved = sessionById(req.sessionId)
    if (!saved || !sameFolder(saved.cwd, req.cwd) || !isValidVendorSessionId(saved.vendorSessionId)) return undefined
    // On another machine, Codex knows the folder by its path there.
    const far = machinePlace(req.cwd)
    const threadId = saved.vendorSessionId
    const waits = { recorded: () => codexInfoOf(threadId), ...(saved.codexNextTurn ? { nextTurn: saved.codexNextTurn } : {}), ...(saved.launch ? { launch: saved.launch } : {}) }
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
              onGoOn: (goes) => (goes ? notePrompt(req.sessionId, 'restart') : noteGoOnTurn(req.sessionId, true)),
              onUnanswered: (what) => send('stream:event', req.sessionId, { kind: 'ask-unanswered', what } satisfies ClaudeStreamEvent),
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
      noteStartedAgain(req.sessionId)
      // Started at the page's size; one taken up from the session host is at the size it had.
      if (req.adopt) {
        terminalSizes.delete(req.sessionId)
        noteRanOn(req.sessionId)
        if (!streamed) noteTerminalTakenUp(req.sessionId)
      }
      else {
        terminalSizes.set(req.sessionId, { cols: Math.max(req.cols, 2), rows: Math.max(req.rows, 2) })
        // A new process: what this terminal printed until now is not among what the host gives again.
        if (!streamed) noteTerminalStarted(req.sessionId)
      }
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
          if (!again) {
            noteChatOutput(req.sessionId, data)
            streamed(data)
          }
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
            agentInTerminalEnded(p)
            if (firstWords !== null && saysSideloadRefused(firstWords)) return startWithoutExtras(req)
            endedAgents.add(req.sessionId)
            mailSessionStopped(req.sessionId)
            markTails.delete(req.sessionId)
          } else markTails.set(req.sessionId, read.tail)
        }
        if (!again) noteTerminalMoved(req.sessionId)
        const earlier = noteTerminalOutput(req.sessionId, data, again)
        terminalOutput(req.sessionId, data, again, size, earlier)
      })
      p.onStatus((status) => {
        if (ptys.get(req.sessionId) !== p) return
        // Only its connection went, and it is being made again: it is shown so, and has not ended.
        if (status.status === 'exited' && reconnecting(req.sessionId)) return send('agent:status', req.sessionId, 'exited', status.source, false)
        const before = statuses.get(req.sessionId)?.status ?? 'not-started'
        // A chat's stream says which limit it is at before its turn ends, whatever its hook says.
        const end = endAsKept(req.sessionId, status.status, endWithLimit(req.sessionId, status.end), status.turnFailed)
        if (end !== status.end) status = { ...status, end }
        statuses.set(req.sessionId, status)
        runStatus(req.sessionId, status.status)
        if (before !== status.status) noteMoved(req.sessionId)
        // The host reports idle before forwarding the stream result. Its flag covers both
        // failure and interruption: wait for the result to distinguish them.
        const awaitResult = !!(req.stream && req.vendor === 'claude' && status.turnFailed)
        const shown = shownStatus(req.sessionId, status.status)
        send('agent:status', req.sessionId, shown, status.source, awaitResult && shown === status.status, status.end, status.resetsAt)
        mobileChanged()
        // Only more is known of the turn that ended: it is not over once more.
        if (before === status.status && status.end) return
        noteWorking(req.sessionId, status.status)
        // A turn that ends is told as ended from where its agent was, not as a question answered.
        noteStatus(req.sessionId, shown === 'needs-approval' ? shownStatus(req.sessionId, before) : before, shown, undefined, status.end)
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
        forgetQuiet(req.sessionId)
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
      const stop = stopsFromNow(sessionId)
      await ended
      if (stop.stopped()) return STOPPED_FIRST
      removeHookSettings(sessionId)
      streamGiveAgain(sessionId, unheard)
      const reply = await (req.stream ? startStream(req) : startTerminal(req)).finally(() => streamGiveAgain(sessionId, []))
      if (!reply.ok && !stop.stopped()) sayEnded(sessionId, reply.error)
      return reply
    }
    const reply = start().catch(notStarted)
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
    giveEarlyKeys(id)
    return true
  }
  startMachineBack({ takeUp: takeUpAgain, ended: endedAway })

  return { adoptSession, startTerminal, startStream, startCodexServer }
}

export type SessionRuntime = ReturnType<typeof createSessionRuntime>

/** A session cut off from its machine is not waited for any longer: said and done now, as for any that ended. */
function endedAway({ id, status = 'not-started', source }: AwaySession): void {
  dropEarlyKeys(id)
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
  forgetStoppedWork(sessionId)
  // What was under way is not waited for, nor said: the person stopped it.
  noteStatus(sessionId, statuses.get(sessionId)?.status ?? 'not-started', 'exited', undefined, undefined, true)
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
  forgetEarlyKeys(sessionId)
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
 * if it had not after a while (see stopWaitMs), or while a host left running has not said what it runs. `again` as in killSession.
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
  const exit = ending.get(sessionId) ?? hostAwaited()
  killSession(sessionId, again)
  if (!exit) return Promise.resolve(true)
  return Promise.race([exit.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), stopWaitMs(sessionById(sessionId)?.cwd)))])
}

/**
 * How long a session has to stop. Longer on another machine: where Windows there refuses `taskkill` to
 * the person, that alone takes some five seconds to be said, and only then is it ended another way (see
 * childEnd.ts).
 */
const stopWaitMs = (cwd: string | undefined): number => (cwd && machinePlace(cwd) ? 20_000 : 5000)
