import { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  activeWorkbench,
  defaultSessionView,
  leaveTabWindow,
  moveTabBack,
  moveTabToWindow,
  moveTabToWorkbench,
  tabMoveTargets,
  shellBeside,
  signInCommand,
  windowsTerminalLine,
  setupLaunch,
  shellLaunch,
  windowsShellPreset,
  trustFolder,
  noteConversationSent,
  addSessionFolder,
  removeSessionFolder,
  otherProjectFolders,
  placeName,
  aboutFolder,
  isFolderIn,
  isHere,
  type VendorAccount,
  sameAccountFolder,
  sameFolder,
  viewableFolders,
  type WindowsShellPreset,
  quickCommandsFor,
  setQuickCommand,
  removeTaskShell,
  closeLonePanes,
  continueInChat,
  continueInTerminal,
  forkCodexChat,
  acpCopiesForTerminal,
  claudeStreamLiveChange,
  codexTurnOverrides,
  acpLiveChange,
  usesAcp,
  usesCodexAppServer,
  runsChatOnly,
  usesClaudeStream,
  newId,
  projectFolder,
  copyPastConversation,
  goOnInCopy,
  resumePastConversation,
  sessionNames,
  sessionOfConversation,
  type PastConversation,
  type OpenChangeRequest,
  closedTabs,
  forgetClosedPages,
  rememberClosedTabs,
  stillClosedTabs,
  type ClosedTab,
  isWebTab,
  isScheduledTab,
  SCHEDULED_TAB,
  isItemsTab,
  ITEMS_TAB,
  openBrowserPage,
  openComputerPage,
  closeComputerTabs,
  computerPagesKept,
  computerTooMany,
  forgetOtherComputer,
  browserAddressOrSearch,
  matchingWebAddress,
  setBrowserPage,
  setBrowserPageView,
  setBrowserPageMuted,
  setBrowserPageProfile,
  rememberLocalBrowserPage,
  webTabId,
  webTabPage,
  webTabsIn,
  computerChatOpen,
  type BrowserPage,
  addWorkbench,
  projectKey,
  listedWorkbenches,
  closePane,
  evenLayout,
  dropPane,
  dropSession,
  dropSessionAtEdge,
  findPane,
  activateTab,
  htmlPreviewPath,
  isHtmlPreviewTab,
  fileTabId,
  fileTabPath,
  isFileTab,
  isOtherTab,
  closeEditorTabs,
  closeOtherTabs,
  closeTab,
  archivesFinishedPullRequests,
  closeTabsBeside,
  setTabPinned,
  setSessionPinned,
  takeOutOfArchive,
  addWorkbenchLike,
  stampArchived,
  unreadCount,
  withAttentionMarks,
  codexChatBegan,
  followAgentChange,
  VENDOR_DEFAULT_PERMISSION,
  cycleTab,
  moveTab,
  paneHolding,
  tabsOf,
  type JumpItem,
  type ShortcutId,
  defaultVendor,
  hasChatView,
  hasLaunchOptions,
  newSessionDefaults,
  worktreeRemembered,
  worktreeOptions,
  resolvedLanguage,
  setLaunchOptions,
  noteModelFlagged,
  takeBackPermission,
  rememberPickedPermission,
  setSessionView,
  type SessionView,
  updateSettings,
  vendorCommand,
  findModel,
  agentShown,
  allVendors,
  type LaunchOptions,
  panesOf,
  placeAskedFor,
  removeSession,
  newSessionView,
  moveSession,
  removeWorkbench,
  renameSession,
  allowsSkippingPermissions,
  applyChosenNames,
  placeSplitBorder,
  evenSplit,
  setActiveWorkbench,
  wakeWorkbench,
  withBotWorkbench,
  withBotSettings,
  botWorkbenchIds,
  botWorkSessions,
  showBotWork,
  botConversationIds,
  botSessionTest,
  handOffAccount,
  handOffOffers,
  handOverBotConversation,
  type Bot,
  setPaneCollapsed,
  setPaneSession,
  setLimitWait,
  setVendorSessionId,
  markCleared,
  undoClear,
  setLaunchParent,
  splitPane,
  canSplit,
  spreadFirstWorkbench,
  updateLayout,
  projectAccount,
  openDraft,
  addFolderPage,
  permissionFolderKey,
  type CliReply,
  pruneDrafts,
  recentFolders,
  recentFoldersHere,
  mainFoldersThere,
  toldPermission,
  launchToStart,
  unattendedDefaults,
  updateDraft,
  vendorById,
  sessionsInLayout,
  isScratchFolder,
  type Item,
  type ItemAsk,
  itemQuestionExcerpt,
  focusedPaneOf,
  noteFocusedPane,
  type AppState,
  type DropSide,
  type LayoutNode,
  type MergeMethod,
  type PullRequest,
  repositoryPreference,
  setRepositoryPreference,
  type Session,
  type Workbench,
  type SessionStatus,
  type VendorId,
  type VendorUsage,
  statusWithReply,
  yourTurnItems,
  botWorkShown,
  accountOfFolder,
  vendorAccounts,
} from '@oyakata/core'
import { forgetFarConversation, formatChatQuote, formatFileQuote, isOverSsh, sessionRuns, setCustomAgents } from '@oyakata/core'
import { ErrorBoundary } from './errorBoundary'
import { keptSideFolder, type SideFolderShown } from './keptSideFolder'
import * as terminals from './terminalPool'
import { look as lookAtLimitWaits, noteBotWork, watchLimitWaits } from './usageLimit'
import { OtherComputerDialog } from './otherComputer'
import { landKeyboardInWindow, moveFocusArea } from './focusAreas'
import { keysWaitForPress, typeIntoComposer } from './typingToComposer'
import { paneOfKeyboard, panesAsSplit, panesOnScreen, paneToward, writtenIn, type PaneSide } from './paneFocus'
import { isPaneMove } from '../../shared/api/browser'
import { FORK_CHAT_EVENT, setChatTerminal } from './chatTerminal'
import type { HistoryFind } from '../../shared/api'
import { askHistoryFor, type HistoryDestination } from './history'
import { OpenElsewhereDialog } from './openElsewhere'
import { machinesToMoveTo, projectsToMoveTo, WorkLocationDialog } from './workLocation'
import { startProblem } from './missingAgent'
import { BotDialog, botsPausedByFailures, useBots, useBotWakes } from './bots'
import { NEW_FOR_BOT } from './scheduled'
import { OPEN_CHIP_EVENT, setSkippingAllowed } from './agents'
import { askAside } from './sideQuestion'
import { hasOverlay, useAppShortcuts } from './appMenu'
import { setShortcutChoices } from './shortcutChoices'
import { SessionResources } from './sessionResources'
import { HostStoppedBar } from './hostStoppedBar'
import { LowMemoryBar } from './lowMemoryBar'
import { NotificationsOffBar } from './notificationsOffBar'
import { NotStoppedBar } from './notStopped'
import { FileContentPalette, JumpPalette, QuickOpen, ShortcutSheet } from './palettes'
import { YourTurn } from './yourTurn'
import { SessionAnnouncements } from './sessionAnnouncements'
import { itemsMerged, tellMergedFound, itemsOf, useItemAsks, useItems, useItemsEnded } from './items'
import { ConversationVisits } from './conversationVisits'
import { writeKeptWords } from './keptWords'
import { BrowserLayer, guestIdOf, pairComputerPage, runInPage } from './browser'
import { noteStartingPreview } from './previewRetry'
import { OPEN_IN_BROWSER_EVENT } from './browserOpen'
import { togglePagePick } from './pageNotes'
import { tellRefusedPorts } from './farLinks'
import { pathsOf, TerminalLinkMenu } from './terminalSearch'
import { QuickCommandsMenu, type QuickCommandsTarget } from './quickCommandsMenu'
import { notHereText } from './farFolder'
import { OPEN_CHAT_EDITOR_EVENT, OPEN_PDF_EVENT, type OpenChatEditor } from './files'
import { setLanguage, systemLanguage, t } from './i18n'
import { cycleTranscriptView, keptChatViews } from './chatViewState'
import { addToChatDraft, insertChatReference, quoteItemQuestion } from './chatDraft'
import { draftFiles } from './draftAttachments'
import { attachDroppedFiles } from './draftAttachments'
import { UsageBar } from './usage'
import { firstScreen } from './firstScreen'
import { startAgentRenames } from './agentRename'
import { forgetClosedOutside } from './outsideFiles'
import { noteClosed } from './closedSince'
import { ImageViewer } from './imageViewer'
import { MediaViewer } from './mediaViewer'
import { RequestedChangeContext } from './requestedChange'
import { ALL_FOLDERS, RightSidebar, showSideTab, toggleSide, toggleSideTab, useSide, useSideWidth, type SideFolder } from './rightSidebar'
import { nameInside, useRepositoriesInside } from './appHooks/useRepositoriesInside'
import { hasFileEdits } from './editorDocument'
import { EditorJumpContext, type EditorJump } from './fileEditor'
import { markSetupAsked, type DraftWorktreeAttempt } from './newSession'
import { itemFirstMessage } from './itemFirstMessage'
import { pullRequestTask } from './itemsPullRequests'
import { showPullRequests } from './itemsPage'
import type { OpenedSessionLink } from '../../shared/openedSessionLink'
import { openSessionLink } from './appHooks/openSessionLink'
import { keepOnlyCutReplies } from './cutReplies'
import { keepOnlyNewSessions, keptNewSession, newSessionItem, newSessionText, newSessionLink, newSessionPullRequest, saveNewSessionItem, saveNewSessionPullRequest, saveNewSessionText, setNewSessionReference, type NewSessionPullRequest } from './newSessionKept'
import { useAppearance } from './appearance'
import { anyFirstMessageWaiting, waitingFirstMessage } from './firstMessages'
import { readConversationEnd } from './chatConversation'
import { hostSlow } from './hostSlow'
import { isGoOnWords } from './goOnWords'
import { lookAtKept } from './sentBefore'
import { anyQueueGoing } from './heldMessages'
import { useArchiveFinishedPullRequests } from './archiveFinished'
import { askToRemove, canStopCommandPreview, closeTabsAsking, countBadge, sessionFolder, showsChat, wakesOnOpen } from './appHelpers'
import { useCommandPreviews } from './appHooks/useCommandPreviews'
import { useSettingsInPlace } from './appHooks/useSettingsInPlace'
import { loadSidebarWidth, SidebarResizer, TopBar } from './chrome'
import type { ContinueIn, DragSource, NewTabSearch } from './appTypes'
import { statusWithCard, useScheduleHereAsks } from './scheduleHereCard'
import { Sidebar } from './sidebar'
import { LayoutView, markPanesShown, Pane } from './pane'
import { setUpWorktree } from './appHooks/setUpWorktree'
import { noteEmptySubmodules } from './worktreeSetupBar'
import { useCodexSandbox } from './appHooks/useCodexSandbox'
import { useGoneFolders } from './appHooks/useGoneFolders'
import { usePullRequests, type RepositoryPullRequest } from './appHooks/usePullRequests'
import { useLinkedPullRequests } from './appHooks/useLinkedPullRequests'
import { useHeldRelease } from './appHooks/useHeldRelease'
import { useScheduledStarts } from './appHooks/useScheduledStarts'
import { usePhoneActs } from './appHooks/usePhoneActs'
import { handOffNow } from './appHooks/handOffNow'
import { useCliRequests } from './appHooks/useCliRequests'
import { useAgentNames } from './appHooks/useAgentNames'
import { useStateSync } from './appHooks/useStateSync'
import { SavedFilesBar } from './savedFilesBar'
import { agreesToRepository, useAutoFix, useAutoFixQuestions } from './autoFix'
import { useCiResultWatch } from './ciResults'
import { ArchiveCommandDialog } from './archiveCommandDialog'
import { AppLinkDialog } from './appLinkDialog'
import { LinkPlaceDialog } from './linkPlaceDialog'
import { ResetCreditDialog } from './resetCredit'
import { canUndo, createSessionRemoval, undone, undoNote, type SessionUndo } from './appHooks/sessionRemoval'
import { createWorkbenchArchive } from './appHooks/workbenchArchive'
import { createTabCarry, type TabCarry } from './appHooks/tabCarry'
import { createOpenFiles, placeBeside } from './appHooks/openFiles'
import { createNotes } from './appHooks/notesForAgents'
import { createDraftPage } from './appHooks/draftPage'
import { pageForAccount } from './accountPage'
import { shownWords } from '../../shared/shownText'
import { createRewind } from './appHooks/rewind'

// The chat view talks to the terminals drawn in this window.
setChatTerminal(terminals)

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  // Sessions just archived or removed, to put back as they were with Undo (see SessionUndo).
  const [archiveUndo, setArchiveUndo] = useState<SessionUndo | null>(null)
  useEffect(() => {
    if (!archiveUndo) return
    const timeout = window.setTimeout(() => setArchiveUndo(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [archiveUndo])
  const canUndoArchive = archiveUndo && state && canUndo(archiveUndo, state)
  // `/fork` in a chat (see FORK_CHAT_EVENT): the conversation is copied into a new tab.
  useEffect(() => {
    const onFork = (e: Event) => {
      const id = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId
      if (!id) return
      setState((s) => {
        const from = s?.sessions.find((x) => x.id === id)
        return s && from ? forkCodexChat(s, id, t('{title} (fork)', { title: from.title }))?.state ?? s : s
      })
    }
    window.addEventListener(FORK_CHAT_EVENT, onFork)
    return () => window.removeEventListener(FORK_CHAT_EVENT, onFork)
  }, [])
  const [statuses, setStatuses] = useState<Record<string, SessionStatus>>({})
  const scheduleAsks = useScheduleHereAsks()
  const [worktreeAttempts, setWorktreeAttempts] = useState<ReadonlyMap<string, DraftWorktreeAttempt>>(() => new Map())
  const [worktreeDraft, setWorktreeDraft] = useState<{ id: string; name: string }>()
  // Sessions a rewind is under way for (see onRewind): one at a time each.
  const rewinding = useRef(new Set<string>())
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null)
  const [jumpArrival, setJumpArrival] = useState<{ id: string; count: number } | null>(null)
  // The maximized pane of each workbench, for as long as the app runs: not saved.
  const [maximized, setMaximized] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    if (!jumpArrival) return
    const timeout = window.setTimeout(() => setJumpArrival(null), 1000)
    return () => window.clearTimeout(timeout)
  }, [jumpArrival])
  const recentChats = useRef(new Map<string, string[]>()).current
  // As recentChats, of every agent's session, in a chat or a terminal: lines of a file go to it.
  const recentAgents = useRef(new Map<string, string[]>()).current
  // The task chosen on the scheduled tasks' page (see scheduled.tsx); kept while its tab is closed.
  const [scheduledChosen, setScheduledChosen] = useState<string | null>(null)
  const [cliChanges, setCliChanges] = useState<ReadonlyMap<string, OpenChangeRequest>>(() => new Map())
  const [drag, setDrag] = useState<DragSource | null>(null)
  const carry = useRef<TabCarry | null>(null)
  // The outer edge of the layout a dragged tab is over: there it makes a pane across the whole layout.
  const [edgeOver, setEdgeOver] = useState<'left' | 'right' | 'top' | 'bottom' | null>(null)
  useEffect(() => {
    if (!drag) setEdgeOver(null)
  }, [drag])
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth)
  const rightWidth = useSideWidth(sidebarWidth)
  const side = useSide()
  // Counted when the changes are brought up, not when the app opens with them already shown.
  const changesShown = side.open && side.tab === 'changes'
  const changesWereShown = useRef(changesShown)
  useEffect(() => {
    if (changesShown && !changesWereShown.current) window.oyakata.countFeature('changes')
    changesWereShown.current = changesShown
  }, [changesShown])
  // Files opened by a single press in the list, only looked at: the next one opens in their place.
  const [previewFiles, setPreviewFiles] = useState<ReadonlySet<string>>(new Set())
  const [editorJump, setEditorJump] = useState<EditorJump | null>(null)
  const completeEditorJump = useCallback((request: EditorJump) => {
    setEditorJump((current) => current === request ? null : current)
  }, [])
  useLayoutEffect(() => {
    if (!state || !editorJump) return
    const workbench = activeWorkbench(state)
    if (workbench.id !== editorJump.workbenchId ||
        findPane(workbench.layout, editorJump.paneId)?.sessionId !== fileTabId(editorJump.path)) {
      completeEditorJump(editorJump)
    }
  }, [completeEditorJump, editorJump, state])
  const [showSettings, setShowSettingsRaw] = useState(false)
  // Opened from a project's menu, the settings show that project's repository preferences.
  const [settingsFolder, setSettingsFolder] = useState<string>()
  /** Opened for an agent that was not found, they show its command. */
  const [settingsAgent, setSettingsAgent] = useState<VendorId>()
  const setShowSettings = useCallback((show: boolean) => {
    setShowSettingsRaw(show)
    setSettingsFolder(undefined)
    setSettingsAgent(undefined)
  }, [])
  const bots = useBots()
  const botWakes = useBotWakes()
  const items = useItems()
  const [creatingBot, setCreatingBot] = useState(false)
  /** The pane another computer is being chosen for. */
  const [computerFor, setComputerFor] = useState<string | null>(null)
  /** The bot whose settings are open. */
  const [editingBot, setEditingBot] = useState<Bot | null>(null)
  // The bots' conversations: what they start goes in the pane beside them (see addStartedSession).
  const botConversations = useRef<ReadonlySet<string>>(new Set())
  botConversations.current = botConversationIds(bots)
  const [workLocationSession, setWorkLocationSession] = useState<Session | null>(null)
  const [openElsewhere, setOpenElsewhere] = useState<{ conversation: PastConversation; view?: HistoryDestination } | null>(null)
  const [overlay, setOverlay] = useState<'shortcuts' | 'jump' | 'files' | 'contents' | 'activity' | 'resources' | 'turn' | null>(null)
  const [paletteQuery, setPaletteQuery] = useState('')
  const closePalette = () => { setPaletteQuery(''); setOverlay(null) }
  // Answered from "Your turn" and not yet seen at work: left out of it, and of its count.
  const [answered, setAnswered] = useState<ReadonlyMap<string, number>>(new Map())
  const itemAsks = useItemAsks()
  const itemsEnded = useItemsEnded()
  useEffect(() => {
    if (overlay === 'jump') window.oyakata.countFeature('jump')
    else if (overlay === 'files' || overlay === 'contents') window.oyakata.countFeature('search')
  }, [overlay])
  // The main process does not tell of an item's question while Your turn shows it.
  useEffect(() => {
    window.oyakata.turnShown(overlay === 'turn')
    return () => window.oyakata.turnShown(false)
  }, [overlay])
  // A notification was clicked: show its session (set below, once the state is loaded).
  const showSessionRef = useRef<(id: string, highlight?: boolean) => void>(() => {})
  /** The folder the right sidebar last showed, and of which tab in which workbench (see sideFolder). */
  const lastSideFolder = useRef<SideFolderShown | null>(null)
  // A session to show (a notification clicked, a conversation opened from the command line), until
  // the state has it: the main process may add it just before it asks, and the page shows the state
  // it has drawn.
  const [toShow, setToShow] = useState<{ id: string; highlight: boolean; find?: HistoryFind } | null>(null)
  useEffect(() => window.oyakata.onNotificationClick((id, highlight, find) => setToShow({ id, highlight: highlight === true, find })), [])
  const [visits] = useState(() => new ConversationVisits())
  // The session being searched (Ctrl+F); `n` counts the requests, to put the keyboard back in the box.
  const [search, setSearch] = useState<{ sessionId: string; n: number; history?: HistoryFind & { request: number } } | null>(null)
  const searchHistory = (id: string, find: HistoryFind) => {
    setSearch((s) => {
      const n = (s?.sessionId === id ? s.n : 0) + 1
      return { sessionId: id, n, history: { ...find, request: n } }
    })
  }
  const [linkMenu, setLinkMenu] = useState<{ link: terminals.TerminalLink; x: number; y: number; terminalSessionId?: string; fromChat?: boolean; fileActions?: readonly { label: string; run: () => void }[]; isFolder?: boolean } | null>(null)
  const [quickCommandsTarget, setQuickCommandsTarget] = useState<QuickCommandsTarget | null>(null)
  const { commandPreviews, setCommandPreviews, stopCommandPreview } = useCommandPreviews(state?.sessions, (id) => update((s) => removeTaskShell(s, id)))
  useEffect(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (hasFileEdits()) event.returnValue = false
    }
    window.addEventListener('beforeunload', leaving)
    return () => window.removeEventListener('beforeunload', leaving)
  }, [])
  // The app is about to quit, which stops every agent: asked once when some are working.
  useEffect(
    () =>
      window.oyakata.onQuitAsked(async () => {
        const running = await window.oyakata.runningOnQuit().catch(() => [] as string[])
        if (!terminals.workingByHooks().length && !running.length) return window.oyakata.answerQuit(true)
        if (!(await window.oyakata.quitAsking())) return
        window.oyakata.answerQuit(terminals.agreeToStopWork('quit', running))
      }),
    [],
  )
  useEffect(() => {
    const onMenu = (e: Event) => setLinkMenu((e as CustomEvent<NonNullable<typeof linkMenu>>).detail)
    const onTerminalMenu = (e: Event) => {
      const target = (e as CustomEvent<Omit<QuickCommandsTarget, 'mode'>>).detail
      setQuickCommandsTarget({ ...target, mode: 'insert' })
    }
    window.addEventListener(terminals.LINK_MENU_EVENT, onMenu)
    window.addEventListener(terminals.TERMINAL_MENU_EVENT, onTerminalMenu)
    return () => {
      window.removeEventListener(terminals.LINK_MENU_EVENT, onMenu)
      window.removeEventListener(terminals.TERMINAL_MENU_EVENT, onTerminalMenu)
    }
  }, [])
  const closeLinkMenu = useCallback(() => setLinkMenu(null), [])
  const closeQuickCommands = useCallback(() => setQuickCommandsTarget(null), [])
  // What each keyboard shortcut does now; filled in below once the state is loaded.
  const shortcutActions = useRef<Partial<Record<ShortcutId, (key?: string) => void>>>({}).current
  const beforeTerminalPane = useRef<{ workbenchId: string; paneId: string; tab: string; terminal: string } | null>(null)
  const beforeBrowser = useRef(new Map<string, string>()).current
  const workbenchesForBrowser = state?.workbenches
  useEffect(() => {
    if (!beforeBrowser.size || !workbenchesForBrowser) return
    for (const id of beforeBrowser.keys()) {
      if (!workbenchesForBrowser.some((workbench) => workbench.id === id)) beforeBrowser.delete(id)
    }
  }, [beforeBrowser, workbenchesForBrowser])
  useAppShortcuts(shortcutActions)

  const { elsewhere, sendStateNow } = useStateSync(state, setState, visits, setFocusedPaneId)
  // The main process keeps these views in memory while the window is folded to its icon. The page is told
  // of nothing more (no `pagehide`), so what it still had to send or write goes first.
  useEffect(() => window.oyakata.onFoldAsked(() => {
    sendStateNow()
    writeKeptWords()
    window.oyakata.folded({ chats: keptChatViews(), visits: visits.snapshot(), focusedPaneId }, anyFirstMessageWaiting() || anyQueueGoing())
  }), [focusedPaneId, visits, sendStateNow])
  // Once the first panes are up, a pane not seen before is a new one (see Pane).
  const loaded = state !== null
  useEffect(() => {
    if (loaded) markPanesShown()
  }, [loaded])
  // A notification clicked while the window was folded, or a conversation opened from the command
  // line as the page loaded: its session is shown once the page is up.
  useEffect(() => {
    if (loaded) void window.oyakata.pendingNotificationClick().then((id) => id && setToShow({ id, highlight: false }))
  }, [loaded])
  useEffect(() => {
    if (!toShow || !state || (!/^(?:item|folder|link|scheduled):/.test(toShow.id) && !state.sessions.some((s) => s.id === toShow.id))) return
    setToShow(null)
    showSessionRef.current(toShow.id, toShow.highlight)
    if (toShow.find) {
      setState((s) => s && setSessionView(s, toShow.id, 'chat'))
      searchHistory(toShow.id, toShow.find)
    }
  }, [toShow, state])
  // A New session page whose tab or pane was closed leaves nothing behind.
  const update = useCallback((fn: (s: AppState) => AppState) => setState((s) => (s ? pruneDrafts(fn(s)) : s)), [])
  // Folders just trusted whose place is known (see where they are sent, below).
  const trustedLinks = useRef(new Set<string>())
  /** The person trusts a folder: it is kept, with where it really is when a link leads there. */
  const trustAnswered = useCallback(async (folder: string): Promise<void> => {
    // Kept at once, for what starts with it; where it is a moment later.
    update((s) => trustFolder(s, folder))
    const place = await window.oyakata.realFolder(folder).catch(() => null)
    if (place) update((s) => {
      const next = trustFolder(s, folder, place)
      if (next.settings?.trustedPlaces?.[folder]) trustedLinks.current.add(folder)
      return next
    })
  }, [update])
  // The tab of another window, made for it, is dragged: it can be dropped here as one of this window's.
  useEffect(() => window.oyakata.onTabDragged((tab) =>
    setDrag((now) => (tab ? { sessionId: tab.sessionId, fromPaneId: null, fromWorkbenchId: tab.workbenchId } : now?.fromWorkbenchId ? null : now))), [])
  // As with the shortcut, not while a dialog or palette is open: it has the keyboard.
  useEffect(() => window.oyakata.onOpenSettings(() => {
    if (!hasOverlay()) setShowSettings(true)
  }), [])
  useEffect(tellRefusedPorts, [])
  // This window, made for a tab, closes: the tab goes back where it was.
  useEffect(() => window.oyakata.onPutBack(() => update((s) => moveTabBack(s, s.activeWorkbenchId))), [update])
  // Remember each session's vendor conversation so the next launch resumes it.
  const stateRef = useRef<AppState | null>(null)
  stateRef.current = state
  // Succeeded: its shell has nothing more to show.
  useEffect(
    () =>
      terminals.onSetupDone((shellId) => {
        terminals.dispose(shellId)
        update((s) => removeTaskShell(s, shellId))
      }),
    [update],
  )
  // One a window now gone had not asked about yet is looked for again.
  useEffect(() => terminals.setSetupLook((id, tree, from) => setUpWorktree(stateRef, update, id, tree, from)), [update])
  const { folderGone, folderBack } = useGoneFolders(state)
  const { setPulls, pullRequestsRead, branchOf, pullRequestOf, pullRequestsOf, checksOf, checksAt, readChecks } = usePullRequests(state, stateRef)
  const { linkedPullRequestsOf, linkedPullRequestsAreOver, unreadLinksOf, linkedPullRequestsRead } = useLinkedPullRequests(state, pullRequestOf, pullRequestsOf)
  // Each session's status, as where it runs keeps it. What a change calls for (unread, the
  // computer's notification, "Last updated") is decided by the main process (see main/attention.ts).
  // A chat waiting for its folder to be trusted has not started, but it is the person's turn.
  useEffect(() => terminals.onStatus((id, status) => setStatuses((prev) => ({ ...prev, [id]: terminals.needsFolderTrust(id) ? 'needs-approval' : status }))), [])
  // The unread marks and each session's last activity, as the main process keeps them.
  useEffect(() => window.oyakata.onAttention((marks) => update((s) => withAttentionMarks(s, marks))), [update])
  useAppearance(state?.settings, state !== null)
  useSettingsInPlace(state?.settings, update)
  // What the window shows (the sessions in the panes of its workbench): the main process reads
  // those the person can see, with the window in front, and notifies only of the others. Those
  // waiting to be asked to go on after a restart are asked first (see terminalPool.ts).
  const shownKey = state ? panesOf(activeWorkbench(state).layout).flatMap((p) => (p.sessionId ? [p.sessionId] : [])).join('\n') : ''
  useEffect(() => {
    const shown = shownKey ? shownKey.split('\n') : []
    window.oyakata.setShownSessions(shown)
    terminals.noteShownSessions(shown)
  }, [shownKey])
  // The number of unread sessions on the taskbar button.
  const unread = state ? unreadCount(state) : 0
  useEffect(() => {
    window.oyakata.setBadge(unread, unread ? countBadge(unread) : null, t('{n} unread', { n: unread }))
  }, [unread])

  // The tabs closed (a session, a file, a terminal, a page), to open again (Ctrl+Shift+T). Kept in
  // memory only: not saved. A tab is closed when it is in none of the layouts any more.
  const closedPages = useRef<{ seen: string[] | undefined; pages: BrowserPage[] | undefined; list: ClosedTab[] }>({ seen: undefined, pages: undefined, list: [] })
  const browserPagesNow = state?.browserPages
  const workbenchesNow = state?.workbenches
  useEffect(() => {
    if (!workbenchesNow) return
    const kept = closedPages.current
    const tabs = [...new Set(workbenchesNow.flatMap((w) => panesOf(w.layout).flatMap(tabsOf)))]
    forgetClosedOutside(tabs)
    const closed = closedTabs(kept.seen, tabs, kept.pages)
    kept.list = stillClosedTabs(closed.length ? rememberClosedTabs(kept.list, closed) : kept.list, tabs)
    noteClosed(closed.map((tab) => tab.id))
    kept.seen = tabs
    kept.pages = browserPagesNow
  }, [workbenchesNow, browserPagesNow])
  useEffect(() => {
    if (state) keepOnlyNewSessions(new Set(state.sessions.filter((s) => s.draft).map((s) => s.id)))
    if (state) keepOnlyCutReplies(new Set(state.sessions.flatMap((s) => (s.vendorSessionId ? [s.vendorSessionId] : []))))
    setWorktreeAttempts((current) => {
      if (!current.size) return current
      const drafts = new Set(state?.sessions.filter((s) => s.draft).map((s) => s.id))
      if ([...current.keys()].every((id) => drafts.has(id))) return current
      return new Map([...current].filter(([id]) => drafts.has(id)))
    })
  }, [state?.sessions])

  // Given to the agent only now, with the state sent to the app first (it is sent a moment later
  // otherwise): there, the folder is the session's and trusted as the agent starts again.
  const changedFolders = useRef(new Map<string, string | undefined>())
  // A folder just trusted too: the app looks from then on where it leads.
  useEffect(() => {
    if (changedFolders.current.size || trustedLinks.current.size) sendStateNow()
    for (const folder of trustedLinks.current) terminals.linkTrustSaved(folder)
    trustedLinks.current.clear()
    for (const [id, added] of changedFolders.current) {
      const session = state?.sessions.find((s) => s.id === id)
      if (session) terminals.giveChangedFolders(session, added)
    }
    changedFolders.current.clear()
  }, [state?.sessions, state?.settings, sendStateNow])

  const hasUnstampedArchives = state?.sessions.some((session) => session.archived && session.archivedAt === undefined)
  useEffect(() => {
    if (hasUnstampedArchives) update((s) => stampArchived(s, Date.now()))
  }, [hasUnstampedArchives, update])
  useEffect(() => {
    terminals.setVendorSessionIdSource(() =>
      (stateRef.current?.sessions ?? []).flatMap((s) =>
        s.vendorSessionId ? [{ sessionId: s.id, vendorSessionId: s.vendorSessionId }] : [],
      ),
    )
    terminals.setSettingsSource(() => stateRef.current?.settings)
    terminals.setFolderTrustSaver(trustAnswered)
    terminals.setSessionsSource(() => stateRef.current?.sessions ?? [])
    terminals.setAddedFolderSaver((id, folder, add) => {
      changedFolders.current.set(id, add ? folder : undefined)
      update((s) => (add ? addSessionFolder(s, id, folder) : removeSessionFolder(s, id, folder)))
    })
    const offs = [
      terminals.onVendorSession((id, vendorSessionId) => update((s) => setVendorSessionId(s, id, vendorSessionId))),
      terminals.onCleared((id) => update((s) => markCleared(s, id, Date.now()))),
    ]
    return () => offs.forEach((off) => off())
  }, [update])
  // Chats their usage limit stopped, chosen to go on by themselves (see usageLimit.tsx).
  useEffect(() => watchLimitWaits((id, wait) => update((s) => setLimitWait(s, id, wait))), [update])
  const limitWaits = state?.sessions.flatMap((s) => (s.limitWait ? [`${s.id} ${s.limitWait.resetsAt} ${s.limitWait.refusedEarly ?? ''}`] : [])).join('\n')
  useEffect(() => lookAtLimitWaits(), [limitWaits])
  useEffect(() => noteBotWork(new Map(bots.flatMap((b) => (b.workSessionId && (!botWakes[b.id] || botWakes[b.id]!.goesOnAtLimit) ? [[b.workSessionId, !b.paused]] : [])))), [bots, botWakes])
  // A Claude Code conversation opened here before it was told where it was launched from (it may sit
  // under another one in the app that launched it): its record is searched once, one at a time, and the
  // answer kept with the session, so the record is never read again.
  const launchAsked = useRef(new Set<string>())
  const launchSearching = useRef(false)
  const [, setLaunchTick] = useState(0)
  const toSearch = state?.sessions.find(
    (s) => s.vendor === 'claude' && s.vendorSessionId && !s.draft && !s.startedById && !s.launchedFrom && !s.launchChecked && !launchAsked.current.has(s.id),
  )
  useEffect(() => {
    if (!toSearch || launchSearching.current) return
    launchSearching.current = true
    launchAsked.current.add(toSearch.id)
    void window.oyakata.launchParent(toSearch.vendorSessionId!).then(
      (parent) => {
        launchSearching.current = false
        if (parent !== null) update((s) => setLaunchParent(s, toSearch.id, parent))
        else setLaunchTick((n) => n + 1)
      },
      () => {
        launchSearching.current = false
        setLaunchTick((n) => n + 1)
      },
    )
  }, [toSearch, update])
  // The workbench this window shows wakes, however it came to be shown (a click, another window,
  // a jump to one of its sessions): its sessions start again in turn, their conversations continued
  // (those in front start as they are shown).
  const shownAsleep = state?.workbenches.find((w) => w.id === state.activeWorkbenchId)?.asleep === true
  useEffect(() => {
    const s = stateRef.current
    if (!shownAsleep || !s) return
    const id = s.activeWorkbenchId
    update((x) => wakeWorkbench(x, id))
    const w = s.workbenches.find((x) => x.id === id)
    const byId = new Map(s.sessions.map((x) => [x.id, x]))
    if (w) terminals.startInTurn(sessionsInLayout(w.layout).flatMap((sid) => byId.get(sid) ?? []))
  }, [shownAsleep, update])
  // Every tab of every pane of every workbench runs from when the app opens, not only those in
  // front: one the session host runs still runs on there (see startInTurn), the others have their
  // conversations continued, one after another. Each window starts those of the workbench it shows
  // (those in front start as they are shown), and the first of the windows (by the workbenches'
  // order) those of the workbenches no window shows, so no two windows start the same one.
  useEffect(() => {
    if (!loaded) return
    const elsewhere = window.oyakata.workbenchesElsewhere()
    const isFirst = (s: AppState, shown: ReadonlySet<string>) => s.workbenches.find((w) => shown.has(w.id))?.id === s.activeWorkbenchId
    // What was sent and not read as the app went (see sentBefore.ts).
    void lookAtKept({
      sessions: () => stateRef.current?.sessions ?? [],
      running: async (id) => (await window.oyakata.adoptable(id)) || hostSlow(),
      read: (session) => readConversationEnd(session, 20_000),
      own: isGoOnWords,
      waits: (id) => waitingFirstMessage(id) !== null,
      statusOf: terminals.statusOf,
      onStatus: terminals.onStatus,
      markUnread: (id) => window.oyakata.setUnread(id, true, true),
    }, elsewhere.then((others) => !!stateRef.current && isFirst(stateRef.current, new Set([stateRef.current.activeWorkbenchId, ...others]))))
    void elsewhere.then((others) => {
      const s = stateRef.current
      if (!s) return
      const shown = new Set([s.activeWorkbenchId, ...others])
      const first = isFirst(s, shown)
      const mine = s.workbenches.filter((w) => w.id === s.activeWorkbenchId || (first && !shown.has(w.id)))
      const byId = new Map(s.sessions.map((x) => [x.id, x]))
      const ids = [...new Set(mine.filter(wakesOnOpen).flatMap((w) => sessionsInLayout(w.layout)))]
      terminals.startInTurn(ids.flatMap((id) => byId.get(id) ?? []))
    })
    // Once, when the state is first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  // The session host restarted (from the Resource manager): the sessions it ran that this window
  // looked after start again, their conversations continued.
  useEffect(() => window.oyakata.onHostRestarted((ids, working, background) => terminals.startAgainAfterHostRestart(ids, working, background)), [])
  // Started no looser than chosen: its options say what it started with.
  useEffect(() => terminals.onModelFlagged((id, from, to) => update((s) => noteModelFlagged(s, id, from, to, Date.now()))), [update])
  useEffect(() => terminals.onStartOptions((id, options) => update((s) => setLaunchOptions(s, id, options ?? {}))), [update])
  // A name given in the app also goes to the Claude Code conversation, between turns.
  useEffect(() => startAgentRenames(() => stateRef.current, () => claudeNamesRef.current.current), [])
  // A change the agent made itself (its /model or /effort, Shift+Tab in Claude Code) becomes the
  // session's launch option: the chips show it, and a restart starts the agent the same way, its
  // permission mode no looser than a person chose (see startLaunchOptions).
  useEffect(
    () =>
      terminals.onInfo((id, info, before) => {
        if (!info) return
        const session = stateRef.current?.sessions.find((s) => s.id === id)
        // Claude Code says it runs without asking (its answer to the hello, its screen) while the
        // settings forbid that: the flags of the command it was started with, or settings Oyakata
        // does not read, put it there. It is stopped, and the chip says why: a chat before its first
        // turn (the answer to the hello comes first); a terminal once its screen is first read, which
        // waits for its output to go quiet, so a first prompt may already be under way.
        if (session?.vendor === 'claude' && info.permission === 'bypassPermissions' && !allowsSkippingPermissions(stateRef.current?.settings)) {
          if (!terminals.stoppedForSkipping(id)) {
            terminals.noteStoppedSkipping(id)
            window.oyakata.kill(id)
          }
          return
        }
        // Begun with no permission chosen: it goes on with the one it began with.
        const began = info.codexBeganWith
        if (session?.workspaceIfTrusted && began !== undefined) update((s) => codexChatBegan(s, id, began))
        // With Default chosen, the agent saying its own default mode leaves it Default.
        // A Codex chat can already have a permission selected for its next turn. Its rollout
        // describes the earlier turn and must not overwrite that choice.
        const reading = session && usesCodexAppServer(session) ? { ...info, permission: before?.permission } : info
        const next = session ? followAgentChange(session.launch, before, reading, VENDOR_DEFAULT_PERMISSION[session.vendor]) : null
        if (next) update((s) => setLaunchOptions(s, id, next))
      }),
    [update],
  )
  useScheduledStarts(stateRef, update)
  useCodexSandbox(stateRef)
  useHeldRelease()
  // A page for the app's browser, asked for by a link's menu or by a page opening a window.
  /** Closes the tab shown where the keyboard is, when it is the page of that guest. */
  const closePageTabRef = useRef<(guestId: number) => void>(() => {})
  const openPageRef = useRef<(url: string, reuse?: boolean, paneId?: string, beside?: boolean, from?: { agent?: boolean }) => string | undefined>(() => undefined)
  const openChatEditorRef = useRef<(file: OpenChatEditor) => void>(() => {})
  const previewTerminalHtmlRef = useRef<(link: terminals.TerminalLink) => void>(() => {})
  useEffect(() => {
    // Beside the session they are opened from, as files are (see placeBeside).
    const asked = (e: Event) => openPageRef.current(String((e as CustomEvent).detail ?? ''), true, undefined, true)
    const pdf = (e: Event) => openPageRef.current(String((e as CustomEvent).detail ?? ''), true, undefined, true)
    window.addEventListener(OPEN_IN_BROWSER_EVENT, asked)
    window.addEventListener(OPEN_PDF_EVENT, pdf)
    const chatFile = (e: Event) => {
      openChatEditorRef.current((e as CustomEvent<OpenChatEditor>).detail)
    }
    window.addEventListener(OPEN_CHAT_EDITOR_EVENT, chatFile)
    const htmlLink = (e: Event) => previewTerminalHtmlRef.current((e as CustomEvent<terminals.TerminalLink>).detail)
    window.addEventListener(terminals.PREVIEW_HTML_LINK_EVENT, htmlLink)
    const off = window.oyakata.onBrowserOpen((url) => openPageRef.current(url))
    // A tab an agent asked for (it opens beside the chat); the main process works it once it is ready.
    const offAgentTab = window.oyakata.onAgentBrowserOpen((id, _sessionId, url) => {
      const pageId = openPageRef.current(url, false, undefined, true, { agent: true })
      const started = Date.now()
      const wait = setInterval(() => {
        const guest = pageId ? guestIdOf(pageId) : undefined
        if (guest === undefined && Date.now() - started < 15_000) return
        clearInterval(wait)
        window.oyakata.answerAgentBrowserOpen(id, guest ?? null)
      }, 100)
    })
    const offReopen = window.oyakata.onBrowserReopen(() => shortcutActions.reopenClosedPage?.())
    // Pressed in a web page, which keeps its keys from the window.
    const offPaneKeys = window.oyakata.onBrowserShortcut((guest, action) => {
      if (document.querySelector('dialog:modal, .modal-backdrop, .palette-overlay')) return
      if (isPaneMove(action)) shortcutActions[action]?.()
      else if (action === 'close-tab') closePageTabRef.current(guest)
    })
    return () => {
      offAgentTab()
      window.removeEventListener(OPEN_IN_BROWSER_EVENT, asked)
      window.removeEventListener(OPEN_PDF_EVENT, pdf)
      window.removeEventListener(OPEN_CHAT_EDITOR_EVENT, chatFile)
      window.removeEventListener(terminals.PREVIEW_HTML_LINK_EVENT, htmlLink)
      off()
      offReopen()
      offPaneKeys()
    }
  }, [])
  /** Forgets another computer; whether all it kept here is gone. It leaves the list only then. */
  const forgetComputer = useCallback(async (id: string) => {
    update((s) => closeComputerTabs(s, id))
    const gone = await window.oyakata.forgetComputer(id).catch(() => false)
    // Opened again meanwhile, it stays.
    if (gone) update((s) => (s.browserPages?.some((p) => p.computer === id) ? s : forgetOtherComputer(s, id)))
    return gone
  }, [update])
  // One more than are kept: the one opened longest ago is forgotten as the person would. Not removed, it stays in the list.
  const tooMany = state ? computerTooMany(state) : undefined
  useEffect(() => {
    if (tooMany) void forgetComputer(tooMany)
  }, [tooMany, forgetComputer])
  const archiveFinishedRef = useRef<(sessions: Session[]) => void>(() => {})
  const sessionStatusRef = useRef<(id: string) => SessionStatus>(terminals.statusOf)
  usePhoneActs(stateRef, { archive: archiveFinishedRef, update })
  // The folder each session's side panel shows, when it is not the session's own: another of its project's.
  const [sideFolders, setSideFolders] = useState<ReadonlyMap<string, string>>(() => new Map())
  const showFolderBeside = (sessionId: string, folder: string) => setSideFolders((now) => new Map(now).set(sessionId, folder))
  // A change it was asked to show (`oyakata`) is in the session's own folder: that is shown again.
  useEffect(() => {
    if (cliChanges.size) setSideFolders((now) => (([...cliChanges.keys()].some((id) => now.has(id))) ? new Map([...now].filter(([id]) => !cliChanges.has(id))) : now))
  }, [cliChanges])
  const openFolderRef = useRef<(folder: string, callerId: string) => CliReply>(() => ({ ok: false, message: 'oyakata: the app is still loading' }))
  useCliRequests(stateRef, update, setCliChanges, botConversations, openFolderRef, setArchiveUndo)
  const { claudeNamesRef } = useAgentNames(state, update)

  useEffect(() => typeIntoComposer(), [])

  // Esc in a chat stops that chat's agent while it works, whichever pane has the focus. It
  // comes after the chat's own uses of Esc (closing a picker), which mark the key as taken, and
  // never while a menu or dialog is open or an input method is composing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return
      const id = e.target instanceof Element ? e.target.closest<HTMLElement>('.chat[data-session-id]')?.dataset.sessionId : undefined
      if (!id || terminals.statusOf(id) !== 'working') return
      if (document.querySelector('.options-menu, .tab-menu, .picker, .plus-menu, .app-menu-pop, .palette-overlay, .modal-backdrop, .image-viewer-backdrop, .quote-selection')) return
      e.preventDefault()
      terminals.sendEscape(id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Each pane's tabs in the order they were last shown, for Ctrl+Tab.
  const recentTabs = useRef(new Map<string, string[]>()).current
  const active = state ? activeWorkbench(state) : null
  // The pane chosen in this window; else the one in use when the workbench was last shown (after a
  // restart too, or as another workbench is chosen); else the first.
  const savedPaneId = active ? focusedPaneOf(active) : null
  const activePane = active
    ? (focusedPaneId && findPane(active.layout, focusedPaneId)) || (savedPaneId && findPane(active.layout, savedPaneId)) || panesOf(active.layout)[0]!
    : null
  const activeId = active?.id
  const activePaneId = activePane?.id
  // Noted on the workbench, to be given the focus again when it is shown again.
  useEffect(() => {
    if (activeId && activePaneId) update((s) => noteFocusedPane(s, activeId, activePaneId))
  }, [activeId, activePaneId, update])
  const conversationId = state?.sessions.find((s) => s.id === activePane?.sessionId &&
    s.vendor !== 'shell' && !s.draft && !s.archived)?.id
  useLayoutEffect(() => {
    if (activeId && conversationId) visits.record(activeId, conversationId)
  }, [activeId, conversationId, visits])
  // The first time the app is opened (no work saved before), the new session page is opened, with
  // which agents are ready to use: a first session is one step away. Once; closing it puts it off.
  // (openNew is made below, once the state is there.)
  const openNewRef = useRef<((opts: { vendor?: VendorId }) => void) | null>(null)
  const firstRunAsked = useRef(false)
  const shown = !!state && !!activePane
  useEffect(() => {
    if (shown) firstScreen.shown(() => !!stateRef.current && panesOf(activeWorkbench(stateRef.current).layout).some((p) => !!p.sessionId && terminals.comingUp(p.sessionId)))
  }, [shown])
  useEffect(() => {
    if (!shown || firstRunAsked.current) return
    firstRunAsked.current = true
    void window.oyakata.firstRun().then((first) => {
      if (!first || stateRef.current?.sessions.length || !openNewRef.current) return
      const vendor = stateRef.current?.settings?.defaultVendor ? undefined : first.agent
      if (vendor) update((s) => updateSettings(s, { defaultVendor: vendor }))
      openNewRef.current({ vendor })
      void window.oyakata.firstRunSeen()
    })
  }, [shown, update])
  // On a first run, the one pane is given an empty one beside it once the first session has started,
  // where a next one can go side by side; with no room in the window, it stays one.
  useEffect(() => {
    if (!state?.workbenches.some((w) => w.spreadsOnFirstSession)) return
    const room = (paneId: string) => {
      const box = document.querySelector(`.pane[data-pane-id="${CSS.escape(paneId)}"]`)?.getBoundingClientRect()
      return !!box && box.width > 0 && canSplit(box.width, box.height, 'right')
    }
    if (spreadFirstWorkbench(state, room) !== state) update((s) => spreadFirstWorkbench(s, room))
  }, [state, update])

  useArchiveFinishedPullRequests({ enabled: archivesFinishedPullRequests(state?.settings), sessions: state?.sessions, pullRequestOf, pullRequestsOf, linkedPullRequestsAreOver, statusOf: terminals.statusOf, mayBeWorking: terminals.mayBeWorking, archive: (sessions) => archiveFinishedRef.current(sessions) })
  // Auto-fix: the sessions it is on for (the app keeps them: see autoFix.ts).
  const [autoFixIds, setAutoFixIds] = useState<ReadonlySet<string>>(new Set())
  // In an ordinary folder every session is on the same branch: a line in each of their chats would tell none of them anything of its own work.
  const ciSessions = useMemo(() => state?.sessions.filter((s) => s.worktree), [state?.sessions])
  useCiResultWatch(ciSessions, pullRequestOf, checksOf)
  useAutoFix({ on: autoFixIds, setOn: setAutoFixIds, sessions: state?.sessions, pullRequestOf })
  useAutoFixQuestions()
  // For the side panel: a session's folder may hold repositories and be in none.
  const besidePane = state?.sessions.find((s) => s.id === activePane?.sessionId && !s.draft)
  const besideStatus = besidePane ? (statuses[besidePane.id] ?? terminals.statusOf(besidePane.id)) : 'idle'
  const repositoriesInside = useRepositoriesInside(besidePane && !folderGone(besidePane) ? viewableFolders(state?.settings, besidePane) : [], side.open, besideStatus === 'working' || besideStatus === 'needs-approval')
  if (!state || !active || !activePane) return <div className="loading">{t('Loading…')}</div>
  // Every text below is drawn in this language (see i18n.ts).
  setLanguage(resolvedLanguage(state.settings, systemLanguage()))
  setShortcutChoices(state.settings?.shortcutKeys)
  setCustomAgents(state.settings?.customAgents)

  const wb = active
  const sessionsById = new Map(state.sessions.map((s) => [s.id, s]))
  const quickCommandsSession = quickCommandsTarget && sessionsById.get(quickCommandsTarget.sessionId)
  const quickCommandsFolder = quickCommandsSession && !quickCommandsSession.draft && projectFolder(quickCommandsSession)
  const linkTerminalId = linkMenu?.terminalSessionId
  // The app's browser: its pages, and those whose tab is in this window's workbench (the ones it shows).
  const pagesById = new Map((state.browserPages ?? []).map((p) => [p.id, p]))
  /** A tab of the browser's, not of another computer. */
  const isBrowserTab = (id: string) => isWebTab(id) && !pagesById.get(webTabPage(id))?.computer
  const shownPages = webTabsIn(wb.layout).flatMap((id) => pagesById.get(webTabPage(id)) ?? [])
  /** The pages in the workbenches no window shows. */
  const pagesOutOfSight = state.workbenches.filter((w) => w.id !== wb.id && !elsewhere.has(w.id)).flatMap((w) => webTabsIn(w.layout).map(webTabPage))
  const focusedId = activePane.id
  // One pane at a time has the keyboard, so it is the only one that can fill the workbench: gone
  // to another (a session opened elsewhere, a split), all are shown again.
  const maximizedPane = maximized.get(wb.id) === focusedId && panesOf(wb.layout).length > 1 ? focusedId : null
  // Forgotten then, so that coming back to that pane later does not hide the others again.
  if (maximized.has(wb.id) && !maximizedPane) {
    const next = new Map(maximized)
    next.delete(wb.id)
    setMaximized(next)
  }
  /** What the person opened is in this pane: all are shown again when that is another than the maximized one. */
  const showPane = (paneId: string) => {
    if (maximizedPane && paneId !== maximizedPane) setMaximized((was) => new Map([...was].filter(([id]) => id !== wb.id)))
  }
  const changeLayout = (fn: (layout: LayoutNode) => LayoutNode) => update((s) => updateLayout(s, wb.id, fn))
  const { follow, openUnder, putDragged } = createTabCarry({ carry, stateRef, drag, shownId: wb.id, focusedId, changeLayout, update, setDrag, setFocusedPaneId, setArchiveUndo })
  /** Dropped here: a tab of another window leaves that one. */
  const dropped = () => {
    carry.current = null
    const from = drag?.fromWorkbenchId
    if (drag && from) {
      update((s) => leaveTabWindow(s, from, drag.sessionId))
      window.oyakata.tabDragged(null)
    }
    setDrag(null)
  }
  const dropAtEdge = (side: 'left' | 'right' | 'top' | 'bottom') => {
    if (!drag) return
    if (drag.wholePane && drag.fromPaneId) {
      const from = drag.fromPaneId
      changeLayout((layout) => dropPane(layout, from, null, side))
      setFocusedPaneId(from)
      dropped()
      return
    }
    const placed = dropSessionAtEdge(wb.layout, drag.sessionId, side, drag.fromPaneId)
    if (placed.layout !== wb.layout || drag.homeId) {
      putDragged((l) => (l === wb.layout ? placed.layout : dropSessionAtEdge(l, drag.sessionId, side, drag.fromPaneId).layout))
      setFocusedPaneId(placed.paneId)
      dropped()
    } else setDrag(null)
  }
  const mayCloseTab = (paneId: string, id: string) =>
    !findPane(wb.layout, paneId)?.pinnedTabs?.includes(id) || confirm(t('Close this pinned tab?'))
  /** `tab`: the tab dragged, for one of a pane. */
  const startTabDrag = (source: DragSource, tab?: HTMLElement) => {
    // As with a window of its own: a session's, once it has started, and not one that is in such a window.
    const session = tab && !wb.from ? sessionsById.get(source.sessionId) : undefined
    const mayLeave = !!session && !session.draft && !terminals.terminalInWindow(session.id)
    setDrag({ ...source, ...(mayLeave ? { mayLeave } : {}), pinned: paneHolding(wb.layout, source.sessionId)?.pinnedTabs?.includes(source.sessionId) })
    if (tab && mayLeave) follow(tab)
    if (!source.wholePane && wb.from && source.fromPaneId && sessionsById.has(source.sessionId)) window.oyakata.tabDragged({ sessionId: source.sessionId, workbenchId: wb.id })
  }
  const endTabDrag = () => {
    setDrag(null)
    if (wb.from) window.oyakata.tabDragged(null)
  }
  const closeFromLayout = (fn: (layout: LayoutNode) => LayoutNode) => {
    closeTabsAsking(() => stateRef.current, wb.id, () => update((s) => forgetClosedPages(updateLayout(s, wb.id, fn))), fn)
  }
  /**
   * Gives the keyboard to a session a key just showed: its chat's message box when it shows
   * as a chat (its terminal is hidden then), else its terminal.
   */
  const focusView = (id: string) =>
    setTimeout(() => {
      const finder = document.querySelector<HTMLInputElement>(`.chat[data-session-id="${CSS.escape(id)}"] .terminal-search input`)
      if (finder) return finder.focus()
      const box = document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(id)}"] .composer-box textarea`)
      if (box && !box.disabled) box.focus()
      else terminals.focusSession(id)
    }, 0)
  /**
   * Closing the tab the keyboard was on takes the keyboard with it. It goes to the message box of
   * the chat the pane shows then, unless it was put somewhere else meanwhile.
   */
  /** The keyboard goes to the pane on that side, to where one writes in it. At the edge it stays. */
  const goToPane = (side: PaneSide) => () => {
    const room = maximizedPane ? document.querySelector('.layout-root')?.getBoundingClientRect() : undefined
    const to = paneToward(room ? panesAsSplit(wb.layout, room.width, room.height) : panesOnScreen(), paneOfKeyboard() ?? focusedId, side)
    if (!to) return
    // From a maximized pane the others have to be drawn first: what is hidden takes no focus.
    if (room) flushSync(() => setFocusedPaneId(to))
    else setFocusedPaneId(to)
    writtenIn(to)?.focus()
  }
  const keyboardToFocusedPane = () =>
    setTimeout(() => {
      const now = document.activeElement
      if ((now && now !== document.body) || keysWaitForPress()) return
      const boxes = document.querySelectorAll<HTMLTextAreaElement>('.pane.focused .chat .composer-box textarea')
      for (const box of boxes) {
        if (!box.disabled && box.getClientRects().length > 0) return box.focus()
      }
    }, 50)
  const tabKind = (id: string) => {
    if (isFileTab(id)) return 'file'
    if (isHtmlPreviewTab(id)) return 'preview'
    if (isWebTab(id)) return isBrowserTab(id) ? 'browser' : 'computer'
    if (isScheduledTab(id)) return 'scheduled'
    if (isItemsTab(id)) return 'items'
    const session = sessionsById.get(id)
    if (!session || session.draft) return 'draft'
    return showsChat(session) ? 'chat' : 'terminal'
  }
  const switchWorkbench = (id: string) => {
    if (elsewhere.has(id)) return window.oyakata.openWindow(id)
    update((s) => setActiveWorkbench(s, id))
    setFocusedPaneId(null)
  }
  /** The same from the keyboard: the pane it was in goes with the workbench, and it is not left on the page. */
  const openWorkbenchByKeys = (id: string) => {
    switchWorkbench(id)
    setTimeout(() => landKeyboardInWindow(), 150)
  }
  /**
   * Opens a bot's workbench with its conversation in front, each made again where it was closed or
   * removed; and `work`, one of its sessions, beside it.
   */
  const openBot = (id: string, given?: Bot, work?: string) => {
    const bot = given ?? bots.find((b) => b.id === id)
    if (!bot) return
    // Its workbench is shown in another window: that window comes forward and puts it in order the
    // same way (see showSessionRef and goTo).
    if (elsewhere.has(bot.workbenchId)) {
      const shown = work ?? bot.homeSessionId
      return shown ? window.oyakata.showSessionInWindow(bot.workbenchId, shown) : window.oyakata.openWindow(bot.workbenchId)
    }
    update((s) => {
      const opened = withBotWorkbench(s, bot)
      return setActiveWorkbench(work ? showBotWork(opened, bot, work) : opened, bot.workbenchId)
    })
    setFocusedPaneId(null)
  }
  const newWorkbench = () => {
    update((s) => addWorkbench(s, t('Workbench {n}', { n: s.workbenches.length + 1 })))
    setFocusedPaneId(null)
  }
  const cycle = (step: 1 | -1, sameKind = false) => {
    const current = findPane(wb.layout, focusedId)?.sessionId
    if (!current) return
    const kind = tabKind(current)
    const include = sameKind ? (id: string) => tabKind(id) === kind : undefined
    const next = cycleTab(wb.layout, focusedId, step, include)
    const shown = findPane(next, focusedId)?.sessionId
    if (next === wb.layout || !shown) return
    changeLayout((l) => cycleTab(l, focusedId, step, include))
    focusView(shown)
  }
  // The focused pane's tabs, most recently shown first.
  const focusedPane = activePane
  const shownHere = focusedPane?.sessionId ?? null
  if (shownHere) {
    const order = recentTabs.get(focusedId) ?? []
    if (order[0] !== shownHere) recentTabs.set(focusedId, [shownHere, ...order.filter((id) => id !== shownHere)].slice(0, 20))
  }
  const shownSession = shownHere ? sessionsById.get(shownHere) : undefined
  const chats = recentChats.get(wb.id) ?? []
  if (shownSession && !shownSession.draft && showsChat(shownSession) && chats[0] !== shownSession.id) {
    recentChats.set(wb.id, [shownSession.id, ...chats.filter((id) => id !== shownSession.id)].slice(0, 20))
  }
  const linkedChat = (recentChats.get(wb.id) ?? []).map((id) => sessionsById.get(id)).find((s) =>
    s && !s.archived && !folderGone(s) && showsChat(s) && paneHolding(wb.layout, s.id))
  if (shownSession && !shownSession.draft && shownSession.vendor !== 'shell') {
    recentAgents.set(wb.id, [shownSession.id, ...(recentAgents.get(wb.id) ?? []).filter((id) => id !== shownSession.id)].slice(0, 20))
  }
  const linkedAgent = (recentAgents.get(wb.id) ?? []).map((id) => sessionsById.get(id)).find((s) =>
    s && !s.archived && !folderGone(s) && paneHolding(wb.layout, s.id))
  // Into an agent's terminal, to be read over and sent there; where it cannot go now, copied, and why is returned.
  const intoTerminal = (sessionId: string, text: string): string | null => {
    const put = terminals.needsFolderTrust(sessionId) ? 'held' : terminals.pasteDraft(sessionId, text)
    if (put === 'pasted') return null
    window.oyakata.copyText(text)
    return put === 'gone' ? t('Its agent is not running: the message was copied, to paste once it runs.')
      : t('It cannot be put in the input box now, so the message was copied. Paste it once you can type there.')
  }
  const referenceFile = (path: string) => {
    const agent = linkedAgent ?? linkedChat
    if (!agent) return undefined
    const relative = pathsOf(path, sessionFolder(agent)).relative
    if (!relative) return undefined
    return (first: number, last: number, quote?: string) => {
      const shown = relative.replaceAll('\\', '/')
      const range = first < 1 ? '' : first === last ? `#L${first}` : `#L${first}-${last}`
      if (!showsChat(agent)) {
        // Into its terminal's box, to be read over and sent there: never with Enter.
        const text = quote === undefined ? `@${shown}${range} ` : formatFileQuote(shown, first, last, quote)
        if (!text) return
        goTo(agent.id, wb.id)
        const why = intoTerminal(agent.id, text)
        if (why) window.alert(why)
        // After the editor's menu has closed, which takes the keyboard back to where it was.
        return void setTimeout(() => focusView(agent.id), 0)
      }
      if (quote !== undefined) {
        // The selected text itself, to be read over and sent from the box (as a quote in a reply is).
        const text = formatFileQuote(shown, first, last, quote)
        if (!text) return
        addToChatDraft(agent.id, text)
      } else {
        insertChatReference(agent.id, `@${shown}${range}`)
      }
      goTo(agent.id, wb.id)
    }
  }
  // Text selected in a terminal is quoted in the chat last used here, to be read over and sent.
  const quoteTerminal = linkedChat
    ? (selected: string) => {
        const quote = formatChatQuote(selected)
        if (!quote) return
        addToChatDraft(linkedChat.id, quote)
        goTo(linkedChat.id, wb.id)
      }
    : undefined
  // The right sidebar shows the folder of the pane in use: of a session started, and there.
  /** The session's folder a file is in (the innermost), to watch it while the file is open. */
  const folderOfFile = (path: string): string | null => {
    const lower = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase()
    const file = path.toLowerCase()
    const holding = [...new Set(state.sessions.flatMap((s) => viewableFolders(state.settings, s)))].filter((cwd) => cwd && (file.startsWith(`${lower(cwd)}\\`) || file.startsWith(`${lower(cwd)}/`)))
    return holding.sort((a, b) => b.length - a.length)[0] ?? null
  }
  /** The repository a file is in, when the session's folder holds it and is in none: its changes are there. */
  const repositoryOfFile = (path: string) => (repositoriesInside[folderOfFile(path) ?? ''] ?? []).find((repository) => isFolderIn(path, repository)) ?? null
  // (A file shown: the session's folder it is in.)
  const shownFile = shownHere && isHtmlPreviewTab(shownHere) ? htmlPreviewPath(shownHere) : shownHere && isFileTab(shownHere) ? fileTabPath(shownHere) : null
  // An empty pane, or a browser's, has no folder of its own: the sidebar keeps the one it showed (see keptSideFolder),
  // and, when that was a session's, its choice of folders and its project as well.
  const keptSide = !shownSession && shownFile === null ? keptSideFolder(lastSideFolder.current, wb, (tabId) => {
    const from = sessionsById.get(tabId)
    return !!from && folderGone(from)
  }) : null
  const keptSession = keptSide !== null && lastSideFolder.current ? sessionsById.get(lastSideFolder.current.tabId) : undefined
  /** The session whose folders the right sidebar offers: the one shown, or the one whose folder it keeps. */
  const folderSession = shownSession ?? (keptSession && !keptSession.draft ? keptSession : undefined)
  const shownFolders = folderSession && !folderSession.draft && !folderGone(folderSession) ? viewableFolders(state.settings, folderSession) : []
  const sideChoices: SideFolder[] = shownFolders.flatMap((path) => {
    const inside = repositoriesInside[path] ?? []
    return [
      { path, name: folderSession ? placeName(folderSession, path) : path, ...(inside.length ? { holds: true } : {}) },
      ...inside.map((repository) => ({ path: repository, name: nameInside(repository, path) })),
    ]
  })
  const sideChosen = folderSession ? sideFolders.get(folderSession.id) : undefined
  const chosenFolder = sideChoices.find((f) => f.path === sideChosen)?.path
  const ownSideFolder =
    shownFile !== null ? ((side.tab === 'changes' ? repositoryOfFile(shownFile) : null) ?? folderOfFile(shownFile))
      : shownSession && !shownSession.draft && !folderGone(shownSession) ? (chosenFolder ?? shownSession.cwd) : null
  if (ownSideFolder && shownHere) lastSideFolder.current = { workbenchId: wb.id, tabId: shownHere, folder: ownSideFolder }
  const sideFolder = ownSideFolder ?? (keptSession && folderSession === keptSession ? (chosenFolder ?? keptSession.cwd) : keptSide)
  const sideStatus = shownSession ? (statuses[shownSession.id] ?? terminals.statusOf(shownSession.id)) : 'idle'
  const requestedChange = shownSession ? cliChanges.get(shownSession.id) : undefined
  const changeToShow = shownSession && requestedChange && requestedChange.folder === sideFolder ? {
    request: requestedChange,
    shown: () => setCliChanges((pending) => {
      if (pending.get(shownSession.id) !== requestedChange) return pending
      const next = new Map(pending)
      next.delete(shownSession.id)
      return next
    }),
  } : null
  const sideBusy = sideStatus === 'working' || sideStatus === 'needs-approval'
  const { pageNotesSending, sideNotes, notesOnFile } = createNotes({ state, stateRef, update, statuses, wb, shownSession, sideFolder, folderOfFile })
  const { previewHtmlBeside, openEditorTab, openFileTab, keepFile } = createOpenFiles({ wb, focusedId, changeLayout, setFocusedPaneId, showPane, previewFiles, setPreviewFiles, setEditorJump, openChatEditorRef, previewTerminalHtmlRef })
  /** Shows a session's changes in the right sidebar (its pane in use), or hides them. */
  const toggleChangesOf = (sessionId: string) => {
    const holder = paneHolding(wb.layout, sessionId)
    if (holder) setFocusedPaneId(holder.id)
    toggleSideTab('changes')
  }

  /**
   * Opens the New session page: in a given pane (its ＋, as a new tab), or else
   * where openDraft puts it. The folder is the one asked for, else the pane's
   * own session's folder, else the most recent one. `apart`: asked for from outside
   * the window, so a page open for another folder stays as the person left it.
   */
  const openNew = (opts: { paneId?: string; cwd?: string; worktreeName?: string; existingWorktree?: boolean; vendor?: VendorId; item?: Item; pullRequest?: NewSessionPullRequest; issue?: string; apart?: boolean; account?: VendorAccount } = {}) => {
    const fromPane = opts.paneId ? findPane(wb.layout, opts.paneId) : null
    const paneCwd = fromPane?.sessionId ? sessionsById.get(fromPane.sessionId)?.cwd : undefined
    const fallbackCwd = recentFolders(state.sessions)[0]
    // The project's own default agent, when it has one, before the general one.
    const wanted = opts.vendor ?? defaultVendor(state.settings, opts.cwd ?? (paneCwd || fallbackCwd))
    const vendor = opts.issue && wanted === 'shell'
      ? allVendors().find((v) => v.id !== 'shell' && !v.extra && agentShown(state.settings, v.id))?.id ?? 'claude'
      : wanted
    // For an item or a pull request: its own page, never one open for something else. The page already open for it is shown again as it was left.
    const { item, pullRequest } = opts
    const itsOwn = item ? (id: string) => newSessionItem(id) === item.n : pullRequest ? (id: string) => newSessionPullRequest(id)?.url === pullRequest.url : null
    const itsPages = itsOwn ? new Set(sessionsInLayout(wb.layout).filter((id) => sessionsById.get(id)?.draft && itsOwn(id))) : null
    const input = {
      vendor,
      launch: newSessionDefaults(state.settings, vendor, opts.cwd ?? (paneCwd || fallbackCwd)),
      cwd: itsPages?.size ? undefined : opts.cwd ?? (paneCwd || undefined),
      fallbackCwd,
      // Its own page is shown again also while it asks something or could not make its worktree.
      // A link's page keeps what it asks of the person: it is no page to go on with for something else.
      preservedDrafts: new Set([...state.sessions.filter((s) => s.draft && (opts.issue || newSessionLink(s.id))).map((s) => s.id),
        // A page with something on it keeps its agent and account: another page is opened for this account.
        ...(opts.account ? state.sessions.filter((s) => s.draft && (s.vendor !== vendor || !sameAccountFolder(s.account?.folder, opts.account!.folder)) && (newSessionText(s.id)?.trim() || keptNewSession(s.id)?.attachments.length || newSessionItem(s.id) || newSessionPullRequest(s.id))).map((s) => s.id) : []), ...(itsPages ? state.sessions.filter((s) => s.draft && !itsPages.has(s.id)).map((s) => s.id) : [
        ...[...worktreeAttempts].filter(([, a]) => !a.trust?.terminal).map(([id]) => id),
        ...(opts.apart ? state.sessions.filter((s) => s.draft && permissionFolderKey(s.cwd) !== permissionFolderKey(opts.cwd ?? '')).map((s) => s.id) : []),
      ])]),
      paneId: opts.paneId,
      focusedPaneId: focusedId,
    }
    const id = newId('s')
    const opened = openDraft(state, input, id)
    const localFolder = recentFolders(state.sessions).find(isHere) ?? ''
    if (opts.issue && opened.session.id === id) {
      setNewSessionReference(id, true)
      saveNewSessionText(id, opts.issue)
    }
    if (item && opened.session.id === id) {
      saveNewSessionItem(id, item.n)
      // A shell would run it.
      if (vendor !== 'shell') saveNewSessionText(id, itemFirstMessage(item, sessionsById))
    }
    if (pullRequest && opened.session.id === id) {
      saveNewSessionPullRequest(id, pullRequest)
      if (vendor !== 'shell') saveNewSessionText(id, pullRequestTask(pullRequest))
    }
    const worktreeName = opts.worktreeName
    if (worktreeName) setWorktreeDraft({ id: opened.session.id, name: worktreeName })
    else if (opts.existingWorktree) setWorktreeDraft((draft) => draft?.id === opened.session.id ? undefined : draft)
    update((s) => {
      const draft = openDraft(s, input, id)
      if (opts.account) return pageForAccount(draft.state, draft.session.id, vendor, opts.account, localFolder, draft.session.id === id)
      if (worktreeName || opts.existingWorktree) return updateDraft(draft.state, draft.session.id, { useWorktree: !!worktreeName })
      // A new page for a folder the last session started in a worktree of its own in has the worktree on again (one already open keeps what it has).
      const folder = draft.session.cwd
      return draft.session.id === id && folder && (pullRequest || worktreeRemembered(s.settings, folder)) ? updateDraft(draft.state, draft.session.id, { useWorktree: true }) : draft.state
    })
    const holder = paneHolding(activeWorkbench(opened.state).layout, opened.session.id)
    if (holder) setFocusedPaneId(holder.id)
    // The page of a draft already open is shown again, not made again, so it does not take the
    // keyboard by itself: it goes to its message box, as it does when the page is new.
    const draftId = opened.session.id
    setTimeout(() => document.querySelector<HTMLTextAreaElement>(`.new-page[data-session-id="${CSS.escape(draftId)}"] textarea`)?.focus(), 0)
    const shown = opts.account ? pageForAccount(opened.state, opened.session.id, vendor, opts.account, localFolder, opened.session.id === id) : opened.state
    return shown.sessions.find((s) => s.id === opened.session.id)!
  }
  openNewRef.current = openNew
  // `oyakata open <folder>`: typed by the person in the shell on screen, its page comes to the front; asked by an agent, it waits as a tab.
  openFolderRef.current = (folder, callerId) => {
    const caller = state.sessions.find((s) => s.id === callerId)
    const holder = paneHolding(wb.layout, callerId)
    if (caller?.vendor === 'shell' && holder?.sessionId === callerId) {
      openNew({ cwd: folder, paneId: holder.id, apart: true })
      return { ok: true, message: `Opened a New session page for ${folder}. Nothing starts until it is sent there` }
    }
    const vendor = defaultVendor(state.settings, folder)
    const id = newId('s')
    const input = { vendor, launch: newSessionDefaults(state.settings, vendor, folder) }
    const { reply } = addFolderPage(state, callerId, folder, input, id)
    if (reply.ok) update((s) => {
      const next = addFolderPage(s, callerId, folder, input, id).state
      return worktreeRemembered(s.settings, folder) ? updateDraft(next, id, { useWorktree: true }) : next
    })
    return reply
  }
  const folders = recentFolders(state.sessions)
  const keepWorktreeAttempt = (id: string, attempt?: DraftWorktreeAttempt) => {
    setWorktreeAttempts((before) => {
      const after = new Map(before)
      if (attempt) after.set(id, attempt)
      else after.delete(id)
      return after
    })
  }

  // One of a session, of its branch or linked to it: the items' page has something to show then.
  const isOpen = (pr: PullRequest | undefined) => pr?.state === 'open' || pr?.state === 'draft'
  const hasOpenPullRequest = state.sessions.some((s) => !s.draft && !s.archived &&
    (isOpen(pullRequestOf(s)) || pullRequestsOf(s).some((o) => isOpen(o.pr)) || linkedPullRequestsOf(s).some((l) => isOpen(l.pullRequest))))
  const pullCheckout = (root: string, branch: string) => {
    const session = state.sessions.find((s) => !s.archived && s.worktree?.root === root && s.worktree.branch === branch)
    if (!session) return undefined
    return { id: session.id, folder: session.worktree!.path, show: () => {
      showSessionRef.current(session.id)
      showFolderBeside(session.id, session.worktree!.path)
      if (!side.open || side.tab !== 'changes') toggleSideTab('changes')
    } }
  }
  const draftPage = createDraftPage({ state, stateRef, update, worktreeAttempts, keepWorktreeAttempt, focusPane: setFocusedPaneId, archiveSessions: (sessions) => archiveSessions(sessions), elsewhere })
  // Sign in for an account, pressed in Settings: its New session page, and the sign-in in a terminal beside it.
  const signInToAccount = (vendor: VendorId, account: VendorAccount) => {
    const page = openNew({ vendor, account })
    markSetupAsked(vendor)
    void draftPage.onDraftSetup(page, 'sign-in')
  }
  const paneProps = {
    commandPreviewsFor: (sessionId: string, paneId: string) => {
      const previews = commandPreviews.filter((preview) => preview.sessionId === sessionId && preview.workbenchId === wb.id)
      if (!previews.length) return null
      return (
        <div className="chat-command-previews" role="region" aria-label={t('Local previews')}>
          {previews.length > 1 && <div className="chat-command-preview-actions">
            <button className="mini" disabled={!previews.every(canStopCommandPreview)}
              onClick={() => previews.forEach((preview) => void stopCommandPreview(preview))}>
              {t('Stop all previews')}
            </button>
          </div>}
          {previews.map((preview) => (
            <div className="chat-command-preview" key={preview.shellId}>
              <span className="chat-command-preview-text">
                <strong>{preview.name}</strong>
                <span title={preview.url}>{preview.url}</span>
                {preview.stop === 'failed' && <span role="status">{t('Could not stop this preview. Try again.')}</span>}
              </span>
              <span className="chat-command-preview-actions">
                <button className="mini" onClick={() => noteStartingPreview(openPage(preview.url, true, paneId), preview)}>{t('Open in browser')}</button>
                <button className="mini" disabled={!canStopCommandPreview(preview)} aria-label={t('Stop preview {name}', { name: preview.name })}
                  title={t('Stop the preview and close its terminal')}
                  onClick={() => void stopCommandPreview(preview)}>
                  {t(preview.stop === 'stopping' ? 'Stopping…' : 'Stop')}
                </button>
              </span>
            </div>
          ))}
        </div>
      )
    },
    workbenchId: wb.id,
    scheduledChosen,
    onChooseScheduled: setScheduledChosen,
    onOpenSession: (id: string) => showSessionRef.current(id),
    onOpenAsk: (id: string, item: Item & { ask: ItemAsk }): void => {
      const asked = state.sessions.find((s) => s.id === id)
      if (asked && hasChatView(asked.vendor)) {
        const files = draftFiles(id)
        quoteItemQuestion(id, itemQuestionExcerpt(item, item.ask.question), files.loading || files.files.length > 0)
        if (!showsChat(asked)) update((s) => setSessionView(s, id, 'chat'))
      }
      showSessionRef.current(id)
    },
    // In the repository or folder of the session last linked to it, else where any new session starts.
    onStartItemSession: (item: Item): void => {
      const last = item.links.sessions.flatMap((id) => sessionsById.get(id) ?? []).filter((s) => s.cwd && !isScratchFolder(s.cwd) && !paneProps.botNameOf(s)).at(-1)
      openNew({ item, cwd: last && (last.worktree?.root ?? last.cwd) })
    },
    itemsPullRequests: {
      onStartSession: (pullRequest: NewSessionPullRequest): void => { openNew({ pullRequest, cwd: pullRequest.root }) },
      known: hasOpenPullRequest,
      statusOf: (id: string) => statuses[id] ?? terminals.statusOf(id),
      autoFixOn: (id: string) => autoFixIds.has(id),
      onFix: (s: Session, url: string) => fixChecks(s, pullRequestsOf(s).find((o) => o.pr?.url === url)),
      pullCheckout,
      deleteMergedIn: (root: string) => repositoryPreference(state.settings, root, window.oyakata.platform)?.deleteMergedIn,
      onDeleteMergedIn: (root: string, deleteMergedIn?: string) => update((s) => setRepositoryPreference(s, root, { deleteMergedIn }, window.oyakata.platform)),
      mergeMethodOf: (root: string) => repositoryPreference(state.settings, root, window.oyakata.platform)?.mergeMethod,
      onMergeMethod: (root: string, mergeMethod: MergeMethod) => update((s) => setRepositoryPreference(s, root, { mergeMethod }, window.oyakata.platform)),
      onChanged: (root: string, branch: string, was: PullRequest, now: PullRequest) => changePullRequest(root, branch, was, now),
    },
    sessionsById,
    folders,
    scheduledFolders: recentFoldersHere(state.sessions),
    scheduledFoldersThere: mainFoldersThere(state.sessions),
    toldThere: (vendor: VendorId, folder: string) => toldPermission(vendor, launchToStart(state.settings, vendor, unattendedDefaults(state.settings, vendor, folder), undefined))?.permission,
    scheduledAccounts: (vendor: VendorId, folder: string) => ({ accounts: vendorAccounts(state.settings, vendor), chosen: projectAccount(state, vendor, folder) ?? undefined }),
    // The same as onDraftTerminal, beside a page that is no session's.
    onPageTerminal: async (paneId: string, title: string, line: string) => {
      const id = newId('s')
      const cwd = await window.oyakata.homeFolder()
      const shell: Session = { id, vendor: 'shell', cwd, title, createdAt: Date.now(), setup: true }
      update((s) => updateLayout({ ...s, sessions: [...s.sessions, shell] }, s.activeWorkbenchId, (layout) => setPaneSession(layout, paneId, id)))
      terminals.typeWhenReady(id, line)
      setTimeout(() => terminals.focusSession(id), 0)
    },
    onNewHere: (paneId: string) => openNew({ paneId }),
    onNewLike: (paneId: string, s: Session) => openNew({ paneId, cwd: s.cwd || undefined, vendor: s.vendor }),
    onAskAgent: (s: Session, message: string) => draftForAgent(s, message),
    onNewTabSearch: (paneId: string, mode: NewTabSearch, query: string) => {
      if (mode === 'browser') {
        const url = browserAddressOrSearch(query)
        if (url) openPage(url, false, paneId)
        return
      }
      setFocusedPaneId(paneId)
      setPaletteQuery(query)
      setOverlay(mode)
    },
    onNewShellDraft: (paneId: string) => openNew({ paneId, vendor: 'shell' }),
    defaultSessionView: (vendor: VendorId) => defaultSessionView(state.settings, vendor),
    worktreeAttempts,
    worktreeDraft,
    defaultSessionAgent: defaultVendor(state.settings),
    otherFoldersOf: (folder: string) => otherProjectFolders(state.settings, { cwd: folder }),
    ...draftPage,
    onAgentSettings: (vendor: VendorId) => {
      setShowSettings(true)
      setSettingsAgent(vendor)
    },
    folderGone,
    onRemove: (session: Session) => {
      void askToRemove(state, session).then((yes) => { if (yes) void removeWithWorktree(session.id) })
    },
    onMakeWorktreeAgain: async (session: Session): Promise<string | null> => {
      const tree = session.worktree
      if (!tree) return null
      const made = await window.oyakata.makeWorktreeAgain(tree.root, tree.path, tree.branch)
      if (!made.ok) return made.error
      noteEmptySubmodules(session.id, made.emptySubmodules)
      setUpWorktree(stateRef, update, session.id, tree)
      // Its folder is back: the session starts again, as for any folder that comes back.
      folderBack(sessionFolder(session))
      return null
    },
    onMoveFolder: async (session: Session): Promise<string | null> => {
      const cwd = await window.oyakata.pickFolder()
      const why = cwd && notHereText(cwd)
      if (!cwd || why) return why
      update((s) => moveSession(s, session.id, cwd))
      // Its start was refused while the folder was not there: it starts now, in the new one.
      terminals.restart({ ...session, cwd })
      return null
    },
    statusOf: (id: string) => statuses[id] ?? terminals.statusOf(id),
    focusedId,
    drag,
    onFocus: setFocusedPaneId,
    onDragStart: startTabDrag,
    onDragEnd: endTabDrag,
    onDrop: (targetPaneId: string, side: DropSide) => {
      const from = drag?.wholePane && drag.fromPaneId
      if (from) changeLayout((l) => dropPane(l, from, targetPaneId, side))
      else if (drag) {
        const drop = (l: LayoutNode) => dropSession(l, drag.sessionId, targetPaneId, side, drag.fromPaneId)
        const holder = paneHolding(drop(wb.layout), drag.sessionId)
        putDragged(drop)
        if (holder) showPane(holder.id)
      }
      setFocusedPaneId(from || targetPaneId)
      dropped()
    },
    // As its tab would be dragged there: moved from the pane it is open in, else opened, and kept open.
    onDropFile: (targetPaneId: string, path: string, side: DropSide) => {
      const id = fileTabId(path)
      const drop = (l: LayoutNode) => dropSession(l, id, targetPaneId, side, paneHolding(l, id)?.id ?? null)
      const placed = drop(wb.layout)
      const holder = paneHolding(placed, id)
      if (placed !== wb.layout) changeLayout((l) => (l === wb.layout ? placed : drop(l)))
      else if (holder) changeLayout((l) => activateTab(l, holder.id, id))
      keepFile(id)
      if (holder) setFocusedPaneId(holder.id)
    },
    onSplit: (paneId: string, side: 'right' | 'bottom') => {
      // Worked out from the layout on screen, so the new pane is known now and takes the focus
      // (React may run an update later, which left the focus behind on a split by keys).
      // A pane too small to split stays as it is (a pane not on screen has no size to go by).
      const box = document.querySelector(`.pane[data-pane-id="${CSS.escape(paneId)}"]`)?.getBoundingClientRect()
      if (box && (box.width || box.height) && !canSplit(box.width, box.height, side)) return
      const r = splitPane(wb.layout, paneId, side)
      if (r.layout === wb.layout) return
      changeLayout((l) => (l === wb.layout ? r.layout : splitPane(l, paneId, side).layout))
      setFocusedPaneId(r.paneId)
    },
    onClose: (paneId: string) => closeFromLayout((l) => closePane(l, paneId)),
    onActivate: (paneId: string, sessionId: string) => {
      changeLayout((l) => activateTab(l, paneId, sessionId))
      setFocusedPaneId(paneId)
      setTimeout(() => terminals.focusSession(sessionId), 0)
    },
    onCloseTab: (paneId: string, id: string) => {
      if (mayCloseTab(paneId, id)) closeFromLayout((l) => closeTab(l, paneId, id))
    },
    onMoveToWindow: (sessionId: string, at?: { x: number; y: number }) => {
      const id = newId('wb')
      update((s) => moveTabToWindow(s, sessionId, id))
      window.oyakata.openWindow(id, at)
    },
    moveTargetsFor: (sessionId: string) => tabMoveTargets(state, sessionId, botWorkbenchIds(bots)),
    // This window goes on showing the workbench it shows; the note says where the tab went, with Undo.
    onMoveToWorkbench: (sessionId: string, workbenchId: string | null) => {
      const target = workbenchId ? { id: workbenchId } : { id: newId('wb'), name: t('Workbench {n}', { n: state.workbenches.length + 1 }) }
      const room = document.querySelector('.layout-root')?.getBoundingClientRect()
      const now = stateRef.current ?? state
      const moved = moveTabToWorkbench(now, sessionId, target, room)
      if (!moved) return
      const { move } = moved
      // The very panes the note's Undo knows, unless something else has changed meanwhile.
      update((s) => (s === now ? moved.state : moveTabToWorkbench(s, sessionId, target, room)?.state ?? s))
      // Its pane there would be behind the maximized one: shown whole again, as when a session is opened in it.
      setMaximized((was) => (was.has(move.to.id) ? new Map([...was].filter(([id]) => id !== move.to.id)) : was))
      setArchiveUndo({ moved: move, sessions: [], at: Date.now() })
    },
    onMoveBack: wb.from && state.workbenches.length > 1 ? (sessionId: string) => update((s) => moveTabBack(s, wb.id, sessionId)) : undefined,
    onPinTab: (paneId: string, id: string, pinned: boolean) => {
      if (pinned && isFileTab(id)) keepFile(id)
      changeLayout((layout) => setTabPinned(layout, paneId, id, pinned))
    },
    onTabDrop: (paneId: string, index: number) => {
      const from = drag?.wholePane && drag.fromPaneId
      if (from) changeLayout((l) => dropPane(l, from, paneId, 'center'))
      else if (drag) putDragged((l) => moveTab(l, drag.sessionId, paneId, index))
      setFocusedPaneId(from || paneId)
      dropped()
    },
    onOpenShell: (paneId: string, sessionId: string, side?: 'right' | 'bottom', windowsShell?: WindowsShellPreset) => {
      const id = newId('s')
      const target = side ? newId('p') : paneId
      const placement = side ? { split: { side, paneId: target } } : { asTab: true }
      const preset = windowsShellPreset(windowsShell)
      const title = preset ? t(preset.label) : undefined
      update((s) => shellBeside(s, sessionId, { id, title, windowsShell, ...placement })?.state ?? s)
      setFocusedPaneId(target)
      setTimeout(() => terminals.focusSession(id), 0)
    },
    onPlaceBorder: (splitId: string, index: number, other: number, from: readonly number[], moved: number, least: number) => changeLayout((l) => placeSplitBorder(l, splitId, index, other, from, moved, least)),
    onEvenSplit: (splitId: string) => changeLayout((l) => evenSplit(l, splitId)),
    onCollapse: (paneId: string, collapsed: boolean) => changeLayout((l) => setPaneCollapsed(l, paneId, collapsed)),
    maximized: maximizedPane,
    onMaximize: (paneId: string | null) => {
      setMaximized((was) => {
        const next = new Map(was)
        if (paneId) next.set(wb.id, paneId)
        else next.delete(wb.id)
        return next
      })
      if (paneId) setFocusedPaneId(paneId)
    },
    handOffAccountFor: (session: Session, vendor: VendorId) => handOffAccount(state, session, vendor),
    handOffOffersOf: (session: Session, vendors: readonly VendorId[], usage: readonly VendorUsage[]) => handOffOffers(vendors, usage, state, session, Date.now()),
    onHandOff: async (session: Session, vendor: VendorId) => {
      if ((await handOffNow(stateRef, update, session, vendor, handOffAccount(state, session, vendor).account ?? null)) === 'unreadable') window.alert(t('The conversation of "{title}" cannot be read now, so it was not handed off.', { title: session.title }))
    },
    // In its own terminal where it has one; else in a shell beside its chat.
    onSetupRetry: (sessionId: string) => terminals.retrySetup(sessionId),
    onSetupSkip: (sessionId: string) => terminals.startWithoutSetup(sessionId),
    onSetupAllow: (sessionId: string) => terminals.allowSetup(sessionId),
    onQuickCommands: (sessionId: string, at: { x: number; y: number }) => setQuickCommandsTarget({ sessionId, ...at, mode: 'run' }),
    onSignIn: (session: Session) => {
      if (!runsChatOnly(session)) {
        update((s) => setSessionView(s, session.id, 'terminal'))
        terminals.signInHere(session)
        setTimeout(() => terminals.focusSession(session.id), 0)
        return
      }
      const wanted = signInCommand(session.vendor, vendorCommand(state.settings, session.vendor))
      if (!wanted) return
      const { line, windowsShell } = window.oyakata.platform === 'win32' && isHere(session.cwd) ? windowsTerminalLine(wanted) : { line: wanted }
      const id = newId('s')
      const agent = vendorById(session.vendor).label
      const title = session.account ? t('Sign in to {agent} ({account})', { agent, account: shownWords(session.account.name) }) : t('Sign in to {agent}', { agent })
      update((s) => shellBeside(s, session.id, { title, id, windowsShell, ofAgent: true })?.state ?? s)
      terminals.signInBeside(session, id, line)
    },
    // The sign-in's own shell beside the chat goes with it, as one from a New session page does: archived, with Undo.
    onSignInContinue: (session: Session) => {
      if (!terminals.continueAfterSignIn(session)) {
        update((s) => setSessionView(s, session.id, 'terminal'))
        setTimeout(() => terminals.focusSession(session.id), 0)
        return
      }
      const done = terminals.takeDoneSignInShells(session.id)
      const shells = stateRef.current?.sessions.filter((s) => done.includes(s.id) && !s.archived) ?? []
      if (!shells.length) return
      update((s) => closeLonePanes(s, done))
      archiveSessions(shells)
    },
    // Back to before one of its messages. Its files first, where asked (by Claude Code itself, the
    // session stopped meanwhile); then its conversation: it goes on in a copy up to there, with
    // that message back in its box to send again or change. Says why, when the files could not be.
    // The name on a message from another session opens that session, while it is still there.
    openSessionNamed: (name: string): (() => void) | null => {
      const found = state.sessions.find((s) => !s.archived && !s.draft && s.title === name)
      if (!found) return null
      return () => goTo(found.id, state.workbenches.find((w) => paneHolding(w.layout, found.id))?.id ?? null)
    },
    onRewind: createRewind({ stateRef, update, rewinding }),
    onOpenPrevious: (session: Session) => {
      const by = session.clearedBy
      if (!by) return
      void resumeConversation({ vendor: session.vendor, id: by.previous, cwd: session.cwd, title: t('{title} (previous)', { title: session.title }), accountFolder: session.account?.folder } as PastConversation)
    },
    // Back to the conversation `/clear` left: its agent is started again, resuming it.
    onUndoClear: (session: Session) => {
      const now = terminals.statusOf(session.id)
      const back = stateRef.current && undoClear(stateRef.current, session.id).sessions.find((s) => s.id === session.id)
      // A message sent meanwhile has begun the new conversation: that one is never stopped.
      if (!back || !stateRef.current?.sessions.some((s) => s.id === session.id && s.clearedAt) || now === 'working' || now === 'needs-approval') return
      update((s) => undoClear(s, session.id))
      if (back.chatOnly) void terminals.continueInChat(back)
      else terminals.restart(back)
    },
    onStartFresh: (session: Session) => {
      update((s) => setVendorSessionId(s, session.id, null))
      terminals.restart(session, { fresh: true })
    },
    onContinueInCopy: (session: Session) => {
      const next = goOnInCopy({ ...state, sessions: [session] }, session.id, t('{title} (fork)', { title: session.title })).sessions[0]!
      update((s) => goOnInCopy(s, session.id, next.title))
      terminals.restart(next)
    },
    // Copies a chat-only conversation to a new tab, or continues a terminal session as a chat.
    onContinueIn: (session: Session, form: ContinueIn) => {
      if (form === 'change-worktree') {
        setWorkLocationSession(session)
        return
      }
      if (form === 'fork-chat') {
        const title = t('{title} (fork)', { title: session.title })
        update((s) => forkCodexChat(s, session.id, title)?.state ?? s)
        return
      }
      if (form === 'terminal') {
        if (!acpCopiesForTerminal(session.vendor)) return update((s) => continueInTerminal(s, session.id)?.state ?? s)
        // The chat's agent makes the copy before the terminal opens it.
        void window.oyakata.acpCopyConversation(session.id).then((copy) => {
          if (copy) update((s) => continueInTerminal(s, session.id, undefined, copy)?.state ?? s)
          else window.alert(t('The conversation could not be copied.'))
        })
        return
      }
      update((s) => continueInChat(s, session.id))
      void terminals.continueInChat({ ...session, chatOnly: true, view: 'chat' })
    },
    commandFor: (vendor: VendorId) => vendorCommand(state.settings, vendor),
    shownFor: (vendor: VendorId) => agentShown(state.settings, vendor),
    onSetView: (session: Session, view: SessionView) => {
      update((s) => setSessionView(s, session.id, view))
      if (view === 'terminal') setTimeout(() => terminals.focusSession(session.id), 0)
    },
    // Stamped now, so a later `/rename` in the agent still wins (see applyChosenNames).
    onRename: (session: Session, title: string) => update((s) => renameSession(s, session.id, title, Date.now())),
    onToggleChatPin: (id: string) => update((s) => {
      const target = s.sessions.find((item) => item.id === id)
      return target && !target.archived ? setSessionPinned(s, id, !target.pinned) : s
    }),
    recentModels: state.settings?.recentModels,
    botNameOf: (session: Session) => bots.find((b) => b.homeSessionId === session.id ||
      projectKey(b.folder, window.oyakata.platform) === projectKey(session.cwd, window.oyakata.platform))?.name,
    onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => {
      // A Codex chat takes them with its next turn: starting it again would end the turn under way.
      const nextTurn = restart && usesCodexAppServer(session) ? codexTurnOverrides(session.launch, launch) : null
      update((s) => {
        const applied = setLaunchOptions(s, session.id, launch, permissionChosen)
        // Picked by a person here: the next new session in this folder offers it again.
        return permissionChosen && !nextTurn ? rememberPickedPermission(applied, session.id) : applied
      })
      const next = setLaunchOptions(state, session.id, launch, permissionChosen).sessions.find((s) => s.id === session.id)
      // Deleted while its options were open.
      if (!next) return
      // A chat-only session takes a new model or permission mode as it runs; it is not started again.
      const live = restart && usesClaudeStream(session) ? claudeStreamLiveChange(session.launch, launch) : null
      if (live) {
        void window.oyakata.streamSetOptions(session.id, live).then(async (reply) => {
          if (!reply.ok) return terminals.restart(next)
          // An alias is read by the Claude Code that runs. One started before an update reads it as
          // an older model: when it runs another than the list says the alias is now, start it again
          // once the turn is over, so the newer program reads it.
          if (!live.model || !reply.model) return
          const check = await window.oyakata.checkAgent(session.vendor, vendorCommand(stateRef.current?.settings, session.vendor), false, session.cwd, false, session.account?.folder).catch(() => null)
          const wanted = check ? findModel(check.models, live.model)?.model : undefined
          if (wanted && wanted !== reply.model) terminals.restartAfterTurn(next)
        })
        return
      }
      if (nextTurn) {
        void window.oyakata.codexSetTurnOptions(session.id, nextTurn).then((reply) => {
          if (reply === 'refused') return update((s) => takeBackPermission(s, session, launch.permission))
          if (permissionChosen) update((s) => rememberPickedPermission(s, session.id))
          if (!reply) terminals.restart(next)
        })
        return
      }
      // A chat over ACP takes what its agent can as it runs (Antigravity's model, effort and modes);
      // anything else waits for the turn under way to end, rather than stopping it.
      if (restart && usesAcp(session)) {
        const change = acpLiveChange(session.vendor, session.launch, launch)
        if (change) void window.oyakata.acpSetOptions(session.id, change).then((ok) => !ok && terminals.restartAfterTurn(next))
        else terminals.restartAfterTurn(next)
        return
      }
      // The stored conversation is kept, so the restart resumes it with the new options.
      if (restart) terminals.restart(next)
    },
    search,
    onCloseSearch: () => setSearch(null),
    onCloseOtherTabs: (paneId: string, sessionId: string) => closeFromLayout((l) => closeOtherTabs(l, paneId, sessionId)),
    onCloseTabsBeside: (paneId: string, sessionId: string, side: 'left' | 'right') => closeFromLayout((l) => closeTabsBeside(l, paneId, sessionId, side)),
    canClosePane: panesOf(wb.layout).length > 1,
    previewFiles,
    onKeepFile: keepFile,
    jumpArrival,
    folderOfFile,
    referenceFile,
    notesOnFile,
    quoteTerminal,
    pagesById,
    recentLocalPages: wb.recentLocalPages,
    browserProfiles: state.settings?.browserProfiles,
    onMutePage: (pageId: string, muted: boolean) => update((s) => setBrowserPageMuted(s, pageId, muted)),
    onBrowserProfile: (pageId: string, profile: string | undefined) => update((s) => setBrowserPageProfile(s, pageId, profile)),
    onVisitBrowserAddress: (address: string) => update((s) => rememberLocalBrowserPage(s, wb.id, address)),
    onNewBrowserTab: (paneId: string) => openPage('', false, paneId),
    onOtherComputer: (paneId: string) => setComputerFor(paneId),
    pageNotes: pageNotesSending,
    onEvenPanes: () => changeLayout((l) => evenLayout(l)),
  }
  // A bot's work conversation is the bot's: the person's turn only when it asks their permission.
  const botWork = new Set(bots.flatMap((b) => (b.workSessionId ? [b.workSessionId] : [])))
  const unreadReplies = state.sessions.filter((s) => s.unread && s.personReply)
  const listedStatusOf = (id: string) => {
    const status = paneProps.statusOf(id)
    const replied = unreadReplies.find((s) => s.id === id)
    return statusWithCard(scheduleAsks, id, replied ? statusWithReply(replied, status, state.workbenches) : status)
  }
  const shownOtherwise = [...unreadReplies.map((s) => s.id), ...scheduleAsks.map((a) => a.sessionId)]
  const turns = yourTurnItems(state, listedStatusOf).filter((item) => answered.get(item.session.id) !== item.since && (!botWork.has(item.session.id) || botWorkShown(item.status)))
  // Items' questions wait for the person too, in the same box, and the items done for them.
  // And the bots paused as their wakes failed, until resumed or kept paused there.
  const pausedBots = botsPausedByFailures(bots, botWakes)
  // And the items whose pull requests were merged, to be said done or not.
  const mergedItems = itemsMerged(items, (id) => {
    const s = sessionsById.get(id)
    return s ? [pullRequestOf(s), ...pullRequestsOf(s).map((o) => o.pr), ...linkedPullRequestsOf(s).map((l) => l.pullRequest)].flatMap((pr) => pr ?? []) : []
  }, (id) => paneProps.statusOf(id) === 'working')
  // Not before this page has read them: another window may have, and none found here would take the question off the phones.
  if (pullRequestsRead && linkedPullRequestsRead) tellMergedFound(mergedItems)
  const turnCount = turns.length + itemAsks.length + itemsEnded.length + mergedItems.length + pausedBots.length

  showSessionRef.current = (id, highlight = false) => {
    // A notification about an item's question names no session: it opens Your turn, where the question is.
    if (id.startsWith('item:')) return setOverlay('turn')
    // One about scheduled tasks that did not run opens those; about one that waits, that one.
    if (id.startsWith('scheduled:task:')) return openScheduled(id.slice('scheduled:task:'.length))
    if (id.startsWith('scheduled:')) return openScheduled()
    // A folder the app was opened with: its New session page. Nothing starts there by itself.
    if (id.startsWith('folder:')) return openNew({ cwd: id.slice('folder:'.length), apart: true })
    // A link opened outside the app: the page with its message, which nothing starts by itself either.
    if (id.startsWith('link:')) return openSessionLink(JSON.parse(id.slice('link:'.length)) as OpenedSessionLink, { state, update, focusedPaneId: focusedId, focusPane: setFocusedPaneId })
    // A bot's conversation opens as its row opens it, also one made only now (asked from another
    // window, which may have told of it before this one has heard).
    const home = bots.find((b) => b.homeSessionId === id)
    if (home) return openBot(home.id, home)
    // So does its work conversation, beside the other, where no workbench shows it yet.
    const working = bots.find((b) => b.workSessionId === id)
    if (working && state.sessions.some((s) => s.id === id && !s.archived) && !state.workbenches.some((w) => paneHolding(w.layout, id))) return openBot(working.id, working, id)
    if (!state.sessions.some((s) => s.id === id)) {
      void window.oyakata.bots().then((list) => {
        const bot = list.find((b) => b.homeSessionId === id)
        if (bot) openBot(bot.id, bot)
      }, () => {})
      return
    }
    // Archived since it was notified: brought back to the list first, as clicking it in the archive does.
    if (state.sessions.find((s) => s.id === id)?.archived) update((s) => takeOutOfArchive(s, [id]))
    const holding = state.workbenches.find((w) => w.id === state.activeWorkbenchId && paneHolding(w.layout, id)) ?? state.workbenches.find((w) => paneHolding(w.layout, id))
    const session = state.sessions.find((s) => s.id === id)
    if (!session) return
    jumpTo({ session, status: statuses[id] ?? terminals.statusOf(id), workbenchId: holding?.id ?? null, workbenchName: holding?.name ?? '' }, highlight)
  }

  const { archiveSessions, archiveWithWorktree, removeOne, removeSelectedWithWorktrees, removeWithWorktree } = createSessionRemoval({ stateRef, state, update, setArchiveUndo })
  archiveFinishedRef.current = archiveSessions

  /** Shows a session found in the jump palette: where a workbench holds it, else in the focused pane. */
  const jumpTo = (item: JumpItem, highlight = true) => goTo(item.session.id, item.workbenchId, highlight && showsChat(item.session))
  /**
   * Asks a session's agent to fix its pull request's failing checks: the message (the checks, the
   * ends of their logs) is put in the session's box, shown, and not sent; the person reads it over
   * and sends it. Why it could not be, or null.
   */
  const draftForAgent = (s: Session, message: string): string | null => {
    goTo(s.id, state.workbenches.find((w) => sessionsInLayout(w.layout).includes(s.id))?.id ?? null)
    if (showsChat(s)) {
      addToChatDraft(s.id, message)
      return null
    }
    return intoTerminal(s.id, message)
  }
  const fixChecks = async (s: Session, of?: RepositoryPullRequest): Promise<string | null> => {
    const pr = of ? of.pr : pullRequestOf(s)
    const root = of?.root ?? branchOf(s)?.root
    if (!pr || !root) return t('There is no pull request.')
    let made = await window.oyakata.fixChecksText(root, pr.number)
    if (!made.ok && made.agree) {
      if (!agreesToRepository(made.agree)) return null
      made = await window.oyakata.fixChecksText(root, pr.number, made.agree.repository)
    }
    if (!made.ok) return t(made.error)
    return draftForAgent(s, of ? aboutFolder(s, of.path, made.text) : made.text)
  }

  const updatePullRequestState = async (root: string, branch: string, pr: PullRequest) => {
    const state = pr.state === 'closed' ? 'open' : 'closed'
    const actor = await window.oyakata.pullRequestReviewActor(root, pr.number).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    if (!actor.ok) return alert(t(actor.error))
    const question = state === 'open' ? 'Reopen pull request #{number}?' : 'Close pull request #{number}? The branch will be kept.'
    const who = state === 'open' ? 'This will reopen it on GitHub as @{login} using gh.' : 'This will close it on GitHub as @{login} using gh.'
    if (!confirm(`${t(question, { number: pr.number })}\n${pr.url}\n\n${t(who, { login: actor.login })}`)) return
    const reply = await window.oyakata.changePullRequestState(root, branch, pr.url, state, actor.login).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    if (!reply.ok) return alert(t(reply.error))
    changePullRequest(root, branch, pr, reply.pullRequest)
    if (state === 'open') readChecks([{ root, number: pr.number }])
  }
  const changePullRequest = (root: string, branch: string, was: PullRequest, now: PullRequest) =>
    setPulls((current) => current[root]?.[branch]?.url === was.url
      ? { ...current, [root]: { ...current[root], [branch]: now } }
      : current)
  /**
   * A past conversation (from the History tab or the jump palette): shown where a session holds
   * it already (brought back when archived), else resumed in a new session, as a tab of the pane
   * in use. One that another program has open is asked about first, unless `as` says how to go on.
   */
  const resumeConversation = async (c: PastConversation, destination?: HistoryDestination, as?: 'itself' | 'copy') => {
    const find = typeof destination === 'object' ? destination : undefined
    const view = find ? 'chat' : destination === 'terminal' ? 'terminal' : undefined
    const had = sessionOfConversation(state, c.vendor, c.id)
    if (had && !had.archived) return goTo(had.id, state.workbenches.find((w) => sessionsInLayout(w.layout).includes(had.id))?.id ?? null, false, find)
    if (view === 'terminal' && (await window.oyakata.missingFolders([c.cwd])).length) {
      window.alert(t('Its folder is not there.'))
      return
    }
    if (!as && (await window.oyakata.conversationOpenElsewhere(c.vendor, c.id, c.cwd).catch(() => false))) {
      setOpenElsewhere({ conversation: c, view: destination })
      return
    }
    const copy = as === 'copy'
    // In a folder of a worktree there: the session keeps which repository and branch it is (it never deletes that worktree).
    const tree = had && !copy ? null : await window.oyakata.worktreeOf(c.cwd).catch(() => null)
    const id = (!copy && had?.id) || newId('s')
    update((s) => {
      const from = { ...c, ...(tree ? { worktree: tree } : {}) }
      const r = copy ? copyPastConversation(s, from, t('{title} (fork)', { title: c.title }), id, view) : resumePastConversation(s, from, id, view)
      if (!r) return s
      const next = find ? setSessionView(r.state, r.session.id, 'chat') : r.state
      // Where it was asked for, though another workbench may be shown by now.
      const at = placeAskedFor(next, wb.id, focusedId)
      return updateLayout(next, at.workbenchId, (l) => setPaneSession(l, at.paneId, r.session.id))
    })
    const now = stateRef.current
    const at = now && placeAskedFor(now, wb.id, focusedId)
    // In a workbench not shown now: the pane and the keyboard the person is at stay.
    const shown = !!at && at.workbenchId === now.activeWorkbenchId
    if (shown) setFocusedPaneId(at.paneId)
    if (find) searchHistory(id, copy ? { query: find.query } : find)
    else if (shown) focusView(id)
  }
  // The History tab: the projects of the workbench shown, the project of the pane in use, and the conversations sessions hold.
  const shownProjects = [...new Set(sessionsInLayout(wb.layout).flatMap((id) => {
    const s = sessionsById.get(id)
    return s && !s.draft ? [projectFolder(s)] : []
  }))]
  const historyProps = {
    workbenchFolders: shownProjects,
    projectFolder: folderSession && !folderSession.draft ? projectFolder(folderSession) : sideFolder,
    inApp: new Set(state.sessions.flatMap((s) => (s.vendorSessionId && !s.draft && !s.archived ? [`${s.vendor}:${s.vendorSessionId}`] : []))),
    archived: new Set(state.sessions.flatMap((s) => (s.vendorSessionId && !s.draft && s.archived ? [`${s.vendor}:${s.vendorSessionId}`] : []))),
    names: sessionNames(state.sessions, botSessionTest(bots, window.oyakata.platform)),
    far: state.farConversations,
    accountOf: (c: PastConversation) => accountOfFolder(state.settings, c.vendor, c.accountFolder)?.name,
    onForgetFar: (c: PastConversation) => update((s) => forgetFarConversation(s, c.file)),
    onResume: (c: PastConversation, view?: HistoryDestination) => void resumeConversation(c, view),
    commandFor: (vendor: VendorId) => vendorCommand(state.settings, vendor),
  }
  /** Opens an address in the built-in browser, in a pane or beside the session it shows (see placeBeside). */
  const openPage = (url: string, reuse = false, paneId = focusedId, beside = false, from?: { profile?: string; agent?: boolean }) => {
    const id = newId('w')
    const tab = webTabId(id)
    const address = reuse && /^https?:\/\//i.test(url) && URL.canParse(url) ? new URL(url) : null
    // A PDF opened again from the chat or files keeps the viewer and its place in the document.
    const findPage = (layout: LayoutNode, pages: readonly BrowserPage[]) => {
      let found: { pane: string; tab: string } | null = null
      for (const page of pages) {
        if (page.computer || !page.url || (address ? !matchingWebAddress(page.url, address) : page.url.split('#', 1)[0] !== url)) continue
        const tab = webTabId(page.id)
        const holder = paneHolding(layout, tab)
        if (!holder) continue
        if (!address || holder.id === paneId) return { pane: holder.id, tab }
        if (!found || holder.sessionId === tab) found = { pane: holder.id, tab }
      }
      return found
    }
    const targetPane = (layout: LayoutNode) => {
      if (!address || isBrowserTab(findPane(layout, paneId)?.sessionId ?? '')) return paneId
      return panesOf(layout).find((pane) => isBrowserTab(pane.sessionId ?? ''))?.id ?? paneId
    }
    update((s) => {
      if (reuse) {
        const layout = s.workbenches.find((w) => w.id === wb.id)?.layout
        const found = layout && findPage(layout, s.browserPages ?? [])
        if (found) return updateLayout(s, wb.id, (l) => activateTab(l, found.pane, found.tab))
      }
      // A page opened again stays in the profile it was in; a new one takes the one chosen for new tabs.
      const opened = openBrowserPage(s, url, id, from && !from.agent ? from.profile : s.settings?.browserProfile)
      return updateLayout(opened.state, wb.id, (layout) => (beside ? placeBeside(layout, paneId, tab).layout : setPaneSession(layout, targetPane(layout), tab)))
    })
    // Beside a session, that one keeps the focus. An agent's page does not change what the person looks at.
    const open = reuse ? findPage(wb.layout, shownPages)?.pane : undefined
    if (!beside) setFocusedPaneId(open ?? targetPane(wb.layout))
    else if (!from?.agent) showPane(open ?? placeBeside(wb.layout, paneId, tab).paneId)
    return id
  }
  openPageRef.current = openPage
  /** Opens another computer: its tab where it is in this workbench, else a new one. A link pairs with it first. */
  const openComputer = (computer: string, link?: string, paneId = focusedId) => {
    const open = shownPages.find((p) => p.computer === computer)
    const id = open?.id ?? newId('w')
    if (link) pairComputerPage(id, link)
    const holder = open && paneHolding(wb.layout, webTabId(id))
    if (holder) return paneProps.onActivate(holder.id, webTabId(id))
    update((s) => {
      const opened = openComputerPage(s, computer, id)
      return opened ? updateLayout(opened.state, wb.id, (layout) => setPaneSession(layout, paneId, webTabId(id))) : s
    })
    setFocusedPaneId(paneId)
  }
  /** Opens the scheduled tasks' page: where it already is in this workbench, else as a tab of the pane in use. */
  const openScheduled = (taskId?: string) => {
    if (taskId !== undefined) setScheduledChosen(taskId)
    const holder = paneHolding(wb.layout, SCHEDULED_TAB)
    changeLayout((l) => (holder ? activateTab(l, holder.id, SCHEDULED_TAB) : setPaneSession(l, focusedId, SCHEDULED_TAB)))
    setFocusedPaneId(holder ? holder.id : focusedId)
  }
  /** Opens the items' page: where it already is in this workbench, else as a tab of the pane in use. */
  const openItems = () => {
    const holder = paneHolding(wb.layout, ITEMS_TAB)
    changeLayout((l) => (holder ? activateTab(l, holder.id, ITEMS_TAB) : setPaneSession(l, focusedId, ITEMS_TAB)))
    setFocusedPaneId(holder ? holder.id : focusedId)
  }
  /** Shows a session in a workbench holding it (switching to it), else in the focused pane. */
  const goTo = (id: string, workbenchId: string | null, highlight = false, find?: HistoryFind) => {
    const target = state.workbenches.find((w) => w.id === workbenchId) ?? wb
    // Its workbench is in another window: that window comes to the front, and shows it.
    if (target.id !== wb.id && elsewhere.has(target.id)) return window.oyakata.showSessionInWindow(target.id, id, highlight, find)
    if (find) {
      update((s) => setSessionView(s, id, 'chat'))
      searchHistory(id, find)
    }
    // In a bot's workbench, as when its row is picked: its conversation in front, the rest of its
    // work beside it (not over the conversation in the focused pane).
    const bot = bots.find((b) => b.workbenchId === target.id)
    if (bot && state.sessions.some((s) => s.id === id)) {
      if (highlight) setJumpArrival((last) => ({ id, count: (last?.count ?? 0) + 1 }))
      openBot(bot.id, bot, id === bot.homeSessionId ? undefined : id)
      setFocusedPaneId(paneHolding(target.layout, id)?.id ?? null)
      focusView(id)
      return
    }
    if (highlight) setJumpArrival((last) => ({ id, count: (last?.count ?? 0) + 1 }))
    const holder = paneHolding(target.layout, id)
    update((s) => updateLayout(target.id === s.activeWorkbenchId ? s : setActiveWorkbench(s, target.id), target.id, (l) => (holder ? activateTab(l, holder.id, id) : setPaneSession(l, focusedId, id))))
    setFocusedPaneId(holder ? holder.id : focusedId)
    focusView(id)
  }
  const switchBrowser = () => {
    const panes = panesOf(wb.layout)
    if (shownHere && isBrowserTab(shownHere)) {
      const earlier = beforeBrowser.get(wb.id)
      beforeBrowser.delete(wb.id)
      if (earlier) {
        const holder = paneHolding(wb.layout, earlier)
        if (holder) return paneProps.onActivate(holder.id, earlier)
      }
      const recent = recentTabs.get(focusedId)?.find((id) => !isBrowserTab(id) && tabsOf(activePane).includes(id))
      if (recent) return paneProps.onActivate(focusedId, recent)
      const other = panes.find((p) => p.sessionId && !isBrowserTab(p.sessionId))
      if (other?.sessionId) paneProps.onActivate(other.id, other.sessionId)
      return
    }
    if (shownHere) beforeBrowser.set(wb.id, shownHere)
    else beforeBrowser.delete(wb.id)
    const browserHere = tabsOf(activePane).find(isBrowserTab)
    if (browserHere) return paneProps.onActivate(focusedId, browserHere)
    const visibleBrowser = panes.find((p) => p.sessionId && isBrowserTab(p.sessionId))
    if (visibleBrowser?.sessionId) return paneProps.onActivate(visibleBrowser.id, visibleBrowser.sessionId)
    const browser = webTabsIn(wb.layout).find(isBrowserTab)
    const holder = browser && paneHolding(wb.layout, browser)
    if (holder) return paneProps.onActivate(holder.id, browser)
    openPage('')
  }
  const removeWorkbenchWithConfirmation = (id: string) => {
    const target = state.workbenches.find((w) => w.id === id)
    if (!target || state.workbenches.length <= 1) return
    // Shown in another window, its files are that window's to ask about: it is removed from there, as it is archived.
    if (elsewhere.has(id)) {
      window.alert(t('"{name}" is open in another window. Remove it from that window.', { name: target.name }))
      return window.oyakata.openWindow(id)
    }
    if (!confirm(t('Remove the workbench "{name}"? Its sessions keep running.', { name: target.name }))) return
    closeTabsAsking(() => stateRef.current, id, () => update((s) => removeWorkbench(s, id)))
  }
  const sessionStatus = (id: string) => statuses[id] ?? terminals.statusOf(id)
  sessionStatusRef.current = sessionStatus
  const { archiveWorkbenchAsked, removeArchivedWorkbench, restoreArchivedWorkbench } = createWorkbenchArchive({ stateRef, update, setArchiveUndo, statusOf: sessionStatusRef, bots, elsewhere, removeOne })
  /** Starts a bot's conversation anew: the last one is put away, and its role and memory carry on. */
  const newBotConversation = async (id: string) => {
    const bot = bots.find((b) => b.id === id)
    if (!bot) return
    const problem = await startProblem(stateRef.current?.settings, bot.vendor, bot.folder, newSessionView(stateRef.current?.settings, bot.vendor, 'chat'))
    if (problem) return window.alert(problem)
    const last = stateRef.current?.sessions.find((s) => s.id === bot.homeSessionId && !s.archived)
    if (last && ['working', 'needs-approval'].includes(sessionStatus(last.id)) &&
        !confirm(t('{name} is in the middle of a turn. Start a new conversation anyway? This one stops and is put away.', { name: bot.name }))) return
    const made = await window.oyakata.newBotConversation(id).catch(() => null)
    if (!made?.ok) return
    // Where the other workbenches showed the old conversation, they show the new one.
    openBot(made.bot.id, made.bot)
    if (last) update((s) => handOverBotConversation(s, last.id, made.bot))
    if (last) archiveSessions([last])
  }
  /**
   * Removes a bot once the person agrees, told first what becomes of its items, its work and its
   * folder. Its conversations are put away and its workbench removed; the work it started goes on.
   */
  const removeBotAsked = async (id: string) => {
    const bot = bots.find((b) => b.id === id)
    const now = stateRef.current
    if (!bot || !now) return
    // Shown in another window, its files are that window's to ask about: it is removed from there.
    if (elsewhere.has(bot.workbenchId)) {
      window.alert(t('"{name}" is open in another window. Remove it from that window.', { name: bot.name }))
      return window.oyakata.openWindow(bot.workbenchId)
    }
    const atWork = botWorkSessions(now, bot, window.oyakata.platform).filter((s) => ['working', 'background', 'needs-approval'].includes(sessionStatus(s.id))).length
    const open = itemsOf(items, bot.id).open.length
    const words = [
      t('Remove the bot "{name}"?', { name: bot.name }),
      ...(open ? [t('Its open items ({n}) are canceled.', { n: open })] : []),
      ...(atWork ? [t('The sessions it started that are at work ({n}) go on.', { n: atWork })] : []),
      t('Its conversation is put away. Its folder, with its role and memory, is kept:'),
      bot.folder,
    ]
    if (!confirm(words.join('\n\n'))) return
    const finish = async () => {
      const removed = await window.oyakata.removeBot(id).catch(() => null)
      if (!removed?.ok) return
      const own = botConversationIds([bot])
      const conversations = stateRef.current?.sessions.filter((s) => own.has(s.id) && !s.archived) ?? []
      if (conversations.length) archiveSessions(conversations)
      // There is always a workbench: where the bot's is the last, another is made first.
      update((s) => removeWorkbench(s.workbenches.length > 1 ? s : addWorkbench(s, 'Main'), bot.workbenchId))
    }
    // Files with unsaved changes in its workbench are asked about first; kept, nothing of the bot is removed.
    if (stateRef.current?.workbenches.some((w) => w.id === bot.workbenchId)) closeTabsAsking(() => stateRef.current, bot.workbenchId, () => void finish())
    else void finish()
  }

  const shownTerminal = shownHere && tabKind(shownHere) === 'terminal' ? shownHere : null
  const beforeTerminal = beforeTerminalPane.current
  const returnFromTerminal = beforeTerminal && beforeTerminal.workbenchId === wb.id && beforeTerminal.terminal === shownTerminal
    && paneHolding(wb.layout, beforeTerminal.tab)?.id === beforeTerminal.paneId ? beforeTerminal : null
  const terminalInPane = tabsOf(activePane).find((id) => tabKind(id) === 'terminal')
  const otherTerminalPane = panesOf(wb.layout).find((pane) => pane.sessionId && tabKind(pane.sessionId) === 'terminal')
  const terminalTarget = terminalInPane
    ? { paneId: focusedId, tab: terminalInPane }
    : otherTerminalPane?.sessionId ? { paneId: otherTerminalPane.id, tab: otherTerminalPane.sessionId } : null

  const moveConversation = (step: -1 | 1) => {
    const visit = visits.move(step, ({ workbenchId, sessionId }) => {
      const session = sessionsById.get(sessionId)
      const workbench = state.workbenches.find((w) => w.id === workbenchId)
      return !!session && !session.archived && !!workbench &&
        !elsewhere.has(workbenchId) && !!paneHolding(workbench.layout, sessionId)
    })
    if (visit) goTo(visit.sessionId, visit.workbenchId)
  }

  // What the keyboard shortcuts do here and now (see core's SHORTCUTS and useAppShortcuts).
  const openChip = (which: 'model' | 'effort' | 'permission') => () => {
    if (shownSession && !shownSession.draft) window.dispatchEvent(new CustomEvent(OPEN_CHIP_EVENT, { detail: { sessionId: shownSession.id, which } }))
  }
  setSkippingAllowed(allowsSkippingPermissions(state.settings))
  // Ctrl+W in a page: its tab, where it is shown (the page had the keyboard, so its pane has the focus).
  closePageTabRef.current = (guest) => {
    const pane = panesOf(wb.layout).find((p) => p.sessionId && isBrowserTab(p.sessionId) && guestIdOf(webTabPage(p.sessionId)) === guest)
    if (pane?.sessionId) paneProps.onCloseTab(pane.id, pane.sessionId)
  }
  for (const key of Object.keys(shortcutActions)) delete shortcutActions[key as ShortcutId]
  Object.assign(shortcutActions, {
    newSession: () => openNew(),
    newTerminalTab: shownHere && isBrowserTab(shownHere)
      ? () => openPage('')
      : shownSession?.cwd && !shownSession.draft && !folderGone(shownSession)
      ? () => paneProps.onOpenShell(focusedId, shownSession.id)
      : undefined,
    // The tab closed last comes back (a page, a file or a session, in the pane in use; a session that
    // is gone, archived or shown again already is passed over). Nothing happens when none was closed.
    reopenClosedPage: () => {
      const list = closedPages.current.list
      while (list.length) {
        const tab = list.pop()!
        if (tab.computer) {
          // One forgotten since does not come back.
          if (state.settings?.otherComputers?.some((c) => c.id === tab.computer)) return openComputer(tab.computer)
          continue
        }
        if (tab.url) return openPage(tab.url, false, focusedId, false, tab)
        if (isFileTab(tab.id)) return openFileTab(fileTabPath(tab.id), true)
        if (isHtmlPreviewTab(tab.id)) return previewHtmlBeside(htmlPreviewPath(tab.id))
        if (isScheduledTab(tab.id)) return openScheduled()
        if (isItemsTab(tab.id)) return openItems()
        const session = state.sessions.find((s) => s.id === tab.id)
        if (session && !session.draft && !session.archived && !state.workbenches.some((w) => paneHolding(w.layout, tab.id))) return showSessionRef.current(tab.id)
      }
    },
    jump: () => setOverlay('jump'),
    sideQuestion: shownSession && !shownSession.draft ? () => askAside(shownSession.id) : undefined,
    annotateBrowser: shownHere && isBrowserTab(shownHere)
      ? () => void togglePagePick(webTabPage(shownHere), pageNotesSending.add)
      : undefined,
    // The files of the folder of the pane in use (none while it shows no session).
    quickOpen: () => {
      if (sideFolder) setOverlay('files')
    },
    findFileContents: sideFolder ? () => setOverlay('contents') : undefined,
    terminalPane: returnFromTerminal ? () => {
      beforeTerminalPane.current = null
      paneProps.onActivate(returnFromTerminal.paneId, returnFromTerminal.tab)
    } : !shownTerminal && terminalTarget ? () => {
      beforeTerminalPane.current = shownHere ? { workbenchId: wb.id, paneId: focusedId, tab: shownHere, terminal: terminalTarget.tab } : null
      paneProps.onActivate(terminalTarget.paneId, terminalTarget.tab)
    } : undefined,
    workbenchSlot: (key?: string) => {
      if (key === '0') return newWorkbench()
      // The one in that place of the list, as it is shown.
      const target = listedWorkbenches(state)[Number(key) - 1]
      if (target) openWorkbenchByKeys(target.id)
    },
    removeHoveredWorkbench: (id?: string) => {
      if (id) removeWorkbenchWithConfirmation(id)
    },
    // With one pane the keys are left to what has the keyboard.
    ...(paneProps.canClosePane ? { paneLeft: goToPane('left'), paneRight: goToPane('right'), paneUp: goToPane('up'), paneDown: goToPane('down') } : {}),
    nextArea: () => void moveFocusArea(1),
    previousArea: () => void moveFocusArea(-1),
    shortcuts: () => setOverlay('shortcuts'),
    settings: () => setShowSettings(true),
    clearUnread: window.oyakata.clearUnread,
    closeTab: () => {
      // A file, a page, the items, the schedule: closed as with its ×.
      if (shownHere && isOtherTab(shownHere)) return paneProps.onCloseTab(focusedId, shownHere)
      if (!shownSession || !mayCloseTab(focusedId, shownSession.id)) return
      if (shownSession.draft) update((s) => removeSession(s, shownSession.id))
      else changeLayout((l) => closeTab(l, focusedId, shownSession.id))
      keyboardToFocusedPane()
    },
    closeEditorTabs: () => {
      if (panesOf(wb.layout).some((p) => tabsOf(p).some(isFileTab))) return closeFromLayout(closeEditorTabs)
      if (paneProps.canClosePane && shownSession && !shownSession.draft) paneProps.onCloseTab(focusedId, shownSession.id)
    },
    closePane: () => {
      if (paneProps.canClosePane) paneProps.onClose(focusedId)
    },
    splitRight: () => paneProps.onSplit(focusedId, 'right'),
    splitDown: () => paneProps.onSplit(focusedId, 'bottom'),
    evenPanes: () => {
      if (paneProps.canClosePane) paneProps.onEvenPanes()
    },
    conversationBack: () => moveConversation(-1),
    conversationForward: () => moveConversation(1),
    nextTab: () => cycle(1),
    previousTab: () => cycle(-1),
    nextSameKindTab: () => cycle(1, true),
    previousSameKindTab: () => cycle(-1, true),
    recentTab: () => {
      // Back to the tab shown before; with none yet (just started), on to the next one.
      const tabs = focusedPane ? tabsOf(focusedPane) : []
      const back = (recentTabs.get(focusedId) ?? []).find((id) => id !== shownHere && tabs.includes(id))
      if (!back) return cycle(1)
      paneProps.onActivate(focusedId, back)
      focusView(back)
    },
    sideBar: toggleSide,
    changes: () => {
      if (shownSession && !shownSession.draft) toggleChangesOf(shownSession.id)
    },
    toggleView: () => {
      if (shownSession && !shownSession.draft && hasChatView(shownSession.vendor) && !runsChatOnly(shownSession)) {
        paneProps.onSetView(shownSession, shownSession.view === 'chat' ? 'terminal' : 'chat')
        focusView(shownSession.id)
      }
    },
    cycleTranscriptView: shownSession?.vendor === 'claude' && !shownSession.draft &&
      (shownSession.view === 'chat' || runsChatOnly(shownSession)) && !folderGone(shownSession)
      ? () => cycleTranscriptView(shownSession)
      : undefined,
    // Its chat when it is shown as one, else its terminal.
    findInTerminal:
      shownSession && !shownSession.draft
        ? () => setSearch((s) => ({ sessionId: shownSession.id, n: (s?.sessionId === shownSession.id ? s.n : 0) + 1, history: s?.sessionId === shownSession.id ? s.history : undefined }))
        : undefined,
    modelMenu: shownSession && !shownSession.draft && !folderGone(shownSession) && hasLaunchOptions(shownSession.vendor)
      ? openChip('model')
      : undefined,
    effortMenu: openChip('effort'),
    permissionMenu: openChip('permission'),
  } satisfies Partial<Record<ShortcutId, (key?: string) => void>>)

  const view = (
    <div className={`app ${drag ? 'dragging' : ''} own-title-bar ${window.oyakata.platform === 'darwin' ? 'mac' : window.oyakata.platform === 'linux' ? 'linux' : ''}`}>
      <SessionAnnouncements />
      {wb.color && <div className="window-band" data-color={wb.color} aria-hidden="true" />}
      <TopBar
        state={state}
        update={update}
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        settingsFolder={settingsFolder}
        settingsAgent={settingsAgent}
        onSignInAccount={signInToAccount}
        workbench={{ name: wb.name, color: wb.color }}
        onNewSession={() => openNew()}
        onJump={() => setOverlay('jump')}
        onAgentActivity={() => setOverlay('activity')}
        onQuickOpen={sideFolder ? () => setOverlay('files') : undefined}
        onFindFileContents={sideFolder ? () => setOverlay('contents') : undefined}
        onSwitchBrowser={switchBrowser}
        onOtherComputer={() => setComputerFor(focusedId)}
        onShortcuts={() => setOverlay('shortcuts')}
        onSessionResources={() => setOverlay('resources')}
      />
      <SavedFilesBar />
      <HostStoppedBar there={(id) => state.sessions.some((s) => s.id === id && !s.archived)} />
      <LowMemoryBar sessionRunning={state.sessions.some((s) => !isOverSsh(s.cwd) && sessionRuns(sessionStatus(s.id)))} onOpen={() => setOverlay('resources')} />
      <NotificationsOffBar />
      <NotStoppedBar onOpen={() => setOverlay('resources')} />
      <div className="body" style={{ gridTemplateColumns: side.open ? `${sidebarWidth}px 1fr ${rightWidth}px` : `${sidebarWidth}px 1fr` }}>
        <SidebarResizer width={sidebarWidth} onChange={setSidebarWidth} />
        <ErrorBoundary place="sidebar">
          <Sidebar
            state={state}
            statuses={shownOtherwise.length ? { ...statuses, ...Object.fromEntries(shownOtherwise.map((id) => [id, listedStatusOf(id)])) } : statuses}
            worktreeAttempts={worktreeAttempts}
            onShowDraft={(id) => showSessionRef.current(id)}
            onSuggestionChange={(folder, file) => {
              const target = state.sessions.find((s) => !s.archived && !s.draft && sameFolder(s.cwd, folder, window.oyakata.platform))
              if (!target) return
              showSessionRef.current(target.id)
              if (!changesShown) toggleSideTab('changes')
              if (file) setCliChanges((pending) => new Map(pending).set(target.id, {
                kind: 'open-change', folder: target.cwd, file, scope: 'unstaged', json: false,
              }))
            }}
            elsewhere={elsewhere}
            onGoTo={goTo}
            onOpenComputerChat={(pageId, sessionId) => {
              // Its tab comes to the front, where it is, and its page opens that chat.
              const tab = webTabId(pageId)
              const holder = state.workbenches.find((w) => webTabsIn(w.layout).includes(tab))
              if (holder) goTo(tab, holder.id)
              const open = computerChatOpen(sessionId)
              if (open) void runInPage(pageId, open)
            }}
            onDropFiles={(id, files, workbenchId) => {
              attachDroppedFiles(id, files)
              if (workbenchId) goTo(id, workbenchId)
              else showSessionRef.current(id)
            }}
            onNew={(cwd, issue) => openNew({ cwd, issue })}
            onScheduled={openScheduled}
            onItems={openItems}
            onPullRequests={(folder) => { showPullRequests(folder); openItems() }}
            turns={turnCount}
            onYourTurn={() => setOverlay('turn')}
            shownSessionIds={new Set(panesOf(wb.layout).flatMap((p) => (p.sessionId ? [p.sessionId] : [])))}
            focusedSessionId={findPane(wb.layout, focusedId)?.sessionId ?? null}
            selectedScheduledTask={panesOf(wb.layout).some((p) => p.sessionId === SCHEDULED_TAB) ? scheduledChosen : null}
            onShow={(id, split) => {
              // Already held by a pane here: show that tab. Otherwise open it as a tab in the focused pane.
              const holder = paneHolding(wb.layout, id)
              if (split && holder?.sessionId !== id && findPane(wb.layout, focusedId)?.sessionId) {
                const splitBeside = (l: LayoutNode) => dropSession(l, id, focusedId, 'right', paneHolding(l, id)?.id)
                const next = splitBeside(wb.layout)
                const pane = paneHolding(next, id)
                if (next !== wb.layout && pane) {
                  changeLayout((l) => l === wb.layout ? next : splitBeside(l))
                  setFocusedPaneId(pane.id)
                  focusView(id)
                  return
                }
              }
              if (holder) {
                changeLayout((l) => activateTab(l, holder.id, id))
                setFocusedPaneId(holder.id)
              } else {
                changeLayout((l) => setPaneSession(l, focusedId, id))
              }
              if (split) focusView(id)
            }}
            onRemove={(id) => void removeWithWorktree(id)}
            onChangeLocation={setWorkLocationSession}
            onRemoveMany={(ids) => void removeSelectedWithWorktrees(ids)}
            onRemoveWorkbench={removeWorkbenchWithConfirmation}
            onArchiveWorkbench={(id) => void archiveWorkbenchAsked(id)}
            onWorkbenchLike={(id) => {
              update((s) => addWorkbenchLike(s, id, t('Workbench {n}', { n: s.workbenches.length + 1 }), botConversationIds(bots)))
              setFocusedPaneId(null)
              // Each page takes the keyboard as it comes, the last one keeping it: it belongs to the pane in use.
              setTimeout(() => document.querySelector<HTMLTextAreaElement>('.pane.focused .new-page textarea')?.focus(), 0)
            }}
            onRestoreWorkbench={(id) => { restoreArchivedWorkbench(id); setFocusedPaneId(null) }}
            onRemoveArchivedWorkbench={(id) => void removeArchivedWorkbench(id)}
            onArchive={(ids) => void archiveWithWorktree(ids)}
            onUnarchive={(ids) => update((s) => takeOutOfArchive(s, ids))}
            folderGone={folderGone}
            pullRequestOf={pullRequestOf}
            branchOf={branchOf}
            checksOf={checksOf}
            onFixChecks={fixChecks}
            pullRequestsOf={pullRequestsOf}
            linkedPullRequestsOf={linkedPullRequestsOf}
            unreadLinksOf={unreadLinksOf}
            checksAt={checksAt}
            autoFixOn={(s) => autoFixIds.has(s.id)}
            onToggleAutoFix={(s) => setAutoFixIds((was) => { const next = new Set(was); if (!next.delete(s.id)) next.add(s.id); return next })}
            onPullRequestState={updatePullRequestState}
            pullCheckout={pullCheckout}
            onPullRequestChanged={changePullRequest}
            onDragStart={(id) => startTabDrag({ sessionId: id, fromPaneId: null })}
            onDragEnd={endTabDrag}
            onHoldTab={drag?.mayLeave ? openUnder : undefined}
            tabAhead={drag?.ahead}
            tabHome={drag?.homeId}
            update={update}
            onNewWorkbench={newWorkbench}
            onSwitchWorkbench={switchWorkbench}
            bots={bots}
            onOpenBot={(id, work) => openBot(id, undefined, work)}
            onNewBotConversation={(id) => void newBotConversation(id)}
            onBotSettings={(id) => setEditingBot(bots.find((b) => b.id === id) ?? null)}
            onRemoveBot={(id) => void removeBotAsked(id)}
            onNewBot={() => setCreatingBot(true)}
            onSettings={() => setShowSettings(true)}
            onProjectSettings={(folder) => { setSettingsFolder(folder); setShowSettingsRaw(true) }}
          />
        </ErrorBoundary>
        <main className="layout-root">
          <EditorJumpContext.Provider value={{
            request: editorJump,
            complete: completeEditorJump,
          }}>
            <LayoutView node={wb.layout} {...paneProps} />
          </EditorJumpContext.Provider>
          {/* While a tab is dragged: a thin band along each outer edge, where it makes a pane across the whole layout. */}
          {drag && (['left', 'right', 'top', 'bottom'] as const).map((edge) => (
            <div
              key={edge}
              className={`edge-drop edge-drop-${edge}`}
              data-edge={edge}
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setEdgeOver(edge)
              }}
              onDragLeave={() => setEdgeOver((current) => (current === edge ? null : current))}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                dropAtEdge(edge)
              }}
            />
          ))}
          {drag && edgeOver && <div className={`edge-shadow edge-shadow-${edgeOver}`} aria-hidden="true" />}
        </main>
        {side.open && <ErrorBoundary place="right-sidebar">
          <RightSidebar
            folder={sideFolder}
            onFindInFiles={sideFolder ? () => setOverlay('contents') : undefined}
            allFolders={sideChosen === ALL_FOLDERS}
            folders={sideChoices}
            onFolder={(folder) => folderSession && showFolderBeside(folderSession.id, folder)}
            busy={sideBusy}
            branchTree={{ folder: worktreeOptions(state.settings).folder, open: (cwd) => openNew({ cwd, existingWorktree: true }) }}
            workingFolders={() => (stateRef.current?.sessions ?? [])
              .filter((s) => s.vendor !== 'shell' && !s.archived && ['working', 'background', 'needs-approval'].includes(sessionStatus(s.id)))
              .map((s) => s.cwd)}
            onOpenFile={openFileTab}
            onPreviewHtml={previewHtmlBeside}
            history={historyProps}
            session={shownSession}
            notes={sideNotes}
            onAskToResolve={sideFolder && shownSession && shownSession.vendor !== 'shell' ? (paths) => draftForAgent(shownSession, aboutFolder(shownSession, sideFolder,
              ['Review and resolve the Git conflicts in this checkout.',
                'Use git status to check the operation and inspect the base, current, and incoming versions before editing.',
                'Preserve unrelated changes. Leave the merge or rebase in progress and explain the proposed resolutions.',
                'Conflicting files:', ...paths.map((path) => JSON.stringify(path))].join('\n'))) : undefined}
            onAskAgent={sideFolder && shownSession && shownSession.vendor !== 'shell' ? (message) => draftForAgent(shownSession, aboutFolder(shownSession, sideFolder, message)) : undefined}
            reviewSessionId={sideFolder && isHere(sideFolder) && shownSession && sideFolder === shownSession.cwd && usesCodexAppServer(shownSession) ? shownSession.id : undefined}
            draftSessionId={sideFolder && (shownSession?.vendor === 'claude' || shownSession?.vendor === 'codex') ? shownSession.id : undefined}
          />
        </ErrorBoundary>}
        <BrowserLayer pages={[...shownPages.filter((p) => !p.computer), ...computerPagesKept(state, elsewhere)]} openPages={state.browserPages} outOfSight={pagesOutOfSight} idleHours={state.settings?.browserIdleHours} profiles={state.settings?.browserProfiles} defaultZoom={state.settings?.browserDefaultZoom} cleanUserAgent={state.settings?.cleanBrowserUserAgent === true} onChange={(id, { pdfView, ...change }) => update((s) => { const next = setBrowserPage(s, id, change); return pdfView ? setBrowserPageView(next, id, pdfView) : next })} />
      </div>
      <UsageBar state={state} update={update} bots={bots} onOpenSession={(id) => showSessionRef.current(id)} />
      <ImageViewer />
      <MediaViewer />
      {openElsewhere && <OpenElsewhereDialog conversation={openElsewhere.conversation} onClose={() => setOpenElsewhere(null)}
        onContinue={(copy) => void resumeConversation(openElsewhere.conversation, openElsewhere.view, copy ? 'copy' : 'itself')} />}
      {workLocationSession && <WorkLocationDialog session={workLocationSession} projects={projectsToMoveTo(workLocationSession, state.sessions, bots, window.oyakata.platform)}
        there={machinesToMoveTo(workLocationSession, state.sessions, bots, window.oyakata.platform)} sentTo={state.settings?.conversationMachines ?? []} onSent={(machine) => update((s) => noteConversationSent(s, machine))}
        onTrust={trustAnswered} onClose={() => setWorkLocationSession(null)} onMade={({ tree, emptySubmodules }) => {
          noteEmptySubmodules(workLocationSession.id, emptySubmodules)
          setUpWorktree(stateRef, update, workLocationSession.id, tree, workLocationSession.cwd)
        }} onRestart={async (cwd, goesOn) => {
        const now = stateRef.current?.sessions.find((s) => s.id === workLocationSession.id)
        if (now && !now.archived) await terminals.continueInChat({ ...now, cwd, ...goesOn })
      }} />}
      {(creatingBot || editingBot) && (
        <BotDialog key={editingBot?.id ?? 'new'} bot={editingBot ?? undefined} vendor={defaultVendor(state.settings)} commandFor={(vendor) => vendorCommand(state.settings, vendor)}
          onClose={() => {
            setCreatingBot(false)
            setEditingBot(null)
          }}
          onSchedule={(bot) => {
            setEditingBot(null)
            openScheduled(`${NEW_FOR_BOT}${bot.id}`)
          }}
          onSaved={(bot) => {
            if (editingBot) {
              const before = editingBot
              setEditingBot(null)
              update((s) => withBotSettings(s, before, bot))
              return
            }
            setCreatingBot(false)
            openBot(bot.id, bot)
          }} />
      )}
      {computerFor !== null && (
        <OtherComputerDialog computers={state.settings?.otherComputers ?? []} onClose={() => setComputerFor(null)}
          onOpen={(id, link) => {
            setComputerFor(null)
            openComputer(id, link, computerFor)
          }}
          onForget={forgetComputer} />
      )}
      {overlay === 'shortcuts' && <ShortcutSheet choices={state.settings?.shortcutKeys} onChoose={(shortcutKeys) => update((s) => updateSettings(s, { shortcutKeys }))} onClearUnread={window.oyakata.clearUnread} onClose={() => setOverlay(null)} />}
      {overlay === 'resources' && (
        <SessionResources
          sessions={state.sessions}
          statuses={statuses}
          onClose={() => setOverlay(null)}
          onShowSession={(id) => {
            setOverlay(null)
            showSessionRef.current(id)
          }}
        />
      )}
      {linkMenu && <TerminalLinkMenu
        {...linkMenu}
        onPreviewHtml={(path) => previewHtmlBeside(path, linkTerminalId)}
        keepUrlMenuOnCopy={!!linkTerminalId}
        onOpenBrowser={linkMenu.fromChat && linkMenu.link.kind === 'url' ? (url) => openPage(url, true, focusedId, true) : undefined}
        chatSession={linkMenu.link.sessionId || shownHere}
        chatFolder={sessionsById.get(linkMenu.link.sessionId || shownHere || '')?.cwd}
        onQuickCommands={linkTerminalId ? () => setQuickCommandsTarget({ sessionId: linkTerminalId, x: linkMenu.x, y: linkMenu.y, mode: 'insert' }) : undefined}
        onClose={closeLinkMenu}
      />}
      {quickCommandsTarget && quickCommandsSession && quickCommandsFolder && (
        <QuickCommandsMenu
          key={`${quickCommandsSession.id}:${quickCommandsFolder}:${quickCommandsTarget.mode}`}
          target={quickCommandsTarget}
          folder={quickCommandsFolder}
          commands={quickCommandsFor(state.settings, quickCommandsFolder, window.oyakata.platform)}
          previewFolder={quickCommandsTarget.mode === 'run' && showsChat(quickCommandsSession) ? quickCommandsSession.cwd : undefined}
          onPreview={(preview, trust) => {
            const sessionId = quickCommandsSession.id
            const pane = paneHolding(wb.layout, sessionId)
            if (!pane) return false
            if ('url' in preview) {
              openPage(preview.url, true, pane.id)
              return true
            }
            const id = newId('s')
            if (trust) terminals.trustFolderHere(trust)
            terminals.prepareCommandShell(id, {
              preview: preview.id,
              ...(trust ? { trusted: true } : {}),
              onStarted: (url) => {
                const startedAt = Date.now()
                setCommandPreviews((was) => [...was, { sessionId, shellId: id, workbenchId: wb.id, name: preview.name, url, startedAt }])
              },
            })
            update((s) => shellBeside(s, sessionId, { title: preview.name, id, asTab: true })?.state ?? s)
            setFocusedPaneId(pane.id)
            return true
          }}
          onUse={(command) => {
            const sessionId = quickCommandsSession.id
            if (quickCommandsTarget.mode === 'insert') return terminals.pasteWithoutSending(sessionId, command.command)
            const pane = paneHolding(wb.layout, sessionId)
            if (!pane) return false
            const id = newId('s')
            terminals.prepareCommandShell(id, setupLaunch(command.command, window.oyakata.platform, shellLaunch(state.settings)))
            update((s) => shellBeside(s, sessionId, { title: command.name, id, asTab: true })?.state ?? s)
            if (command.previewUrl && showsChat(quickCommandsSession)) {
              const preview = { sessionId, shellId: id, workbenchId: wb.id, name: command.name, url: command.previewUrl, startedAt: Date.now() }
              setCommandPreviews((was) => [...was, preview])
            }
            setFocusedPaneId(pane.id)
            return true
          }}
          onSave={(existingId, command) => {
            const id = existingId ?? newId('quick')
            update((s) => existingId && !s.settings?.quickCommands?.[id] ? s : setQuickCommand(s, id, command))
          }}
          onDelete={(id) => update((s) => setQuickCommand(s, id))}
          terminalOutput={quickCommandsTarget.mode === 'insert' ? {
            copyRecent: () => terminals.copyRecentOutput(quickCommandsSession.id),
            selectAll: () => terminals.selectTerminalOutput(quickCommandsSession.id),
            jumpToLatest: () => terminals.jumpToTerminalLatest(quickCommandsSession.id),
          } : undefined}
          onClose={closeQuickCommands}
        />
      )}
      {(overlay === 'jump' || overlay === 'activity') && (
        <JumpPalette
          state={state}
          statusOf={listedStatusOf}
          currentSessionId={shownHere}
          currentFolder={shownSession && !shownSession.draft ? shownSession.cwd : undefined}
          initialQuery={paletteQuery}
          activityOnly={overlay === 'activity'}
          turns={turnCount}
          onYourTurn={() => setOverlay('turn')}
          pullRequestOf={pullRequestOf}
          openTabs={panesOf(wb.layout).flatMap((pane) => tabsOf(pane).flatMap((id) => {
            const file = isFileTab(id) ? fileTabPath(id) : isHtmlPreviewTab(id) ? htmlPreviewPath(id) : null
            if (file) return [{ id, paneId: pane.id, title: file.split(/[\\/]/).pop() || file, detail: file }]
            const page = isWebTab(id) ? pagesById.get(webTabPage(id)) : undefined
            return page?.url ? [{ id, paneId: pane.id, title: page.title || page.url, detail: page.url }] : []
          }))}
          onOpenTab={paneProps.onActivate}
          onJump={jumpTo}
          botWorkbenches={botWorkbenchIds(bots)}
          elsewhere={elsewhere}
          onWorkbench={openWorkbenchByKeys}
          onCreateWorktree={(cwd, worktreeName) => openNew({ cwd, worktreeName })}
          onOpenWorktree={(cwd) => openNew({ cwd, existingWorktree: true })}
          inApp={historyProps.inApp}
          names={historyProps.names}
          onResume={historyProps.onResume}
          onSearchPast={(query) => { askHistoryFor(query); showSideTab('history') }}
          onClose={closePalette}
        />
      )}
      {overlay === 'turn' && <YourTurn items={turns} asks={itemAsks} ended={itemsEnded} merged={mergedItems} onStartSession={(item) => { setOverlay(null); paneProps.onStartItemSession(item) }} paused={pausedBots} sessions={state.sessions} onOpenSession={(id) => { setOverlay(null); showSessionRef.current(id) }} onOpenAsk={(id, item) => { setOverlay(null); paneProps.onOpenAsk(id, item) }} onSent={(item) => setAnswered((all) => new Map(all).set(item.session.id, item.since))} onOpen={(item) => { setOverlay(null); jumpTo(item) }} onClose={() => setOverlay(null)} />}
      {overlay === 'files' && sideFolder && <QuickOpen folder={sideFolder} initialQuery={paletteQuery}
        onOpen={(path) => openFileTab(path, true)} onClose={closePalette} />}
      {overlay === 'contents' && sideFolder && <FileContentPalette key={sideFolder} folder={sideFolder} onClose={closePalette}
        onOpen={(path, match) => {
          const paneId = openEditorTab(path, true)
          if (paneId) setEditorJump({ path, match, workbenchId: wb.id, paneId })
        }} />}
      <ArchiveCommandDialog />
      <AppLinkDialog />
      <LinkPlaceDialog inApp={state.settings?.browserLinksInApp} open={terminals.openWebLinkIn}
        choose={(browserLinksInApp) => update((s) => updateSettings(s, { browserLinksInApp }))} />
      <ResetCreditDialog />
      {canUndoArchive && (
        <div className="archive-undo">
          <span role="status">{undoNote(archiveUndo)}</span>
          <button type="button" className="mini" onClick={() => {
            setArchiveUndo(null)
            update((s) => undone(s, archiveUndo))
          }}>{t('Undo')}</button>
        </div>
      )}
    </div>
  )
  return <RequestedChangeContext.Provider value={changeToShow}>{view}</RequestedChangeContext.Provider>
}
