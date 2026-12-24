// The New session page for a link opened outside the app (see core's sessionLink.ts). Its message is
// someone else's, so the page asks more of the person than one of their own: it does not take the
// keyboard, starts in the mode that asks before each step, and is no shell.

import { activeWorkbench, askingPermission, defaultVendor, newId, newSessionDefaults, openDraft, paneHolding, removeSession, sessionsInLayout, updateDraft, worktreeRemembered, type AppState, type LaunchOptions, type VendorId } from '@oyakata/core'
import type { OpenedSessionLink } from '../../../shared/openedSessionLink'
import { newSessionLink, newSessionText, saveNewSessionLink, saveNewSessionText } from '../newSessionKept'

/** How an agent starts on a link's page: as the person has it, but asking. */
export function linkLaunch(state: AppState, vendor: VendorId, cwd: string): LaunchOptions {
  const permission = askingPermission(vendor)
  return { ...newSessionDefaults(state.settings, vendor, cwd), ...(permission ? { permission } : {}) }
}

/** The page of an earlier link, as that link left it: the next link takes its place, so links cannot pile up tabs. */
function untouchedPage(state: AppState): string | undefined {
  return sessionsInLayout(activeWorkbench(state).layout).find((id) => {
    const link = state.sessions.some((s) => s.id === id && s.draft) ? newSessionLink(id) : undefined
    return link !== undefined && newSessionText(id) === link.prompt
  })
}

/** Opens the page, always a new one: no page the person wrote on is touched. */
export function openSessionLink(
  link: OpenedSessionLink,
  { state, update, focusedPaneId, focusPane }: { state: AppState; update: (fn: (s: AppState) => AppState) => void; focusedPaneId: string; focusPane: (paneId: string) => void },
): void {
  const id = newId('s')
  const cwd = link.folder ?? ''
  const wanted = defaultVendor(state.settings, cwd || undefined)
  // A shell would run the message.
  const vendor = wanted === 'shell' ? 'claude' : wanted
  saveNewSessionLink(id, link)
  saveNewSessionText(id, link.prompt)
  const old = untouchedPage(state)
  const open = (s: AppState): AppState => {
    const holder = old && paneHolding(activeWorkbench(s).layout, old)
    const before = old ? removeSession(s, old) : s
    const input = { vendor, cwd, launch: linkLaunch(s, vendor, cwd), focusedPaneId: holder ? holder.id : focusedPaneId, preservedDrafts: new Set(before.sessions.filter((d) => d.draft).map((d) => d.id)) }
    const opened = openDraft(before, input, id).state
    return cwd && worktreeRemembered(s.settings, cwd) ? updateDraft(opened, id, { useWorktree: true }) : opened
  }
  const holder = paneHolding(activeWorkbench(open(state)).layout, id)
  update(open)
  if (holder) focusPane(holder.id)
  // The window comes to the front, perhaps as a key meant for another program is pressed.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}
