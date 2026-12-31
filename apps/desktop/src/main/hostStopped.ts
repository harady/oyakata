// The session host went by itself, and every session it ran with it. They do not start again by
// themselves: one line in each window says how many stopped, with a button that starts them all
// again as when the app opens (one after another, their conversations continued; one cut off
// mid-turn is asked to go on). Not for a host the app ends (quitting, updating, restarting it).
// One started by hand leaves the list; should the host go again, the line is there again.
import { isHere, type AppState } from '@oyakata/core'
import { appState, backgroundNow, workingNow } from './appState'
import { dropHostNote, notifyHostStopped } from './attention'
import { sendToOwners, startAgainInWindows, tellRestarting } from './hostRestart'
import { ptys, send, starting } from './mainContext'
import { quitState } from './quit'
import { onHostStopped } from './sessionHost'
import { mailHostRestarted, mailHostRestarting, mailMayEndWithHost } from './sessionMail'

/** Those that ended with it and have not been started since. */
const stopped = new Set<string>()
/** The person had them all started again: the line is gone, and those whose turn has not come are kept here still. */
let resuming = false
/** What the windows were told last. */
let told = ''
/** How long after the host went its sessions' ends have all been said here. */
const ENDS_SAID_MS = 500

/** Whether it ended with its host: that is said once for all of them. */
export const stoppedWithHost = (id: string): boolean => stopped.has(id)

/** Those the line counts. */
export const hostStoppedNow = (): string[] => (resuming ? [] : [...stopped])

function changed(): void {
  const now = hostStoppedNow()
  if (!now.length) dropHostNote()
  if (now.join() === told) return
  told = now.join()
  send('host:stopped-list', now)
}

/**
 * `ids`: what it ran, told just before each is said to have ended. One being started counts too: it
 * fails with the host it was asked of, or leaves the list as it runs on a new one.
 */
function hostStopped(ids: readonly string[]): void {
  if (quitState.agreed) return
  const sessions = (appState() as AppState | null)?.sessions ?? []
  const listed = new Set(sessions.filter((s) => !s.archived && !s.draft).map((s) => s.id))
  const cutShort = sessions.filter((s) => starting.has(s.id) && isHere(s.cwd)).map((s) => s.id)
  for (const id of [...stopped, ...ids, ...cutShort]) {
    if (listed.has(id)) stopped.add(id)
    else stopped.delete(id)
  }
  if (!stopped.size) return
  resuming = false
  const all = [...stopped]
  // What is held for them, or is on its way as a first message, waits for them to start.
  mailHostRestarting(all)
  tellRestarting(all)
  // Each is asked to go on however it is started: by hand, or with the others.
  sendToOwners('host:stopped', all, workingNow, backgroundNow)
  setTimeout(mailHostRestarted, ENDS_SAID_MS)
  changed()
  notifyHostStopped(hostStoppedNow)
}

export function watchHostStopped(): void {
  onHostStopped(hostStopped, mailMayEndWithHost)
}

/** One is being started, by hand or in its turn, or runs now. */
export function noteStartedAgain(id: string): void {
  if (stopped.delete(id)) changed()
}

/** Starts them all again, each in the window that looks after it. */
export function resumeStopped(): void {
  for (const id of stopped) if (ptys.has(id) || starting.has(id)) stopped.delete(id)
  resuming = stopped.size > 0
  changed()
  startAgainInWindows([...stopped], workingNow, backgroundNow)
}

/** The line was closed: they stay as they are, each with its own Restart. */
export function dismissStopped(): void {
  stopped.clear()
  resuming = false
  // Nothing waits for them any more.
  tellRestarting([])
  changed()
}
