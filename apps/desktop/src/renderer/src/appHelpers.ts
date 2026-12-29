// Small helpers of the app's window that keep no state: the words of questions it asks, how often
// it looks things up again, and what a session or workbench shows.
import {
  conversationOf,
  fileTabPath,
  hasChatView,
  isFileTab,
  isWebTab,
  webTabPage,
  isHistoryVendor,
  paneHolding,
  panesOf,
  runsChatOnly,
  tabsOf,
  folderName,
  worktreesNotTold,
  worktreesToDelete,
  worktreeToDelete,
  type AppState,
  type LayoutNode,
  type PullRequest,
  type Session,
  type SessionWorktree,
  type Workbench,
  isHere,
  leavesFarConversation,
} from '@oyakata/core'
import { guestIdOf, leavingQuestion } from './browser'
import { forgetFileEdits, hasFileEdits, needsFileChoice, pendingFileSaves } from './editorDocument'
import { t } from './i18n'
import { placesNow } from './sameProjects'
import * as terminals from './terminalPool'

/** The unread count as a picture for the taskbar button: a red disc with the number (9+ above nine). */
export function countBadge(count: number): string | null {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')
  if (!g) return null
  g.fillStyle = '#d92d20'
  g.beginPath()
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  g.fill()
  const text = count > 9 ? '9+' : String(count)
  g.fillStyle = '#ffffff'
  g.font = `bold ${text.length > 1 ? 17 : 21}px "Segoe UI", system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, size / 2, size / 2 + 1)
  return canvas.toDataURL('image/png')
}

/** A question about removing a worktree waits this long for its links to be found, and then is asked without them. */
const LINKS_WAIT_MS = 2000
/** The sessions being asked about, so a second click does not ask again. */
const asking = new Set<string>()
/** The worktrees each question about removing a session said stay, as it is not known who works in them. */
const saidToStay = new Map<string, readonly string[]>()

/**
 * Asks whether to remove a session: saying so when its worktree and branch go with it, or why they
 * stay, that what links in the worktree lead to is not deleted, and that its conversation is kept.
 */
export async function askToRemove(state: AppState, session: Session): Promise<boolean> {
  if (asking.has(session.id)) return false
  asking.add(session.id)
  try {
    const placeOf = session.worktree ? await placesNow(state.sessions) : undefined
    const tree = worktreeToDelete(state.sessions, session, placeOf)
    const trees = worktreesToDelete(state.sessions, session, placeOf)
    const notTold = worktreesNotTold(state.sessions, session, placeOf)
    const notes = [removeWorktreeQuestion(session, tree, notTold.find((o) => o.path === session.worktree?.path)), othersNote(trees), trees.length ? staysNote(notTold) : null, trees.length ? await linksNote(trees) : null, conversationNote(session, tree !== null)]
    const yes = confirm(notes.filter(Boolean).join('\n\n'))
    if (yes) saidToStay.set(session.id, notTold.map((o) => o.path))
    return yes
  } finally {
    asking.delete(session.id)
  }
}

/** Which worktrees made with a session's own stay, as it is not known who works in them; null when none do. */
const staysNote = (notTold: readonly SessionWorktree[]): string | null =>
  notTold.length ? t('These worktrees made with it stay, as Oyakata cannot tell whether another session works in them: {paths}', { paths: notTold.map((o) => o.path).join(', ') }) : null

/** Says which worktrees stayed as it is not known who works in them, but for those the question about `id` named. */
export function sayStayed(id: string, notTold: readonly SessionWorktree[]): void {
  const said = saidToStay.get(id) ?? []
  saidToStay.delete(id)
  const paths = notTold.map((o) => o.path).filter((path) => !said.includes(path))
  if (paths.length) alert(t('The session was removed. Oyakata could not tell whether another session works in its worktree, so it was kept: {path}', { path: paths.join(', ') }))
}

/** Which other repositories' worktrees go with a session's own (the last of `trees`); null when none do. */
function othersNote(trees: readonly SessionWorktree[]): string | null {
  const others = trees.slice(0, -1)
  return others.length ? t('The worktrees made with it are deleted too: {folders}', { folders: others.map((o) => folderName(o.root)).join(', ') }) : null
}

/** What a question about deleting worktrees says of the links in them to folders elsewhere; null when they have none. */
export async function linksNote(trees: readonly SessionWorktree[]): Promise<string | null> {
  const found = await Promise.race([
    Promise.all(trees.map((tree) => window.oyakata.worktreeLinks(tree.root, tree.path, tree.branch).catch(() => []))),
    new Promise<string[][]>((done) => setTimeout(done, LINKS_WAIT_MS, [])),
  ])
  const links = found.flat()
  return links.length ? t('It has links to folders outside it ({links}). Only the links are deleted: what is in those folders stays.', { links: fileList(links) }) : null
}

/** What is left of a session's conversation once it is removed; null when it has none. */
function conversationNote(session: Session, folderGoes: boolean): string | null {
  const has = conversationOf(session)
  if (!has) return null
  // The History tab resumes one it lists while its folder is there.
  // On another machine it knows only those whose ID it has (see farConversations.ts).
  const resumable = !folderGoes && isHistoryVendor(session.vendor) && (isHere(session.cwd) || leavesFarConversation(session))
  if (has === 'maybe') return resumable ? t('Any conversation record is kept: you can resume it from the History tab.') : t('Any conversation record is kept.')
  return resumable ? t('Its conversation is kept: you can resume it from the History tab.') : t('Its conversation is kept.')
}

/** What the session menu says removing does. `worktreeGoes`: its worktree is deleted with it. */
export function removeDetail(session: Session, worktreeGoes: boolean): string {
  const has = conversationOf(session)
  if (worktreeGoes) {
    if (has === 'one') return t('Stops it and deletes its worktree; its conversation is kept')
    return has === 'maybe' ? t('Stops it and deletes its worktree; any conversation record is kept') : t('Stops it, takes it off the list and deletes its worktree')
  }
  if (has === 'one') return t('Stops it; its conversation is kept')
  return has === 'maybe' ? t('Stops it; any conversation record is kept') : t('Stops it and takes it off the list')
}

function removeWorktreeQuestion(session: Session, tree: ReturnType<typeof worktreeToDelete>, notTold: SessionWorktree | undefined): string {
  if (tree?.keepsBranch) return t('Stop and remove "{title}"? Its worktree is deleted too; the branch {branch} stays.', { title: session.title, branch: tree.branch })
  if (tree) return t('Stop and remove "{title}"? Its worktree and the branch {branch} are deleted too.', { title: session.title, branch: tree.branch })
  if (notTold) return t('Stop and remove "{title}"? Its worktree stays, as Oyakata cannot tell whether another session works in it: {path}', { title: session.title, path: notTold.path })
  // One there already is left as it is.
  if (session.worktree && !session.worktree.existing) return t('Stop and remove "{title}"? Its worktree stays: another session works in it.', { title: session.title })
  return t('Stop and remove "{title}"?', { title: session.title })
}

/** A few file names for a question, and how many more. */
export function fileList(files: readonly string[]): string {
  const shown = files.slice(0, 3).join(', ')
  return files.length > 3 ? t('{files} and {count} more', { files: shown, count: files.length - 3 }) : shown
}

/** How often the worktrees of sessions are looked for, to notice one taken away outside the app. */
export const WORKTREE_LOOK_MS = 5000
/** How long a change to the state waits before it goes to the main process, so a burst goes once. */
export const STATE_SEND_MS = 50

/** How often the pull requests of the sessions' branches are looked up again (also when the window comes back). */
export const PULL_REQUEST_LOOK_MS = 2 * 60_000
/** While a pull request's checks run and its session is shown, they are read this often (else with the pull requests). */
export const CHECKS_RUNNING_LOOK_MS = 60_000

/** The open pull requests of the sessions' branches (each its repository and number), of the sessions given when `only`. */
export function openPullRequests(sessions: readonly Session[], pulls: Record<string, Record<string, PullRequest>>, branchOf: (s: Session) => { root: string; branch: string } | undefined, only?: ReadonlySet<string>): { root: string; number: number }[] {
  const found = new Map<string, { root: string; number: number }>()
  for (const s of sessions) {
    const own = s.draft || s.archived || (only && !only.has(s.id)) ? undefined : branchOf(s)
    if (!own) continue
    for (const { root, branch } of [own, ...(s.worktree?.others ?? [])]) {
      const pr = pulls[root]?.[branch]
      if (pr && (s.worktree || pr.own) && (pr.state === 'open' || pr.state === 'draft')) found.set(`${root}\n${pr.number}`, { root, number: pr.number })
    }
  }
  return [...found.values()]
}
/**
 * Asks once about what is not saved in the tabs the user is closing, a whole pane or workbench
 * among them: in the pages of the browser first, then in the files open for editing.
 */
export function closeTabsAsking(
  currentState: () => AppState | null,
  workbenchId: string,
  close: () => void,
  remainingLayout?: (layout: LayoutNode) => LayoutNode,
): void {
  const goOn = () => closeFileTabs(currentState, workbenchId, close, remainingLayout)
  const layout = currentState()?.workbenches.find((w) => w.id === workbenchId)?.layout
  if (!layout) return
  const remaining = remainingLayout?.(layout)
  // Only pages loaded in this window can hold anything.
  const guests = panesOf(layout).flatMap(tabsOf).filter((id) => isWebTab(id) && !(remaining && paneHolding(remaining, id)))
    .flatMap((id) => guestIdOf(webTabPage(id)) ?? [])
  if (!guests.length) return goOn()
  void window.oyakata.browserPagesWithDrafts(guests).catch(() => []).then((held) => {
    if (!held.length || confirm(leavingQuestion(held))) goOn()
  })
}

/** Ask once about drafts whose last tab the user is closing, including a whole pane or workbench. */
function closeFileTabs(
  currentState: () => AppState | null,
  workbenchId: string,
  close: () => void,
  remainingLayout?: (layout: LayoutNode) => LayoutNode,
): void {
  const state = currentState()
  const wb = state?.workbenches.find((w) => w.id === workbenchId)
  if (!state || !wb) return
  if (hasFileEdits()) {
    const remaining = remainingLayout?.(wb.layout)
    const tabs = new Set(panesOf(wb.layout).flatMap(tabsOf).filter(isFileTab))
    const closing = [...tabs]
      .filter((id) => !(remaining && paneHolding(remaining, id)) && !state.workbenches.some((w) => w !== wb && paneHolding(w.layout, id)))
      .map(fileTabPath)
    const saving = pendingFileSaves(closing)
    if (saving) {
      void saving.then(() => closeFileTabs(currentState, workbenchId, close, remainingLayout))
      return
    }
    const drafts = closing.filter(needsFileChoice)
    if (drafts.length && !confirm(t('Discard unsaved changes to {files}?', { files: drafts.join(', ') }))) return
    for (const path of drafts) forgetFileEdits(path)
  }
  close()
}

export type CommandPreview = {
  startedAt: number
  sessionId: string
  shellId: string
  workbenchId: string
  name: string
  url: string
  stop?: 'stopping' | 'failed'
}

export function canStopCommandPreview(preview: CommandPreview): boolean {
  return preview.stop !== 'stopping' && terminals.statusOf(preview.shellId) !== 'not-started'
}

/** Whether a session is shown as a chat: chosen so for an agent that has one, or run as a chat only. */
export function showsChat(session: Session | null | undefined): boolean {
  return !!session && ((session.view === 'chat' && hasChatView(session.vendor)) || runsChatOnly(session))
}

/** The folder a session runs in: its worktree's, or the one it was started in. */
export function sessionFolder(session: Session): string {
  return session.worktree?.path ?? session.cwd
}

/** Whether a workbench's sessions start when the app opens (see startInTurn): not one put to sleep. */
export function wakesOnOpen(workbench: Workbench): boolean {
  return !workbench.asleep
}
