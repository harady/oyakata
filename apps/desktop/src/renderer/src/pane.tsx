// The panes: the layout of a workbench's panes, and a pane with its tabs and what a tab shows (a
// session's terminal or chat, a file, a page, the new session page), with their drags and drops.
import type { HistoryFind } from '../../shared/api'
import { chatTerminal } from './chatTerminal'
import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
  defaultSessionView,
  canHandOffNow,
  type WindowsShellPreset,
  isWebTab,
  isScheduledTab,
  SCHEDULED_TAB,
  isItemsTab,
  ITEMS_TAB,
  webTabPage,
  type BrowserPage,
  type BrowserProfile,
  canResume,
  folderName,
  htmlPreviewPath,
  isHtmlPreviewTab,
  fileTabPath,
  isFileTab,
  panesOf,
  placeName,
  tabsOf,
  hasChatView,
  hasLaunchOptions,
  runsChatOnly,
  FILE_PATH_DRAG,
  type SessionView,
  type LaunchOptions,
  cleanName,
  acpAnnouncesOptions,
  rewindConversation,
  STATUS_LABEL,
  statusWithReply,
  folderToTrust,
  vendorById,
  type AppState,
  type DropSide,
  type LayoutNode,
  type Session,
  type SessionStatus,
  type VendorId,
  type TabMoveTarget,
  type AgentReadiness,
  type SetupStep,
  type VendorAccount,
  isHere,
  type handOffAccount,
  type HandOffOffer,
  type VendorUsage,
  handOffTargets,
} from '@oyakata/core'
import { ErrorBoundary } from './errorBoundary'
import { FolderTrustQuestion, trustWords } from './folderTrustPath'
import { draggedFromList, useListDrag } from './dragOut'
import { FileDropTarget, type FileDropPane } from './fileDrop'
import { ATTACH_EVENT } from './attachments'
import * as terminals from './terminalPool'
import { PaneTabStrip, sharedTitlePrefixes } from './paneTabStrip'
import { AcpSessionOptions, SessionOptionsChips } from './agents'
import { PaneLocation } from './paneLocation'
import { NewSessionPage, type WorktreeChoiceValue } from './newSession'
import { AgentMark } from './agentMark'
import { OtherComputerPage } from './otherComputer'
import { BrowserBar, BrowserDownloadShelf, BrowserSlot, profileOf, useComputersWaiting, usePageAudible, usePageTabTitle } from './browser'
import { AnnotateButton, PageNotesTray, togglePagePick, type PageNotesActions } from './pageNotes'
import { PageDrawing, startPageDrawing } from './pageDrawing'
import { TerminalSearch } from './terminalSearch'
import { TerminalQuoteOffer } from './terminalQuote'
import { t } from './i18n'
import { worktreeProblem } from './ownWords'
import { ConversationGoneBar, useConversationGone } from './conversationGone'
import { MissingAgentNote, useMissingAgent } from './missingAgent'
import { ChatView, type RewindRequest } from './chat'
import { LimitHandOff, useHandOffTargets } from './handoff'
import { HtmlPreview } from './htmlPreview'
import { ImageFileTab, isPictureFile } from './imageFile'
import { FileEditor, type FileReference } from './fileEditor'
import type { DocumentNotes } from './documentNotes'
import { ScheduledPage } from './scheduled'
import { statusWithCard, useScheduleHereAsks } from './scheduleHereCard'
import { ItemsPage } from './itemsPage'
import type { PullRequestsPageProps } from './itemsPullRequests'
import { readsReconnecting } from './reconnecting'
import { matchAppShortcut } from './shortcutChoices'
import { LoginEndingBar, SignInBar } from './signIn'
import { UsageLimitBar } from './usageLimit'
import { UnreachedBar } from './unreachedBar'
import { WorktreeSetupBar } from './worktreeSetupBar'
import { KeysNotSentBar } from './keysNotSentBar'
import { WaitingTaskBar } from './waitingTaskBar'
import { HandOffWaitingBar, turnUnderWay } from './handOffWaiting'
import { SetupBar } from './setupBar'
import { AttentionBadge, ClockIcon, ListIcon, PinIcon, PlusIcon, TabStatus } from './badges'
import type { DraftWorktreeAttempt, JustTrusted } from './newSession'
import { showsChat } from './appHelpers'
import { Divider } from './chrome'
import { DRAG_TYPE, type ContinueIn, type DragSource, type NewTabSearch, type PaneMenuTarget } from './appTypes'
import { PaneActionsMenu, TabMenu } from './menus'

/** How narrow (or low) dragging a border leaves a pane at the least, with room still for its tabs' header. */
const LEAST_PANE_PX = 120

type PaneProps = {
  commandPreviewsFor: (sessionId: string, paneId: string) => ReactNode
  workbenchId: string
  sessionsById: Map<string, Session>
  /** The scheduled task chosen on its page ('new' for one being made), or none. */
  scheduledChosen: string | null
  onChooseScheduled: (id: string | null) => void
  /** Shows a session wherever it is (a scheduled run's). */
  onOpenSession: (id: string) => void
  /** Shows the session that asked an item's question, with the question quoted in its box. */
  onOpenAsk: Parameters<typeof ItemsPage>[0]['onOpenAsk']
  /** What the items' page needs for the pull requests on it. */
  itemsPullRequests: PullRequestsPageProps
  onStartItemSession: Parameters<typeof ItemsPage>[0]['onStartSession']
  folders: string[]
  /** Those a schedule can start in: this computer's. */
  scheduledFolders: string[]
  /** Those on other machines. */
  scheduledFoldersThere: string[]
  toldThere: (vendor: VendorId, folder: string) => string | undefined
  /** For a task: an agent's accounts, and the one last chosen for it in the folder's project. */
  scheduledAccounts: (vendor: VendorId, folder: string) => { accounts: readonly VendorAccount[]; chosen?: VendorAccount }
  /** Opens a terminal in a pane with a command typed, which the person enters. */
  onPageTerminal: (paneId: string, title: string, line: string) => void
  onNewHere: (paneId: string) => void
  /** A new session in this session's folder, with its agent. */
  onNewLike: (paneId: string, session: Session) => void
  /** Puts a request in the session's message box for its agent; why it could not be, or null. */
  onAskAgent: (session: Session, message: string) => string | null
  onNewTabSearch: (paneId: string, mode: NewTabSearch, query: string) => void
  onNewShellDraft: (paneId: string) => void
  defaultSessionView: (vendor: VendorId) => SessionView
  defaultSessionAgent: VendorId
  /** The other folders of the project a folder is (see core's projectFolders.ts). */
  otherFoldersOf: (folder: string) => string[]
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  worktreeDraft?: { id: string; name: string }
  onDraftVendor: (session: Session, vendor: VendorId) => void
  onSetDefaultAgent: (vendor: VendorId) => void
  onDraftFolder: (session: Session, cwd: string) => void
  onDraftOptions: (session: Session, launch: LaunchOptions) => void
  onDraftAccount: (session: Session, account: VendorAccount | null) => void
  accountsFor: (vendor: VendorId) => readonly VendorAccount[]
  offeredAccountIn: (vendor: VendorId, cwd: string) => VendorAccount | undefined
  /** Starts a draft; resolves to why it could not (making its worktree failed), or null. */
  onDraftStart: (session: Session, message: string, view: SessionView, attachments: DraftWorktreeAttempt['attachments'], useWorktree: boolean, choice?: WorktreeChoiceValue, trusted?: JustTrusted) => Promise<string | null>
  /** Starts it as a chat, and one for each of `others` with the same message, each in a new worktree. */
  onDraftStartTogether: (session: Session, others: readonly VendorId[], message: string, attachments: DraftWorktreeAttempt['attachments'], choice?: WorktreeChoiceValue, trusted?: JustTrusted) => Promise<string | null>
  onDraftWorktree: (session: Session, on: boolean) => void
  onDraftCancel: (session: Session) => void
  /** Opens a terminal with the command that installs the draft's agent, or signs in to it. */
  onDraftSetup: (session: Session, step: SetupStep) => void
  /** The draft's agent was asked, and is installed (signed in too, when 'ready'). */
  onDraftAgentFound: (session: Session, readiness: AgentReadiness) => void
  /** Opens the settings where that agent's command is set. */
  onAgentSettings: (vendor: VendorId) => void
  /** Opens a terminal of that title with a command typed, not entered, beside a draft. */
  onDraftTerminal: (session: Session, title: string, line: string) => void
  /** Whether a session's folder is not there (its worktree taken away, a folder moved, a drive not connected). */
  folderGone: (session: Session) => boolean
  /** Asks, then removes a session (with its worktree when it was made for it). */
  onRemove: (session: Session) => void
  /** A session's worktree taken away outside the app, made again where it was: why it could not be, or null. */
  onMakeWorktreeAgain: (session: Session) => Promise<string | null>
  /** Asks for the folder a session's folder became, moves the session there and starts it. */
  onMoveFolder: (session: Session) => Promise<string | null>
  statusOf: (sessionId: string) => SessionStatus
  focusedId: string
  drag: DragSource | null
  onFocus: (paneId: string) => void
  onDragStart: (source: DragSource, tab?: HTMLElement) => void
  onDragEnd: () => void
  onDrop: (paneId: string, side: DropSide) => void
  /** A file of the file list dropped on a pane: opened there, or (an edge) in a pane split off on that side. */
  onDropFile: (paneId: string, path: string, side: DropSide) => void
  onSplit: (paneId: string, side: 'right' | 'bottom') => void
  onClose: (paneId: string) => void
  /** Collapses a pane to its header row, or opens it again. */
  onCollapse: (paneId: string, collapsed: boolean) => void
  /** The pane that fills the workbench for now, the others hidden behind it; or none. */
  maximized: string | null
  /** Makes a pane fill the workbench, or (null) shows them all again. */
  onMaximize: (paneId: string | null) => void
  /** Places a border `moved` from where it was grabbed, when the split's sizes were `from`; no pane smaller than `least`. */
  onPlaceBorder: (splitId: string, index: number, other: number, from: readonly number[], moved: number, least: number) => void
  /** Gives the children of one split the same size. */
  onEvenSplit: (splitId: string) => void
  onStartFresh: (session: Session) => void
  /** Goes on, in the same tab, in a copy of a conversation another program has open. */
  onContinueInCopy: (session: Session) => void
  /** Takes a chat back to before one of its messages (see rewindConversation), that message put back in its box. */
  onRewind: (session: Session, req: RewindRequest) => Promise<string | null>
  onUndoClear: (session: Session) => void

  /** Opens the conversation a session was cleared out of for another's message. */

  onOpenPrevious: (session: Session) => void
  openSessionNamed?: (name: string) => (() => void) | null
  /** Starts the sign-in of the agent of a session, when it no longer works. */
  onSignIn: (session: Session) => void
  onSignInContinue: (session: Session) => void
  /** A session's worktree setup run again, or waited for no longer (and its bar closed). */
  onSetupRetry: (sessionId: string) => void
  onSetupSkip: (sessionId: string) => void
  onSetupAllow: (sessionId: string) => void
  onQuickCommands: (sessionId: string, at: { x: number; y: number }) => void
  onContinueIn: (session: Session, form: ContinueIn) => void
  /** The account an agent takes over a session with, and those that can, each with its usage (see handOffOffers in core). */
  handOffAccountFor: (session: Session, vendor: VendorId) => ReturnType<typeof handOffAccount>
  handOffOffersOf: (session: Session, vendors: readonly VendorId[], usage: readonly VendorUsage[]) => HandOffOffer[]
  onHandOff: (session: Session, vendor: VendorId) => Promise<void>
  commandFor: (vendor: VendorId) => string
  /** Whether an agent is in the new session list (see the settings). */
  shownFor: (vendor: VendorId) => boolean
  recentModels?: NonNullable<AppState['settings']>['recentModels']
  /** The bot a session is the conversation of, or works in the folder of: its name, shown for that folder. */
  botNameOf?: (session: Session) => string | undefined
  onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => void
  onSetView: (session: Session, view: SessionView) => void
  onRename: (session: Session, title: string) => void
  onToggleChatPin: (sessionId: string) => void
  onActivate: (paneId: string, sessionId: string) => void
  onPinTab: (paneId: string, id: string, pinned: boolean) => void
  onCloseTab: (paneId: string, sessionId: string) => void
  /** Moves a session's tab to a window of its own; in such a window, back to where it was. */
  onMoveToWindow: (sessionId: string, at?: { x: number; y: number }) => void
  onMoveBack?: (sessionId: string) => void
  /** The workbenches a session's tab can be moved to, and moving it to one, or to a new one (null). */
  moveTargetsFor: (sessionId: string) => TabMoveTarget[]
  onMoveToWorkbench: (sessionId: string, workbenchId: string | null) => void
  onOpenShell: (paneId: string, sessionId: string, side?: 'right' | 'bottom', windowsShell?: WindowsShellPreset) => void
  /** The terminal being searched, and how many times Ctrl+F asked (to give the box the keyboard again). */
  search: { sessionId: string; n: number; history?: HistoryFind & { request: number } } | null
  onCloseSearch: () => void
  onCloseOtherTabs: (paneId: string, sessionId: string) => void
  onCloseTabsBeside: (paneId: string, sessionId: string, side: 'left' | 'right') => void
  /** Gives every pane the same size, once. */
  onEvenPanes: () => void
  /** Whether a pane can be closed (it is not the only one). */
  canClosePane: boolean
  onTabDrop: (paneId: string, index: number) => void
  /** Files open only to be looked at: the next file opened takes their place (see openFileTab). */
  previewFiles: ReadonlySet<string>
  onKeepFile: (id: string) => void
  jumpArrival: { id: string; count: number } | null
  /** The session's folder a file is in. */
  folderOfFile: (path: string) => string | null
  referenceFile: (path: string) => FileReference | undefined
  notesOnFile: (path: string) => DocumentNotes | undefined
  /** Quotes text selected in a terminal in the chat last used here; none where there is no chat. */
  quoteTerminal?: (text: string) => void
  /** The pages of the app's browser, by ID (see browser.tsx). */
  pagesById: ReadonlyMap<string, BrowserPage>
  recentLocalPages?: readonly string[]
  browserProfiles?: readonly BrowserProfile[]
  onMutePage: (pageId: string, muted: boolean) => void
  onBrowserProfile: (pageId: string, profile: string | undefined) => void
  onVisitBrowserAddress: (address: string) => void
  onNewBrowserTab: (paneId: string) => void
  onOtherComputer: (paneId: string) => void
  pageNotes: PageNotesActions
}

/** What a pane needs for the New session page. */
type DraftActions = Pick<PaneProps, 'folders' | 'defaultSessionView' | 'defaultSessionAgent' | 'otherFoldersOf' | 'onDraftVendor' | 'onSetDefaultAgent' | 'onDraftFolder' | 'onDraftOptions' | 'onDraftAccount' | 'accountsFor' | 'offeredAccountIn' | 'onDraftStart' | 'onDraftStartTogether' | 'onDraftWorktree' | 'onDraftCancel' | 'onDraftSetup' | 'onDraftAgentFound' | 'onAgentSettings' | 'onDraftTerminal' | 'worktreeAttempts' | 'worktreeDraft'>

/** A split lays its children out with draggable borders between them; a pane shows a session. */
export function LayoutView(props: PaneProps & { node: LayoutNode; collapsible?: boolean }) {
  const { node, collapsible, ...rest } = props
  if (node.kind === 'pane') {
    const session = node.sessionId ? (props.sessionsById.get(node.sessionId) ?? null) : null
    // Tabs of sessions and pages no longer there are left out; files stay.
    const tabIds = tabsOf(node).filter((id) => isFileTab(id) || isHtmlPreviewTab(id) || isScheduledTab(id) || isItemsTab(id) || (isWebTab(id) ? props.pagesById.has(webTabPage(id)) : props.sessionsById.has(id)))
    return (
      // A failed pane has none of its own buttons, so closing it is offered in its place.
      <ErrorBoundary key={node.id} place="pane" resetKey={node.sessionId} onClose={props.canClosePane || tabIds.length > 0 ? () => props.onClose(node.id) : undefined}>
        <Pane
          paneId={node.id}
          workbenchId={props.workbenchId}
          session={session}
          commandPreviews={session && showsChat(session) ? props.commandPreviewsFor(session.id, node.id) : null}
          tabIds={tabIds}
          pinnedTabs={node.pinnedTabs ?? []}
          onPinTab={(id, pinned) => props.onPinTab(node.id, id, pinned)}
          shownFile={node.sessionId && (isFileTab(node.sessionId) || isHtmlPreviewTab(node.sessionId)) ? node.sessionId : null}
          shownPage={node.sessionId && isWebTab(node.sessionId) && props.pagesById.has(webTabPage(node.sessionId)) ? node.sessionId : null}
          shownScheduled={!!node.sessionId && isScheduledTab(node.sessionId)}
          shownItems={!!node.sessionId && isItemsTab(node.sessionId)}
          items={{ sessions: [...props.sessionsById.values()], onOpenSession: props.onOpenSession, onOpenAsk: props.onOpenAsk, onStartSession: props.onStartItemSession, pullRequests: props.itemsPullRequests }}
          scheduled={{ folders: props.scheduledFolders, foldersThere: props.scheduledFoldersThere, toldThere: props.toldThere, accountsOf: props.scheduledAccounts, onTerminal: (title, line) => props.onPageTerminal(node.id, title, line), chosen: props.scheduledChosen, onChoose: props.onChooseScheduled, onOpenSession: props.onOpenSession, hasSession: (id) => props.sessionsById.has(id), commandFor: props.commandFor }}
          pagesById={props.pagesById}
          recentLocalPages={props.recentLocalPages}
          browserProfiles={props.browserProfiles}
          onMutePage={props.onMutePage}
          onBrowserProfile={props.onBrowserProfile}
          onVisitBrowserAddress={props.onVisitBrowserAddress}
          onNewBrowserTab={props.onNewBrowserTab}
          onOtherComputer={props.onOtherComputer}
          pageNotes={props.pageNotes}
          previewFiles={props.previewFiles}
          onKeepFile={props.onKeepFile}
          jumpArrival={props.jumpArrival}
          folderOfFile={props.folderOfFile}
          referenceFile={props.referenceFile}
          notesOnFile={props.notesOnFile}
          quoteTerminal={props.quoteTerminal}
          tabs={tabsOf(node).flatMap((id) => props.sessionsById.get(id) ?? [])}
          statusOf={props.statusOf}
          // Not started while it waits for its folder to be trusted, whatever the lists show (see App).
          status={session && !terminals.needsFolderTrust(session.id) ? props.statusOf(session.id) : 'not-started'}
          focused={node.id === props.focusedId}
          drag={props.drag}
          onFocus={() => props.onFocus(node.id)}
          onDragStart={props.onDragStart}
          onDragEnd={props.onDragEnd}
          onDrop={(side) => props.onDrop(node.id, side)}
          onDropFile={(path, side) => props.onDropFile(node.id, path, side)}
          onTabDrop={(index) => props.onTabDrop(node.id, index)}
          onActivate={(sessionId) => props.onActivate(node.id, sessionId)}
          onCloseTab={(sessionId) => props.onCloseTab(node.id, sessionId)}
          onMoveToWindow={props.onMoveToWindow}
          onMoveBack={props.onMoveBack}
          moveTargetsFor={props.moveTargetsFor}
          onMoveToWorkbench={props.onMoveToWorkbench}
          onOpenShell={(sessionId, side, windowsShell) => props.onOpenShell(node.id, sessionId, side, windowsShell)}
          searchRequest={session && props.search?.sessionId === session.id ? props.search.n : 0}
          historyFind={session && props.search?.sessionId === session.id ? props.search.history : undefined}
          onCloseSearch={props.onCloseSearch}
          onCloseOtherTabs={(sessionId) => props.onCloseOtherTabs(node.id, sessionId)}
          onCloseTabsBeside={(sessionId, side) => props.onCloseTabsBeside(node.id, sessionId, side)}
          canClosePane={props.canClosePane}
          onEvenPanes={props.onEvenPanes}
          onSplit={(side) => props.onSplit(node.id, side)}
          onClose={() => props.onClose(node.id)}
          hidden={!!props.maximized && props.maximized !== node.id}
          maximized={props.maximized === node.id}
          onMaximize={(on) => props.onMaximize(on ? node.id : null)}
          collapsed={!props.maximized && !!node.collapsed}
          collapsible={!props.maximized && !!collapsible && tabIds.length > 0}
          onCollapse={(collapsed) => props.onCollapse(node.id, collapsed)}
          onNewHere={() => props.onNewHere(node.id)}
          onNewLike={(session) => props.onNewLike(node.id, session)}
          onAskAgent={props.onAskAgent}
          onNewTabSearch={(mode, query) => props.onNewTabSearch(node.id, mode, query)}
          onNewShellDraft={() => props.onNewShellDraft(node.id)}
          draft={props}
          onStartFresh={props.onStartFresh}
          onContinueInCopy={props.onContinueInCopy}
          onSignIn={props.onSignIn}
          onSignInContinue={props.onSignInContinue}
          onRewind={props.onRewind}
          onUndoClear={props.onUndoClear}

          onOpenPrevious={props.onOpenPrevious}
          openSessionNamed={props.openSessionNamed}
          onSetupRetry={props.onSetupRetry}
          onSetupSkip={props.onSetupSkip}
          onSetupAllow={props.onSetupAllow}
          onQuickCommands={props.onQuickCommands}
          onContinueIn={props.onContinueIn}
          handOffAccountFor={props.handOffAccountFor}
          handOffOffersOf={props.handOffOffersOf}
          onHandOff={props.onHandOff}
          commandFor={props.commandFor}
          shownFor={props.shownFor}
          recentModels={props.recentModels}
          botNameOf={props.botNameOf}
          onApplyOptions={props.onApplyOptions}
          onSetView={props.onSetView}
          onRename={props.onRename}
          onToggleChatPin={props.onToggleChatPin}
          folderGone={session ? props.folderGone(session) : false}
          onRemove={props.onRemove}
          onMakeWorktreeAgain={props.onMakeWorktreeAgain}
          onMoveFolder={props.onMoveFolder}
        />
      </ErrorBoundary>
    )
  }
  // Panes above and below one another can be collapsed to their header rows, all but the last.
  const collapsed = node.children.map((c) => node.direction === 'column' && c.kind === 'pane' && !!c.collapsed)
  // What the open ones share: their sizes are of this, so they fill the room together.
  const open = node.sizes.reduce((sum, size, i) => sum + (collapsed[i] ? 0 : size), 0)
  // With a pane maximized, only the way down to it takes room; the rest stays, out of sight.
  const shown = props.maximized ? node.children.findIndex((c) => panesOf(c).some((p) => p.id === props.maximized)) : -1
  return (
    <div className={`split split-${node.direction}`}>
      {node.children.map((child, i) => {
        // The border before a child moves between it and the nearest open one before it.
        const above = collapsed[i] || i === 0 ? -1 : collapsed.lastIndexOf(false, i - 1)
        return (
          <SplitChild key={child.id} away={!!props.maximized && i !== shown} size={props.maximized ? 1 : collapsed[i] ? null : node.sizes[i]! / open}>
            {i > 0 && !props.maximized && (above >= 0 ? (
              <Divider
                direction={node.direction}
                onGrab={() => {
                  const from = node.sizes
                  return (movedPx, totalPx) => props.onPlaceBorder(node.id, above, i, from, (movedPx / totalPx) * open, (LEAST_PANE_PX / totalPx) * open)
                }}
                onEven={() => props.onEvenSplit(node.id)}
              />
            ) : <div className="divider" />)}
            <LayoutView node={child} {...rest} collapsible={node.direction === 'column' && collapsed.some((is, j) => j !== i && !is)} />
          </SplitChild>
        )
      })}
    </div>
  )
}

/** A split's child, with its share of the room; null for a collapsed one, as tall as its header. */
function SplitChild(props: { size: number | null; away: boolean; children: ReactNode }) {
  return (
    <div className={`split-child${props.size === null ? ' collapsed' : ''}${props.away ? ' away' : ''}`} style={props.size === null ? undefined : { flex: `${props.size} 1 0` }}>
      {props.children}
    </div>
  )
}

/** Which part of a pane the pointer is over: an edge (within a quarter of it) or the middle. */
function dropSideAt(e: ReactDragEvent<HTMLElement>, allowEdges: boolean): DropSide {
  if (!allowEdges) return 'center'
  const r = e.currentTarget.getBoundingClientRect()
  const x = (e.clientX - r.left) / r.width
  const y = (e.clientY - r.top) / r.height
  const edges: [DropSide, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['top', y],
    ['bottom', 1 - y],
  ]
  const [side, distance] = edges.reduce((a, b) => (b[1] < a[1] ? b : a))
  return distance < 0.25 ? side : 'center'
}

/**
 * In a pane, a session whose folder is not there (moved, renamed, on a drive not connected):
 * what happened, choosing the folder it became, and removing it. It starts again by itself
 * when the folder comes back.
 */
/** `onChoose` says why the folder chosen was not taken, or null. */
function FolderGone(props: { session: Session; onChoose: () => Promise<string | null>; onRemove: () => void }) {
  const [problem, setProblem] = useState<string | null>(null)
  const resumes = Boolean(props.session.vendorSessionId) && !props.session.clearedAt
  return (
    <div className="pane-gone" role="status">
      <h3>{t('This session’s folder is not there')}</h3>
      <p>{t('{path} is not there: it was moved or renamed, or it is on a drive that is not connected. The session does not start, as in another folder it would work on other files.', { path: props.session.cwd })}</p>
      <p>{t('It starts by itself when the folder is back. If it moved, choose where it is now.')}</p>
      {resumes && <p>{t("Its conversation then goes on from where it was. If the agent cannot find it there, it stops; New conversation in this session, in the tab’s right-click menu, starts a new one.")}</p>}
      <div className="pane-gone-actions">
        <button className="mini" onClick={() => void props.onChoose().then(setProblem)}>
          {t('Choose the folder…')}
        </button>
        <button className="mini" onClick={props.onRemove}>
          {t('Remove the session')}
        </button>
      </div>
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}

/**
 * In a pane, a session whose worktree was taken away outside the app: what happened, making it
 * again where it was (on its branch, when that is still there: the session then goes on), and
 * removing the session.
 */
function WorktreeGone(props: { session: Session; onRemove: () => void; onMakeAgain: () => Promise<string | null> }) {
  const tree = props.session.worktree!
  const [making, setMaking] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const again = () => {
    setMaking(true)
    setRefused(null)
    void props.onMakeAgain().then((why) => {
      setMaking(false)
      setRefused(why)
    })
  }
  return (
    <div className="pane-gone" role="status">
      <h3>{t('This session’s worktree is gone')}</h3>
      <p>{t('{path} was removed outside Oyakata, so the session does not start: in another folder it would work on other files.', { path: tree.path })}</p>
      {tree.branch && <p>{t('Its branch {branch} may still exist in {repo}. Recreate the worktree on it and the session goes on (changes that were not committed went with the folder).', { branch: tree.branch, repo: folderName(tree.root) })}</p>}
      {refused && <p className="pane-gone-why">{t('It could not be recreated: {why}', { why: worktreeProblem(refused, t) })}</p>}
      <div className="pane-gone-actions">
        {tree.branch && (
          <button className="mini" disabled={making} onClick={again}>
            {making ? t('Recreating…') : t('Recreate it')}
          </button>
        )}
        <button className="mini" onClick={props.onRemove}>
          {t('Remove the session')}
        </button>
      </div>
    </div>
  )
}

/** Panes shown so far, and whether the first ones are up: a pane not seen before after that is new. */
const seenPanes = new Set<string>()
let panesShown = false

/** The first panes are up: a pane not seen before from now on is new. */
export function markPanesShown(): void {
  panesShown = true
}

export function Pane(props: {
  paneId: string
  workbenchId: string
  session: Session | null
  commandPreviews: ReactNode
  /** Every session the pane holds, in tab order. Two or more show as tabs. */
  tabs: Session[]
  statusOf: (sessionId: string) => SessionStatus
  status: SessionStatus
  focused: boolean
  drag: DragSource | null
  onFocus: () => void
  onDragStart: (source: DragSource, tab?: HTMLElement) => void
  onDragEnd: () => void
  onDrop: (side: DropSide) => void
  onDropFile: (path: string, side: DropSide) => void
  /** A dragged session dropped on the tab row, before the tab at `index` (or at the end). */
  onTabDrop: (index: number) => void
  onActivate: (sessionId: string) => void
  onCloseTab: (sessionId: string) => void
  onMoveToWindow: (sessionId: string, at?: { x: number; y: number }) => void
  onMoveBack?: (sessionId: string) => void
  moveTargetsFor: (sessionId: string) => TabMoveTarget[]
  onMoveToWorkbench: (sessionId: string, workbenchId: string | null) => void
  onOpenShell: (sessionId: string, side?: 'right' | 'bottom', windowsShell?: WindowsShellPreset) => void
  /** Above 0 while the shown session's terminal is being searched; each Ctrl+F counts one up. */
  searchRequest: number
  historyFind?: HistoryFind & { request: number }
  onCloseSearch: () => void
  onCloseOtherTabs: (sessionId: string) => void
  onCloseTabsBeside: (sessionId: string, side: 'left' | 'right') => void
  onEvenPanes: () => void
  canClosePane: boolean
  onSplit: (side: 'right' | 'bottom') => void
  onClose: () => void
  /** Only the header row is shown. */
  collapsed: boolean
  /** Whether it can be: it lies above or below an open one. */
  collapsible: boolean
  onCollapse: (collapsed: boolean) => void
  /** Behind a maximized pane, out of sight. */
  hidden: boolean
  maximized: boolean
  onMaximize: (maximized: boolean) => void
  /** The ＋: the New session page in this pane (a new tab when it holds sessions). */
  onNewHere: () => void
  onNewLike: (session: Session) => void
  onAskAgent: (session: Session, message: string) => string | null
  onNewTabSearch: (mode: NewTabSearch, query: string) => void
  onNewShellDraft: () => void
  draft: DraftActions
  onStartFresh: (session: Session) => void
  /** Goes on, in the same tab, in a copy of a conversation another program has open. */
  onContinueInCopy: (session: Session) => void
  /** Takes a chat back to before one of its messages (see rewindConversation), that message put back in its box. */
  onRewind: (session: Session, req: RewindRequest) => Promise<string | null>
  onUndoClear: (session: Session) => void

  /** Opens the conversation a session was cleared out of for another's message. */

  onOpenPrevious: (session: Session) => void
  /** Opens the session a message came from, by its name, or null when there is none. */
  openSessionNamed?: (name: string) => (() => void) | null
  /** Starts the sign-in of the agent of a session, when it no longer works. */
  onSignIn: (session: Session) => void
  onSignInContinue: (session: Session) => void
  /** A session's worktree setup run again, or waited for no longer (and its bar closed). */
  onSetupRetry: (sessionId: string) => void
  onSetupSkip: (sessionId: string) => void
  onSetupAllow: (sessionId: string) => void
  onQuickCommands: (sessionId: string, at: { x: number; y: number }) => void
  onContinueIn: (session: Session, form: ContinueIn) => void
  /** The account an agent takes over a session with, and those that can, each with its usage (see handOffOffers in core). */
  handOffAccountFor: (session: Session, vendor: VendorId) => ReturnType<typeof handOffAccount>
  handOffOffersOf: (session: Session, vendors: readonly VendorId[], usage: readonly VendorUsage[]) => HandOffOffer[]
  onHandOff: (session: Session, vendor: VendorId) => Promise<void>
  commandFor: (vendor: VendorId) => string
  /** Whether an agent is in the new session list (see the settings). */
  shownFor: (vendor: VendorId) => boolean
  recentModels?: NonNullable<AppState['settings']>['recentModels']
  /** The bot a session is the conversation of, or works in the folder of: its name, shown for that folder. */
  botNameOf?: (session: Session) => string | undefined
  onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => void
  onSetView: (session: Session, view: SessionView) => void
  onRename: (session: Session, title: string) => void
  onToggleChatPin: (sessionId: string) => void
  /** The shown session's folder is not there (its worktree taken away, a folder moved, a drive not connected). */
  folderGone: boolean
  onRemove: (session: Session) => void
  /** A session's worktree taken away outside the app, made again where it was: why it could not be, or null. */
  onMakeWorktreeAgain: (session: Session) => Promise<string | null>
  onMoveFolder: (session: Session) => Promise<string | null>
  /** Every tab's ID in order: sessions and files (see isFileTab). */
  tabIds: string[]
  pinnedTabs: string[]
  onPinTab: (id: string, pinned: boolean) => void
  /** The file shown, when the shown tab is one. */
  shownFile: string | null
  /** The page of the app's browser shown (its tab's ID), when the shown tab is one. */
  shownPage: string | null
  /** The scheduled tasks' page is the shown tab. */
  shownScheduled: boolean
  scheduled: Parameters<typeof ScheduledPage>[0]
  /** The items' page is the shown tab. */
  shownItems: boolean
  items: Parameters<typeof ItemsPage>[0]
  pagesById: ReadonlyMap<string, BrowserPage>
  recentLocalPages?: readonly string[]
  browserProfiles?: readonly BrowserProfile[]
  onMutePage: (pageId: string, muted: boolean) => void
  onBrowserProfile: (pageId: string, profile: string | undefined) => void
  onVisitBrowserAddress: (address: string) => void
  onNewBrowserTab: (paneId: string) => void
  onOtherComputer: (paneId: string) => void
  /** Where notes on parts of a page can go, and how (see pageNotes.tsx). */
  pageNotes: PageNotesActions
  previewFiles: ReadonlySet<string>
  onKeepFile: (id: string) => void
  jumpArrival: { id: string; count: number } | null
  folderOfFile: (path: string) => string | null
  referenceFile: (path: string) => FileReference | undefined
  notesOnFile: (path: string) => DocumentNotes | undefined
  quoteTerminal?: (text: string) => void
}) {
  // A pane just made (split off, or opened) comes in with a short fade; not the ones there at the start.
  const [fresh] = useState(() => panesShown && !seenPanes.has(props.paneId))
  seenPanes.add(props.paneId)
  const bodyRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const [dropSide, setDropSide] = useState<DropSide | null>(null)
  const [tabDropAt, setTabDropAt] = useState<number | null>(null)
  const [tabMenu, setTabMenu] = useState<{ sessionId: string; x: number; y: number; keyboardFrom?: HTMLElement } | null>(null)
  const [paneMenu, setPaneMenu] = useState<PaneMenuTarget | null>(null)
  const closePaneMenu = useCallback(() => setPaneMenu(null), [])
  // The ⋯ at the end of the header: what a pane does beyond its tabs.
  const [moreMenu, setMoreMenu] = useState<PaneMenuTarget | null>(null)
  const closeMoreMenu = useCallback(() => setMoreMenu(null), [])
  // The tab whose name is being edited in place, as a workbench's is.
  const [renaming, setRenaming] = useState<string | null>(null)
  const renameFocus = useRef<HTMLElement | null>(null)
  const [fileTools, setFileTools] = useState<HTMLDivElement | null>(null)
  const closeTabMenu = useCallback(() => setTabMenu(null), [])
  const menuSession = tabMenu ? props.tabs.find((tab) => tab.id === tabMenu.sessionId) : undefined
  // Another machine is not asked for a menu: what the limit's band found there is used.
  const handOffTo = useHandOffTargets(menuSession ?? null, props.commandFor, false)
  const menuIndex = menuSession ? props.tabIds.indexOf(menuSession.id) : -1
  const auxiliaryTab = paneMenu?.tab
  const auxiliaryIndex = auxiliaryTab ? props.tabIds.indexOf(auxiliaryTab) : -1
  const auxiliaryPage = auxiliaryTab && isWebTab(auxiliaryTab) ? props.pagesById.get(webTabPage(auxiliaryTab)) : undefined
  const { session } = props
  const tabById = new Map(props.tabs.map((tab) => [tab.id, tab]))
  const scheduleAsks = useScheduleHereAsks()
  const titlePrefixes = sharedTitlePrefixes(props.tabs.filter(tab => !tab.draft).map(tab => tab.title))
  // The tab shown: a session's, a file's, or a page's.
  const shownFile = props.shownFile
  const shownPage = props.shownPage
  const shownTab = shownFile ?? shownPage ?? (props.shownScheduled ? SCHEDULED_TAB : null) ?? (props.shownItems ? ITEMS_TAB : null) ?? session?.id ?? null
  // Two or more tabs: one of them can be dragged to an edge of this same pane to split it off.
  const tabbed = props.tabIds.length > 1
  // The New session page: nothing runs until it is started.
  const isDraft = session?.draft === true
  // Its worktree was taken away outside the app: it is not started (anywhere else either) and says
  // so. One still running goes on as it is.
  const gone = Boolean(session && !isDraft && props.folderGone && (props.status === 'not-started' || props.status === 'exited'))
  const stopped = !gone && !isDraft && props.status === 'exited' ? session : null
  // One on another machine is looked for there, as it starts: this computer's programs say nothing of it.
  const agent = useMissingAgent(stopped && isHere(stopped.cwd) ? stopped.vendor : undefined, stopped ? props.commandFor(stopped.vendor) : '')
  // Pressed twice while its program is looked for, it is started again once.
  const restarting = useRef<string | null>(null)
  const restart = async (one: Session) => {
    if (restarting.current === one.id) return
    restarting.current = one.id
    const absent = await agent.check()
    restarting.current = null
    if (!absent) terminals.restart(one)
  }
  const conversationGone = useConversationGone(stopped, stopped ? props.commandFor(stopped.vendor) : '')
  const branchFolder = session && !isDraft && !gone ? session.cwd : null

  // Move the session's terminal into this pane while it is shown. Only another session moves it:
  // moving it takes the keyboard from it, and the session changes often while it runs (its last
  // activity, its options following the agent).
  const sessionRef = useRef(session)
  sessionRef.current = session
  const shownId = session && !session.draft && !gone ? session.id : null
  useEffect(() => {
    const el = bodyRef.current
    const shown = sessionRef.current
    if (!shownId || !shown || !el) return
    terminals.attach(shown, el)
    const ro = new ResizeObserver(() => terminals.fitSession(shownId))
    ro.observe(el)
    return () => {
      ro.disconnect()
      terminals.detach(shownId, el)
    }
  }, [shownId])

  useEffect(() => {
    if (!props.drag) {
      setDropSide(null)
      setTabDropAt(null)
    }
  }, [props.drag])

  const isSource = props.drag?.fromPaneId === props.paneId
  // A pane with other tabs can take its own dragged tab on an edge (to split).
  const acceptsDrop = props.drag !== null && (!isSource || (tabbed && !props.drag.wholePane))
  // A chat-only session (Claude Code's stream mode) is always a chat: it has no terminal.
  const chat = showsChat(session)
  // A file of the file list dragged: what this pane does with it (see fileDrop.tsx). A New session page,
  // a session whose folder is gone and the app's own pages take nothing, as before.
  const listDrag = useListDrag()
  // One that does not open as a tab is left to the page or the file shown, as one from another program is.
  const fileDropPane: FileDropPane | 'empty' | null = !listDrag || props.collapsed || props.hidden ? null
    : shownFile || shownPage ? (listDrag.opens ? 'opens' : null)
    : shownTab === null ? (listDrag.opens ? 'empty' : null)
    : session && !isDraft && !gone && shownTab === session.id ? (chat ? 'chat' : 'terminal')
    : null
  /** A file's path written where the terminal's cursor is, as typed: Enter is not pressed. */
  const writePath = (path: string) => {
    if (!session) return
    // A path that would press Enter when pasted (a line break in its name) is not written.
    const typed = terminals.typedPath(session, path)
    if (typed === null) return
    terminals.pasteWithoutSending(session.id, typed)
    terminals.focusSession(session.id)
  }
  // Back from the chat, or in sight again: the terminal was hidden, so fit and redraw it.
  const outOfSight = props.collapsed || props.hidden
  useEffect(() => {
    if (session && !session.draft && !chat && !outOfSight) terminals.showSession(session.id)
  }, [chat, session, outOfSight])
  const startDrag = (e: ReactDragEvent<HTMLElement>, sessionId: string) => {
    e.stopPropagation()
    e.dataTransfer.setData(DRAG_TYPE, sessionId)
    e.dataTransfer.effectAllowed = 'move'
    props.onDragStart({ sessionId, fromPaneId: props.paneId, ahead: e.currentTarget.getBoundingClientRect().right - e.clientX }, e.currentTarget)
  }
  const mayMoveOut = (tab: Session) => !tab.draft && !props.onMoveBack && !terminals.terminalInWindow(tab.id)
  // Let go outside the app's windows, a session's tab gets a window of its own there.
  const endDrag = (e: ReactDragEvent<HTMLElement>, tab: Session) => {
    props.onDragEnd()
    if (e.dataTransfer.dropEffect !== 'none' || !mayMoveOut(tab)) return
    void window.oyakata.pointerOutside().then((at) => at && props.onMoveToWindow(tab.id, at))
  }
  // The tab row (or the single header) takes drops as a new tab at the pointer.
  const dropIndex = (e: ReactDragEvent<HTMLElement>) => {
    const at = tabIndexAt(e, props.tabIds.length)
    const boundary = props.pinnedTabs.length
    return props.drag?.pinned ? Math.min(boundary, at) : Math.max(boundary, at)
  }
  const rowDrop = {
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      if (!props.drag) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (props.drag.wholePane) return
      const at = dropIndex(e)
      if (at !== tabDropAt) setTabDropAt(at)
    },
    onDragLeave: () => setTabDropAt(null),
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      if (!props.drag) return
      e.preventDefault()
      e.stopPropagation()
      props.onTabDrop(dropIndex(e))
      setTabDropAt(null)
    },
  }
  // The ＋ sits right after the tabs (or among the buttons of an empty pane).
  const paneMenuEvents = (tab: string | null) => ({
    ...(tab ? { draggable: true, onDragStart: (e: ReactDragEvent<HTMLElement>) => startDrag(e, tab), onDragEnd: props.onDragEnd } : {}),
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => {
      e.preventDefault()
      e.stopPropagation()
      setPaneMenu({ tab, x: e.clientX, y: e.clientY, from: e.currentTarget })
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10') && !(tab === null && e.key === 'ArrowDown')) return
      e.preventDefault()
      e.stopPropagation()
      const { left, bottom } = e.currentTarget.getBoundingClientRect()
      setPaneMenu({ tab, x: left, y: bottom, from: e.currentTarget })
    },
  })
  const newButton = (
    <button className="tab-new" title={t('New session in this pane. Right-click for more options.')}
      aria-label={t('New session in this pane')}
      onClick={props.onNewHere} {...paneMenuEvents(null)}>
      <PlusIcon />
    </button>
  )
  const canOpenShell = session && !isDraft && session.cwd && !props.folderGone
  // The pane's own options only: what is about the session is in its tab's menu.
  const moreActions = [
    { label: t('Split right'), run: () => props.onSplit('right') },
    { label: t('Split down'), run: () => props.onSplit('bottom') },
    ...(props.canClosePane ? [{ label: t('Make the panes the same size'), run: props.onEvenPanes }] : []),
  ]
  const collapseLabel = props.collapsed ? t('Expand') : t('Collapse')
  const maximizeLabel = props.maximized ? t('Restore') : t('Maximize')
  const paneButtons = (
    <>
    {(props.collapsible || props.collapsed) && (
      <button className="mini icon pane-collapse" title={collapseLabel} aria-label={collapseLabel} onClick={() => props.onCollapse(!props.collapsed)}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d={props.collapsed ? 'M2.5 4.5 6 8l3.5-3.5' : 'M2.5 7.5 6 4l3.5 3.5'} fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
    )}
    {props.canClosePane && (
      <button className="mini icon pane-maximize" title={maximizeLabel} aria-label={maximizeLabel} onClick={() => props.onMaximize(!props.maximized)}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d={props.maximized ? 'M2 4.5h5.5V10H2z M4.5 4.5V2H10v5.5H7.5' : 'M2 2h8v8H2z'} fill="none" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      </button>
    )}
    <button
      className="mini icon pane-more"
      title={t('Pane options')}
      aria-label={t('Pane options')}
      aria-haspopup="menu"
      aria-expanded={moreMenu !== null}
      onClick={(e) => {
        const { left, bottom } = e.currentTarget.getBoundingClientRect()
        setMoreMenu({ tab: null, x: left, y: bottom, from: e.currentTarget })
      }}
    >
      ⋯
    </button>
    </>
  )
  // A collapsed pane opens from anywhere on its header that does nothing of its own.
  const headClick = props.collapsed ? (e: ReactMouseEvent<HTMLElement>) => {
    if (!(e.target as Element).closest('button, input')) props.onCollapse(false)
  } : undefined

  /** A file's tab: its name, slanted while it is only looked at (the next file opened takes its place). */
  const fileTab = (id: string, i: number) => {
    const html = isHtmlPreviewTab(id)
    const path = html ? htmlPreviewPath(id) : fileTabPath(id)
    const filename = path.split(/[\\/]/).pop() || path
    const name = html ? t('Preview of {name}', { name: filename }) : filename
    const on = id === shownTab
    const preview = props.previewFiles.has(id)
    return (
      <div
        key={id}
        role="tab"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        className={`tab file-tab ${on ? 'on' : ''} ${preview ? 'preview' : ''} ${tabDropAt === i ? 'drop-before' : ''}`}
        title={preview ? `${path}\n${t('Preview only: the next file you open replaces it. Double-click to keep it open.')}` : path}
        onClick={() => props.onActivate(id)}
        onDoubleClick={() => props.onKeepFile(id)}
        {...paneMenuEvents(id)}
        onMouseDown={(e) => {
          // Middle click closes the tab.
          if (e.button === 1) {
            e.preventDefault()
            props.onCloseTab(id)
          }
        }}
      >
        <svg className="file-tab-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 1.5h4.5l2.5 2.5v6.5h-7z" fill="none" stroke="currentColor" />
          <path d="M7 1.5v2.5h2.5" fill="none" stroke="currentColor" />
        </svg>
        <span className="tab-title">{name}</span>
        <TabEnd pinned={props.pinnedTabs.includes(id)} title={name} onClose={() => props.onCloseTab(id)} />
      </div>
    )
  }

  /** A page's tab: its title, as the page says. */
  const webTab = (id: string, i: number) => (
    <PageTab
      key={id}
      id={id}
      page={props.pagesById.get(webTabPage(id))}
      on={id === shownTab}
      pinned={props.pinnedTabs.includes(id)}
      dropBefore={tabDropAt === i}
      onActivate={() => props.onActivate(id)}
      onMute={(muted) => props.onMutePage(webTabPage(id), muted)}
      onClose={() => props.onCloseTab(id)}
      menuEvents={paneMenuEvents(id)}
    />
  )

  /** The scheduled tasks' page's tab. */
  const scheduledTab = (id: string, i: number) => {
    const on = id === shownTab
    return (
      <div
        key={id}
        role="tab"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        className={`tab scheduled-tab ${on ? 'on' : ''} ${tabDropAt === i ? 'drop-before' : ''}`}
        onClick={() => props.onActivate(id)}
        {...paneMenuEvents(id)}
        onMouseDown={(e) => {
          // Middle click closes the tab.
          if (e.button === 1) {
            e.preventDefault()
            props.onCloseTab(id)
          }
        }}
      >
        <ClockIcon className="file-tab-icon" />
        <span className="tab-title">{t('Scheduled')}</span>
        <TabEnd pinned={props.pinnedTabs.includes(id)} title={t('Scheduled')} onClose={() => props.onCloseTab(id)} />
      </div>
    )
  }

  /** The items' page's tab. */
  const itemsTab = (id: string, i: number) => {
    const on = id === shownTab
    return (
      <div
        key={id}
        role="tab"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        className={`tab items-tab ${on ? 'on' : ''} ${tabDropAt === i ? 'drop-before' : ''}`}
        onClick={() => props.onActivate(id)}
        {...paneMenuEvents(id)}
        onMouseDown={(e) => {
          // Middle click closes the tab.
          if (e.button === 1) {
            e.preventDefault()
            props.onCloseTab(id)
          }
        }}
      >
        <ListIcon className="file-tab-icon" />
        <span className="tab-title">{t('Items')}</span>
        <TabEnd pinned={props.pinnedTabs.includes(id)} title={t('Items')} onClose={() => props.onCloseTab(id)} />
      </div>
    )
  }

  /** One tab of the row: a session, a file (see fileTab), a page (see webTab) or the scheduled tasks' or the items' page. */
  const renderTab = (id: string, i: number) => {
    if (isFileTab(id) || isHtmlPreviewTab(id)) return fileTab(id, i)
    if (isScheduledTab(id)) return scheduledTab(id, i)
    if (isItemsTab(id)) return itemsTab(id, i)
    if (isWebTab(id)) return webTab(id, i)
    const tab = tabById.get(id)
    if (!tab) return null
    const st = statusWithCard(scheduleAsks, tab.id, statusWithReply(tab, props.statusOf(tab.id)))
    const on = tab.id === shownTab
    const renameFromTitle = on && !tab.draft && tab.vendor === 'claude' && showsChat(tab)
    const prefix = !tab.draft && titlePrefixes.get(tab.title)
    const label = prefix ? (
      <span className="tab-name">
        <span className="tab-name-full">{tab.title}</span>
        <span className="tab-name-parts" aria-hidden="true" data-prefix={tab.title.slice(0, prefix)}>
          <span className="tab-name-rest" data-text={tab.title.slice(prefix)} />
        </span>
      </span>
    ) : tab.draft ? t('New session') : tab.title
    return (
      <div
        key={tab.id}
        role="tab"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        className={`tab ${on ? 'on' : ''} ${tab.unread ? 'unread' : ''} ${tabDropAt === i ? 'drop-before' : ''} ${!props.drag?.wholePane && props.drag?.sessionId === tab.id ? 'dragging' : ''}`}
        data-vendor={tab.vendor}
        title={`${tab.draft ? t('New session') : tab.title}\n${vendorById(tab.vendor).label} · ${folderName(tab.cwd)} · ${t(readsReconnecting(tab.id) ? 'Reconnecting…' : STATUS_LABEL[terminals.shownStatusOf(tab.id, st)])}${!tab.draft && hasChatView(tab.vendor) && !runsChatOnly(tab) ? `\n${t('Right-click to show it as a chat or as its terminal')}` : ''}${!tab.draft ? `\n${t('Double-click to rename')}` : ''}`}
        onContextMenu={(e) => {
          e.preventDefault()
          setTabMenu({ sessionId: tab.id, x: e.clientX, y: e.clientY })
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
          e.preventDefault()
          e.stopPropagation()
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          setTabMenu({ sessionId: tab.id, x: left, y: bottom, keyboardFrom: e.currentTarget })
        }}
        draggable={renaming !== tab.id}
        onDragStart={(e) => startDrag(e, tab.id)}
        onDragEnd={(e) => endDrag(e, tab)}
        onClick={() => props.onActivate(tab.id)}
        onDoubleClick={(e) => {
          // Anywhere on the tab, as on a workbench; not on its close button or the box itself.
          if (tab.draft || renaming === tab.id || (e.target as HTMLElement).closest('.tab-x')) return
          // After the clicks' own move of focus to the terminal, which would close the box at once.
          setTimeout(() => setRenaming(tab.id), 0)
        }}
        onMouseDown={(e) => {
          // Middle click closes the tab.
          if (e.button === 1) {
            e.preventDefault()
            props.onCloseTab(tab.id)
          }
        }}
      >
        <AgentMark vendor={tab.vendor} />
        {renaming === tab.id ? (
          <input
            className="tab-edit"
            autoFocus
            defaultValue={tab.title}
            aria-label={t('Session name')}
            onFocus={(e) => e.currentTarget.select()}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={(e) => {
              // An unchanged name is not a new choice (it would outrank a later /rename).
              if (cleanName(e.currentTarget.value) !== tab.title) props.onRename(tab, e.currentTarget.value)
              renameFocus.current = null
              setRenaming(null)
            }}
            onKeyDown={(e) => {
              // Kept from the terminal behind it. The app's own shortcuts (Ctrl+W and
              // the like) still act first, as in every other box.
              e.stopPropagation()
              // Enter and Esc in the middle of a Japanese (IME) conversion belong to the conversion.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              const tabElement = e.currentTarget.parentElement
              const backToChat = renameFocus.current
              renameFocus.current = null
              if (e.key === 'Enter') e.currentTarget.blur()
              else setRenaming(null)
              // Restore focus to the title button once it replaces the name input.
              setTimeout(() => {
                if (backToChat?.isConnected) backToChat.focus()
                else if (renameFromTitle) tabElement?.querySelector<HTMLButtonElement>('.tab-rename')?.focus()
                else terminals.focusSession(tab.id)
              }, 0)
            }}
          />
        ) : renameFromTitle ? (
          <button
            type="button"
            className="tab-title tab-rename"
            title={`${tab.title}\n${t('Rename…')}`}
            onClick={(e) => {
              e.stopPropagation()
              setRenaming(tab.id)
            }}
          >
            {label}
          </button>
        ) : (
          <span className="tab-title">{label}</span>
        )}
        <TabStatus status={st} session={tab.id} />
        <TabEnd pinned={props.pinnedTabs.includes(tab.id)} title={tab.draft ? t('New session') : tab.title} onClose={() => props.onCloseTab(tab.id)} hint={t('Close this tab (the session keeps running)')} />
      </div>
    )
  }

  const tabStrip = <PaneTabStrip ids={props.tabIds} selected={shownTab} renderTab={renderTab}
    end={<div className={`tab-end ${tabDropAt === props.tabIds.length ? 'drop-before' : ''}${shownTab ? ' move-pane' : ''}`}>
      {newButton}
      {/* The space after the ＋ moves the whole pane, with one tab too; its dots show only with several. */}
      {shownTab && (
        <span className={`pane-grip${tabbed ? '' : ' bare'}`} draggable title={t('Drag to move this pane')}
          onDragStart={(e) => {
            e.stopPropagation()
            e.dataTransfer.setData('application/x-oyakata-pane', props.paneId)
            e.dataTransfer.effectAllowed = 'move'
            props.onDragStart({ sessionId: shownTab, fromPaneId: props.paneId, wholePane: true })
          }}
          onDragEnd={props.onDragEnd} />
      )}
    </div>} />

  return (
    <section
      className={`pane ${props.focused ? 'focused' : ''} ${isSource && (!tabbed || props.drag?.wholePane) ? 'drag-source' : ''}${fresh ? ' pane-new' : ''}${props.collapsed ? ' collapsed' : ''}`}
      data-vendor={session?.vendor}
      data-pane-id={props.paneId}
      onMouseDown={() => {
        props.onFocus()
        if (session && !isDraft) terminals.focusSession(session.id)
      }}
    >
      {props.focused && props.jumpArrival && props.jumpArrival.id === session?.id && (
        <span className="pane-arrival" aria-hidden="true" key={props.jumpArrival.count} />
      )}
      {paneMenu?.tab === null && <PaneActionsMenu target={paneMenu} label={t('New tab options')} onClose={closePaneMenu}
        search={props.onNewTabSearch} canFindFiles={!!branchFolder}
        onOpenWindowsShell={canOpenShell && window.oyakata.platform === 'win32'
          ? (preset) => props.onOpenShell(session.id, undefined, preset)
          : undefined}
        actions={[
          { label: t('New session'), run: props.onNewHere },
          { label: t('Open terminal here'), run: canOpenShell
            ? () => props.onOpenShell(session.id)
            : props.onNewShellDraft },
          { label: t('New browser tab'), run: () => props.onNewBrowserTab(props.paneId) },
          { label: t('Open another computer…'), run: () => props.onOtherComputer(props.paneId) },
        ]} />}
      {moreMenu && <PaneActionsMenu target={moreMenu} label={t('Pane options')} onClose={closeMoreMenu} actions={moreActions} />}
      {paneMenu && auxiliaryTab && auxiliaryIndex >= 0 && <PaneActionsMenu target={paneMenu} label={t('Tab actions')} onClose={closePaneMenu}
        actions={[
          { label: t(props.pinnedTabs.includes(auxiliaryTab) ? 'Unpin tab' : 'Pin tab'), run: () => props.onPinTab(auxiliaryTab, !props.pinnedTabs.includes(auxiliaryTab)) },
          ...(auxiliaryPage ? [{ label: t(auxiliaryPage.muted ? 'Unmute tab' : 'Mute tab'), run: () => props.onMutePage(auxiliaryPage.id, !auxiliaryPage.muted) }] : []),
          { label: t('Close tab'), run: () => props.onCloseTab(auxiliaryTab) },
          ...(auxiliaryIndex > 0 ? [{ label: t('Close tabs to the left'), run: () => props.onCloseTabsBeside(auxiliaryTab, 'left') }] : []),
          ...(auxiliaryIndex < props.tabIds.length - 1 ? [{ label: t('Close tabs to the right'), run: () => props.onCloseTabsBeside(auxiliaryTab, 'right') }] : []),
        ]} />}
      {tabMenu && menuSession && (
        <TabMenu
          at={tabMenu}
          keyboardFrom={tabMenu.keyboardFrom}
          session={menuSession}
          onView={(view) => {
            if (menuSession.id !== shownTab) props.onActivate(menuSession.id)
            props.onSetView(menuSession, view)
          }}
          onContinueIn={(form) => props.onContinueIn(menuSession, form)}
          onQuickCommands={menuSession.draft || !menuSession.cwd ? undefined : () => props.onQuickCommands(menuSession.id, tabMenu)}
          onResetTerminal={!menuSession.draft && (menuSession.view ?? 'terminal') === 'terminal' && terminals.canResetTerminal(menuSession.id) ? () => terminals.resetTerminal(menuSession.id) : undefined}
          onRename={menuSession.draft ? undefined : () => setRenaming(menuSession.id)}
          onOpenTerminalWindow={menuSession.id === shownId && terminals.canOpenTerminalWindow(menuSession.id) ? () => terminals.openTerminalWindow(menuSession) : undefined}
          onMoveToWindow={mayMoveOut(menuSession) ? () => props.onMoveToWindow(menuSession.id) : undefined}
          moveTargets={mayMoveOut(menuSession) ? props.moveTargetsFor(menuSession.id) : undefined}
          onMoveToWorkbench={(id) => props.onMoveToWorkbench(menuSession.id, id)}
          onMoveBack={props.onMoveBack && !terminals.terminalInWindow(menuSession.id) ? () => props.onMoveBack?.(menuSession.id) : undefined}
          onOpenShell={menuSession.draft || !menuSession.cwd ? undefined : (side) => props.onOpenShell(menuSession.id, side)}
          pinned={props.pinnedTabs.includes(menuSession.id)}
          onTogglePin={() => props.onPinTab(menuSession.id, !props.pinnedTabs.includes(menuSession.id))}
          onCloseTab={() => props.onCloseTab(menuSession.id)}
          onCloseOthers={tabbed ? () => props.onCloseOtherTabs(menuSession.id) : undefined}
          onCloseLeft={menuIndex > 0 ? () => props.onCloseTabsBeside(menuSession.id, 'left') : undefined}
          onCloseRight={menuIndex >= 0 && menuIndex < props.tabIds.length - 1 ? () => props.onCloseTabsBeside(menuSession.id, 'right') : undefined}
          onNewConversation={!menuSession.draft && menuSession.vendorSessionId && canResume(menuSession.vendor) && ['running', 'waiting', 'exited'].includes(props.statusOf(menuSession.id)) ? () => {
            if (confirm(t('Start a new conversation in "{title}"? The current one will no longer be resumed here.', { title: menuSession.title }))) props.onStartFresh(menuSession)
          } : undefined}
          handOffTargets={canHandOffNow(menuSession) ? handOffTargets(menuSession.vendor).filter((v) => !handOffTo || handOffTo.includes(v.id)).map((v) => {
            const { account, several } = props.handOffAccountFor(menuSession, v.id)
            return { id: v.id, label: v.label, ...(several ? { account: account?.name ?? t('Default account') } : {}) }
          }) : undefined}
          onHandOff={(vendor) => {
            // It waits for the turn to end: shown, so the line that says so is seen.
            if (menuSession.id !== shownTab && turnUnderWay(props.statusOf(menuSession.id))) props.onActivate(menuSession.id)
            void props.onHandOff(menuSession, vendor)
          }}
          onClose={closeTabMenu}
        />
      )}
      {shownFile || shownPage || props.shownScheduled || props.shownItems ? (
        <>
          <header ref={headRef} className={`pane-head tabbed ${tabDropAt !== null ? 'tab-drop' : ''}`} {...rowDrop} onClick={headClick}>
            {tabStrip}
            {shownFile && !isHtmlPreviewTab(shownFile) && <div ref={setFileTools} />}
            {paneButtons}
          </header>
          {shownFile && isHtmlPreviewTab(shownFile) ? (
            <HtmlPreview key={shownFile} path={htmlPreviewPath(shownFile)} />
          ) : shownFile && isPictureFile(fileTabPath(shownFile)) ? (
            <ImageFileTab key={shownFile} path={fileTabPath(shownFile)} folder={props.folderOfFile(fileTabPath(shownFile))} tools={fileTools} />
          ) : shownFile ? (
            <FileEditor
              key={shownFile}
              tools={fileTools}
              paneId={props.paneId}
              workbenchId={props.workbenchId}
              path={fileTabPath(shownFile)}
              folder={props.folderOfFile(fileTabPath(shownFile))}
              onReference={props.referenceFile(fileTabPath(shownFile))}
              notes={props.notesOnFile(fileTabPath(shownFile))}
              onEdited={() => props.onKeepFile(shownFile)}
            />
          ) : shownPage && props.pagesById.get(webTabPage(shownPage))?.computer ? (
            <OtherComputerPage key={shownPage} pageId={webTabPage(shownPage)} />
          ) : shownPage ? (
            <div className="web-body">
              <BrowserBar
                key={shownPage}
                pageId={webTabPage(shownPage)}
                initialUrl={props.pagesById.get(webTabPage(shownPage))?.url ?? ''}
                recentLocalPages={props.recentLocalPages}
                profiles={props.browserProfiles}
                profile={profileOf(props.pagesById.get(webTabPage(shownPage)) ?? { id: '', url: '' }, props.browserProfiles)}
                onProfile={(profile) => props.onBrowserProfile(webTabPage(shownPage), profile)}
                onVisitAddress={props.onVisitBrowserAddress}
                onNewTab={() => props.onNewBrowserTab(props.paneId)}
                onAnnotate={() => void togglePagePick(webTabPage(shownPage), props.pageNotes.add)}
                onDraw={() => void startPageDrawing(webTabPage(shownPage))}
                tools={<AnnotateButton pageId={webTabPage(shownPage)} notes={props.pageNotes} />}
              />
              <BrowserDownloadShelf pageId={webTabPage(shownPage)} />
              <PageNotesTray pageId={webTabPage(shownPage)} notes={props.pageNotes} />
              <PageDrawing pageId={webTabPage(shownPage)} add={props.pageNotes.add} />
              <BrowserSlot pageId={webTabPage(shownPage)} />
            </div>
          ) : props.shownScheduled ? (
            <ScheduledPage {...props.scheduled} />
          ) : props.shownItems ? (
            <ItemsPage {...props.items} />
          ) : null}
        </>
      ) : session ? (
        <>
          {/* Tabs even for one session: each says by its mark which agent it runs. */}
          <header ref={headRef} className={`pane-head tabbed ${tabDropAt !== null ? 'tab-drop' : ''}`} {...rowDrop} onClick={headClick}>
            {tabStrip}
            {isDraft && (
              <button className="mini draft-cancel" title={t('Close the New session page')} onClick={() => props.draft.onDraftCancel(session)}>
                {t('Cancel')}
              </button>
            )}
            {/* Not while its worktree is gone: it would not start (its pane says why). */}
            {stopped && !agent.missing && (
              <button
                className="mini"
                title={session.vendorSessionId && !session.clearedAt ? t('Start again and resume the conversation') : t('Start again')}
                onClick={() => void restart(session)}
              >
                {t('Restart')}
              </button>
            )}
            {paneButtons}
          </header>
          {isDraft && (
            <NewSessionPage
              key={session.id}
              session={session}
              attempt={props.draft.worktreeAttempts.get(session.id)}
              worktreeDraft={props.draft.worktreeDraft?.id === session.id ? props.draft.worktreeDraft : undefined}
              defaultView={props.draft.defaultSessionView}
              defaultAgent={props.draft.defaultSessionAgent}
              folders={props.draft.folders}
              otherFoldersOf={props.draft.otherFoldersOf}
              commandFor={props.commandFor}
              shownFor={props.shownFor}
              onPickVendor={(vendor) => props.draft.onDraftVendor(session, vendor)}
              onSetDefaultAgent={props.draft.onSetDefaultAgent}
              onPickFolder={(cwd) => props.draft.onDraftFolder(session, cwd)}
              onOptions={(launch) => props.draft.onDraftOptions(session, launch)}
              accounts={props.draft.accountsFor(session.vendor)}
              onPickAccount={(account) => props.draft.onDraftAccount(session, account)}
              accountsOf={(vendor) => ({ accounts: props.draft.accountsFor(vendor), offered: props.draft.offeredAccountIn(vendor, session.cwd) })}
              onStart={(message, view, attachments, useWorktree, choice, trusted) => props.draft.onDraftStart(session, message, view, attachments, useWorktree, choice, trusted)}
              onStartTogether={(others, message, attachments, choice, trusted) => props.draft.onDraftStartTogether(session, others, message, attachments, choice, trusted)}
              onToggleWorktree={(on) => props.draft.onDraftWorktree(session, on)}
              onSetup={(step) => props.draft.onDraftSetup(session, step)}
              onAgentFound={(readiness) => props.draft.onDraftAgentFound(session, readiness)}
              onAgentSettings={() => props.draft.onAgentSettings(session.vendor)}
              onTerminal={(title, line) => props.draft.onDraftTerminal(session, title, line)}
            />
          )}
          {gone && session.worktree && <WorktreeGone session={session} onRemove={() => props.onRemove(session)} onMakeAgain={() => props.onMakeWorktreeAgain(session)} />}
          {gone && !session.worktree && <FolderGone session={session} onChoose={() => props.onMoveFolder(session)} onRemove={() => props.onRemove(session)} />}
          {stopped && agent.missing && (
            <div className="sign-in-bar setup-ask">
              <MissingAgentNote vendor={session.vendor} onInstall={() => props.draft.onDraftSetup(session, 'install')} onCheck={() => void agent.check(true)} />
            </div>
          )}
          {stopped && conversationGone && !agent.missing && <ConversationGoneBar session={session} onStartFresh={() => props.onStartFresh(session)} />}
          {/* Placed before the terminal, so it sits over its top right corner. */}
          {!isDraft && !gone && !chat && props.searchRequest > 0 && (
            <TerminalSearch key={`search:${session.id}`} sessionId={session.id} focusRequest={props.searchRequest} onClose={props.onCloseSearch} />
          )}
          {!isDraft && !gone && !chat && props.quoteTerminal && (
            <TerminalQuoteOffer key={`quote:${session.id}`} sessionId={session.id} onQuote={props.quoteTerminal} />
          )}
          {!isDraft && !gone && (
            <WorktreeSetupBar
              key={`setup:${session.id}`}
              sessionId={session.id}
              onAllow={() => props.onSetupAllow(session.id)}
              onRetry={() => props.onSetupRetry(session.id)}
              onStartAnyway={() => props.onSetupSkip(session.id)}
              onDismiss={() => props.onSetupSkip(session.id)}
            />
          )}
          {session.vendor === 'shell' && !gone && <SetupBar sessionId={session.id} tabs={props.tabs} onBack={props.onActivate} />}
          {!isDraft && !gone && !chat && <KeysNotSentBar key={`keys:${session.id}`} sessionId={session.id} />}
          {!isDraft && !gone && <WaitingTaskBar key={`task:${session.id}`} sessionId={session.id} />}
          {!isDraft && !gone && <HandOffWaitingBar key={`hand-off:${session.id}`} sessionId={session.id} status={props.status} />}
          {!isDraft && !gone && (
            <SignInBar key={`sign-in:${session.id}`} session={session} status={props.status} onSignIn={() => props.onSignIn(session)} onContinue={() => props.onSignInContinue(session)} />
          )}
          {!isDraft && !gone && <UnreachedBar key={`unreached:${session.id}`} session={session} status={props.status} onContinue={() => {
            if (terminals.askToGoOn(session)) return true
            props.onSetView(session, 'terminal')
            setTimeout(() => terminals.focusSession(session.id), 0)
            return false
          }} />}
          {!isDraft && !gone && session.vendor === 'claude' && (
            <LoginEndingBar key={`login-ending:${session.id}`} session={session} command={props.commandFor('claude')} onSignIn={() => props.onSignIn(session)} />
          )}
          {!isDraft && !gone && (
            <UsageLimitBar
              key={`limit:${session.id}`}
              session={session}
              hasSession={props.scheduled.hasSession}
              onOpenSession={props.scheduled.onOpenSession}
              handOff={canHandOffNow(session) && <LimitHandOff session={session} commandFor={props.commandFor} offersOf={(vendors, usage) => props.handOffOffersOf(session, vendors, usage)} onHandOff={(vendor) => props.onHandOff(session, vendor)} />}
            />
          )}
          {/* The terminal stays attached while the chat is shown: it is the same running agent. */}
          {!gone && (!isDraft || chat) && (
            <div
              className="pane-main"
              onKeyDown={chat && !isDraft ? (event) => {
                const target = event.target
                if (event.defaultPrevented || !(target instanceof Element) || !event.currentTarget.contains(target)) return
                const id = matchAppShortcut(event.nativeEvent)
                if (id === 'pinChat' || id === 'renameChat') {
                  event.preventDefault()
                  event.stopPropagation()
                  if (!event.repeat) {
                    if (id === 'pinChat') props.onToggleChatPin(session.id)
                    else {
                      renameFocus.current = target instanceof HTMLElement ? target : null
                      setRenaming(session.id)
                    }
                  }
                  return
                }
                if (id !== 'copyChatWorkingDirectory' || session.vendor !== 'codex' || !session.cwd) return
                if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== target.selectionEnd) return
                if (window.getSelection()?.isCollapsed === false) return
                event.preventDefault()
                event.stopPropagation()
                if (!event.repeat) window.oyakata.copyText(session.cwd)
              } : undefined}
            >
              {!isDraft && (
                <div
                  className={`pane-body ${chat ? 'hidden' : ''}`}
                  ref={bodyRef}
                  onDragOver={(e) => {
                    if (!draggedFromList() && !e.dataTransfer.types.includes(FILE_PATH_DRAG)) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'copy'
                  }}
                  onDrop={(e) => {
                    const dropped = draggedFromList() ?? e.dataTransfer.getData(FILE_PATH_DRAG)
                    if (!dropped || !session) return
                    // A file from the file tree: its path is written where the cursor is, as typed.
                    e.preventDefault()
                    e.stopPropagation()
                    writePath(dropped)
                  }}
                />
              )}
              {chat && <ChatView
                key={session.id}
                session={session}
                paneId={props.paneId}
                workbenchId={props.workbenchId}
                status={props.status}
                agentMissing={agent.missing}
                conversationGone={conversationGone}
                onContinueInCopy={() => props.onContinueInCopy(session)}
                onChangeLocation={() => props.onContinueIn(session, 'change-worktree')}
                commandPreviews={props.commandPreviews}
                searchRequest={props.searchRequest}
                historyFind={props.historyFind}
                onCloseSearch={props.onCloseSearch}
                onShowTerminal={() => props.onSetView(session, 'terminal')}
                onRewind={(req) => props.onRewind(session, req)}
                onUndoClear={() => props.onUndoClear(session)}

                onOpenPrevious={() => props.onOpenPrevious(session)}
                onNewConversation={() => props.onStartFresh(session)}
                openSessionNamed={props.openSessionNamed}
              />}
            </div>
          )}
          {!isDraft && !gone && !chat && terminals.needsFolderTrust(session.id) && (
            <FolderTrustQuestion folder={folderToTrust(session)} words={trustWords(session.vendor)} onTrust={() => terminals.trustFolderAndStart(session)} />
          )}
          {!isDraft && !gone && session.vendor !== 'shell' && (
            <footer className="pane-foot">
              <PaneLocation sessionId={session.id} folder={session.cwd} label={props.botNameOf?.(session)} nameOf={(folder) => placeName(session, folder)} addedFolders={session.addedFolders} onRemoveFolder={(folder) => chatTerminal().removeFolder?.(session, folder)} busy={props.status === 'working'} focused={props.focused}
                onNewSession={() => props.onNewLike(session)}
                onAskAgent={(message) => props.onAskAgent(session, message)}
                onOpenShell={canOpenShell ? () => props.onOpenShell(session.id) : undefined} />
              {session.account ? <span className="pane-account" title={`${t('Account')}: ${session.account.folder}`}>{session.account.name}</span>
                // A bot has no choice of account on any page, so which one it runs with is said here, once its agent has more than one.
                : isHere(session.cwd) && props.botNameOf?.(session) && props.draft.accountsFor(session.vendor).length > 0 && (
                  <span className="pane-account" title={`${t('Account')}: ${t('The one {agent} uses outside Oyakata', { agent: vendorById(session.vendor).label })}`}>{t('Default account')}</span>
                )}
              {acpAnnouncesOptions(session.vendor) && session.chatOnly && <AcpSessionOptions sessionId={session.id} />}
              {hasLaunchOptions(session.vendor) && (
                <SessionOptionsChips
                  onUpdate={(step) => props.draft.onDraftSetup(session, step)}
                  session={session}
                  status={props.status}
                  command={props.commandFor(session.vendor)}
                  recentModels={props.recentModels?.[session.vendor]}
                  onApply={(launch, restart, permissionChosen) => props.onApplyOptions(session, launch, restart, permissionChosen)}
                />
              )}
            </footer>
          )}
        </>
      ) : (
        <>
          {props.canClosePane && (
            <header ref={headRef} className="pane-head empty">
              <button className="mini icon" title={t('Close this pane')} aria-label={t('Close pane')} onClick={props.onClose}>
                ×
              </button>
            </header>
          )}
          {/* Right-clicked, the menu of the ＋'s right-click: a browser tab or a terminal can start here too. */}
          <div className="pane-empty" onContextMenu={paneMenuEvents(null).onContextMenu}>
            <span>
              {props.focused
                ? t('Pick a session in the sidebar, or drag one here.')
                : t('Click to focus this pane, or drag a session here.')}
            </span>
            <button className="mini empty-new" onClick={props.onNewHere}>
              <PlusIcon /> {t('New session here')}
            </button>
          </div>
        </>
      )}
      {acceptsDrop && (
        // Covers the terminal while dragging, so the drop lands here and not in xterm.
        // It starts below the header, which takes drops as tabs.
        <div
          className="drop-target"
          style={{ top: shownTab && !props.drag?.wholePane ? (headRef.current?.offsetHeight ?? 0) : 0 }}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            const side = ownTabDrop(dropSideAt(e, shownTab !== null))
            if (side !== dropSide) setDropSide(side)
          }}
          onDragLeave={() => setDropSide(null)}
          onDrop={(e) => {
            e.preventDefault()
            const side = ownTabDrop(dropSideAt(e, shownTab !== null))
            if (side) props.onDrop(side)
            setDropSide(null)
          }}
        >
          {dropSide && (
            // In the middle, it says which it does: a pane swaps places, a tab joins this pane's tabs.
            <div className={`drop-zone zone-${dropSide}`}>
              {dropSide === 'center' && <span className="drop-zone-says">{props.drag?.wholePane ? t('Swap places') : t('Add as a tab')}</span>}
            </div>
          )}
        </div>
      )}
      {fileDropPane && listDrag && (
        <FileDropTarget
          drag={listDrag}
          pane={fileDropPane}
          top={shownTab ? (headRef.current?.offsetHeight ?? 0) : 0}
          messageBox={() => document.querySelector(`.pane[data-pane-id="${CSS.escape(props.paneId)}"] .chat .composer`)}
          onOpen={props.onDropFile}
          onAttach={(files) => session && window.dispatchEvent(new CustomEvent(ATTACH_EVENT, { detail: { sessionId: session.id, files } }))}
          onWritePath={writePath}
        />
      )}
    </section>
  )

  /** A pane's own tab can go to an edge (to split it off), not back into the middle. */
  function ownTabDrop(side: DropSide): DropSide | null {
    return isSource && side === 'center' ? null : side
  }
}

/** Where in a tab row the pointer is: before which tab (or at the end). */
function tabIndexAt(e: ReactDragEvent<HTMLElement>, count: number): number {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('.tab')]
  if (tabs.length === 0) return count
  for (let i = 0; i < tabs.length; i++) {
    const r = tabs[i]!.getBoundingClientRect()
    if (e.clientX < r.left + r.width / 2) return i
  }
  return tabs.length
}

function TabEnd({ pinned, title, hint, onClose }: { pinned: boolean; title: string; hint?: string; onClose: () => void }) {
  if (pinned) return <PinIcon />
  return <button className="tab-x" aria-label={t('Close tab {title}', { title })} title={hint ?? t('Close')}
    onClick={(e) => { e.stopPropagation(); onClose() }}>×</button>
}

/** A page's tab: a globe, or a screen for another computer (while it makes sound or is muted, a speaker that turns its sound off or on), and its title as the page says. */
function PageTab(props: { id: string; page: BrowserPage | undefined; on: boolean; pinned: boolean; dropBefore: boolean; onActivate: () => void; onMute: (muted: boolean) => void; onClose: () => void; menuEvents: Pick<React.HTMLAttributes<HTMLDivElement>, 'onContextMenu' | 'onKeyDown'> }) {
  const title = usePageTabTitle(props.page)
  const waiting = useComputersWaiting(props.page ? [props.page] : []).get(props.page?.id ?? '')
  const audible = usePageAudible(props.page?.id ?? '')
  const muted = props.page?.muted === true
  const muteLabel = t(muted ? 'Unmute tab' : 'Mute tab')
  return (
    <div
      role="tab"
      aria-selected={props.on}
      tabIndex={props.on ? 0 : -1}
      className={`tab web-tab ${props.on ? 'on' : ''} ${props.dropBefore ? 'drop-before' : ''}`}
      title={props.page?.url && props.page.url !== title ? `${title}\n${props.page.url}` : title}
      onClick={props.onActivate}
      {...props.menuEvents}
      onMouseDown={(e) => {
        // Middle click closes the tab.
        if (e.button === 1) {
          e.preventDefault()
          props.onClose()
        }
      }}
    >
      {audible || muted ? (
        <button type="button" className="tab-sound" aria-label={muteLabel} title={muteLabel}
          onClick={(e) => { e.stopPropagation(); props.onMute(!muted) }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M1.5 5.2h2.2L7 2.4v9.2L3.7 8.8H1.5z" fill="currentColor" />
            <path d={muted ? 'M9 5.2l3.6 3.6M12.6 5.2L9 8.8' : 'M9 5c1 1.2 1 2.8 0 4M10.9 3.4c2 2.2 2 5 0 7.2'} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      ) : (
        <svg className="file-tab-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          {props.page?.computer
            ? <path d="M1.5 2.5h9v5.5h-9zM4 10.5h4M6 8v2.5" fill="none" stroke="currentColor" />
            : <>
              <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" />
              <path d="M1.5 6h9M6 1.5c-1.6 1.4-1.6 7.6 0 9M6 1.5c1.6 1.4 1.6 7.6 0 9" fill="none" stroke="currentColor" />
            </>}
        </svg>
      )}
      <span className="tab-title">{title}</span>
      {waiting && <AttentionBadge summary={waiting} />}
      <TabEnd pinned={props.pinned} title={title} onClose={props.onClose} />
    </div>
  )
}
