// Core model for Oyakata.
//
// The key design rule: a *session* owns its process and folder, while a
// *workbench* only owns a view (a name and a layout tree whose panes point at
// session IDs, see layout.ts). Switching workbenches re-arranges views. It never restarts or
// stops a session, and one session may appear in several workbenches.

export { AGENT_REMOVED, VENDORS, allVendors, isCustomAgentId, isRemovedAgent, newCustomAgentId, setCustomAgents, setupUrlIn, validCustomAgents, vendorById, vendorProgram, type CustomAgent, type CustomAgentId, type Vendor, type VendorId } from './vendors.ts'
import { cleanSnooze } from './sessionFold.ts'
import { cleanModelNotes, type ModelNote } from './modelNotes.ts'
import { unknownKeys } from './unknownKeys.ts'
import { vendorById, type VendorId } from './vendors.ts'
import { vendorSupports } from './vendorAbilities.ts'

/**
 * The folder of this computer a conversation left for another machine, as it was then. For a way
 * back: only when it is still so has nobody gone on in it.
 */
export interface MovedFrom {
  cwd: string
  commit: string
  /** Unset: no branch was checked out. */
  branch?: string
  /** Its files with the changes not committed, as a tree of git's; unset: there were none. */
  tree?: string
  /** The worktree the session had there. */
  worktree?: SessionWorktree
  /** The account it had here: null is the agent's usual one. Unset: not known. */
  account?: VendorAccount | null
}

const GIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

function cleanMovedFrom(saved: unknown): MovedFrom | undefined {
  if (!saved || typeof saved !== 'object') return undefined
  const { cwd, commit, branch, tree, worktree, account } = saved as Record<string, unknown>
  const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096 && !/[\0\r\n]/.test(v)
  // Told in part it would say that a folder is as it was when it is not.
  if (!text(cwd) || !isHere(cwd) || typeof commit !== 'string' || !GIT_ID.test(commit)) return undefined
  if ((branch !== undefined && !text(branch)) || (tree !== undefined && !(typeof tree === 'string' && GIT_ID.test(tree)))) return undefined
  const own = cleanWorktree(worktree)
  const had = account === null ? null : cleanAccount(account)
  return { cwd, commit, ...(branch ? { branch } : {}), ...(tree ? { tree: tree as string } : {}), ...(own ? { worktree: own } : {}), ...(had !== undefined ? { account: had } : {}) }
}

export interface Session {
  id: string
  vendor: VendorId
  /** Absolute path of the folder the agent runs in. */
  cwd: string
  title: string
  /**
   * When the title was last chosen, by the `oyakata` command or by the agent's
   * own rename (Claude Code's `/rename`). The later choice is shown. Unset
   * while the title is the default one.
   */
  titleSince?: number
  /** An automatic title that may follow the name of the Codex conversation. */
  titleTracksCodex?: true
  /** The tab's name is the one its ACP agent gave the conversation, and follows the next one. */
  titleTracksAgent?: true
  /** The name of a Claude Code session's tab is automatic: the title Claude Code gives the conversation, until the tab is named. */
  titleTracksClaude?: true
  /** The last name seen given with Claude Code's `/rename`, so seeing it again changes nothing. */
  chosenName?: string
  createdAt: number
  /** The vendor's own conversation ID, used to resume after a restart. */
  vendorSessionId?: string
  /**
   * Claude Code: when the conversation `vendorSessionId` names was cleared here (`/clear`), until the
   * next message gives the session its new one. Started again meanwhile, it does not resume it.
   */
  clearedAt?: number
  /**
   * The conversation was last cleared for another session's message (`session send --clear`): whose,
   * and the conversation it left, to open again.
   */
  clearedBy?: { title: string; previous: string }
  /** Where a conversation's requests were flagged by its model's safety measures, kept to show again. */
  modelNotes?: ModelNote[]
  /** Folders added to the session after it started; its agent works in them too (see projectFolders.ts). */
  addedFolders?: string[]
  /** The account of the agent it runs with (see accounts.ts); its conversation is kept in that account's folder. Unset: the usual one. */
  account?: VendorAccount
  /** A shell's: the account of an agent it was opened for, to sign in or set the agent up. It runs with that account's folder. */
  agentAccount?: { vendor: VendorId; account: VendorAccount }
  /** Model and effort the agent starts with. Unset means the vendor's own default. */
  launch?: LaunchOptions
  /** A Windows shell chosen for just this tab. Unset uses the shell in Settings. */
  windowsShell?: WindowsShellPreset
  /**
   * A terminal opened from the New session page for a step of setting something up (installing,
   * signing in to or updating an agent, reaching another machine). Its folder was not picked by a
   * person, so it is not among the recent ones.
   */
  setup?: true
  /** 'chat' when the pane shows the conversation as a chat. Unset means the terminal. */
  view?: SessionView
  /**
   * Runs as a chat with no terminal: Claude Code in its stream mode (see claudeStream.ts), Codex
   * through its app-server (codexAppServer.ts). Unset runs the agent in a terminal, which the pane
   * shows or reads.
   */
  chatOnly?: true
  /**
   * Claude Code and Codex: the conversation this session starts from as a copy (Claude Code's
   * `--fork-session`, `codex fork` or `thread/fork`). Its own ID comes once it starts.
   */
  forkOf?: string
  /**
   * Where a rewind's copy of `forkOf` ends. Claude Code retains this record. Codex excludes this
   * turn. Unset: copy the whole conversation.
   */
  forkAt?: string
  /**
   * Claude Code, moved to another machine or back from one: the file on the machine it is on now with
   * the conversation as it was when it left the other.
   * Claude Code goes on in a copy of it, and writes that copy's own record only once something is said
   * in it: until then it starts from this file each time, and the chat shows what is in it.
   */
  carried?: string
  /** Moved to another machine from this computer: where from, and how it was then (see MovedFrom). */
  movedFrom?: MovedFrom
  /** When the session last did something: a prompt, a reply, a request for approval. Unset until then. */
  lastActiveAt?: number
  /**
   * Set while the session is still being set up on the New session page: its
   * agent, folder and options are picked there, and nothing runs yet. Drafts
   * are not listed in the sidebar. After a restart, only those with a task typed are shown again.
   */
  draft?: true
  /** On the New session page: start in a new worktree of the folder's repository. */
  useWorktree?: true
  /** A New session page of a workbench made in the shape of another (see sameShape.ts): there again after a restart with nothing typed on it too. */
  shaped?: true
  /** The worktree the session runs in (its folder is `cwd`): made for it when it started, or one there already. */
  worktree?: SessionWorktree
  /** Pinned to the top of its group in the sidebar. */
  pinned?: true
  /** When the user put it behind its project's "Show more" (ms since 1970): there until something happens in it. */
  foldedAt?: number
  /**
   * Behind "Show more" until a time the user chose (see sessionFold.ts). Kept apart from `foldedAt`,
   * so that a version that does not know it shows the session in the list instead of leaving it there.
   */
  snooze?: { at: number; until: number }
  /** It finished or asked for the user while they were not looking: bold, and counted on the taskbar. */
  unread?: true
  /** The current turn received input from a person. Consumed when the turn ends. */
  personPending?: true
  /** The unread reply came from a person's turn, or was marked unread by hand. */
  personReply?: true
  /** With `personReply`: its agent ended by itself in the middle of the turn, so there may be no answer. */
  endedMidway?: true
  /** With `endedMidway`: it was a scheduled task's run nobody had written in, so the task's next one that ends so takes its place. */
  endedRun?: true
  /** Its last turn was stopped by its usage limit: taken up again after a restart, its agent's host only knows that the turn failed. */
  limitEnded?: true
  /** The person stopped its last turn: it is idle, not done. */
  turnStopped?: true
  /** With `unread`: what it finished was a turn another agent asked for (see delegatedTurns.ts), not one of the person's. */
  unreadForAgent?: true
  /**
   * With `unread`: when the latest turn of the person's they have not looked at ended. "Your turn"
   * shows the answer up to then, whatever other agents have asked for since.
   */
  yourTurnAt?: number
  /** The last to speak to it was another agent, not a person (see delegatedTurns.ts). */
  askedByAgent?: true
  /**
   * When a person last typed or answered in its conversation (ms since 1970), for `session send
   * --clear`; 0 while nothing of a person's is in it.
   */
  personAt?: number
  /** The conversation (`vendorSessionId`) that `personAt` is of. */
  personIn?: string
  /** Put away: not listed with the others and in no workbench, kept to come back to. */
  archived?: true
  /** When it was archived (ms since 1970), used to find older worktrees for cleanup. */
  archivedAt?: number
  /** The session that started it with `oyakata session new`, by its name then. */
  startedBy?: string
  /** The ID of that session, to list it under it while that one is in the same list. */
  startedById?: string
  /** The scheduled task whose run it was made for (its ID): each run may make one, all named after the task. */
  scheduledTask?: string
  /**
   * The conversation (its vendor session ID) another agent app launched this one from: read from the head
   * of its record when it was opened from the history. It is listed under that one while it is in the list.
   */
  launchedFrom?: string
  /** The conversation IDs it had before the one it has now (/clear and compact make a new one), newest last: a conversation launched from one of those is still listed under it. */
  earlierVendorSessionIds?: string[]
  /**
   * The session a person put this one under by hand (its ID), from the sidebar's menu. '' is the person
   * taking it out from under the one that started it. It beats who started it or launched it.
   */
  nestedUnder?: string
  /** Its record was searched for where it was launched from (found or not): never searched again. */
  launchChecked?: true
  /** What it is doing now, in a line or few, as its agent set it with `oyakata session note` (see cleanNote). */
  note?: string
  /** The addresses of the pull requests it made outside its own branch, newest last (see pullRequestLinks.ts). */
  pullRequestLinks?: string[]
  /**
   * The permission mode a person last chose for it: on the New session page, from its chip,
   * as the settings' default, or as `oyakata session new` gave it. Unlike `launch.permission`,
   * which follows what the agent reports about itself, the agent cannot raise it.
   */
  chosenPermission?: string
  /**
   * A Codex chat a person started with no permission chosen, whose conversation has not begun: it begins
   * as a workspace in a folder they trust, unless Codex's settings say otherwise (see codexNamesPermission).
   */
  workspaceIfTrusted?: true
  /** Its usage limit stopped it, and the person chose that it go on by itself once that is lifted (see limitWait.ts). */
  limitWait?: LimitWait
  /** A Codex chat: what was chosen for its next turn, until that turn takes it. */
  codexNextTurn?: CodexNextTurn
}

export type SessionView = 'terminal' | 'chat'

import type { SessionWorktree } from './worktrees.ts'
import { cleanWorktree, githubWorkItem } from './worktrees.ts'
import { parseLimitWait, type LimitWait } from './limitWait.ts'
import { cleanCodexNextTurn, usesCodexAppServer, type CodexNextTurn } from './codexAppServer.ts'
import { parseTabOrigin, type TabOrigin } from './tabWindow.ts'
import { archivedWorkbenchStands, type ArchivedWorkbench } from './archivedWorkbenches.ts'
export * from './archivedWorkbenches.ts'
export * from './sameShape.ts'
export * from './about.ts'
export * from './limitWait.ts'
export * from './handOffOffers.ts'
export * from './draftText.ts'
export * from './secretRequest.ts'
export * from './browserCommand.ts'
export * from './browserSite.ts'
export * from './blame.ts'
export * from './modelNotes.ts'
export * from './noticePlace.ts'
export * from './logLine.ts'
export * from './pullRequestReview.ts'
export * from './pullRequestComments.ts'
export * from './reviewSuggestion.ts'
export * from './apiKeysInText.ts'
export * from './diagnostics.ts'
export * from './gitFailure.ts'
export * from './status.ts'
export * from './subagents.ts'
export * from './sessionTree.ts'
export * from './workbenchColors.ts'
export * from './chat.ts'
export * from './autoModeBlock.ts'
export * from './codexChat.ts'
export * from './codexHandOver.ts'
export * from './approval.ts'
export { plainHere, type PlainWhere } from './plainYes.ts'
export * from './claudeHooks.ts'
export * from './terminalHistory.ts'
export * from './claudeStream.ts'
export * from './mcpServers.ts'
export * from './codexMcp.ts'
export * from './claudeTasks.ts'
export * from './pipeCommand.ts'
export * from './windowsEnvProxy.ts'
export * from './codexAppServer.ts'
export * from './codexFolderSettings.ts'
export * from './goal.ts'
export * from './acp.ts'
export * from './acpAgents.ts'
export * from './acpChat.ts'
export * from './codexHooks.ts'
export * from './grokHooks.ts'
export * from './grokEvents.ts'
export * from './resume.ts'
export * from './otherChanges.ts'
export * from './undoPatch.ts'
export * from './conversationGone.ts'
export * from './vendorAbilities.ts'
export * from './claudePeers.ts'
export * from './branchChanges.ts'
export * from './pullRequests.ts'
export * from './branchOwners.ts'
export * from './pullRequestChecks.ts'
export * from './pullRequestList.ts'
export * from './conversationSearch.ts'
export * from './pullRequestLinks.ts'
export * from './ciResult.ts'
export * from './projectPullRequests.ts'
export * from './pullRequestAsk.ts'
export * from './pullRequestAutoFix.ts'
export * from './pullRequestWatch.ts'
export * from './pullRequestCommand.ts'
export * from './composerPicker.ts'
export * from './compaction.ts'
export * from './conflicts.ts'
export * from './signIn.ts'
export * from './unreached.ts'
export * from './cliUpdate.ts'
export * from './worktreeArchive.ts'
export * from './worktreeSetup.ts'
export * from './repositoryPreferences.ts'
export * from './place.ts'
export * from './seenText.ts'
export * from './farPort.ts'
import { isHere } from './place.ts'
import { isCarriedRecord } from './resume.ts'
import { cleanPullRequestLinks } from './pullRequestLinks.ts'
export * from './quickCommands.ts'
export * from './toolRuns.ts'
export * from './agentPrompts.ts'
export * from './mcpAsk.ts'
export * from './goOn.ts'
export * from './fileChanges.ts'
export * from './keyboardShortcuts.ts'
export * from './jumpPalette.ts'
export * from './yourTurn.ts'
export * from './worktrees.ts'
export * from './sessionFlags.ts'
export * from './sessionFold.ts'
export * from './workbenchGroups.ts'
export * from './chatQuote.ts'
export * from './agentInfo.ts'
export * from './terminalLinks.ts'
export * from './codeNavigation.ts'
export * from './webAddress.ts'
export * from './layout.ts'
export * from './launch.ts'
export * from './fileTree.ts'
export * from './terminalPaths.ts'
export * from './frontMatter.ts'
export * from './protectedFiles.ts'
export * from './quickOpen.ts'
export * from './agentDefaults.ts'
export * from './projects.ts'
export * from './projectShelf.ts'
export * from './envText.ts'
export * from './settings.ts'
export * from './settingsFile.ts'
export * from './terminalPalette.ts'
export * from './osc52.ts'
export * from './usage.ts'
export * from './usageCount.ts'
export * from './handoff.ts'
export * from './windowPlace.ts'
export * from './history.ts'
import { recentFolderKey } from './history.ts'
export * from './farConversations.ts'
export * from './diffNotes.ts'
export * from './documentNotes.ts'
export * from './browserPages.ts'
export * from './otherComputer.ts'
export * from './closedTabs.ts'
export * from './pageNotes.ts'
export * from './statePatch.ts'
export * from './bots.ts'
export * from './botState.ts'
export * from './botWakes.ts'
export * from './mobile.ts'
export * from './mobileItems.ts'
export * from './mobileChanges.ts'
export * from './mobilePull.ts'
export * from './mobilePush.ts'
export * from './mobileNewPull.ts'
export * from './mobileHistory.ts'
export * from './botMemoryTidy.ts'
export * from './secretFiles.ts'
export * from './mobileFiles.ts'
export * from './mobileElsewhere.ts'
export * from './mobileStart.ts'
export * from './relay.ts'
export * from './webPush.ts'
export * from './devData.ts'
export * from './cli.ts'
export * from './sessionNewLaunch.ts'
export * from './ask.ts'
export * from './minuteLimit.ts'
export * from './sessionSend.ts'
export * from './flags.ts'
export * from './farCli.ts'
export * from './delegatedTurns.ts'
export * from './agentGuide.ts'
export * from './accounts.ts'
export * from './names.ts'
export * from './hookPaths.ts'
export * from './hostHeader.ts'
export * from './scheduled.ts'
export * from './unknownKeys.ts'
export * from './scheduleCommand.ts'
export * from './items.ts'
export * from './lookAround.ts'
export * from './itemCommand.ts'
export * from './scheduleAccess.ts'
export * from './heldMail.ts'
export * from './tabWindow.ts'
export * from './tabMove.ts'
export * from './sessionCompact.ts'
export * from './sessionArchive.ts'
export * from './projectFolders.ts'
import { cleanAccount, hasAccounts, offeredAccount, sameAccountFolder, type VendorAccount } from './accounts.ts'
import { handOffAccount } from './handOffOffers.ts'
import { cleanName, cleanNote } from './names.ts'
import { workbenchGroupNames } from './workbenchGroups.ts'
import { isScratchFolder } from './projects.ts'
import { parseDiffNotes, type DiffNote } from './diffNotes.ts'
import { isWorkbenchColor, nextWorkbenchColor, withWorkbenchColors, type WorkbenchColor } from './workbenchColors.ts'
import { forgetClosedPages, parseBrowserPages, parseLocalHistory, type BrowserPage } from './browserPages.ts'
import { parsePageNotes, type PageNote } from './pageNotes.ts'
export { newId } from './ids.ts'
import { newId } from './ids.ts'
import { isSessionConversationId, isValidVendorSessionId } from './resume.ts'
import { acpAgentArgs, acpCopiesForTerminal, acpForksChat, acpStartLaunch, usesAcp } from './acpAgents.ts'
import { cleanLaunchOptions, handOffPermission, type LaunchOptions } from './launch.ts'
import { newSessionViewFields, parseSettings, permissionAfterFolderPick, permissionFolderKey, windowsShellPreset, withoutForbiddenPermission, type AppSettings, type WindowsShellPreset } from './settings.ts'
import { cleanProjectFolders } from './repositoryPreferences.ts'
import { keepFarConversation, parseFarConversations, type FarConversation } from './farConversations.ts'
import {
  gridLayout,
  keepKnownSessions,
  panesOf,
  parseLayout,
  placeBeside,
  splitPane,
  closePane,
  placeSession,
  sessionsInLayout,
  clearSession,
  activateTab,
  findPane,
  paneHolding,
  setPaneSession,
  setPaneCollapsed,
  tabsOf,
  type LayoutNode,
} from './layout.ts'

export interface Workbench {
  id: string
  name: string
  layout: LayoutNode
  /** Most recent loopback URLs opened from the address field, without query or fragment. */
  recentLocalPages?: string[]
  /** Last visit in milliseconds for each address above. Zero means the date is unknown. */
  recentLocalPageTimes?: number[]
  /**
   * Put to sleep: its sessions' processes are stopped (their conversations kept, to go on), and they
   * do not start when the app opens. Opening the workbench wakes it.
   */
  asleep?: boolean
  /**
   * Put behind the list's "Show more" by hand, as of this time, with its sessions running as before.
   * One shown on a screen stays in the list while it is.
   */
  foldedAt?: number
  /** The heading it is listed under in the sidebar (see workbenchGroups.ts); none: listed at the top. */
  group?: string
  /** When it was last switched to or away from (ms since 1970), for the list's "Recently used" order. */
  usedAt?: number
  /**
   * The first workbench of a first run: one pane, given an empty one beside it once a session has started
   * (see spreadFirstWorkbench). Two entrances side by side before there is any session only make a
   * newcomer wonder which to press.
   */
  spreadsOnFirstSession?: true
  /** Its colour, for the dots that say which workbench a session is open in (see workbenchColors.ts). */
  color?: WorkbenchColor
  /**
   * The pane in use when it was last shown, given the focus again when it is shown again, after a
   * restart too. Unset in state saved before: the first pane then, as always.
   */
  focusedPaneId?: string
  /** Made for a tab moved to a window of its own: where that tab goes back to (see tabWindow.ts). */
  from?: TabOrigin
}

export interface AppState {
  /** Patched separately so a concurrent edit of other settings cannot undo an opt-out. */
  shareUsageCounts?: boolean
  version: 2
  sessions: Session[]
  workbenches: Workbench[]
  activeWorkbenchId: string
  /** App-wide settings. Missing in state saved before v0.0.4. */
  settings?: AppSettings
  /**
   * Each session's permission mode chosen by a person is kept (`chosenPermission`). Missing in
   * state saved before: there, the mode a session starts with is taken as the chosen one.
   */
  chosenPermissions?: true
  /** Notes left on lines of folders' changes, for an agent (see diffNotes.ts). Unset when there are none. */
  diffNotes?: DiffNote[]
  /** Web pages open in the app's browser, each a tab of a pane (see browserPages.ts). Unset when there are none. */
  browserPages?: BrowserPage[]
  /** Notes on parts of those pages, for an agent (see pageNotes.ts). Unset when there are none. */
  pageNotes?: PageNote[]
  /** Conversations on other machines whose session was removed (see farConversations.ts). Unset when there are none. */
  farConversations?: FarConversation[]
  /** Workbenches put away whole (see archivedWorkbenches.ts). Unset when there are none. */
  archivedWorkbenches?: ArchivedWorkbench[]
}

export function createInitialState(): AppState {
  const wb: Workbench = { id: newId('wb'), name: 'Main', layout: gridLayout(2, 1), color: nextWorkbenchColor([]) }
  return { version: 2, sessions: [], workbenches: [wb], activeWorkbenchId: wb.id, chosenPermissions: true }
}

/** The state of a first run, when nothing was ever saved: its workbench has one pane until a session starts (see spreadFirstWorkbench). */
export function createFirstRunState(): AppState {
  const state = createInitialState()
  return { ...state, workbenches: state.workbenches.map((w) => ({ ...w, layout: gridLayout(1, 1), spreadsOnFirstSession: true as const })) }
}

/**
 * A first workbench (spreadsOnFirstSession) once a session has started in it: still one pane, it is given an
 * empty one on the right, where a next session can go side by side. With no room for it (`room`), it
 * stays one pane. Either way it is done once. Any other state is returned as it is. A terminal for
 * setting an agent up (installing it, signing in) is not that session: the person is still on the way
 * to their first one, and a second entrance beside it then is what this one pane is for avoiding.
 */
export function spreadFirstWorkbench(state: AppState, room: (paneId: string) => boolean): AppState {
  const started = (id: string | null) => !!id && state.sessions.some((s) => s.id === id && !s.draft && !s.setup)
  const ready = state.workbenches.filter((w) => w.spreadsOnFirstSession && panesOf(w.layout).some((p) => tabsOf(p).some(started)))
  if (!ready.length) return state
  return {
    ...state,
    workbenches: state.workbenches.map((w) => {
      if (!ready.includes(w)) return w
      const { spreadsOnFirstSession: _spread, ...rest } = w
      return w.layout.kind === 'pane' && room(w.layout.id) ? { ...rest, layout: splitPane(w.layout, w.layout.id, 'right').layout } : rest
    }),
  }
}

export function activeWorkbench(state: AppState): Workbench {
  return state.workbenches.find((w) => w.id === state.activeWorkbenchId) ?? state.workbenches[0]!
}

function mapWorkbench(state: AppState, id: string, fn: (w: Workbench) => Workbench): AppState {
  return { ...state, workbenches: state.workbenches.map((w) => (w.id === id ? fn(w) : w)) }
}

/** Changes one workbench's layout with a function from layout.ts. */
export function updateLayout(state: AppState, workbenchId: string, fn: (layout: LayoutNode) => LayoutNode): AppState {
  return mapWorkbench(state, workbenchId, (w) => ({ ...w, layout: fn(w.layout) }))
}

export function addWorkbench(state: AppState, name: string): AppState {
  const wb: Workbench = { id: newId('wb'), name: name.trim() || 'Workbench', layout: gridLayout(2, 1), color: nextWorkbenchColor(state.workbenches) }
  return setActiveWorkbench({ ...state, workbenches: [...state.workbenches, wb] }, wb.id)
}

/** Adds a workbench without showing it: the one on screen stays (a command's, not a person's, doing). */
export function addWorkbenchApart(state: AppState, name: string, id = newId('wb')): AppState {
  const wb: Workbench = { id, name: cleanName(name) || 'Workbench', layout: gridLayout(2, 1), color: nextWorkbenchColor(state.workbenches) }
  return { ...state, workbenches: [...state.workbenches, wb] }
}

export function renameWorkbench(state: AppState, id: string, name: string): AppState {
  const clean = cleanName(name)
  if (!clean) return state
  return mapWorkbench(state, id, (w) => ({ ...w, name: clean }))
}

/** Removes a workbench. Its sessions keep running; they are only no longer shown there. */
export function removeWorkbench(state: AppState, id: string): AppState {
  if (state.workbenches.length <= 1) return state
  const workbenches = state.workbenches.filter((w) => w.id !== id)
  const activeWorkbenchId =
    state.activeWorkbenchId === id ? workbenches[0]!.id : state.activeWorkbenchId
  return { ...state, workbenches, activeWorkbenchId }
}

export function setActiveWorkbench(state: AppState, id: string, at = Date.now()): AppState {
  if (!state.workbenches.some((w) => w.id === id)) return state
  if (state.activeWorkbenchId === id) return state
  // The one left was in use until now: it comes right after the one switched to.
  const used = (w: Workbench) => (w.id === id ? { ...w, usedAt: at } : w.id === state.activeWorkbenchId ? { ...w, usedAt: at - 1 } : w)
  return { ...state, workbenches: state.workbenches.map(used), activeWorkbenchId: id }
}

/** Moves a workbench before or after another, in the order they are kept (the list's "Manual" order). */
export function moveWorkbench(state: AppState, id: string, target: string, after: boolean): AppState {
  const moved = state.workbenches.find((w) => w.id === id)
  if (!moved || id === target) return state
  const rest = state.workbenches.filter((w) => w.id !== id)
  const at = rest.findIndex((w) => w.id === target)
  if (at < 0) return state
  rest.splice(at + Number(after), 0, moved)
  return rest.every((w, i) => w === state.workbenches[i]) ? state : { ...state, workbenches: rest }
}

/**
 * The workbenches in the order the list shows them: those awake, then those asleep (behind its
 * "Show more"), each as chosen: as arranged by hand, the last used first, or by name.
 */
export function listedWorkbenches(state: AppState): Workbench[] {
  const sort = state.settings?.workbenchSort
  const sorted = [...state.workbenches]
  if (sort === 'recent') sorted.sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
  if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const awake = sorted.filter((w) => !behindMoreWorkbench(w))
  // Those in no group first, then each group's, as the sidebar lists them under their headings.
  return [...awake.filter((w) => !w.group), ...workbenchGroupNames(state).flatMap((name) => awake.filter((w) => w.group === name)), ...sorted.filter(behindMoreWorkbench)]
}

/** Whether a workbench is behind the list's "Show more": asleep, or put there by hand (before one shown on a screen is kept in the list). */
export function behindMoreWorkbench(w: Pick<Workbench, 'asleep' | 'foldedAt'>): boolean {
  return w.asleep === true || w.foldedAt !== undefined
}

/** Puts a workbench behind "Show more" as of `at`, or brings it back to the list (null). Its sessions are not touched. */
export function setWorkbenchFolded(state: AppState, id: string, at: number | null): AppState {
  if (!state.workbenches.some((w) => w.id === id && w.foldedAt !== (at ?? undefined))) return state
  return mapWorkbench(state, id, (w) => {
    const { foldedAt: _foldedAt, ...rest } = w
    return at === null ? rest : { ...rest, foldedAt: at }
  })
}

/** Notes the pane in use in a workbench (see Workbench.focusedPaneId); the state as it was when it is noted already, or not one of its panes. */
export function noteFocusedPane(state: AppState, id: string, paneId: string): AppState {
  const w = state.workbenches.find((x) => x.id === id)
  if (!w || w.focusedPaneId === paneId || !findPane(w.layout, paneId)) return state
  return mapWorkbench(state, id, (x) => ({ ...x, focusedPaneId: paneId }))
}

/** The pane to give the focus to as a workbench is shown: the one in use when it was last shown, while it is still there. */
export function focusedPaneOf(workbench: Workbench): string | null {
  const id = workbench.focusedPaneId
  return id && findPane(workbench.layout, id) ? id : null
}

/**
 * Where something asked for in a pane goes when it is ready only later: that pane; with the pane
 * closed meanwhile, the one in use in its workbench; with the workbench gone too, the one in use in
 * the workbench shown.
 */
export function placeAskedFor(state: AppState, workbenchId: string, paneId: string): { workbenchId: string; paneId: string } {
  const at = state.workbenches.find((w) => w.id === workbenchId) ?? activeWorkbench(state)
  return { workbenchId: at.id, paneId: findPane(at.layout, paneId)?.id ?? focusedPaneOf(at) ?? panesOf(at.layout)[0]!.id }
}

/** Puts a workbench to sleep (see Workbench.asleep). Its sessions are stopped by the app. */
export function sleepWorkbench(state: AppState, id: string): AppState {
  if (!state.workbenches.some((w) => w.id === id && !w.asleep)) return state
  return mapWorkbench(state, id, (w) => ({ ...w, asleep: true }))
}

/**
 * The sessions to stop when a workbench is put to sleep: those it holds that no workbench awake
 * holds too (one shown in another workbench runs on).
 */
export function sessionsToSleep(state: AppState, id: string): string[] {
  const w = state.workbenches.find((x) => x.id === id)
  if (!w) return []
  const awake = new Set(state.workbenches.filter((x) => x.id !== id && !x.asleep).flatMap((x) => sessionsInLayout(x.layout)))
  return sessionsInLayout(w.layout).filter((s) => !awake.has(s))
}

/** Wakes a workbench put to sleep. Its sessions are started again by the app. */
export function wakeWorkbench(state: AppState, id: string): AppState {
  if (!state.workbenches.some((w) => w.id === id && w.asleep)) return state
  return mapWorkbench(state, id, ({ asleep: _, ...w }) => w)
}

export function addSession(
  state: AppState,
  input: { vendor: VendorId; cwd: string; title?: string; launch?: LaunchOptions; view?: SessionView },
): { state: AppState; session: Session } {
  const session: Session = {
    id: newId('s'),
    vendor: input.vendor,
    cwd: input.cwd,
    title: input.title?.trim() || defaultTitle(input.vendor, input.cwd),
    createdAt: Date.now(),
    ...newSessionViewFields(state.settings, input.vendor, input.view),
  }
  const launch = input.vendor === 'shell' ? undefined : withoutForbiddenPermission(state.settings, cleanLaunchOptions(input.launch))
  if (launch) session.launch = launch
  if (launch?.permission) session.chosenPermission = launch.permission
  const withSession = { ...state, sessions: [...state.sessions, session] }
  return { state: updateLayout(withSession, state.activeWorkbenchId, (l) => placeSession(l, session.id)), session }
}

/**
 * Sessions whose conversation can be handed on: those whose conversation file the app reads (Claude
 * Code's, Codex's, Grok Build's, Antigravity's), and chats run over ACP, whose conversation the app
 * builds itself as it runs.
 */
export function canHandOffFrom(session: Pick<Session, 'vendor' | 'chatOnly'>): boolean {
  return hasChatView(session.vendor) || vendorSupports(session.vendor, 'read') || usesAcp(session)
}

/**
 * Whether the conversation can be found now: by its ID, which a session has once its agent started
 * it. Never as the folder's latest, which may be another's (Antigravity's CLI in a terminal tells
 * none, so it is not handed on from there).
 */
export function canHandOffNow(session: Session): boolean {
  return !session.draft && canHandOffFrom(session) && !!session.vendorSessionId
}

/**
 * A fresh session of another vendor in the same folder, which takes over from another. It goes in
 * an empty pane if there is one, else in a tab just after that session's, so no pane is split.
 * Its first message (see handoff.ts) is sent once it starts.
 */
export function handOffSession(
  state: AppState,
  fromSessionId: string,
  toVendor: VendorId,
  id: string = newId('s'),
  /** The account the person was shown (null: the usual one); without it, the one shown for now (see handOffAccount). */
  account: VendorAccount | null = handOffAccount(state, { cwd: state.sessions.find((s) => s.id === fromSessionId)?.cwd ?? '' }, toVendor).account ?? null,
): { state: AppState; session: Session } | null {
  const from = state.sessions.find((s) => s.id === fromSessionId)
  if (!from || toVendor === 'shell' || !canHandOffFrom(from)) return null
  const session: Session = {
    id,
    vendor: toVendor,
    cwd: from.cwd,
    // Kept, not replaced by the new agent's name for the conversation: that comes from the brief, so
    // it reads like the source's name, and two sessions of one name cannot be told apart.
    title: `${from.title} → ${vendorById(toVendor).label}`,
    createdAt: Date.now(),
    ...newSessionViewFields(state.settings, toVendor),
    ...(account && hasAccounts(toVendor) && isHere(from.cwd) ? { account } : {}),
    // Taking over the work in its worktree: neither is removed with the worktree while the other is there.
    ...(from.worktree ? { worktree: from.worktree } : {}),
    // The work may be in the folders added to the source as well.
    ...(from.addedFolders ? { addedFolders: from.addedFolders } : {}),
  }
  // It takes over asking as much as the source was set to: never less (see handOffPermission).
  const permission = handOffPermission(from.vendor, from.chosenPermission, toVendor)
  const launch = permission ? withoutForbiddenPermission(state.settings, cleanLaunchOptions({ permission })) : undefined
  if (launch?.permission) {
    session.launch = launch
    session.chosenPermission = launch.permission
  }
  const withSession = { ...state, sessions: [...state.sessions, session] }
  const place = (layout: LayoutNode) => {
    const pane = paneHolding(layout, from.id)
    if (!pane || panesOf(layout).some((p) => tabsOf(p).length === 0)) return placeSession(layout, id)
    return setPaneSession(layout, pane.id, id, tabsOf(pane).indexOf(from.id) + 1)
  }
  return { state: updateLayout(withSession, state.activeWorkbenchId, place), session }
}

/**
 * A shell in a session's folder. A tab goes just after that session's tab, even when it is
 * inactive. A split can name an edge and a new pane ID. A shell for sign-in or worktree setup
 * goes in its own pane, if the session is shown.
 */
export function shellBeside(
  state: AppState,
  fromSessionId: string,
  options: { title?: string; id?: string; asTab?: boolean; split?: { side: 'right' | 'bottom'; paneId: string }; windowsShell?: WindowsShellPreset; cwd?: string; setup?: true; ofAgent?: true } = {},
): { state: AppState; session: Session } | null {
  const from = state.sessions.find((s) => s.id === fromSessionId)
  if (!from) return null
  const pane = paneHolding(activeWorkbench(state).layout, from.id)
  // `cwd`: the shell's own folder, for one beside a page that has not chosen a folder yet.
  const { id = newId('s'), cwd = from.cwd, title = defaultTitle('shell', cwd), asTab, split } = options
  if ((asTab || split) && (!pane || !cwd || (from.draft && !options.cwd))) return null
  const session: Session = { id, vendor: 'shell', cwd, title, createdAt: Date.now(), ...(from.worktree ? { worktree: from.worktree } : {}) }
  if (options.windowsShell) session.windowsShell = options.windowsShell
  if (options.setup) session.setup = true
  // `ofAgent`: opened for the agent of the session it is beside, with that one's account where it has one.
  if (options.ofAgent && from.account) session.agentAccount = { vendor: from.vendor, account: from.account }
  const withSession = { ...state, sessions: [...state.sessions, session] }
  const place = (layout: LayoutNode) => {
    if (!pane) return layout
    if (asTab) return setPaneSession(layout, pane.id, id, tabsOf(pane).indexOf(from.id) + 1)
    if (split) return splitPane(layout, pane.id, split.side, id, split.paneId).layout
    return placeBeside(layout, from.id, id)
  }
  return { state: updateLayout(withSession, state.activeWorkbenchId, place), session }
}

/**
 * Removes a shell that was only there for a task of its own (a worktree's setup), and the pane
 * it had to itself with it.
 */
export function removeTaskShell(state: AppState, id: string): AppState {
  const workbenches = state.workbenches.map((w) => {
    const pane = paneHolding(w.layout, id)
    return pane && tabsOf(pane).length === 1 && panesOf(w.layout).length > 1 ? { ...w, layout: closePane(w.layout, pane.id) } : w
  })
  return removeSession({ ...state, workbenches }, id)
}

/** Closes the panes that hold nothing but one of these tabs, as those about to be put away. The last pane stays. */
export function closeLonePanes(state: AppState, ids: readonly string[]): AppState {
  const workbenches = state.workbenches.map((w) => ({
    ...w,
    layout: ids.reduce((layout, id) => {
      const pane = paneHolding(layout, id)
      return pane && tabsOf(pane).length === 1 && panesOf(layout).length > 1 ? closePane(layout, pane.id) : layout
    }, w.layout),
  }))
  return { ...state, workbenches }
}

/** A terminal needs its own copy. Resuming the live chat in two processes would share writes. */
export function canContinueInTerminal(vendor: VendorId): boolean {
  return vendor === 'claude' || vendor === 'codex' || vendor === 'grok' || acpCopiesForTerminal(vendor)
}

/**
 * Continues a chat-only session's conversation in a terminal: a new session, as a tab beside it,
 * that starts from a copy of the conversation (as Claude Code's `--fork-session` and `codex fork`
 * make one), so the two never write the same one. The chat stays as it is. Null when it has no
 * conversation yet. An agent whose terminal can not make the copy (see acpCopiesForTerminal) is given
 * `copy`, the one its chat's agent made, and is null without it.
 */
export function continueInTerminal(state: AppState, fromSessionId: string, id: string = newId('s'), copy?: string): { state: AppState; session: Session } | null {
  const from = state.sessions.find((s) => s.id === fromSessionId)
  if (!from?.chatOnly || !canContinueInTerminal(from.vendor)) return null
  if (!acpCopiesForTerminal(from.vendor)) return copyConversationToTab(state, from, id)
  return isSessionConversationId(from.vendor, copy) && copy !== from.vendorSessionId ? copyConversationToTab(state, from, id, undefined, undefined, copy) : null
}

/** Copies a Codex or Antigravity conversation into a chat tab using the same working folder. */
export function forkCodexChat(state: AppState, fromSessionId: string, title: string, id: string = newId('s'), beforeTurn?: string): { state: AppState; session: Session } | null {
  const from = state.sessions.find((s) => s.id === fromSessionId)
  if (!from || (from.vendor !== 'codex' && !acpForksChat(from.vendor)) || !from.chatOnly || from.draft || from.archived) return null
  if (beforeTurn !== undefined && !isValidVendorSessionId(beforeTurn)) return null
  return copyConversationToTab(state, from, id, title, beforeTurn)
}

/**
 * Copies a Claude chat into a new chat tab, up to the point after which a message was sent: the
 * original is kept as it is. Null when it is not a chat with a conversation, or there is no point.
 */
export function forkClaudeChat(state: AppState, fromSessionId: string, title: string, id: string = newId('s'), after?: string): { state: AppState; session: Session } | null {
  const from = state.sessions.find((s) => s.id === fromSessionId)
  if (!from || from.vendor !== 'claude' || !from.chatOnly || from.draft || from.archived) return null
  if (after !== undefined && !isValidVendorSessionId(after)) return null
  return copyConversationToTab(state, from, id, title, after)
}

function copyConversationToTab(state: AppState, from: Session, id: string, chatTitle?: string, forkAt?: string, copy?: string): { state: AppState; session: Session } | null {
  if (!isSessionConversationId(from.vendor, from.vendorSessionId)) return null
  const session: Session = {
    id,
    vendor: from.vendor,
    cwd: from.cwd,
    title: chatTitle ?? from.title,
    createdAt: Date.now(),
    ...(copy ? { vendorSessionId: copy } : { forkOf: from.vendorSessionId }),
    ...(from.carried && !copy ? { carried: from.carried } : {}),
    ...(from.vendor === 'codex' ? { titleTracksCodex: true } : {}),
    ...(forkAt ? { forkAt } : {}),
    ...(chatTitle === undefined ? {} : { chatOnly: true, view: 'chat' }),
    ...(from.launch ? { launch: from.launch } : {}),
    ...(from.account ? { account: from.account } : {}),
    ...(from.chosenPermission ? { chosenPermission: from.chosenPermission } : {}),
    ...(from.worktree ? { worktree: from.worktree } : {}),
    ...(from.addedFolders ? { addedFolders: from.addedFolders } : {}),
  }
  const withSession = { ...state, sessions: [...state.sessions, session] }
  const layoutOf = (l: LayoutNode) => {
    const holding = paneHolding(l, from.id)
    if (!holding) return l
    const index = chatTitle === undefined ? undefined : tabsOf(holding).indexOf(from.id) + 1
    return setPaneSession(l, holding.id, session.id, index)
  }
  return { state: updateLayout(withSession, state.activeWorkbenchId, layoutOf), session }
}

/**
 * Continues a Claude or Codex session's conversation as a chat with no terminal. The caller stops
 * its terminal first, so only one process writes the conversation.
 */
export function continueInChat(state: AppState, sessionId: string): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s) => (s.id === sessionId && hasChatView(s.vendor) && !s.draft ? { ...s, chatOnly: true, view: 'chat' } : s)),
  }
}

export const NEW_SESSION_TITLE = 'New session'

/**
 * The main folder of the repository a worktree folder belongs to, or the folder itself.
 * A session made in a worktree names its repository; a worktree folder chosen by hand is told
 * by the `.claude/worktrees/<name>` place that agents' tools make them in.
 */
function mainFolderOf(s: Pick<Session, 'cwd' | 'worktree'>): string {
  if (s.worktree?.root) return s.worktree.root
  const made = /^(.*?)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?:[\\/].*)?$/.exec(s.cwd)
  return made?.[1] || s.cwd
}

/**
 * Folders of earlier sessions, most recently used first, for the New session page.
 * A worktree's folder is not listed on its own: it counts as the repository's main folder
 * (a worktree is chosen from that folder's own worktree menu). Nor is the folder a set-up terminal
 * opened in (see Session.setup).
 */
export function recentFolders(sessions: readonly Session[], limit = 6, platform?: string): string[] {
  const used = sessions
    .filter((s) => !s.draft && !s.setup && s.cwd)
    .map((s) => ({ cwd: mainFolderOf(s), at: s.lastActiveAt ?? s.createdAt }))
    .sort((a, b) => b.at - a.at)
  const seen = new Set<string>()
  const out: string[] = []
  for (const { cwd } of used) {
    const key = recentFolderKey(cwd, platform)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cwd)
    if (out.length === limit) break
  }
  return out
}

/** The same, of this computer only: for what cannot start a session on another machine yet (a schedule, a phone). */
export function recentFoldersHere(sessions: readonly Session[], limit = 6): string[] {
  return recentFolders(sessions.filter((s) => isHere(s.cwd)), limit)
}

/** The same, of the other machines only: the main folders of the repositories sessions there are in. */
export function mainFoldersThere(sessions: readonly Session[]): string[] {
  return recentFolders(sessions.filter((s) => !isHere(s.cwd)), Infinity)
}

/**
 * Opens the New session page (a draft session) in the active workbench.
 *
 * - With `paneId` (the ＋ of a pane, or an empty pane's button), it opens in that
 *   pane, as a new tab when the pane holds sessions.
 * - Without it, a draft already open here is shown again; otherwise it opens in
 *   the focused pane if that is empty, then in the first empty pane, and else as
 *   a new tab of the focused pane.
 *
 * A chosen folder (`cwd`) is kept on a draft that is shown again.
 */
export function openDraft(
  state: AppState,
  input: {
    vendor: VendorId
    /** A folder chosen for it (a project's ＋, a pane's folder). Also applied to a draft shown again. */
    cwd?: string
    /** The folder a new draft starts with when none was chosen, such as the most recent one. */
    fallbackCwd?: string
    launch?: LaunchOptions
    paneId?: string
    focusedPaneId?: string
    /** Drafts kept for a running or failed worktree attempt, with their original folder and options. */
    preservedDrafts?: ReadonlySet<string>
  },
  id: string = newId('s'),
): { state: AppState; session: Session } {
  const wb = activeWorkbench(state)
  const drafts = new Set(state.sessions.filter((s) => s.draft && !input.preservedDrafts?.has(s.id)).map((s) => s.id))
  const target = input.paneId ? findPane(wb.layout, input.paneId) : null
  const reusable = (target ? tabsOf(target) : sessionsInLayout(wb.layout)).find((sid) => drafts.has(sid))
  if (reusable) {
    let next = updateLayout(state, wb.id, (l) => activateTab(l, paneHolding(l, reusable)!.id, reusable))
    if (input.cwd) {
      // A mode the page holds only because the folder left had it remembered does not go along;
      // shown again for the same folder, the page keeps what was picked on it.
      const draft = next.sessions.find((s) => s.id === reusable)!
      const moves = permissionFolderKey(draft.cwd) !== permissionFolderKey(input.cwd)
      const pick = moves ? permissionAfterFolderPick(state.settings, draft.vendor, draft.cwd, input.cwd, draft.launch?.permission) : null
      next = updateDraft(next, reusable, { cwd: input.cwd, ...(pick ? { launch: { ...draft.launch, permission: pick.permission } } : {}) })
    }
    return { state: next, session: next.sessions.find((s) => s.id === reusable)! }
  }
  const cwd = input.cwd ?? input.fallbackCwd ?? ''
  const session: Session = { id, vendor: input.vendor, cwd, title: NEW_SESSION_TITLE, createdAt: Date.now(), draft: true }
  const launch = input.vendor === 'shell' ? undefined : withoutForbiddenPermission(state.settings, cleanLaunchOptions(input.launch))
  if (launch) session.launch = launch
  const account = offeredAccount(state, input.vendor, cwd)
  if (account) session.account = account
  const withSession = { ...state, sessions: [...state.sessions, session] }
  const place = (l: LayoutNode): LayoutNode => {
    if (target) return setPaneSession(l, target.id, id)
    const focused = input.focusedPaneId ? findPane(l, input.focusedPaneId) : null
    if (focused && !focused.sessionId) return setPaneSession(l, focused.id, id)
    const empty = panesOf(l).find((p) => !p.sessionId)
    if (empty) return setPaneSession(l, empty.id, id)
    return setPaneSession(l, (focused ?? panesOf(l)[0]!).id, id)
  }
  return { state: updateLayout(withSession, wb.id, place), session }
}

/** Changes what a draft will start with. Another agent starts from its own options (`launch`) and the account offered for it; `account: null` is the usual account. Another folder brings its own account, unless one was picked on the page; one on another machine has none of these. */
export function updateDraft(state: AppState, id: string, patch: { vendor?: VendorId; cwd?: string; launch?: LaunchOptions; useWorktree?: boolean; account?: VendorAccount | null }): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== id || !s.draft) return s
      const next: Session = { ...s }
      if (patch.vendor) next.vendor = patch.vendor
      if (patch.cwd !== undefined) next.cwd = patch.cwd
      const asOffered = next.vendor !== s.vendor || sameAccountFolder(s.account?.folder, offeredAccount(state, s.vendor, s.cwd)?.folder)
      const account = patch.account !== undefined ? patch.account : asOffered ? offeredAccount(state, next.vendor, next.cwd) : s.account
      if (account && hasAccounts(next.vendor) && isHere(next.cwd)) next.account = account
      else delete next.account
      if (patch.useWorktree === true) next.useWorktree = true
      else if (patch.useWorktree === false) delete next.useWorktree
      if (patch.vendor || patch.launch) {
        const launch = next.vendor === 'shell' ? undefined : withoutForbiddenPermission(state.settings, cleanLaunchOptions(patch.launch))
        if (launch) next.launch = launch
        else delete next.launch
      }
      return next
    }),
  }
}

/** A session title from the first line of a first message. */
export function titleFromMessage(text: string, max = 60): string {
  const line = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** Keep generated folder names out of the title and leave each session addressable by name. */
function emptyDraftTitle(state: AppState, draft: Session): string {
  if (!isScratchFolder(draft.cwd)) return defaultTitle(draft.vendor, draft.cwd)
  const label = vendorById(draft.vendor).label
  const taken = new Set(state.sessions.filter((s) => !s.draft).map((s) => s.title.toLowerCase()))
  let title = label
  for (let n = 2; taken.has(title.toLowerCase()); n++) title = `${label} ${n}`
  return title
}

/** Starts a draft: it becomes an ordinary session that runs where it is shown. */
export function startDraft(
  state: AppState,
  id: string,
  input: { message?: string; view?: SessionView; worktree?: SessionWorktree & { cwd: string } } = {},
): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== id || !s.draft || !s.cwd) return s
      const { draft: _draft, view: _view, chatOnly: _chatOnly, useWorktree: _useWorktree, shaped: _shaped, ...rest } = s
      const next: Session = {
        ...rest,
        title: titleFromMessage(input.message ?? '') || emptyDraftTitle(state, s),
        createdAt: Date.now(),
        ...(s.vendor === 'codex' ? { titleTracksCodex: true } : {}),
        ...(s.vendor === 'claude' ? { titleTracksClaude: true } : {}),
        ...newSessionViewFields(state.settings, s.vendor, input.view),
      }
      // The name taken from the first message gives way to the title an ACP agent gives the conversation.
      if (usesAcp(next)) next.titleTracksAgent = true
      // Started in a worktree made for it: it runs there, and keeps which repository and branch it is.
      if (input.worktree) {
        const { cwd, ...worktree } = input.worktree
        next.cwd = cwd
        next.worktree = worktree
      }
      // What it starts with was chosen on the page (or is the settings' default), unless forbidden since.
      if (next.launch?.permission) {
        const allowed = withoutForbiddenPermission(state.settings, next.launch)
        if (allowed) next.launch = allowed
        else delete next.launch
      }
      // A chat that cannot carry the mode starts without it.
      if (next.launch && acpStartLaunch(next, next.launch) !== next.launch) {
        const carried = cleanLaunchOptions(acpStartLaunch(next, next.launch))
        if (carried) next.launch = carried
        else delete next.launch
        delete next.chosenPermission
      }
      if (next.launch?.permission) next.chosenPermission = next.launch.permission
      else if (usesCodexAppServer(next)) next.workspaceIfTrusted = true
      return next
    }),
  }
}

/**
 * A Codex chat began its conversation. `permission`: the one it began with where none was chosen, which
 * it keeps from now on; as nobody chose it, it is not among the chosen ones (`chosenPermission`).
 */
export function codexChatBegan(state: AppState, id: string, permission: string | null): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== id || !s.workspaceIfTrusted) return s
      const { workspaceIfTrusted: _begun, ...rest } = s
      const launch = permission && !s.launch?.permission ? cleanLaunchOptions({ ...s.launch, permission }) : s.launch
      return { ...rest, ...(launch ? { launch } : {}) }
    }),
  }
}

/** Removes drafts that no workbench shows any more (their tab or pane was closed). */
export function pruneDrafts(state: AppState): AppState {
  if (!state.sessions.some((s) => s.draft)) return state
  const shown = new Set(state.workbenches.flatMap((w) => sessionsInLayout(w.layout)))
  const sessions = state.sessions.filter((s) => !s.draft || shown.has(s.id))
  return sessions.length === state.sessions.length ? state : { ...state, sessions }
}

/**
 * Renames a session. `at` is when the name was chosen: a later rename from
 * elsewhere (Claude Code's `/rename`) replaces it, an earlier one does not.
 */
export function renameSession(state: AppState, id: string, title: string, at: number): AppState {
  const name = cleanName(title)
  if (!name) return state
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, title: name, titleSince: at } : s)) }
}

/** An ACP agent's title for its conversation names the tab, until the user gives it a name of its own. */
export function applyAgentTitle(state: AppState, id: string, raw: string): AppState {
  const title = cleanName(raw)
  const session = state.sessions.find((s) => s.id === id)
  if (!title || !session || session.draft || session.titleSince || title === session.title) return state
  // A name of unknown origin (one `oyakata session new --name` gave) is kept.
  if (!session.titleTracksAgent && session.title !== defaultTitle(session.vendor, session.cwd)) return state
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, title, titleTracksAgent: true as const } : s)) }
}

/**
 * The title Claude Code gave a conversation names the tab, in place of the first words of the first
 * message, until someone names the tab (the `oyakata` command, the tab, or Claude Code's `/rename`).
 * A name of unknown origin (one `oyakata session new --name` gave) is kept.
 */
export function applyClaudeTitle(state: AppState, id: string, raw: string): AppState {
  const title = cleanName(raw)
  const session = state.sessions.find((s) => s.id === id)
  if (!title || !session || session.vendor !== 'claude' || session.draft || session.titleSince || title === session.title) return state
  if (!session.titleTracksClaude && session.title !== defaultTitle(session.vendor, session.cwd)) return state
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, title, titleTracksClaude: true as const } : s)) }
}

/** Sets what a session is doing now (`oyakata session note`), or takes it away (an empty note). */
/** Ties a pull request (by number) to a session by hand, or with `null` lets its branch find one again. */
export function setSessionPullRequest(state: AppState, id: string, number: number | null): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id || !s.worktree) return s
      const { pullRequest: _old, ...tree } = s.worktree
      return { ...s, worktree: number === null ? tree : { ...tree, pullRequest: number } }
    }),
  }
}

/** Links a GitHub issue (by its address) to a session in place of the one it had, or with `null` takes the link away. */
export function setSessionGithubLink(state: AppState, id: string, url: string | null): AppState {
  const item = url === null ? null : githubWorkItem(url)
  if (item === undefined) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id || !s.worktree) return s
      const { githubLink: _old, ...tree } = s.worktree
      return { ...s, worktree: item ? { ...tree, githubLink: item.url } : tree }
    }),
  }
}

/** Records whose message a session's conversation was cleared for, and the conversation it left. */
export function setClearedBy(state: AppState, id: string, clearedBy: NonNullable<Session['clearedBy']>): AppState {
  return { ...state, sessions: state.sessions.map((s) => (s.id === id ? { ...s, clearedBy } : s)) }
}

export function setSessionNote(state: AppState, id: string, note: string): AppState {
  const clean = cleanNote(note)
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id) return s
      const { note: _old, ...rest } = s
      return clean ? { ...rest, note: clean } : rest
    }),
  }
}

/**
 * Moves a session to another folder, as when its folder was moved or renamed. Its
 * conversation is resumed there. A session in a worktree stays with its worktree, and a
 * session still being set up chooses its folder on its own page: neither moves.
 */
export function moveSession(state: AppState, id: string, cwd: string): AppState {
  const folder = cwd.trim()
  if (!folder) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => (s.id === id && !s.worktree && !s.draft ? { ...s, cwd: folder } : s)),
  }
}

/** Vendors whose conversation can be shown as a chat. Claude Code and Codex; the others follow. */
export function hasChatView(vendor: VendorId): boolean {
  return vendorSupports(vendor, 'chat')
}

/** Shows a session as a chat or as its terminal. Both are views of the same running agent. */
export function setSessionView(state: AppState, id: string, view: SessionView): AppState {
  return {
    ...state,
    sessions: state.sessions.map((s): Session => {
      if (s.id !== id) return s
      const next: Session = { ...s }
      if (view === 'chat' && hasChatView(s.vendor)) next.view = 'chat'
      else delete next.view
      return next
    }),
  }
}

/**
 * Removes a session everywhere. The caller is responsible for stopping its process. A conversation
 * on another machine is kept for the history, unless its folder was deleted too (`folderGone`):
 * it could not be resumed there.
 */
export function removeSession(state: AppState, id: string, options: { folderGone?: boolean } = {}): AppState {
  const session = state.sessions.find((s) => s.id === id)
  return {
    ...(session && !options.folderGone ? keepFarConversation(state, session) : state),
    sessions: state.sessions.filter((s) => s.id !== id),
    workbenches: state.workbenches.map((w) => ({ ...w, layout: clearSession(w.layout, id) })),
  }
}

/** Names of the workbenches that show a session. */
export function workbenchesShowing(state: AppState, sessionId: string): string[] {
  return state.workbenches.filter((w) => sessionsInLayout(w.layout).includes(sessionId)).map((w) => w.name)
}

export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** A session's title before it has one of its own: its agent and its folder. */
export function defaultTitle(vendor: VendorId, cwd: string): string {
  return `${vendorById(vendor).label} · ${folderName(cwd)}`
}

/** A layout saved by v0.0.1 and v0.0.2: a fixed grid with one slot per pane. */
function migrateGrid(raw: unknown): LayoutNode | null {
  const g = raw as { cols?: unknown; rows?: unknown; panes?: unknown } | null
  if (!g || typeof g.cols !== 'number' || typeof g.rows !== 'number' || !Array.isArray(g.panes)) return null
  const cols = Math.min(Math.max(Math.floor(g.cols), 1), 8)
  const rows = Math.min(Math.max(Math.floor(g.rows), 1), 8)
  return gridLayout(cols, rows, g.panes.map((p) => (typeof p === 'string' ? p : null)))
}

/** A layout with every node ID used once, or null. */
function usableLayout(raw: unknown): LayoutNode | null {
  const layout = parseLayout(raw)
  if (!layout) return null
  const ids: string[] = []
  const walk = (n: LayoutNode): void => {
    ids.push(n.id)
    if (n.kind === 'split') n.children.forEach(walk)
  }
  walk(layout)
  return new Set(ids).size === ids.length && panesOf(layout).length > 0 ? layout : null
}

/** The session no longer has these worktrees made with its own (by their path): they were deleted. */
export function withoutOtherWorktrees(state: AppState, id: string, paths: readonly string[]): AppState {
  if (!paths.length) return state
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.id !== id || !s.worktree?.others) return s
      const { others, ...tree } = s.worktree
      const left = others.filter((o) => !paths.includes(o.path))
      return { ...s, worktree: left.length ? { ...tree, others: left } : tree }
    }),
  }
}

/** A saved session's worktree, under whichever key it was written (see savedState); undefined unless it is whole. */
export function savedWorktree(saved: { worktree?: unknown; existingWorktree?: unknown; worktreeOnBranch?: unknown }): SessionWorktree | undefined {
  const { worktree, existingWorktree, worktreeOnBranch } = saved
  return (
    cleanWorktree(worktree) ??
    cleanWorktree(existingWorktree && typeof existingWorktree === 'object' ? { ...existingWorktree, existing: true } : undefined) ??
    cleanWorktree(worktreeOnBranch && typeof worktreeOnBranch === 'object' ? { ...worktreeOnBranch, keepsBranch: true } : undefined)
  )
}

/**
 * The state as it is written to disk. A session's worktree that was there already (never to be
 * deleted with it) goes under `existingWorktree`, a key versions before it do not read: under
 * `worktree` they would take it for one made for the session, and delete it with the session.
 * One made on a branch that was there already (its branch never to be deleted) goes under
 * `worktreeOnBranch`, for the same reason: they would delete the branch too.
 */
export function savedState(state: AppState): unknown {
  return {
    ...state,
    sessions: state.sessions.map((s) => {
      if (s.worktree?.existing) {
        const { worktree: { existing: _existing, keepsBranch: _keepsBranch, ...tree }, ...rest } = s
        return { ...rest, existingWorktree: tree }
      }
      if (s.worktree?.keepsBranch) {
        const { worktree: { keepsBranch: _keepsBranch, ...tree }, ...rest } = s
        return { ...rest, worktreeOnBranch: tree }
      }
      return s
    }),
  }
}

/**
 * The state without the drafts (New session pages) `left` names. The app opens without those an
 * earlier run left with nothing typed on them; a page's words are in the window's storage, so the
 * window says which those are. Those a workbench was made with stay: they are its shape.
 */
export function withoutDrafts(raw: unknown, left: (id: string) => boolean): unknown {
  const drafts = new Set(draftIds(raw).filter(left))
  if (!drafts.size) return raw
  const s = raw as { sessions: { id?: unknown; shaped?: unknown }[] }
  return { ...s, sessions: s.sessions.filter((x) => !drafts.has(x?.id as string) || x.shaped === true) }
}

/** The drafts (New session pages) in a state as saved. */
export function draftIds(raw: unknown): string[] {
  const sessions = (raw as { sessions?: unknown } | null | undefined)?.sessions
  if (!Array.isArray(sessions)) return []
  return (sessions as ({ id?: unknown; draft?: unknown } | null)[]).flatMap((x) => (x?.draft && typeof x.id === 'string' ? [x.id] : []))
}

/** A workbench as saved, as parseState reads it: a key it reads goes here, and in WORKBENCH_KEYS. */
interface SavedWorkbench { id: string; name: string; layout: unknown; asleep?: unknown; foldedAt?: unknown; group?: unknown; usedAt?: unknown; spreadsOnFirstSession?: unknown; recentLocalPages?: unknown; recentLocalPageTimes?: unknown; color?: unknown; focusedPaneId?: unknown; from?: unknown }

// The keys this version reads, of a workbench and of the state: the others are kept as they were
// (see unknownKeys). A key read and not named here would be kept unchecked, so each list is held to
// its type, and fails to compile when a key of the type is missing.
const WORKBENCH_KEY_LIST = ['id', 'name', 'layout', 'asleep', 'foldedAt', 'group', 'usedAt', 'spreadsOnFirstSession', 'recentLocalPages', 'recentLocalPageTimes', 'color', 'focusedPaneId', 'from'] as const satisfies readonly (keyof SavedWorkbench)[]
const STATE_KEY_LIST = ['version', 'sessions', 'workbenches', 'activeWorkbenchId', 'settings', 'shareUsageCounts', 'chosenPermissions', 'diffNotes', 'browserPages', 'pageNotes', 'farConversations', 'archivedWorkbenches'] as const satisfies readonly (keyof AppState)[]
const everyKeyListed: [Exclude<keyof SavedWorkbench, (typeof WORKBENCH_KEY_LIST)[number]>, Exclude<keyof AppState, (typeof STATE_KEY_LIST)[number]>] extends [never, never] ? true : never = true
void everyKeyListed
const WORKBENCH_KEYS: ReadonlySet<string> = new Set(WORKBENCH_KEY_LIST)
const STATE_KEYS: ReadonlySet<string> = new Set(STATE_KEY_LIST)

/** A saved workbench with its layout read, checked key by key. */
function readWorkbench(w: SavedWorkbench, layout: LayoutNode): Workbench {
  return {
    // What a newer version saved that this one does not know is kept, for going back to it.
    ...unknownKeys(w, WORKBENCH_KEYS),
    id: w.id,
    name: w.name,
    layout,
    ...(w.asleep === true ? { asleep: true } : {}),
    ...(typeof w.foldedAt === 'number' && Number.isFinite(w.foldedAt) ? { foldedAt: w.foldedAt } : {}),
    ...(typeof w.group === 'string' && cleanName(w.group) ? { group: cleanName(w.group) } : {}),
    ...(typeof w.usedAt === 'number' && Number.isFinite(w.usedAt) ? { usedAt: w.usedAt } : {}),
    ...(w.spreadsOnFirstSession === true ? { spreadsOnFirstSession: true } : {}),
    ...(isWorkbenchColor(w.color) ? { color: w.color } : {}),
    ...parseLocalHistory(w.recentLocalPages, w.recentLocalPageTimes),
    // Only while that pane is still there.
    ...(typeof w.focusedPaneId === 'string' && findPane(layout, w.focusedPaneId) ? { focusedPaneId: w.focusedPaneId } : {}),
    ...(parseTabOrigin(w.from) ? { from: parseTabOrigin(w.from) } : {}),
  }
}

/**
 * Archived workbenches as saved, cleaned. Their sessions stay in their layouts though they are archived:
 * that is what puts them back where they were. One with nothing left in it is let go.
 */
function parseArchivedWorkbenches(raw: unknown, sessions: readonly Session[]): ArchivedWorkbench[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  return raw.flatMap((x: unknown): ArchivedWorkbench[] => {
    const w = x as SavedWorkbench & { archivedAt?: unknown; pages?: unknown; pageNotes?: unknown }
    const layout = x && typeof x === 'object' && typeof w.id === 'string' && w.id && !ids.has(w.id) && typeof w.name === 'string' ? usableLayout(w.layout) : null
    if (!layout) return []
    const { archivedAt, pages: savedPages, pageNotes: savedNotes, ...rest } = w
    const pages = parseBrowserPages(savedPages, [{ layout }])
    const pageNotes = parsePageNotes(savedNotes).filter((n) => pages.some((p) => p.id === n.pageId))
    const read: ArchivedWorkbench = {
      ...readWorkbench(rest, layout),
      archivedAt: typeof archivedAt === 'number' && Number.isFinite(archivedAt) && archivedAt > 0 ? archivedAt : 0,
      ...(pages.length ? { pages } : {}),
      ...(pageNotes.length ? { pageNotes } : {}),
    }
    if (!archivedWorkbenchStands(read, sessions)) return []
    ids.add(w.id)
    return [read]
  })
}

/**
 * The versions of the state this version reads. Through 1.x none is added: a version before one
 * that adds it could not read the state, so going back would lose it. A change goes in under new
 * keys instead.
 */
export const STATE_VERSIONS: readonly number[] = [1, 2]

/** What a state read from disk is to this version: a later version number is one a newer version wrote. */
export function stateVerdict(raw: unknown): 'usable' | 'newer' | 'unusable' {
  const version = raw && typeof raw === 'object' ? (raw as { version?: unknown }).version : undefined
  if (typeof version === 'number' && Number.isInteger(version) && version > Math.max(...STATE_VERSIONS)) return 'newer'
  return parseState(raw, { drafts: true }) ? 'usable' : 'unusable'
}

/**
 * Validates state loaded from disk. Returns null if it is unusable. State
 * saved before free layout (version 1, fixed grids) is converted.
 *
 * `drafts`: drafts (New session pages) are kept, as they are in the state of the app running, which
 * the windows share: a window that dropped another's would send the state back without them, and
 * close their tabs there. Otherwise they are left out.
 */
export function parseState(raw: unknown, options: { drafts?: boolean } = {}): AppState | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as { version?: unknown; sessions?: unknown; workbenches?: unknown; activeWorkbenchId?: unknown; chosenPermissions?: unknown; shareUsageCounts?: unknown }
  if (!STATE_VERSIONS.includes(s.version as number) || !Array.isArray(s.sessions) || !Array.isArray(s.workbenches)) return null
  // An entry that is not an object (a `null` where a session was, from a list with a hole in it when it was
  // written), or a session with no ID, would stop every read of the state, the app's start too: it is left out.
  const entries = <T,>(list: unknown[], keep: (x: object) => boolean): T[] => list.filter((x): x is T => !!x && typeof x === 'object' && keep(x))
  const savedSessions = entries<Session>(s.sessions, (x) => typeof (x as { id?: unknown }).id === 'string')
  const savedWorkbenches = entries<SavedWorkbench>(s.workbenches, () => true)
  if (savedWorkbenches.length === 0) return null
  // A vendor ID ends up in a shell command; drop anything that is not a plain ID.
  // Launch options end up there too, so they are cleaned the same way.
  const sessions = savedSessions.filter((x) => options.drafts || !x.draft).map((x) => {
    const { vendorSessionId, clearedAt, clearedBy, addedFolders, account, agentAccount, forkOf, forkAt, launch, windowsShell, setup, view, chatOnly, lastActiveAt, foldedAt, snooze, carried, movedFrom, titleSince, titleTracksCodex, titleTracksAgent, titleTracksClaude, chosenName, draft, useWorktree, shaped, worktree, existingWorktree, worktreeOnBranch, pinned, unread, unreadForAgent, personPending, personReply, endedMidway, endedRun, limitEnded, turnStopped, yourTurnAt, askedByAgent, personAt, personIn, modelNotes, archived, archivedAt, startedBy, startedById, scheduledTask, launchedFrom, earlierVendorSessionIds, launchChecked, nestedUnder, note, pullRequestLinks, chosenPermission, workspaceIfTrusted, limitWait, codexNextTurn, ...rest } = x as Session & {
      existingWorktree?: unknown
      worktreeOnBranch?: unknown
    }
    const out: Session = rest
    const preset = out.vendor === 'shell' ? windowsShellPreset(windowsShell) : undefined
    if (preset) out.windowsShell = preset.id
    if (out.vendor === 'shell' && setup === true) out.setup = true
    if (out.vendor === 'shell' && agentAccount && typeof agentAccount === 'object' && hasAccounts(agentAccount.vendor) && isHere(out.cwd)) {
      const kept = cleanAccount(agentAccount.account)
      if (kept) out.agentAccount = { vendor: agentAccount.vendor, account: kept }
    }
    if (options.drafts && draft === true) {
      out.draft = true
      if (useWorktree === true) out.useWorktree = true
      if (shaped === true) out.shaped = true
    }
    // A worktree there already is saved under a key of its own (see savedState).
    const cleanTree = savedWorktree({ worktree, existingWorktree, worktreeOnBranch })
    if (cleanTree) out.worktree = cleanTree
    // Flags are kept only as they are written: true.
    if (askedByAgent === true) out.askedByAgent = true
    if (typeof personAt === 'number' && Number.isFinite(personAt) && personAt >= 0) {
      out.personAt = personAt
      if (typeof personIn === 'string' && personIn) out.personIn = personIn
    }
    if (archived === true) {
      out.archived = true
      if (typeof archivedAt === 'number' && Number.isFinite(archivedAt) && archivedAt > 0) out.archivedAt = archivedAt
    } else {
      if (personPending === true) out.personPending = true
      const wait = parseLimitWait(limitWait)
      if (wait) out.limitWait = wait
      if (limitEnded === true) out.limitEnded = true
      if (turnStopped === true) out.turnStopped = true
      if (pinned === true) out.pinned = true
      if (unread === true) {
        out.unread = true
        if (personReply === true) out.personReply = true
        if (personReply === true && endedMidway === true) {
          out.endedMidway = true
          if (endedRun === true) out.endedRun = true
        }
        if (unreadForAgent === true && !out.personReply) out.unreadForAgent = true
        else if (typeof yourTurnAt === 'number' && Number.isFinite(yourTurnAt) && yourTurnAt > 0) out.yourTurnAt = yourTurnAt
      }
    }
    if (typeof lastActiveAt === 'number' && Number.isFinite(lastActiveAt) && lastActiveAt > 0) out.lastActiveAt = lastActiveAt
    if (typeof foldedAt === 'number' && Number.isFinite(foldedAt) && foldedAt > 0) out.foldedAt = foldedAt
    const kept = cleanSnooze(snooze)
    if (kept) out.snooze = kept
    if (typeof titleSince === 'number' && Number.isFinite(titleSince) && titleSince > 0) out.titleSince = titleSince
    if (out.vendor === 'codex' && titleTracksCodex === true) out.titleTracksCodex = true
    if (titleTracksAgent === true) out.titleTracksAgent = true
    if (out.vendor === 'claude' && titleTracksClaude === true) out.titleTracksClaude = true
    if (typeof chosenName === 'string' && cleanName(chosenName)) out.chosenName = cleanName(chosenName)
    if (typeof startedBy === 'string' && cleanName(startedBy)) out.startedBy = cleanName(startedBy)
    if (typeof startedById === 'string' && /^[\w-]{1,100}$/.test(startedById) && out.startedBy) out.startedById = startedById
    if (typeof scheduledTask === 'string' && /^[\w-]{1,100}$/.test(scheduledTask)) out.scheduledTask = scheduledTask
    if (isValidVendorSessionId(launchedFrom)) out.launchedFrom = launchedFrom
    if (Array.isArray(earlierVendorSessionIds)) {
      const earlier = earlierVendorSessionIds.filter((v): v is string => isValidVendorSessionId(v)).slice(-20)
      if (earlier.length) out.earlierVendorSessionIds = earlier
    }
    if (typeof nestedUnder === 'string' && (nestedUnder === '' || /^[\w-]{1,100}$/.test(nestedUnder))) out.nestedUnder = nestedUnder
    if (launchChecked === true || out.launchedFrom) out.launchChecked = true
    if (typeof note === 'string' && cleanNote(note)) out.note = cleanNote(note)
    const links = cleanPullRequestLinks(pullRequestLinks)
    if (links) out.pullRequestLinks = links
    if (typeof chosenPermission === 'string' && /^[\w-]{1,40}$/.test(chosenPermission)) out.chosenPermission = chosenPermission
    if (isSessionConversationId(out.vendor, vendorSessionId)) out.vendorSessionId = vendorSessionId
    const folders = Array.isArray(addedFolders) ? cleanProjectFolders(addedFolders, out.cwd) : undefined
    if (folders) out.addedFolders = folders
    const notes = out.vendor === 'claude' ? cleanModelNotes(modelNotes) : undefined
    if (notes) out.modelNotes = notes
    if (out.vendor === 'claude' && out.vendorSessionId && typeof clearedAt === 'number' && Number.isFinite(clearedAt) && clearedAt > 0) out.clearedAt = clearedAt
    const by = clearedBy as Session['clearedBy']
    if (out.vendor === 'claude' && typeof by?.title === 'string' && by.title.length <= 200 && typeof by.previous === 'string' && isSessionConversationId(out.vendor, by.previous)) out.clearedBy = { title: by.title, previous: by.previous }
    const cleanedAccount = hasAccounts(out.vendor) && isHere(out.cwd) ? cleanAccount(account) : undefined
    if (cleanedAccount) out.account = cleanedAccount
    const cleanLaunch = cleanLaunchOptions(launch)
    if (cleanLaunch) out.launch = cleanLaunch
    // Saved before the chosen mode was kept apart: the one it starts with stands for it, as it did.
    if (s.chosenPermissions !== true && !out.chosenPermission && cleanLaunch?.permission) out.chosenPermission = cleanLaunch.permission
    if (out.vendor === 'codex' && workspaceIfTrusted === true) out.workspaceIfTrusted = true
    if (view === 'chat' && hasChatView(out.vendor)) out.view = 'chat'
    if (chatOnly === true && (hasChatView(out.vendor) || acpAgentArgs(out.vendor))) out.chatOnly = true
    if ((hasChatView(out.vendor) || acpForksChat(out.vendor)) && !out.vendorSessionId && isValidVendorSessionId(forkOf)) {
      out.forkOf = forkOf
      if ((out.vendor === 'claude' || out.chatOnly) && isValidVendorSessionId(forkAt)) out.forkAt = forkAt
    }
    if (out.vendor === 'claude' && out.chatOnly && (out.vendorSessionId || out.forkOf) && isCarriedRecord(carried)) out.carried = carried
    const from = (out.vendor === 'claude' || out.vendor === 'codex') && out.chatOnly && !isHere(out.cwd) ? cleanMovedFrom(movedFrom) : undefined
    if (from) out.movedFrom = from
    const waits = out.vendor === 'codex' && out.chatOnly ? cleanCodexNextTurn(codexNextTurn) : undefined
    if (waits) out.codexNextTurn = waits
    return out
  })
  // Archived sessions are in no workbench (an older version that knew no archive may have put one back).
  const ids = new Set(sessions.filter((x) => !x.archived).map((x) => x.id))
  const workbenches = withWorkbenchColors(savedWorkbenches.map((w) =>
    readWorkbench(w, keepKnownSessions((s.version === 1 ? migrateGrid(w.layout) : usableLayout(w.layout)) ?? gridLayout(2, 1), ids))))
  const activeWorkbenchId = workbenches.some((w) => w.id === s.activeWorkbenchId)
    ? (s.activeWorkbenchId as string)
    : workbenches[0]!.id
  const settings = parseSettings((raw as { settings?: unknown }).settings)
  const diffNotes = parseDiffNotes((raw as { diffNotes?: unknown }).diffNotes)
  const browserPages = parseBrowserPages((raw as { browserPages?: unknown }).browserPages, workbenches)
  // Notes on pages still open.
  const pageNotes = parsePageNotes((raw as { pageNotes?: unknown }).pageNotes).filter((n) => browserPages.some((p) => p.id === n.pageId))
  const farConversations = parseFarConversations((raw as { farConversations?: unknown }).farConversations)
  const archivedWorkbenches = parseArchivedWorkbenches((raw as { archivedWorkbenches?: unknown }).archivedWorkbenches, sessions)
  const state: AppState = {
    ...unknownKeys(raw, STATE_KEYS),
    version: 2,
    ...(s.shareUsageCounts !== undefined ? { shareUsageCounts: s.shareUsageCounts === true } : {}),
    sessions,
    workbenches,
    activeWorkbenchId,
    settings,
    chosenPermissions: true,
    ...(diffNotes.length ? { diffNotes } : {}),
    ...(browserPages.length ? { browserPages } : {}),
    ...(pageNotes.length ? { pageNotes } : {}),
    ...(farConversations.length ? { farConversations } : {}),
    ...(archivedWorkbenches.length ? { archivedWorkbenches } : {}),
  }
  // A page whose tab is in no layout (closed by a version that knew no pages) is let go.
  return forgetClosedPages(state)
}
export * from './cloneAddress.ts'
export * from './sessionLink.ts'

/** A file the app keeps that was found damaged or could not be read as it started. */
export interface SavedFileProblem {
  name: string
  /** restored: the copy before it is used; lost: there is none; held: not read, and not written over;
   * newer: a newer version wrote it, and it is not written over. */
  what: 'restored' | 'lost' | 'held' | 'newer'
}
