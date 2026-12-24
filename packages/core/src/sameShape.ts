// A new workbench in the shape of one there: the same panes, with a New session page for each of its
// sessions, its folder and agent chosen. Nothing of the conversations is copied, nor what was open
// beside them (files, web pages), which was about the job they were for.

import { lastAccount, sameAccountFolder, vendorAccounts, type VendorAccount } from './accounts.ts'
import { newId } from './ids.ts'
import { NEW_SESSION_TITLE, nextWorkbenchColor, setActiveWorkbench, type AppState, type Session, type Workbench } from './index.ts'
import { cleanLaunchOptions } from './launch.ts'
import { panesOf, tabsOf, type LayoutNode, type PaneNode } from './layout.ts'
import { newSessionDefaults, withoutForbiddenPermission, worktreeRemembered } from './settings.ts'
import { folderToTrust } from './worktrees.ts'

/** The sessions of a workbench whose shape can be made anew: a bot's conversation (`skip`) is the bot's alone. */
export function shapedSessions(state: AppState, id: string, skip: ReadonlySet<string> = new Set()): Session[] {
  const w = state.workbenches.find((x) => x.id === id)
  if (!w) return []
  return panesOf(w.layout).flatMap(tabsOf).flatMap((tab) => (skip.has(tab) ? [] : state.sessions.filter((s) => s.id === tab)))
}

/** The account a session ran with; the last one chosen, as for any new session, once it is off the settings. */
function accountLike(state: AppState, s: Session): VendorAccount | undefined {
  if (!s.account) return undefined
  return vendorAccounts(state.settings, s.vendor).find((a) => sameAccountFolder(a.folder, s.account?.folder)) ?? lastAccount(state.settings, s.vendor)
}

/** The page a session like this one is started from: in its project, in a worktree of its own when it had one. */
function pageLike(state: AppState, s: Session, now: number): Session {
  const cwd = folderToTrust(s)
  const launch = s.vendor === 'shell' ? undefined : withoutForbiddenPermission(state.settings, cleanLaunchOptions(newSessionDefaults(state.settings, s.vendor, cwd)))
  const account = accountLike(state, s)
  const useWorktree = s.draft ? s.useWorktree : (!!s.worktree && !s.worktree.existing) || worktreeRemembered(state.settings, cwd)
  return {
    id: newId('s'), vendor: s.vendor, cwd, title: NEW_SESSION_TITLE, createdAt: now, draft: true, shaped: true,
    ...(launch ? { launch } : {}), ...(account ? { account } : {}), ...(useWorktree ? { useWorktree: true } : {}),
  }
}

/** Adds a workbench in the shape of `id`, right below it and in its group, and shows it. The one it is made from is left as it is. */
export function addWorkbenchLike(state: AppState, id: string, name: string, skip: ReadonlySet<string> = new Set(), now = Date.now()): AppState {
  const like = state.workbenches.find((w) => w.id === id)
  const sessions = shapedSessions(state, id, skip)
  if (!like || !sessions.length) return state
  const pages = new Map(sessions.map((s) => [s.id, pageLike(state, s, now)]))
  let focusedPaneId: string | undefined
  const paneLike = (p: PaneNode): PaneNode => {
    const tabs = tabsOf(p).flatMap((tab) => pages.get(tab)?.id ?? [])
    const shown = (p.sessionId && pages.get(p.sessionId)?.id) ?? tabs[0] ?? null
    const made: PaneNode = { kind: 'pane', id: newId('p'), sessionId: shown, ...(tabs.length > 1 ? { tabs } : {}), ...(p.collapsed ? { collapsed: true } : {}) }
    if (p.id === like.focusedPaneId) focusedPaneId = made.id
    return made
  }
  const nodeLike = (node: LayoutNode): LayoutNode =>
    node.kind === 'pane' ? paneLike(node) : { ...node, id: newId('n'), children: node.children.map(nodeLike), sizes: [...node.sizes] }
  const layout = nodeLike(like.layout)
  const w: Workbench = { id: newId('wb'), name: name.trim() || 'Workbench', layout, color: nextWorkbenchColor(state.workbenches), ...(like.group ? { group: like.group } : {}), ...(focusedPaneId ? { focusedPaneId } : {}) }
  const workbenches = state.workbenches.flatMap((x) => (x === like ? [x, w] : [x]))
  return setActiveWorkbench({ ...state, sessions: [...state.sessions, ...pages.values()], workbenches }, w.id, now)
}
