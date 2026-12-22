// A bot in the app's state: its workbench, with its conversation with the person in the first pane
// and the sessions it starts beside it, made again when the person has closed or removed them.
// Nothing of the bot is kept in the state itself: the ids come from its record (see bots.ts).

import { renameSession, renameWorkbench, updateLayout, type AppState, type Session, type Workbench } from './index.ts'
import { setWorkbenchColor } from './workbenchColors.ts'
import type { Bot } from './bots.ts'
import { sessionSendPermission, type DefaultPermission } from './cli.ts'
import { activateTab, gridLayout, paneHolding, panesOf, placeSession, replaceTab, sessionsInLayout, setPaneSession, splitPane, tabsOf } from './layout.ts'
import { cleanLaunchOptions } from './launch.ts'
import { projectKey } from './projects.ts'
import { launchToStart, newSessionDefaults, newSessionViewFields, withoutForbiddenPermission } from './settings.ts'
import { unarchiveSession } from './sessionFlags.ts'

/** The bot's conversation with the person as a session of the state: made when it is not there, brought back when put away. */
function withBotHomeSession(state: AppState, bot: Bot, now: number): AppState {
  const id = bot.homeSessionId
  if (!id) return state
  const had = state.sessions.find((s) => s.id === id)
  if (!had) {
    const launch = withoutForbiddenPermission(state.settings, cleanLaunchOptions(bot.launch))
    const session: Session = {
      id,
      vendor: bot.vendor,
      cwd: bot.folder,
      title: bot.name,
      titleSince: now,
      createdAt: now,
      ...newSessionViewFields(state.settings, bot.vendor, 'chat'),
      ...(launch ? { launch } : {}),
      ...(launch?.permission ? { chosenPermission: launch.permission } : {}),
    }
    return { ...state, sessions: [...state.sessions, session] }
  }
  return had.archived ? unarchiveSession(state, id) : state
}

/**
 * A bot's conversation has been replaced by a new one: every workbench other than its own that showed
 * the old one shows the new one in its place. (The old one is put away after, which takes it out of
 * the bot's own workbench.)
 */
export function handOverBotConversation(state: AppState, oldId: string, bot: Bot, now = Date.now()): AppState {
  const newId = bot.homeSessionId
  if (!newId || newId === oldId) return state
  // The new conversation may not be in this window's state yet (the bot's own workbench is open in another window).
  const withNew = withBotHomeSession(state, bot, now)
  let changed = withNew !== state
  const workbenches = withNew.workbenches.map((w) => {
    if (w.id === bot.workbenchId) return w
    const holder = paneHolding(w.layout, oldId)
    if (!holder) return w
    changed = true
    return { ...w, layout: replaceTab(w.layout, holder.id, oldId, newId) }
  })
  return changed ? { ...withNew, workbenches } : state
}

/** The ids of the bots' conversations (with the person, and their work). */
export function botConversationIds(bots: readonly Bot[]): Set<string> {
  return new Set(bots.flatMap((b) => [b.homeSessionId, b.workSessionId].filter((id): id is string => !!id)))
}

/**
 * Sessions the lists leave to the bots: their conversations, and others in a bot's own folder (an
 * earlier conversation of one, kept). The sessions a bot starts in other folders are listed as any.
 */
export function botSessionTest(bots: readonly Bot[], platform: string): (session: Pick<Session, 'id' | 'cwd'>) => boolean {
  if (bots.length === 0) return () => false
  const ids = botConversationIds(bots)
  const folders = new Set(bots.map((b) => projectKey(b.folder, platform)))
  return (s) => ids.has(s.id) || folders.has(projectKey(s.cwd, platform))
}

/**
 * Why a session may not send a message to a bot, or null when it may (see sessionSendPermission).
 * What a bot is sent goes to its work conversation, whichever of its conversations was named, and
 * that one may be replaced before it goes: so the sender is held to each of those there, and to one
 * started now with the bot's settings. `target`: the conversation named. `defaults`: those of the
 * sender's agent in its folder, and of the bot's in the bot's.
 */
export function botSendPermission(
  state: Pick<AppState, 'sessions' | 'settings'>,
  caller: Pick<Session, 'vendor' | 'launch' | 'chosenPermission'>,
  target: Pick<Session, 'vendor' | 'launch' | 'title'>,
  bot: Pick<Bot, 'vendor' | 'launch' | 'homeSessionId' | 'workSessionId'>,
  callerEnded: boolean,
  defaults: { caller?: DefaultPermission; bot?: DefaultPermission },
): string | null {
  const ids = [bot.homeSessionId, bot.workSessionId]
  const next = launchToStart(state.settings, bot.vendor, { ...newSessionDefaults(state.settings, bot.vendor), ...bot.launch }, defaults.bot)
  for (const to of [target, ...state.sessions.filter((s) => ids.includes(s.id)), { vendor: bot.vendor, launch: next }]) {
    const refusal = sessionSendPermission(caller, { vendor: to.vendor, launch: to.launch, title: target.title }, callerEnded, { caller: defaults.caller, target: defaults.bot })
    if (refusal) return refusal
  }
  return null
}

/** The bots' workbenches, which are listed with the bots and not among the workbenches. */
export function botWorkbenchIds(bots: readonly Bot[]): Set<string> {
  return new Set(bots.map((b) => b.workbenchId))
}

/**
 * The sessions listed under a bot's row: those its workbench holds besides its conversations, then
 * the others it started (their tabs closed, or opened in another window) and the others in its
 * folder, which the projects' lists leave to it (see botSessionTest). Not those put away.
 */
export function botWorkSessions(state: AppState, bot: Bot, platform: string): Session[] {
  const own = botConversationIds([bot])
  const listed = (s: Session) => !s.draft && !s.archived && !own.has(s.id)
  const wb = state.workbenches.find((w) => w.id === bot.workbenchId)
  const held = (wb ? sessionsInLayout(wb.layout) : []).flatMap((id) => state.sessions.filter((s) => s.id === id && listed(s)))
  const heldIds = new Set(held.map((s) => s.id))
  const folder = projectKey(bot.folder, platform)
  const others = state.sessions.filter((s) => listed(s) && !heldIds.has(s.id) &&
    ((s.startedById !== undefined && own.has(s.startedById)) || projectKey(s.cwd, platform) === folder))
  return [...held, ...others]
}

/**
 * The state with a bot's workbench and its conversation with the person there, in front, in the
 * first pane (a workbench made here has that one pane; the work the bot starts splits it, see
 * addStartedSession; where that work is open still, the conversation comes back on its left):
 * each made again where it is gone (its conversation then starts anew, with the same role and memory),
 * one put away brought back. Its workbench takes the bot's name and colour. Not switched to.
 */
export function withBotWorkbench(state: AppState, bot: Bot, now = Date.now()): AppState {
  let next = state
  const found = next.workbenches.find((w) => w.id === bot.workbenchId)
  if (!found) {
    const wb: Workbench = { id: bot.workbenchId, name: bot.name, layout: gridLayout(1, 1), color: bot.color }
    next = { ...next, workbenches: [...next.workbenches, wb] }
  } else if (found.name !== bot.name || found.color !== bot.color) {
    next = { ...next, workbenches: next.workbenches.map((w) => (w.id === found.id ? { ...w, name: bot.name, color: bot.color } : w)) }
  }
  const id = bot.homeSessionId
  if (!id) return next
  next = withBotHomeSession(next, bot, now)
  return updateLayout(next, bot.workbenchId, (l) => {
    const holder = paneHolding(l, id)
    if (holder) return holder.sessionId === id ? l : activateTab(l, holder.id, id)
    const first = panesOf(l)[0]
    if (!first) return placeSession(l, id)
    return tabsOf(first).length ? splitPane(l, first.id, 'left', id).layout : setPaneSession(l, first.id, id, 0)
  })
}

/**
 * The state after a bot's settings changed: its workbench takes its name and colour, and its
 * conversation its new name, unless the person has named that otherwise.
 */
export function withBotSettings(state: AppState, before: Bot, after: Bot, now = Date.now()): AppState {
  let next = setWorkbenchColor(renameWorkbench(state, after.workbenchId, after.name), after.workbenchId, after.color)
  const home = after.homeSessionId ? next.sessions.find((s) => s.id === after.homeSessionId) : undefined
  if (home && before.name !== after.name && home.title === before.name) next = renameSession(next, home.id, after.name, now)
  return next
}

/**
 * The state with one of a bot's sessions in front in its workbench (see withBotWorkbench, called
 * first): where it is not there, in a pane beside the conversation, as the bot's work goes.
 */
export function showBotWork(state: AppState, bot: Bot, sessionId: string): AppState {
  if (!state.sessions.some((s) => s.id === sessionId && !s.archived)) return state
  return updateLayout(state, bot.workbenchId, (l) => {
    const holder = paneHolding(l, sessionId)
    if (holder) return activateTab(l, holder.id, sessionId)
    const home = bot.homeSessionId ? paneHolding(l, bot.homeSessionId) : null
    const other = panesOf(l).find((p) => p.id !== home?.id)
    if (other) return setPaneSession(l, other.id, sessionId, tabsOf(other).length)
    return home ? splitPane(l, home.id, 'right', sessionId).layout : placeSession(l, sessionId)
  })
}
