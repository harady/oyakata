// A bot in the app's state: its workbench, with its conversation with the person in the first pane
// and the sessions it starts beside it, made again when the person has closed or removed them.
// Nothing of the bot is kept in the state itself: the ids come from its record (see bots.ts).

import { updateLayout, type AppState, type Session, type Workbench } from './index.ts'
import type { Bot } from './bots.ts'
import { gridLayout, paneHolding, panesOf, placeSession, sessionsInLayout, setPaneSession } from './layout.ts'
import { cleanLaunchOptions } from './launch.ts'
import { projectKey } from './projects.ts'
import { newSessionViewFields, withoutForbiddenPermission } from './settings.ts'
import { unarchiveSession } from './sessionFlags.ts'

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

/** The bots' workbenches, which are listed with the bots and not among the workbenches. */
export function botWorkbenchIds(bots: readonly Bot[]): Set<string> {
  return new Set(bots.map((b) => b.workbenchId))
}

/** The sessions a bot's workbench holds besides its conversations: those listed under its row. */
export function botWorkSessions(state: AppState, bot: Bot): Session[] {
  const wb = state.workbenches.find((w) => w.id === bot.workbenchId)
  if (!wb) return []
  const own = botConversationIds([bot])
  return sessionsInLayout(wb.layout).flatMap((id) => state.sessions.filter((s) => s.id === id && !s.draft && !own.has(id)))
}

/**
 * The state with a bot's workbench and its conversation with the person there, in the first pane:
 * each made again where it is gone (its conversation then starts anew, with the same role and memory),
 * one put away brought back. Its workbench takes the bot's name and colour. Not switched to.
 */
export function withBotWorkbench(state: AppState, bot: Bot, now = Date.now()): AppState {
  let next = state
  const found = next.workbenches.find((w) => w.id === bot.workbenchId)
  if (!found) {
    const wb: Workbench = { id: bot.workbenchId, name: bot.name, layout: gridLayout(2, 1), color: bot.color }
    next = { ...next, workbenches: [...next.workbenches, wb] }
  } else if (found.name !== bot.name || found.color !== bot.color) {
    next = { ...next, workbenches: next.workbenches.map((w) => (w.id === found.id ? { ...w, name: bot.name, color: bot.color } : w)) }
  }
  const id = bot.homeSessionId
  if (!id) return next
  const had = next.sessions.find((s) => s.id === id)
  if (!had) {
    const launch = withoutForbiddenPermission(next.settings, cleanLaunchOptions(bot.launch))
    const session: Session = {
      id,
      vendor: bot.vendor,
      cwd: bot.folder,
      title: bot.name,
      titleSince: now,
      createdAt: now,
      ...newSessionViewFields(next.settings, bot.vendor, 'chat'),
      ...(launch ? { launch } : {}),
      ...(launch?.permission ? { chosenPermission: launch.permission } : {}),
    }
    next = { ...next, sessions: [...next.sessions, session] }
  } else if (had.archived) {
    next = unarchiveSession(next, id)
  }
  const layout = next.workbenches.find((w) => w.id === bot.workbenchId)!.layout
  if (!paneHolding(layout, id)) {
    const first = panesOf(layout)[0]
    next = updateLayout(next, bot.workbenchId, (l) => (first ? setPaneSession(l, first.id, id, 0) : placeSession(l, id)))
  }
  return next
}
