// What a window's page is asked to do in a session's terminal (for a phone, or a message from another
// session) or to start (a scheduled task's run), through the window that looks after it.
import { app } from 'electron'
import type { MailNotNow, MobileAct, ScheduledTask, SessionCommandAct, SessionMailAct } from '@oyakata/core'
import { type AppWindow, openWindows, PHONE_ACT_MS, phoneActs, windowOf } from './mainContext'
import type { ScheduledStart } from './scheduledTasks'
import type { BotWorkStart } from '../shared/api'
import { START_WAIT_MS } from '../shared/worktreeWaits'
import { createWindow, foldLater, stopFolding } from './windowManager'
import { keptWindowsAway } from './windowPlace'

/**
 * How long a message given into Claude Code's turn under way may take: its window waits to see it
 * sent, a screen of Claude Code's own over its input box meanwhile, up to ten minutes (see
 * typeIntoTurn in the window's terminalMail.ts).
 */
export const INTO_TURN_ACT_MS = 11 * 60_000

/**
 * The window whose page does a phone's act in a session's terminal: the one looking after it, else
 * the first open. With none (folded), one is made again, unseen.
 */
function windowForPhone(sessionId: string): AppWindow | null {
  const open = openWindows()
  const owner = open.find((w) => w.owns.includes(sessionId))
  if (owner ?? open[0]) return owner ?? open[0]!
  if (!app.isReady()) return null
  stopFolding()
  const away = keptWindowsAway()
  const made = away.length ? away.map((k) => createWindow(k.lastWorkbench ?? undefined, { place: k.place, entry: k }, true)) : [createWindow(undefined, undefined, true)]
  return windowOf(made[0]!.webContents) ?? null
}

/**
 * How long an item's answer, or a bot's wake, to a session started for it may take to go: its
 * agent is waited for up to 90 s (see sendForPhone).
 */
export const ANSWER_START_MS = 120_000

/**
 * Does what a phone asked in a session's terminal, through a window's page; whether it was done.
 * A message from another session not typed in: `notTyped` hears why, as the page says.
 */
export function phoneAct(sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct, notTyped?: (why: MailNotNow) => void): Promise<boolean> {
  return actInWindow(sessionId, act, PHONE_ACT_MS, notTyped).then((ok) => ok === true)
}

/**
 * The same, done, not done, or 'unsure': maybe done, never said so (a message typed into Claude
 * Code's input box as it works, never seen sent from there). Not taken by its page within the
 * usual time: not done (it is taken back, never to be done later). Taken, not answered within
 * `ms`: 'unsure'. Its page gone first: the same, at once.
 */
export function actInWindow(sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct, ms: number, notTyped?: (why: MailNotNow) => void, still?: () => boolean): Promise<boolean | 'unsure'> {
  if (still && !still()) return Promise.resolve(false)
  const w = windowForPhone(sessionId)
  if (!w) return Promise.resolve(false)
  // A window not shown (closed to its icon, or made for this) is not folded while it does it, and
  // folds a while after.
  const unseen = !w.win.isVisible()
  if (unseen) stopFolding()
  const asked = phoneActs.ask(w.pageId, sessionId, act, ms, still).then(({ ok, why }) => {
    if (ok === false && why) notTyped?.(why)
    if (unseen && !w.win.isDestroyed() && !w.win.isVisible() && !phoneActs.size) foldLater()
    return ok
  })
  if (!w.win.webContents.isLoading()) w.win.webContents.send('phone:acts-waiting')
  return asked
}

// Scheduled tasks' runs, started by a window's page (see scheduledTasks.ts): queued for it to take
// (scheduled:starts), as a phone's acts are, with what to call once it has started the session.
export const scheduledQueue = new Map<number, ({ n: number; task: ScheduledTask; item?: number; replacedSeen?: number } | { n: number; bot: BotWorkStart })[]>()
export const scheduledDone = new Map<number, (result: ScheduledStart) => void>()
let scheduledStarts = 0

/** Starts a scheduled task's run, through a window's page: one made again, unseen, if folded. `item`: the item its new session is linked to; `replacedSeen`: see SpawnRequest. */
export function startScheduledRun(task: ScheduledTask, also: { item?: number; replacedSeen?: number } = {}): Promise<ScheduledStart> {
  return startInPage({ task, ...(also.item === undefined ? {} : { item: also.item }), ...(also.replacedSeen === undefined ? {} : { replacedSeen: also.replacedSeen }) }, START_WAIT_MS)
}

/** Gives a bot's work conversation what came in for it, through a window's page; answered once it went (or did not). */
export function startBotWork(bot: BotWorkStart): Promise<ScheduledStart> {
  return startInPage({ bot }, ANSWER_START_MS)
}

function startInPage(what: { task: ScheduledTask; item?: number; replacedSeen?: number } | { bot: BotWorkStart }, ms: number): Promise<ScheduledStart> {
  const w = windowForPhone('')
  if (!w) return Promise.resolve({ ok: false, error: 'The app has no window to start it from yet' })
  const unseen = !w.win.isVisible()
  if (unseen) stopFolding()
  return new Promise((resolve) => {
    const n = ++scheduledStarts
    const done = (result: ScheduledStart) => {
      clearTimeout(timer)
      scheduledDone.delete(n)
      if (unseen && !w.win.isDestroyed() && !w.win.isVisible() && !scheduledDone.size && !phoneActs.size) foldLater()
      resolve(result)
    }
    const timer = setTimeout(() => {
      // Not to be done later: taken off the queue, and the page told (it may have taken it already).
      const queued = scheduledQueue.get(w.pageId)
      if (queued) scheduledQueue.set(w.pageId, queued.filter((q) => q.n !== n))
      if (!w.win.isDestroyed()) w.win.webContents.send('scheduled:expired', n)
      done({ ok: false, error: 'The window did not start it in time' })
    }, ms)
    scheduledDone.set(n, done)
    scheduledQueue.set(w.pageId, [...(scheduledQueue.get(w.pageId) ?? []), { n, ...what }])
    if (!w.win.webContents.isLoading()) w.win.webContents.send('scheduled:waiting')
  })
}
