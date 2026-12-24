// Restarting the session host from the app (the Resource manager), for a host that has stuck: every
// session it ran ends with it and starts again on a new one, in the window that looks after it,
// its conversation continued; one cut off mid-turn is asked to go on, and one that waited for work it
// left in the background is told that it stopped, as after the app restarts.
import type { HostRestartReply } from '../shared/api'
import { backgroundNow, workingNow } from './appState'
import { openWindows } from './mainContext'
import { HOST_END_WAIT_MS } from './quit'
import { restartSessionHost } from './sessionHost'
import { mailHostRestarted, mailHostRestarting } from './sessionMail'
import { ownerOf } from './viewers'

/** A restart under way: one asked again meanwhile (another window's) is that one. */
let restarting: Promise<HostRestartReply> | null = null

export function restartHostFromApp(): Promise<HostRestartReply> {
  restarting ??= restart().finally(() => {
    restarting = null
  })
  return restarting
}

async function restart(): Promise<HostRestartReply> {
  let working = new Set<string>()
  let background = new Set<string>()
  const ids = await restartSessionHost(HOST_END_WAIT_MS, (running) => {
    working = new Set(running.filter((id) => workingNow.has(id)))
    background = new Set(running.filter((id) => backgroundNow.has(id)))
    mailHostRestarting(running)
  }).finally(mailHostRestarted)
  if (!ids) return { ok: false, error: 'Sessions run inside the app, with no session host to restart.' }
  // Each is started again by the window that looks after its terminal; one no window drew (a tab
  // behind another since the app opened, a workbench not shown) by the first window, so no two
  // windows start the same one.
  const windows = openWindows()
  const byPage = new Map<number, string[]>()
  for (const id of ids) {
    const page = ownerOf(id) ?? windows[0]?.pageId
    if (page !== undefined) byPage.set(page, [...(byPage.get(page) ?? []), id])
  }
  for (const w of windows) {
    const mine = byPage.get(w.pageId)
    if (mine && !w.win.isDestroyed()) w.win.webContents.send('host:restarted', mine, mine.filter((id) => working.has(id)), mine.filter((id) => background.has(id)))
  }
  return { ok: true, sessions: ids.length }
}
