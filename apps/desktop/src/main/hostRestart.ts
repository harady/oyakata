// Restarting the session host from the app (the Resource manager), for a host that has stuck: every
// session it ran ends with it and starts again on a new one, in the window that looks after it,
// its conversation continued; one cut off mid-turn is asked to go on, and one that waited for work it
// left in the background is told that it stopped, as after the app restarts.
import { HOST_NOT_KNOWN, type HostRestartReply } from '../shared/api'
import { backgroundNow, noteCutOffWithHost, workingNow } from './appState'
import { openWindows } from './mainContext'
import { HOST_END_WAIT_MS } from './quit'
import { restartSessionHost } from './sessionHost'
import { mailHostRestarted, mailHostRestarting } from './sessionMail'
import { ownerOf } from './viewers'

/** A restart under way: one asked again meanwhile (another window's) is that one. */
let restarting: Promise<HostRestartReply> | null = null

/** Whether it is being restarted: its sessions end with it only to start again. */
export const hostRestarting = (): boolean => restarting !== null

export function restartHostFromApp(): Promise<HostRestartReply> {
  restarting ??= restart().finally(() => {
    restarting = null
  })
  return restarting
}

/**
 * Each is started again by the window that looks after its terminal; one no window drew (a tab
 * behind another since the app opened, a workbench not shown) by the first window, so no two
 * windows start the same one.
 */
function byWindow(ids: string[]): Map<number, string[]> {
  const first = openWindows()[0]?.pageId
  const byPage = new Map<number, string[]>()
  for (const id of ids) {
    const page = ownerOf(id) ?? first
    if (page !== undefined) byPage.set(page, [...(byPage.get(page) ?? []), id])
  }
  return byPage
}

/** Each window is told which of its sessions end with the host, before they do: what waits to be sent to one waits on (none: they do not start again). */
export function tellRestarting(ids: string[]): void {
  const byPage = byWindow(ids)
  for (const w of openWindows()) if (!w.win.isDestroyed()) w.win.webContents.send('host:restarting', byPage.get(w.pageId) ?? [])
}

/**
 * Tells each window which of `ids` it looks after, with those of them cut off in the middle of a
 * turn and those whose work in the background stopped. Also one with none, so nothing waits on there.
 * Kept here too: whichever window one is started in, it is asked to go on only if it has not got to work since.
 */
export function sendToOwners(channel: 'host:restarted' | 'host:stopped', ids: string[], working: ReadonlySet<string>, background: ReadonlySet<string>): void {
  noteCutOffWithHost(ids.filter((id) => working.has(id)), ids.filter((id) => background.has(id)))
  const byPage = byWindow(ids)
  for (const w of openWindows()) {
    const mine = byPage.get(w.pageId) ?? []
    if (!w.win.isDestroyed()) w.win.webContents.send(channel, mine, mine.filter((id) => working.has(id)), mine.filter((id) => background.has(id)))
  }
}

/** Each window starts again those it looks after, their conversations continued. */
export const startAgainInWindows = (ids: string[], working: ReadonlySet<string>, background: ReadonlySet<string>): void => sendToOwners('host:restarted', ids, working, background)

async function restart(): Promise<HostRestartReply> {
  let ended: string[] = []
  let error: string | undefined
  let working = new Set<string>()
  let background = new Set<string>()
  const ids = await restartSessionHost(HOST_END_WAIT_MS, (running) => {
    ended = running
    working = new Set(running.filter((id) => workingNow.has(id)))
    background = new Set(running.filter((id) => backgroundNow.has(id)))
    mailHostRestarting(running)
    tellRestarting(running)
  }).catch((err: unknown) => {
    // The old host has stopped. Each session gets another chance to reach the new one on start.
    if (err instanceof Error && err.message === HOST_NOT_KNOWN) {
      error = HOST_NOT_KNOWN
      return ended
    }
    tellRestarting([])
    throw err
  }).finally(mailHostRestarted)
  if (!ids) return { ok: false, error: 'Sessions run inside the app, with no session host to restart.' }
  startAgainInWindows(ids, working, background)
  return error ? { ok: false, error } : { ok: true, sessions: ids.length }
}
