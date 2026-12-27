// What the app gives updateAlone.ts to decide by: what goes on in this app, and how it restarts.

import { app } from 'electron'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { installsUpdatesOnQuit, parseState, updateModeOf, type SessionStatus } from '@oyakata/core'
import { pendingBrowserAccess } from './agentBrowser'
import { pendingApprovals } from './approvals'
import { archiveCommandsRunning } from './archiveCommand'
import { appState, sessionById, savedSettings } from './appState'
import { notifyUpdateWaits } from './attention'
import { listBots } from './bots'
import { botWakeInfo } from './botWakes'
import { browserDownloadsGoing } from './browserDownloads'
import { machinesOf } from './farConversations'
import { farDownloadsGoing } from './farDownload'
import { hiddenRunsGoing, isTestRun } from './hiddenRun'
import { hostRestarting } from './hostRestart'
import { cloning } from './ipc/cloneIpc'
import { reconnectingNow } from './machineBack'
import { closesToTray, endedAgents, movingSessions, openWindows, phoneActs, ptys, starting, statuses, terminalWindows, waitingForTrust } from './mainContext'
import { mobileDevices } from './mobile'
import { hasQueuedMessages } from './queuedMessages'
import { scheduledRunsNear } from './scheduledTasks'
import { pendingSecrets } from './secrets'
import { foundTerminalPids, sessionsGoOnWith } from './sessionHost'
import { mailOnItsWay } from './sessionMail'
import { readShellsAtWork } from './shellWork'
import { sideChatsAsking } from './sideChats'
import { ALONE_VAR, LOOK_EVERY_MS, UpdateAlone, type AloneParts } from './updateAlone'
import { readyToInstall, readyUpdate, updateReady } from './updater'

/** Something that begins on its own this soon comes first; longer than the app is away. */
const SOON_MS = 3 * 60_000
const AT_WORK: ReadonlySet<SessionStatus> = new Set(['working', 'needs-approval', 'background'])

/**
 * In a hidden run only: this version counts as ready to install (OYAKATA_TEST_UPDATE_READY). Nothing is
 * installed: each time it would be is counted in globalThis.oyakataTestUpdateAlone, and it is then as if
 * it had not been; `holds` says what is in the way now.
 */
const testReady = isTestRun() ? process.env.OYAKATA_TEST_UPDATE_READY : undefined
const takesUpdates = closesToTray && (app.isPackaged || !!testReady)
const keptIn = () => join(app.getPath('userData'), 'update-alone.json')

let alone: UpdateAlone | null = null
let timer: ReturnType<typeof setInterval> | null = null

/** As the app starts, before its windows open: whether it comes back from an update it took by itself, and so opens none. */
export function backFromUpdateAlone(argv: readonly string[]): boolean {
  // Told to the installer only (see `go`): not to what this app starts.
  delete process.env[ALONE_VAR]
  if (!takesUpdates) return false
  alone = new UpdateAlone(keptIn(), app.getVersion())
  // The installer for Windows starts the new version with it (see restartToUpdate). On a Mac nothing is given.
  return alone.back(process.platform !== 'win32' || argv.includes('--updated'))
}

/** Looks now and then whether the update that is ready can be taken by itself. `restart`: as the person's Restart does. */
export function startUpdateAlone(restart: () => void): void {
  if (timer || !takesUpdates) return
  const parts = testReady ? testParts(partsWith(restart), testReady) : partsWith(restart)
  timer = setInterval(() => void alone?.look(parts).catch((err: unknown) => console.warn('Oyakata could not look whether to update by itself:', err)), LOOK_EVERY_MS)
  timer.unref()
}

export function stopUpdateAlone(): void {
  if (timer) clearInterval(timer)
  timer = null
}

function partsWith(restart: () => void): AloneParts {
  return {
    ready: () => (updateReady() ? (readyUpdate()?.version ?? null) : null),
    wanted: () => {
      const settings = savedSettings()
      return updateModeOf(settings) === 'download' && installsUpdatesOnQuit(settings) && sessionsGoOnWith(readyUpdate()?.hostRenewal ?? null, machinesInUse())
    },
    windowOpen: () => terminalWindows.size > 0 || openWindows().some(({ win }) => win.isVisible() || win.isMinimized()),
    busy,
    notNow,
    busyBesides: async () => {
      const shells = plainShells()
      return shells.length && (await readShellsAtWork(shells)) !== false ? 'a terminal runs a program' : null
    },
    installable: readyToInstall,
    go: () => {
      process.env[ALONE_VAR] = '1'
      restart()
    },
    tell: notifyUpdateWaits,
  }
}

function testParts(parts: AloneParts, version: string): AloneParts {
  const seen = { taken: 0, holds: async () => (parts.windowOpen() ? 'a window is open' : parts.busy() ?? (parts.notNow() ? 'not now' : await parts.busyBesides())) }
  ;(globalThis as { oyakataTestUpdateAlone?: typeof seen }).oyakataTestUpdateAlone = seen
  return {
    ...parts,
    ready: () => version,
    wanted: () => updateModeOf(savedSettings()) === 'download' && installsUpdatesOnQuit(savedSettings()),
    installable: async () => true,
    go: () => {
      seen.taken++
      rmSync(keptIn(), { force: true })
      alone = new UpdateAlone(keptIn(), app.getVersion())
    },
  }
}

/** The other machines that sessions are on. */
const machinesInUse = (): Set<string> => machinesOf((parseState(appState())?.sessions ?? []).filter((s) => !s.archived && !s.draft))

/** What goes on, waits for the person or waits its turn. */
function busy(): string | null {
  for (const [id, { status }] of statuses) if (AT_WORK.has(status)) return `session ${id} is ${status}`
  if (pendingApprovals().length || pendingSecrets().length || pendingBrowserAccess().length || waitingForTrust.size) return 'a question waits'
  if (starting.size || movingSessions.size || hostRestarting()) return 'a session starts'
  if (phoneActs.size || mobileDevices().some((d) => d.connected)) return 'a phone is connected'
  if (sideChatsAsking() || archiveCommandsRunning()) return 'an answer is awaited'
  // Cut off from its machine, perhaps with its agent at work: after a restart nothing makes that connection again.
  if (Object.values(reconnectingNow()).some((cut) => !cut.left)) return 'a session is being reconnected'
  if (cloning() || farDownloadsGoing() || browserDownloadsGoing()) return 'a copy is being made'
  for (const id of new Set([...ptys.keys(), ...statuses.keys(), ...foundTerminalPids().map((t) => t.id)])) if (hasQueuedMessages(id) || mailOnItsWay(id)) return `a message waits for session ${id}`
  return null
}

/** What is over in a moment, or begins in one, and says nothing of whether the computer is in use. */
function notNow(): boolean {
  // A closed window whose page is not let go yet (see foldLater): what it keeps is not known.
  if (openWindows().length || hiddenRunsGoing()) return true
  const now = Date.now()
  return scheduledRunsNear(now, SOON_MS) || listBots().some((bot) => {
    const info = botWakeInfo(bot, now)
    return !!info.goesOnAtLimit || (!info.stop && info.kept > 0) || (!info.stop && info.nextLookAt !== undefined && info.nextLookAt - now <= SOON_MS)
  })
}

/** The processes of the terminals that are at a shell, on this computer: its own sessions, and those whose agent ended. */
function plainShells(): number[] {
  const atShell = (id: string, ended: boolean) => ended || sessionById(id)?.vendor === 'shell'
  return [...new Set([
    ...[...ptys].flatMap(([id, t]) => (!t.machine && atShell(id, endedAgents.has(id)) ? [t.pid] : [])),
    ...foundTerminalPids().flatMap(({ id, pid, agentEnded }) => (atShell(id, agentEnded) ? [pid] : [])),
  ])]
}
