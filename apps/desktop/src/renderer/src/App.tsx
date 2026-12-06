import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  activeWorkbench,
  defaultSessionView,
  newSessionView,
  handOffSession,
  shellBeside,
  worktreeSetup,
  githubWorkItem,
  setupLaunch,
  shellLaunch,
  windowsShellPreset,
  trustFolder,
  type WindowsShellPreset,
  quickCommandsFor,
  setQuickCommand,
  removeTaskShell,
  continueInChat,
  continueInTerminal,
  forkCodexChat,
  claudeStreamLiveChange,
  codexTurnOverrides,
  usesCodexAppServer,
  runsChatOnly,
  usesClaudeStream,
  newId,
  projectFolder,
  resumePastConversation,
  sessionOfConversation,
  type PastConversation,
  type OpenChangeRequest,
  closedBrowserPages,
  forgetClosedPages,
  rememberClosedPages,
  isWebTab,
  isScheduledTab,
  SCHEDULED_TAB,
  openBrowserPage,
  browserAddressOrSearch,
  matchingWebAddress,
  setBrowserPage,
  rememberLocalBrowserPage,
  webTabId,
  webTabPage,
  webTabsIn,
  type BrowserPage,
  addDiffNote,
  canSendDiffNote,
  diffNotesMessage,
  setDiffNoteResolved,
  pageNoteTargets,
  pageNotesOf,
  addPageNote,
  editPageNote,
  removePageNotes,
  type PageNote,
  diffNotesOf,
  diffNoteTargets,
  editDiffNote,
  markDiffNotesSent,
  removeDiffNotes,
  addWorkbench,
  closePane,
  evenLayout,
  createInitialState,
  dropSession,
  dropSessionAtEdge,
  findPane,
  folderName,
  activateTab,
  htmlPreviewPath,
  htmlPreviewTabId,
  isHtmlPreviewTab,
  fileTabId,
  fileTabPath,
  isFileTab,
  isPdfFile,
  replaceTab,
  closeEditorTabs,
  closeOtherTabs,
  closeTab,
  archiveSession,
  archivesFinishedPullRequests,
  closeTabsBeside,
  setSessionPinned,
  setSessionUnread,
  unarchiveSession,
  stampArchived,
  unreadCount,
  withAttentionMarks,
  followAgentChange,
  cycleTab,
  moveTab,
  paneHolding,
  tabsOf,
  type JumpItem,
  type SessionWorktree,
  type ShortcutId,
  defaultVendor,
  hasChatView,
  hasLaunchOptions,
  newSessionDefaults,
  resolvedLanguage,
  setLaunchOptions,
  setSessionView,
  type SessionView,
  terminalLook,
  cleanFontFamily,
  editorWordWrap,
  updateSettings,
  vendorCommand,
  vendorEnv,
  agentShown,
  worktreeOptions,
  type LaunchOptions,
  panesOf,
  parseState,
  removeSession,
  moveSession,
  savedState,
  StateFollower,
  worktreeToDelete,
  removeWorkbench,
  renameSession,
  allowsSkippingPermissions,
  launchToStartAfterReading,
  addFileTab,
  workbenchForSession,
  applyCliRequest,
  addStartedSession,
  isFolderIn,
  permissionChoices,
  sessionNewPermission,
  sessionNewRefusal,
  type CliReply,
  type SessionNewRequest,
  type ScheduledTask,
  applyChosenNames,
  applyCodexThreadNames,
  type ClaudeNames,
  resizeSplit,
  setActiveWorkbench,
  wakeWorkbench,
  setPaneSession,
  setVendorSessionId,
  setLaunchParent,
  rewindConversation,
  splitPane,
  updateLayout,
  openDraft,
  pruneDrafts,
  recentFolders,
  startDraft,
  updateDraft,
  pullRequestAsked,
  vendorById,
  sessionsInLayout,
  type AppState,
  type DropSide,
  type LayoutNode,
  type ChatAttachment,
  type PullRequest,
  type PullRequestCheck,
  type Session,
  type Workbench,
  type MobileAct,
  type SessionMailAct,
  type SessionCommandAct,
  type SessionStatus,
  type VendorId,
} from '@oyakata/core'
import { insidePath, setCustomAgents, type FileLinkPosition } from '@oyakata/core'
import * as terminals from './terminalPool'
import { setChatTerminal } from './chatTerminal'
import { CodexWorktreeDialog } from './codexWorktree'
import { isCompacting } from './compacting'
import { OPEN_CHIP_EVENT, setSkippingAllowed } from './agents'
import type { WorktreeChoiceValue } from './newSession'
import { useAppShortcuts } from './appMenu'
import { setShortcutChoices } from './shortcutChoices'
import { SessionResources } from './sessionResources'
import { FileContentPalette, JumpPalette, QuickOpen, ShortcutSheet } from './palettes'
import { ConversationVisits } from './conversationVisits'
import { BrowserLayer } from './browser'
import { OPEN_IN_BROWSER_EVENT } from './browserOpen'
import { togglePagePick, type PageNotesActions } from './pageNotes'
import { pathsOf, TerminalLinkMenu } from './terminalSearch'
import { QuickCommandsMenu, type QuickCommandsTarget } from './quickCommandsMenu'
import { openPdf, OPEN_CHAT_EDITOR_EVENT, OPEN_PDF_EVENT, type OpenChatEditor } from './files'
import { setLanguage, systemLanguage, t } from './i18n'
import type { RewindRequest } from './chat'
import { cycleTranscriptView, keptChatViews, restoreChatViews } from './chatViewState'
import { addToChatDraft, insertChatReference } from './chatDraft'
import { attachDroppedFiles } from './draftAttachments'
import { UsageBar } from './usage'
import { buildHandoff } from './handoff'
import { startAgentRenames } from './agentRename'
import { ImageViewer } from './imageViewer'
import { RequestedChangeContext } from './requestedChange'
import { RightSidebar, sideWidth, toggleSide, toggleSideTab, useSide } from './rightSidebar'
import { hasFileEdits, setEditorFinalNewline } from './editorDocument'
import { EditorJumpContext, setEditorLook, type EditorJump } from './fileEditor'
import type { DraftWorktreeAttempt } from './newSession'
import { useAppearance } from './appearance'
import { useArchiveFinishedPullRequests } from './archiveFinished'
import { canStopCommandPreview, CHECKS_RUNNING_LOOK_MS, closeFileTabs, countBadge, fileList, openPullRequests, PULL_REQUEST_LOOK_MS, removeQuestion, sessionFolder, showsChat, STATE_SEND_MS, wakesOnOpen, WORKTREE_LOOK_MS, type CommandPreview } from './appHelpers'
import { loadSidebarWidth, SidebarResizer, TopBar } from './chrome'
import type { ContinueIn, DragSource, NewTabSearch } from './appTypes'
import { Sidebar } from './sidebar'
import { LayoutView, markPanesShown, Pane } from './pane'

// The chat view talks to the terminals drawn in this window.
setChatTerminal(terminals)

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [archiveUndo, setArchiveUndo] = useState<{ sessions: Session[]; at: number } | null>(null)
  useEffect(() => {
    if (!archiveUndo) return
    const timeout = window.setTimeout(() => setArchiveUndo(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [archiveUndo])
  const canUndoArchive = archiveUndo && state?.sessions.some((session) =>
    session.archived && session.archivedAt === archiveUndo.at && archiveUndo.sessions.some((before) => before.id === session.id),
  )
  const [statuses, setStatuses] = useState<Record<string, SessionStatus>>({})
  const [worktreeAttempts, setWorktreeAttempts] = useState<ReadonlyMap<string, DraftWorktreeAttempt>>(() => new Map())
  const [worktreeDraft, setWorktreeDraft] = useState<{ id: string; name: string }>()
  // Sessions a rewind is under way for (see onRewind): one at a time each.
  const rewinding = useRef(new Set<string>())
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null)
  const [jumpArrival, setJumpArrival] = useState<{ id: string; count: number } | null>(null)
  useEffect(() => {
    if (!jumpArrival) return
    const timeout = window.setTimeout(() => setJumpArrival(null), 1000)
    return () => window.clearTimeout(timeout)
  }, [jumpArrival])
  const recentChats = useRef(new Map<string, string[]>()).current
  // The task chosen on the scheduled tasks' page (see scheduled.tsx); kept while its tab is closed.
  const [scheduledChosen, setScheduledChosen] = useState<string | null>(null)
  const [cliChanges, setCliChanges] = useState<ReadonlyMap<string, OpenChangeRequest>>(() => new Map())
  const [drag, setDrag] = useState<DragSource | null>(null)
  // The outer edge of the layout a dragged tab is over: there it makes a pane across the whole layout.
  const [edgeOver, setEdgeOver] = useState<'left' | 'right' | 'top' | 'bottom' | null>(null)
  useEffect(() => {
    if (!drag) setEdgeOver(null)
  }, [drag])
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth)
  const side = useSide()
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
  const [showSettings, setShowSettings] = useState(false)
  const [codexWorktreeSession, setCodexWorktreeSession] = useState<Session | null>(null)
  const [overlay, setOverlay] = useState<'shortcuts' | 'jump' | 'files' | 'contents' | 'activity' | 'resources' | null>(null)
  const [paletteQuery, setPaletteQuery] = useState('')
  const closePalette = () => { setPaletteQuery(''); setOverlay(null) }
  // A notification was clicked: show its session (set below, once the state is loaded).
  const showSessionRef = useRef<(id: string, highlight?: boolean) => void>(() => {})
  // A session to show (a notification clicked, a conversation opened from the command line), until
  // the state has it: the main process may add it just before it asks, and the page shows the state
  // it has drawn.
  const [toShow, setToShow] = useState<{ id: string; highlight: boolean } | null>(null)
  useEffect(() => window.oyakata.onNotificationClick((id, highlight) => setToShow({ id, highlight: highlight === true })), [])
  // The main process keeps these views in memory while the window is folded to its icon.
  const [visits] = useState(() => new ConversationVisits())
  useEffect(() => window.oyakata.onFoldAsked(() => window.oyakata.folded({
    chats: keptChatViews(),
    visits: visits.snapshot(),
    focusedPaneId,
  })), [focusedPaneId, visits])
  // The session being searched (Ctrl+F); `n` counts the requests, to put the keyboard back in the box.
  const [search, setSearch] = useState<{ sessionId: string; n: number } | null>(null)
  const [linkMenu, setLinkMenu] = useState<{ link: terminals.TerminalLink; x: number; y: number; terminalSessionId?: string; fromChat?: boolean; fileActions?: readonly { label: string; run: () => void }[] } | null>(null)
  const [quickCommandsTarget, setQuickCommandsTarget] = useState<QuickCommandsTarget | null>(null)
  // A preview belongs to the conversation that launched the shell, in this window only.
  const [commandPreviews, setCommandPreviews] = useState<CommandPreview[]>([])
  const previewSessions = state?.sessions
  useEffect(() => window.oyakata.onExit((id) => {
    setCommandPreviews((was) => was.some((preview) => preview.shellId === id) ? was.filter((preview) => preview.shellId !== id) : was)
  }), [])
  useEffect(() => {
    if (!previewSessions) return
    setCommandPreviews((was) => {
      if (!was.length) return was
      const live = new Set(previewSessions.filter((session) => !session.archived).map((session) => session.id))
      const kept = was.filter((preview) => live.has(preview.sessionId) && live.has(preview.shellId))
      return kept.length === was.length ? was : kept
    })
  }, [previewSessions])
  const stopCommandPreview = async (preview: CommandPreview) => {
    if (!canStopCommandPreview(preview)) return
    setCommandPreviews((was) => was.map((item) => item.shellId === preview.shellId ? { ...item, stop: 'stopping' } : item))
    const stopped = await window.oyakata.stopProcess(preview.shellId).catch(() => false)
    if (stopped) {
      terminals.dispose(preview.shellId)
      update((s) => removeTaskShell(s, preview.shellId))
    }
    setCommandPreviews((was) => stopped
      ? was.filter((item) => item.shellId !== preview.shellId)
      : was.map((item) => item.shellId === preview.shellId ? { ...item, stop: 'failed' } : item))
  }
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
        if (!terminals.workingByHooks().length) return window.oyakata.answerQuit(true)
        await window.oyakata.quitAsking()
        window.oyakata.answerQuit(terminals.agreeToStopWork())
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

  // The state is the main process's, and each window shows it: loaded once, then each change
  // made here goes to it as a patch at once (a burst of changes once), and the changes other
  // windows make come from it (see core's StateFollower). A page loaded after one was folded (its
  // window closed to its icon a while) first takes back where each chat was being read.
  const follower = useRef<StateFollower<unknown> | null>(null)
  // The workbenches other windows show: choosing one brings that window to the front.
  const [elsewhere, setElsewhere] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    void window.oyakata.workbenchesElsewhere().then((ids) => setElsewhere(new Set(ids)))
    return window.oyakata.onWorkbenchesElsewhere((ids) => setElsewhere(new Set(ids)))
  }, [])
  useEffect(() => {
    const kept = window.oyakata.foldedView().catch(() => null)
    void Promise.all([window.oyakata.loadState(), kept]).then(([raw, value]) => {
      const read = parseState(raw, { drafts: true })
      const view = value as { chats?: unknown; visits?: unknown; focusedPaneId?: unknown } | null
      if (view) {
        restoreChatViews(view.chats)
        visits.restore(view.visits)
        const paneId = view.focusedPaneId
        // Restore focus before recording what is shown, so the first pane does not make a new visit.
        if (read && typeof paneId === 'string' && findPane(activeWorkbench(read).layout, paneId)) setFocusedPaneId(paneId)
      }
      // A session host left running ends the terminals of sessions this state does not have; a
      // state that could not be read says nothing about them.
      if (read) window.oyakata.keepOnlySessions(read.sessions.map((s) => s.id))
      follower.current = new StateFollower<unknown>(read ? raw : null)
      setState(read ?? createInitialState())
    })
  }, [visits])
  useEffect(() => {
    const offApplied = window.oyakata.onStateApplied((n) => follower.current?.applied(n))
    const offPatched = window.oyakata.onStatePatched((patch, n) => {
      // Worked out once, though React may ask again for the same state.
      let done: { from: AppState; to: AppState } | null = null
      setState((s) => {
        const f = follower.current
        if (!s || !f) return s
        if (done?.from === s) return done.to
        const to = parseState(f.received(patch, n, savedState(s)), { drafts: true }) ?? s
        done = { from: s, to }
        return to
      })
    })
    return () => {
      offApplied()
      offPatched()
    }
  }, [])
  useEffect(() => {
    if (!state) return
    const timer = setTimeout(() => {
      const out = follower.current?.sending(savedState(state))
      if (out) window.oyakata.sendStatePatch(out.n, out.patch)
    }, STATE_SEND_MS)
    return () => clearTimeout(timer)
  }, [state])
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
    if (!toShow || !state?.sessions.some((s) => s.id === toShow.id)) return
    setToShow(null)
    showSessionRef.current(toShow.id, toShow.highlight)
  }, [toShow, state])
  // A New session page whose tab or pane was closed leaves nothing behind.
  const update = useCallback((fn: (s: AppState) => AppState) => setState((s) => (s ? pruneDrafts(fn(s)) : s)), [])
  // A new worktree's setup command, when its project has one: run in a shell beside the session
  // that works there (see terminals.runSetup).
  const setUpWorktree = (sessionId: string, tree: SessionWorktree, from?: string) => {
    const settings = stateRef.current?.settings
    const setup = worktreeSetup(settings, from ? [tree.root, from] : [tree.root], window.oyakata.platform)
    if (!setup) return
    const shellId = newId('s')
    const launch = setupLaunch(setup.command, window.oyakata.platform, shellLaunch(settings))
    terminals.runSetup(sessionId, shellId, { ...launch, worktree: tree }, setup.wait === true)
    update((s) => shellBeside(s, sessionId, { title: t('Setup: {branch}', { branch: tree.branch }), id: shellId })?.state ?? s)
  }
  // Succeeded: its shell has nothing more to show.
  useEffect(
    () =>
      terminals.onSetupDone((shellId) => {
        terminals.dispose(shellId)
        update((s) => removeTaskShell(s, shellId))
      }),
    [update],
  )
  // Sessions' folders that are not there: a worktree taken away outside the app (`git worktree
  // remove`), a folder moved or renamed, a drive not connected. Looked for at the start,
  // whenever the window comes back to the front, and every few seconds.
  const [goneFolders, setGoneFolders] = useState<ReadonlySet<string>>(new Set())
  const folderPaths = state ? [...new Set(state.sessions.flatMap((s) => (s.draft || s.archived ? [] : [sessionFolder(s)])))].sort().join('\n') : ''
  useEffect(() => {
    const paths = folderPaths ? folderPaths.split('\n') : []
    let live = true
    // One look at a time; none while the window is hidden (it looks again when it comes back).
    let looking = false
    const look = () => {
      if (looking || document.hidden) return
      looking = true
      void window.oyakata.missingFolders(paths).then((gone) => {
        looking = false
        if (!live) return
        setGoneFolders((before) => (before.size === gone.length && gone.every((g) => before.has(g)) ? before : new Set(gone)))
      })
    }
    look()
    if (!paths.length) return
    const timer = setInterval(look, WORKTREE_LOOK_MS)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    const stop = terminals.onStatus((_id, status) => status === 'exited' && look())
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
      stop()
    }
  }, [folderPaths])
  const folderGone = useCallback((s: Session) => !s.draft && goneFolders.has(sessionFolder(s)), [goneFolders])
  // A session whose folder comes back (a drive connected again, a folder put back) starts
  // again, as it would have: its start was refused while the folder was not there.
  const wasGone = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const before = wasGone.current
    wasGone.current = goneFolders
    if (!state) return
    for (const s of state.sessions) {
      if (!s.draft && !s.archived && before.has(sessionFolder(s)) && !goneFolders.has(sessionFolder(s)) && terminals.refusedForMissingFolder(s.id) && terminals.looksAfter(s.id)) terminals.restart(s)
    }
    // Only when the folders found missing change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goneFolders])
  // The pull requests of the sessions' branches (sessions in a worktree, which know their branch):
  // looked up at the start, every two minutes and when the window comes back, never while hidden.
  const [pulls, setPulls] = useState<Record<string, Record<string, PullRequest>>>({})
  const readChecksRef = useRef<(items: { root: string; number: number }[]) => void>(() => {})
  const pullRoots = state ? [...new Set(state.sessions.flatMap((s) => (s.worktree?.branch && !s.draft ? [s.worktree.root] : [])))].sort().join('\n') : ''
  useEffect(() => {
    if (!pullRoots) return
    const roots = pullRoots.split('\n')
    let live = true
    let last = 0
    const look = (force: boolean) => {
      if (document.hidden || (!force && Date.now() - last < PULL_REQUEST_LOOK_MS)) return
      last = Date.now()
      void window.oyakata.pullRequests(roots).then((found) => {
        if (!live) return
        setPulls(found)
        // With them, the checks of the open ones (only those of sessions' branches).
        readChecksRef.current(openPullRequests(stateRef.current?.sessions ?? [], found))
      })
    }
    look(true)
    const timer = setInterval(() => look(false), PULL_REQUEST_LOOK_MS)
    const onBack = () => look(false)
    window.addEventListener('focus', onBack)
    document.addEventListener('visibilitychange', onBack)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', onBack)
      document.removeEventListener('visibilitychange', onBack)
    }
  }, [pullRoots])
  const pullRequestOf = useCallback((s: Session) => (s.worktree?.branch ? pulls[s.worktree.root]?.[s.worktree.branch] : undefined), [pulls])
  // The checks (CI) of the open ones, read with them; while some run and the session is shown in a
  // pane here, every minute too. Never while the window is hidden.
  const [checks, setChecks] = useState<Record<string, PullRequestCheck[]>>({})
  const readChecks = useCallback((items: { root: string; number: number }[]) => {
    if (items.length) void window.oyakata.pullRequestChecks(items).then((found) => setChecks((before) => ({ ...before, ...found })))
  }, [])
  const checksOf = useCallback((s: Session) => {
    const pr = pullRequestOf(s)
    return pr && s.worktree ? checks[`${s.worktree.root}\n${pr.number}`] : undefined
  }, [pullRequestOf, checks])
  const shownHereIds = state ? new Set(panesOf(activeWorkbench(state).layout).flatMap((pane) => (pane.sessionId ? [pane.sessionId] : []))) : new Set<string>()
  const runningChecks = state
    ? openPullRequests(state.sessions, pulls, shownHereIds)
        .map((i) => `${i.root}\n${i.number}`)
        .filter((key) => checks[key]?.some((c) => c.state === 'pending'))
        .sort()
        .join('\t')
    : ''
  readChecksRef.current = readChecks
  useEffect(() => {
    if (!runningChecks) return
    const items = runningChecks.split('\t').map((key) => ({ root: key.slice(0, key.lastIndexOf('\n')), number: Number(key.slice(key.lastIndexOf('\n') + 1)) }))
    const timer = setInterval(() => {
      if (!document.hidden) readChecks(items)
    }, CHECKS_RUNNING_LOOK_MS)
    return () => clearInterval(timer)
  }, [runningChecks, readChecks])
  // Each session's status, as where it runs keeps it. What a change calls for (unread, the
  // computer's notification, "Last updated") is decided by the main process (see main/attention.ts).
  useEffect(() => terminals.onStatus((id, status) => setStatuses((prev) => ({ ...prev, [id]: status }))), [])
  // The unread marks and each session's last activity, as the main process keeps them.
  useEffect(() => window.oyakata.onAttention((marks) => update((s) => withAttentionMarks(s, marks))), [update])
  useAppearance(state?.settings, state !== null)
  const editorFont = cleanFontFamily(state?.settings?.editorFontFamily) ?? terminalLook(state?.settings).fontFamily
  const editorWrap = editorWordWrap(state?.settings)
  const editorMinimap = state?.settings?.editorMinimap === true
  const editorFinalNewline = state?.settings?.editorFinalNewline === true
  useEffect(() => {
    setEditorLook({ fontFamily: editorFont, wordWrap: editorWrap, minimap: editorMinimap }, () => update((s) => updateSettings(s, { editorWordWrap: !editorWordWrap(s.settings) })))
  }, [editorFont, editorWrap, editorMinimap, update])
  useEffect(() => { setEditorFinalNewline(editorFinalNewline) }, [editorFinalNewline])
  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font', editorFont)
  }, [editorFont])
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

  // Remember each session's vendor conversation so the next launch resumes it.
  const stateRef = useRef<AppState | null>(null)
  stateRef.current = state
  // The browser pages whose tab was closed, to open again (Ctrl+Shift+T). Kept in memory only: not saved.
  const closedPages = useRef<{ seen: BrowserPage[] | undefined; list: string[] }>({ seen: undefined, list: [] })
  const browserPagesNow = state?.browserPages
  useEffect(() => {
    const kept = closedPages.current
    const closed = closedBrowserPages(kept.seen, browserPagesNow)
    if (closed.length) kept.list = rememberClosedPages(kept.list, closed)
    kept.seen = browserPagesNow
  }, [browserPagesNow])
  useEffect(() => {
    setWorktreeAttempts((current) => {
      if (!current.size) return current
      const drafts = new Set(state?.sessions.filter((s) => s.draft).map((s) => s.id))
      if ([...current.keys()].every((id) => drafts.has(id))) return current
      return new Map([...current].filter(([id]) => drafts.has(id)))
    })
  }, [state?.sessions])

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
    terminals.setFolderTrustSaver((folder) => update((s) => trustFolder(s, folder)))
    terminals.setSessionsSource(() => stateRef.current?.sessions ?? [])
    return terminals.onVendorSession((id, vendorSessionId) => update((s) => setVendorSessionId(s, id, vendorSessionId)))
  }, [update])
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
    void window.oyakata.workbenchesElsewhere().then((elsewhere) => {
      const s = stateRef.current
      if (!s) return
      const shown = new Set([s.activeWorkbenchId, ...elsewhere])
      const first = s.workbenches.find((w) => shown.has(w.id))?.id === s.activeWorkbenchId
      const mine = s.workbenches.filter((w) => w.id === s.activeWorkbenchId || (first && !shown.has(w.id)))
      const byId = new Map(s.sessions.map((x) => [x.id, x]))
      const ids = [...new Set(mine.filter(wakesOnOpen).flatMap((w) => sessionsInLayout(w.layout)))]
      terminals.startInTurn(ids.flatMap((id) => byId.get(id) ?? []))
    })
    // Once, when the state is first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  // Started no looser than chosen: its options say what it started with.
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
        const next = session ? followAgentChange(session.launch, before, info) : null
        if (next) update((s) => setLaunchOptions(s, id, next))
      }),
    [update],
  )
  // A scheduled task's runs the main process asked this window to start (see scheduledTasks.ts).
  useEffect(() => {
    let taking = false
    const take = async () => {
      if (taking) return
      taking = true
      try {
        for (;;) {
          const starts = await window.oyakata.scheduledStarts()
          if (!starts.length) break
          for (const s of starts) {
            const result = await startScheduledRef.current(s.task).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
            window.oyakata.scheduledStarted(s.n, result)
          }
        }
      } finally {
        taking = false
      }
    }
    void take()
    return window.oyakata.onScheduledWaiting(() => void take())
  }, [])
  const startScheduledRef = useRef<(task: ScheduledTask) => Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>>(async () => ({ ok: false, error: 'The app is still loading' }))
  /**
   * A scheduled task's run: a new session in its folder (in a new worktree if it asks for one),
   * with the task's options, listed (in no pane, so nothing shown changes), unread, and started at
   * once with the task's prompt. Said by the computer too when the window is not in front.
   */
  startScheduledRef.current = async (task) => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const current = stateRef.current
    if (!current) return { ok: false, error: 'The app is still loading' }
    if ((await window.oyakata.missingFolders([task.cwd])).length) return { ok: false, error: `The folder is not there: ${task.cwd}` }
    let cwd = task.cwd
    let worktree: SessionWorktree | undefined
    if (task.worktree) {
      const made = await window.oyakata.createWorktree(cwd, worktreeOptions(stateRef.current?.settings))
      if (!made.ok) return { ok: false, error: `Could not create the worktree: ${made.error}` }
      worktree = { root: made.root, path: made.path, branch: made.branch }
      cwd = made.cwd
    } else {
      worktree = (await window.oyakata.worktreeOf(cwd)) ?? undefined
    }
    const wantedWith = (settings: AppState['settings']) => ({ ...newSessionDefaults(settings, task.vendor), ...task.launch })
    const launch =
      task.vendor === 'shell'
        ? undefined
        : await launchToStartAfterReading(
            task.vendor,
            () => window.oyakata.defaultPermission(task.vendor, cwd),
            () => ({ settings: (stateRef.current ?? current).settings, launch: wantedWith((stateRef.current ?? current).settings) }),
          )
    const view = newSessionView(current.settings, task.vendor)
    const input = { id: newId('s'), vendor: task.vendor, cwd, title: task.name, launch, worktree, now: Date.now(), view }
    const { session } = addStartedSession(stateRef.current ?? current, '', input)
    update((s) => addStartedSession(s, '', input).state)
    window.oyakata.setUnread(session.id, true)
    if (task.worktree && worktree) setUpWorktree(session.id, worktree, task.cwd)
    terminals.startHidden(session)
    terminals.sendWhenReady(session.id, task.prompt, undefined, { vendor: task.vendor, attachments: [] })
    if (!document.hasFocus()) {
      window.oyakata.notify({ sessionId: session.id, title: t('Scheduled: {name}', { name: task.name }), body: t('Started in {folder}', { folder: folderName(cwd) }) })
    }
    return { ok: true, sessionId: session.id }
  }
  // A page for the app's browser, asked for by a link's menu or by a page opening a window.
  const openPageRef = useRef<(url: string, reuse?: boolean) => void>(() => {})
  const openChatEditorRef = useRef<(file: OpenChatEditor) => void>(() => {})
  const previewTerminalHtmlRef = useRef<(link: terminals.TerminalLink) => void>(() => {})
  useEffect(() => {
    const asked = (e: Event) => openPageRef.current(String((e as CustomEvent).detail ?? ''), true)
    const pdf = (e: Event) => openPageRef.current(String((e as CustomEvent).detail ?? ''), true)
    window.addEventListener(OPEN_IN_BROWSER_EVENT, asked)
    window.addEventListener(OPEN_PDF_EVENT, pdf)
    const chatFile = (e: Event) => {
      openChatEditorRef.current((e as CustomEvent<OpenChatEditor>).detail)
    }
    window.addEventListener(OPEN_CHAT_EDITOR_EVENT, chatFile)
    const htmlLink = (e: Event) => previewTerminalHtmlRef.current((e as CustomEvent<terminals.TerminalLink>).detail)
    window.addEventListener(terminals.PREVIEW_HTML_LINK_EVENT, htmlLink)
    const off = window.oyakata.onBrowserOpen((url) => openPageRef.current(url))
    const offReopen = window.oyakata.onBrowserReopen(() => shortcutActions.reopenClosedPage?.())
    return () => {
      window.removeEventListener(OPEN_IN_BROWSER_EVENT, asked)
      window.removeEventListener(OPEN_PDF_EVENT, pdf)
      window.removeEventListener(OPEN_CHAT_EDITOR_EVENT, chatFile)
      window.removeEventListener(terminals.PREVIEW_HTML_LINK_EVENT, htmlLink)
      off()
      offReopen()
    }
  }, [])
  // What a phone asked this window to do in a session's terminal: send a message, type keys, or
  // stop (Esc), as the chat here does. A session not drawn here is taken up first, unseen.
  useEffect(() => {
    let taking = false
    const take = async () => {
      if (taking) return
      taking = true
      try {
        for (;;) {
          const acts = await window.oyakata.phoneActs()
          if (!acts.length) break
          for (const a of acts) {
            const since = Date.now()
            // A message from another session not typed in: the main process is told why (see typeMail).
            const report = (done: boolean | 'unsure') => {
              const why = done === false && a.act.kind === 'mail' ? (terminals.mailNotTypedWhy(a.sessionId, since) ?? 'drawing') : undefined
              window.oyakata.phoneActDone(a.n, done, why)
            }
            const doing = doPhoneAct(a.sessionId, a.act).catch(() => false as const)
            // One typed into Claude Code's turn under way is done once seen sent, which may take
            // minutes (a screen of its own over its input box): the acts after it go meanwhile.
            if (a.act.kind === 'mail' && a.act.midTurn) void doing.then(report)
            else report(await doing)
          }
        }
      } finally {
        taking = false
      }
    }
    void take()
    return window.oyakata.onPhoneActsWaiting(() => void take())
  }, [])
  const doPhoneAct = async (sessionId: string, act: MobileAct | SessionMailAct | SessionCommandAct): Promise<boolean | 'unsure'> => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    for (let i = 0; i < 100 && !stateRef.current; i++) await wait(100)
    const session = stateRef.current?.sessions.find((s) => s.id === sessionId)
    if (!session) return false
    // Drawn here or not, it may only now be taking the terminal up (a window just made again).
    if (!terminals.drawsHere(sessionId)) terminals.startHidden(session)
    for (let i = 0; i < 100 && (!terminals.drawsHere(sessionId) || terminals.statusOf(sessionId) === 'not-started'); i++) await wait(100)
    if (!terminals.drawsHere(sessionId)) return false
    if (act.kind === 'escape') {
      terminals.sendEscape(sessionId)
      return true
    }
    if (act.kind === 'keys') return terminals.typeKeys(sessionId, act.steps)
    // A message from another session (`oyakata session send`): only if the agent is at rest now, or
    // (Claude Code at work) into the turn under way, its input box free.
    if (act.kind === 'mail') return terminals.typeMail(sessionId, act.text, session.vendor, act.midTurn === true, act.checkOnly === true)
    // Its /compact, asked from another session (`oyakata session compact`): only if the agent is at rest now.
    if (act.kind === 'command') return terminals.typeAgentCommand(sessionId, act.text, session.vendor)
    return terminals.sendMessage(sessionId, act.text, session.vendor)
  }
  // `oyakata session rename` and `oyakata workbench rename`, run inside a session.
  useEffect(
    () =>
      window.oyakata.onCliRequest((id, sessionId, request) => {
        if (request.kind === 'session-new') {
          void startFromCliRef.current(request, sessionId).then(
            (reply) => window.oyakata.answerCli(id, reply),
            (e: unknown) => window.oyakata.answerCli(id, { ok: false, message: `oyakata: the session could not be started (${e instanceof Error ? e.message : String(e)})` }),
          )
          return
        }
        const current = stateRef.current
        if (!current) return window.oyakata.answerCli(id, { ok: false, message: 'oyakata: the app is still loading' })
        if (request.kind === 'open') {
          const { reply } = addFileTab(current, sessionId, request.file)
          if (reply.ok) update((s) => addFileTab(s, sessionId, request.file).state)
          return window.oyakata.answerCli(id, reply)
        }
        if (request.kind === 'open-change' || request.kind === 'open-changed-files') {
          const session = current.sessions.find((s) => s.id === sessionId && s.cwd === request.folder)
          if (!session || !workbenchForSession(current, sessionId)) {
            return window.oyakata.answerCli(id, { ok: false, message: 'oyakata: no workbench shows this session in that folder' })
          }
          if (request.kind === 'open-change') {
            setCliChanges((pending) => new Map(pending).set(sessionId, request))
            const result = { path: request.file.path, scope: request.scope }
            const message = request.json ? JSON.stringify(result) : `Prepared the ${request.scope} diff for ${request.file.path} in Changes`
            return window.oyakata.answerCli(id, { ok: true, message })
          }
          if (request.files.length > 0) {
            update((s) => request.files.reduceRight((next, file) => addFileTab(next, sessionId, file).state, s))
          }
          const result = { files: request.files, more: request.more }
          const message = request.json ? JSON.stringify(result) : request.files.length === 0
            ? 'No changed files to open'
            : `${request.files.length} changed file(s) available as tabs${request.more ? ' (more files remain)' : ''}`
          return window.oyakata.answerCli(id, { ok: true, message })
        }
        const now = Date.now()
        const { reply } = applyCliRequest(current, sessionId, request, now)
        if (reply.ok) update((s) => applyCliRequest(s, sessionId, request, now).state)
        window.oyakata.answerCli(id, reply)
      }),
    [update],
  )
  // `oyakata session new`: who started a session lately (for the limit on how many), and the handler.
  const recentStarts = useRef<{ at: number; by: string }[]>([]).current
  const startFromCliRef = useRef<(request: SessionNewRequest, callerId: string) => Promise<CliReply>>(async () => ({ ok: false, message: 'oyakata: the app is still loading' }))
  /**
   * A session started from another (`oyakata session new`): checked against the rules (how many
   * lately, how loose), made in its folder (in a new worktree, or one there already), added as a
   * tab beside its caller without changing what is shown, unread, and started at once.
   */
  startFromCliRef.current = async (request, callerId) => {
    const current = stateRef.current
    if (!current) return { ok: false, message: 'oyakata: the app is still loading' }
    const caller = current.sessions.find((s) => s.id === callerId)
    if (!caller) return { ok: false, message: 'oyakata: this session is no longer in the app' }
    const at = Date.now()
    const refusal = sessionNewRefusal(recentStarts, callerId, at)
    if (refusal) return { ok: false, message: refusal }
    // Counted at once, before anything is waited for, so requests sent together each see the
    // others; taken back when no session comes of it.
    const mark = { at, by: callerId }
    recentStarts.splice(0, recentStarts.length, ...recentStarts.filter((r) => at - r.at < 60_000), mark)
    let started = false
    try {
      // An agent read as ended leaves the shell it ran in: whatever runs the command there now
      // is not the agent (the shell itself also says so; see CLI_AGENT_ENDED_VAR).
      const asked = terminals.statusOf(callerId) === 'exited' ? { ...request, callerEnded: true as const } : request
      const reply = await startFromCli(asked, caller, current)
      started = reply.ok
      return reply
    } finally {
      const counted = recentStarts.indexOf(mark)
      if (!started && counted >= 0) recentStarts.splice(counted, 1)
    }
  }
  /** Makes and starts the session `oyakata session new` asked for, once it may (see startFromCliRef). */
  const startFromCli = async (request: SessionNewRequest, caller: Session, current: AppState): Promise<CliReply> => {
    const callerId = caller.id
    const vendor = request.agent
    // A report is typed into the caller: in a shell, it would run as a command.
    if (request.report && caller.vendor === 'shell') return { ok: false, message: 'oyakata: --report tells an agent; this session is a shell' }
    const defaults = newSessionDefaults(current.settings, vendor)
    // Each agent's own default, as its settings set it: the caller's runs in it when none was
    // chosen, and the new one starts in it when the app passes none.
    const [callerDefault, startedDefault] = await Promise.all([
      window.oyakata.defaultPermission(caller.vendor, caller.cwd),
      window.oyakata.defaultPermission(vendor, request.cwd ?? caller.cwd),
    ])
    const permission = sessionNewPermission(caller, request, defaults, { caller: callerDefault, started: startedDefault }, allowsSkippingPermissions(current.settings))
    if ('error' in permission) return { ok: false, message: permission.error }
    let cwd = request.cwd ?? caller.cwd
    // One given with --cwd was found there already; the caller's own may have gone since.
    if ((await window.oyakata.missingFolders([cwd])).length) return { ok: false, message: `oyakata: the folder is not there: ${cwd}` }
    let worktree: SessionWorktree | undefined
    if (request.worktree === 'new') {
      const made = await window.oyakata.createWorktree(cwd, worktreeOptions(stateRef.current?.settings))
      if (!made.ok) return { ok: false, message: `oyakata: the worktree could not be made: ${made.error}` }
      worktree = { root: made.root, path: made.path, branch: made.branch }
      cwd = made.cwd
    } else if (request.worktree) {
      const want = request.worktree
      const list = await window.oyakata.listWorktrees(cwd)
      const found = list?.worktrees.find((w) => folderName(w.path) === want || (isFolderIn(want, w.path) && isFolderIn(w.path, want)))
      if (!list || !found) {
        const there = list?.worktrees.map((w) => folderName(w.path)).join(', ')
        return { ok: false, message: `oyakata: no worktree "${want}" in the repository of ${cwd}${there ? ` (there are: ${there})` : ''}` }
      }
      worktree = { root: list.root, path: found.path, branch: found.branch, existing: true }
      cwd = found.path
    } else {
      // A folder in a worktree there already: kept as such, never deleted with the session.
      worktree = (await window.oyakata.worktreeOf(cwd)) ?? undefined
    }
    // Decided again on the settings as they are now and the agent's own default where it runs: a worktree
    // is another folder, and the settings may have changed while all this was read.
    const ranIn = vendor === 'shell' ? {} : await window.oyakata.defaultPermission(vendor, cwd)
    // Everything else is taken now, after the last wait, from one state.
    const latest = stateRef.current ?? current
    const latestDefaults = newSessionDefaults(latest.settings, vendor)
    const finalPermission = sessionNewPermission(caller, request, latestDefaults, { caller: callerDefault, started: ranIn }, allowsSkippingPermissions(latest.settings))
    if ('error' in finalPermission) {
      // A worktree made for this request is not left behind. Taken away without discarding anything: work
      // written in it since stays (and says so); the branch goes only if git finds it merged, so commits made on it stay.
      if (request.worktree === 'new' && worktree) {
        const removed = await window.oyakata.removeWorktree(worktree.root, worktree.path, worktree.branch)
        if (!removed.ok) return { ok: false, message: `${finalPermission.error} (the worktree made for it is still there: ${worktree.path})` }
        // Only the branch stays: git did not find it merged, so it holds commits (or something else is on it).
        if (removed.branch === 'kept-unmerged') return { ok: false, message: `${finalPermission.error} (its branch ${worktree.branch} was kept: it is not merged)` }
      }
      return { ok: false, message: finalPermission.error }
    }
    const launch = vendor === 'shell' ? undefined : { ...latestDefaults, ...(finalPermission.permission ? { permission: finalPermission.permission } : {}) }
    const view = newSessionView(latest.settings, vendor, request.view)
    const input = { id: newId('s'), vendor, cwd, title: request.name, launch, worktree, now: Date.now(), view }
    const { session } = addStartedSession(stateRef.current ?? current, callerId, input)
    update((s) => addStartedSession(s, callerId, input).state)
    // Unread until it is looked at: the main process keeps the mark.
    window.oyakata.setUnread(session.id, true)
    if (request.worktree === 'new' && worktree) setUpWorktree(session.id, worktree, request.cwd ?? caller.cwd)
    terminals.startHidden(session)
    if (request.message) terminals.sendWhenReady(session.id, request.message, undefined, { vendor, attachments: [] })
    // Seen at once in the window (an unread tab and row); from elsewhere, said by the computer too.
    if (!document.hasFocus()) {
      window.oyakata.notify({ sessionId: session.id, title: t('{caller} started {title}', { caller: caller.title, title: session.title }), body: t('In {folder}', { folder: folderName(cwd) }) })
    }
    const mode = launch?.permission ? permissionChoices(vendor).find((c) => c.id === launch.permission)?.label : undefined
    const where = worktree ? (worktree.existing ? `, in the worktree ${folderName(worktree.path)}` : `, in a new worktree ${folderName(worktree.path)} (branch ${worktree.branch})`) : ''
    const how = [vendorById(vendor).label, mode].filter(Boolean).join(', ')
    const reports = request.report ? '; it tells this session each time it finishes a turn or waits for a person' : ''
    return { ok: true, message: `Started "${session.title}" (${how}) in ${cwd}${where}${finalPermission.note ? `; ${finalPermission.note}` : ''}${reports}`, started: session.id }
  }
  // Names given with Claude Code's `/rename` show on the tab (the later of that and the command wins).
  const [claudeNames, setClaudeNames] = useState<ClaudeNames>({ chosen: [], current: [] })
  const claudeNamesRef = useRef(claudeNames)
  claudeNamesRef.current = claudeNames
  useEffect(() => {
    void window.oyakata.claudeNames().then(setClaudeNames)
    return window.oyakata.onClaudeNames(setClaudeNames)
  }, [])
  // Also when a session learns its conversation ID, after the names arrived.
  const conversationKey = state?.sessions.map((s) => s.vendorSessionId ?? '').join(',')
  useEffect(() => {
    if (conversationKey !== undefined) update((s) => applyChosenNames(s, claudeNames.chosen))
  }, [claudeNames, conversationKey, update])
  const [codexNames, setCodexNames] = useState<[string, string][]>([])
  useEffect(() => {
    let received = false
    const off = window.oyakata.onCodexNames((names) => {
      received = true
      setCodexNames(names)
    })
    void window.oyakata.codexNames().then((names) => { if (!received) setCodexNames(names) })
    return () => { received = true; off() }
  }, [])
  useEffect(() => {
    if (conversationKey !== undefined) update((s) => applyCodexThreadNames(s, codexNames))
  }, [codexNames, conversationKey, update])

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
  const activePane = active ? (focusedPaneId && findPane(active.layout, focusedPaneId)) || panesOf(active.layout)[0]! : null
  const activeId = active?.id
  const conversationId = state?.sessions.find((s) => s.id === activePane?.sessionId &&
    s.vendor !== 'shell' && !s.draft && !s.archived)?.id
  useLayoutEffect(() => {
    if (activeId && conversationId) visits.record(activeId, conversationId)
  }, [activeId, conversationId, visits])
  // The first time the app is opened (no work saved before), the new session page is opened, with
  // which agents are ready to use: a first session is one step away. Once; closing it puts it off.
  // (openNew is made below, once the state is there.)
  const openNewRef = useRef<(() => void) | null>(null)
  const firstRunAsked = useRef(false)
  const shown = !!state && !!activePane
  useEffect(() => {
    if (!shown || firstRunAsked.current) return
    firstRunAsked.current = true
    void window.oyakata.firstRun().then((first) => {
      if (!first || stateRef.current?.sessions.length || !openNewRef.current) return
      openNewRef.current()
      void window.oyakata.firstRunSeen()
    })
  }, [shown])

  const archiveFinishedRef = useRef<(sessions: Session[]) => void>(() => {})
  useArchiveFinishedPullRequests({ enabled: archivesFinishedPullRequests(state?.settings), sessions: state?.sessions, pullRequestOf, statusOf: terminals.statusOf, mayBeWorking: terminals.mayBeWorking, archive: (sessions) => archiveFinishedRef.current(sessions) })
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
  const shownPages = webTabsIn(wb.layout).flatMap((id) => pagesById.get(webTabPage(id)) ?? [])
  const focusedId = activePane.id
  const changeLayout = (fn: (layout: LayoutNode) => LayoutNode) => update((s) => updateLayout(s, wb.id, fn))
  const dropAtEdge = (side: 'left' | 'right' | 'top' | 'bottom') => {
    if (!drag) return
    const placed = dropSessionAtEdge(wb.layout, drag.sessionId, side, drag.fromPaneId)
    if (placed.layout !== wb.layout) {
      changeLayout((l) => (l === wb.layout ? placed.layout : dropSessionAtEdge(l, drag.sessionId, side, drag.fromPaneId).layout))
      setFocusedPaneId(placed.paneId)
    }
    setDrag(null)
  }
  const closeFromLayout = (fn: (layout: LayoutNode) => LayoutNode) => {
    closeFileTabs(() => stateRef.current, wb.id, () => update((s) => forgetClosedPages(updateLayout(s, wb.id, fn))), fn)
  }
  /**
   * Gives the keyboard to a session a key just showed: its chat's message box when it shows
   * as a chat (its terminal is hidden then), else its terminal.
   */
  const focusView = (id: string) =>
    setTimeout(() => {
      const box = document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(id)}"] .composer-box textarea`)
      if (box && !box.disabled) box.focus()
      else terminals.focusSession(id)
    }, 0)
  const tabKind = (id: string) => {
    if (isFileTab(id)) return 'file'
    if (isHtmlPreviewTab(id)) return 'preview'
    if (isWebTab(id)) return 'browser'
    if (isScheduledTab(id)) return 'scheduled'
    const session = sessionsById.get(id)
    if (!session || session.draft) return 'draft'
    return showsChat(session) ? 'chat' : 'terminal'
  }
  const switchWorkbench = (id: string) => {
    if (elsewhere.has(id)) return window.oyakata.openWindow(id)
    update((s) => setActiveWorkbench(s, id))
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
  const referenceFile = (path: string) => {
    if (!linkedChat) return undefined
    const relative = pathsOf(path, sessionFolder(linkedChat)).relative
    if (!relative) return undefined
    return (first: number, last: number) => {
      const range = first === last ? `L${first}` : `L${first}-${last}`
      insertChatReference(linkedChat.id, `@${relative.replaceAll('\\', '/')}#${range}`)
      goTo(linkedChat.id, wb.id)
    }
  }
  // The right sidebar shows the folder of the pane in use: of a session started, and there.
  /** The session's folder a file is in (the innermost), to watch it while the file is open. */
  const folderOfFile = (path: string): string | null => {
    const lower = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase()
    const file = path.toLowerCase()
    const holding = state.sessions.map((s) => s.cwd).filter((cwd) => cwd && (file.startsWith(`${lower(cwd)}\\`) || file.startsWith(`${lower(cwd)}/`)))
    return holding.sort((a, b) => b.length - a.length)[0] ?? null
  }
  // (A file shown: the session's folder it is in.)
  const sideFolder =
    shownHere && isHtmlPreviewTab(shownHere) ? folderOfFile(htmlPreviewPath(shownHere))
      : shownHere && isFileTab(shownHere) ? folderOfFile(fileTabPath(shownHere))
      : shownSession && !shownSession.draft && !folderGone(shownSession) ? shownSession.cwd : null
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
  /**
   * Sends notes for an agent (on a diff, on a page) to a session as one message, with any files.
   * Running here: sent at once. Else taken up (unseen when not shown), and sent once its agent has
   * drawn its prompt. Whether it went.
   */
  const deliverNotes = async (targetId: string, text: string, attachments: readonly ChatAttachment[] = []) => {
    const session = stateRef.current?.sessions.find((s) => s.id === targetId)
    if (!session) return false
    const status = terminals.statusOf(targetId)
    return terminals.drawsHere(targetId) && status !== 'not-started' && status !== 'exited'
      ? terminals.sendMessage(targetId, text, session.vendor, attachments)
      : await new Promise<boolean>((done) => {
          if (!terminals.drawsHere(targetId)) terminals.startHidden(session)
          terminals.sendWhenReady(targetId, text, done, { vendor: session.vendor, attachments })
        })
  }
  // Notes on parts of web pages, kept with the state; they go to an agent: the one in use first,
  // then those shown here. A page let go takes its notes (forgetClosedPages).
  const pageNotesSending: PageNotesActions = {
    notesOf: (pageId: string) => pageNotesOf(state, pageId),
    add: (note: PageNote) => update((s) => addPageNote(s, note)),
    edit: (id: string, body: string) => update((s) => editPageNote(s, id, body)),
    remove: (ids: readonly string[]) => update((s) => removePageNotes(s, ids)),
    targets: pageNoteTargets(state, shownSession && !shownSession.draft ? shownSession.id : null, new Set(sessionsInLayout(wb.layout))).map((s) => ({
      id: s.id,
      title: s.title,
      vendor: s.vendor,
      status: statuses[s.id] ?? terminals.statusOf(s.id),
    })),
    send: deliverNotes,
  }
  // Notes on the folder's changes, for an agent: kept with the state, sent together as one message.
  const sideNotes = sideFolder
    ? {
        notes: diffNotesOf(state, sideFolder),
        targets: diffNoteTargets(state, sideFolder, shownSession?.id ?? null).map((s) => ({
          id: s.id,
          title: s.title,
          vendor: s.vendor,
          status: statuses[s.id] ?? terminals.statusOf(s.id),
        })),
        add: (note: Omit<Parameters<typeof addDiffNote>[1], 'folder'>) => update((s) => addDiffNote(s, { ...note, folder: sideFolder })),
        edit: (id: string, body: string) => update((s) => editDiffNote(s, id, body)),
        resolve: (id: string, resolved: boolean) => update((s) => setDiffNoteResolved(s, id, resolved)),
        remove: (ids: readonly string[]) => update((s) => removeDiffNotes(s, ids)),
        send: async (targetId: string, ids: readonly string[]) => {
          const chosen = new Set(ids)
          const notes = diffNotesOf(stateRef.current ?? state, sideFolder).filter((n) => chosen.has(n.id) && canSendDiffNote(n))
          if (!notes.length) return false
          const sent = await deliverNotes(targetId, diffNotesMessage(notes))
          if (sent) update((s) => markDiffNotesSent(s, notes.map((n) => n.id)))
          return sent
        },
        copy: (ids: readonly string[]) => {
          const chosen = new Set(ids)
          window.oyakata.copyText(diffNotesMessage(diffNotesOf(state, sideFolder).filter((n) => chosen.has(n.id))))
        },
      }
    : undefined
  const previewHtmlBeside = (path: string, sessionId?: string) => {
    const tab = htmlPreviewTabId(path)
    const holder = paneHolding(wb.layout, tab)
    if (holder) {
      changeLayout(layout => activateTab(layout, holder.id, tab))
      setFocusedPaneId(holder.id)
      return
    }
    const sourceId = (sessionId && paneHolding(wb.layout, sessionId)?.id) || focusedId
    const placed = splitPane(wb.layout, sourceId, 'right', tab)
    changeLayout(layout => layout === wb.layout ? placed.layout : splitPane(layout, sourceId, 'right', tab).layout)
    setFocusedPaneId(placed.paneId)
  }
  /**
   * Opens a file as a tab: where it is open already, else in the pane in use, in the place of a
   * file only looked at there. `keep` (a double press) keeps it; else it is only looked at until
   * it is edited.
   */
  const openEditorTab = (path: string, keep: boolean) => {
    const id = fileTabId(path)
    const holder = paneHolding(wb.layout, id)
    const target = holder ?? findPane(wb.layout, focusedId)
    if (!target) return
    const shown = target.sessionId
    if (holder) changeLayout((l) => activateTab(l, holder.id, id))
    else if (shown && isFileTab(shown) && previewFiles.has(shown)) changeLayout((l) => replaceTab(l, target.id, shown, id))
    else changeLayout((l) => setPaneSession(l, target.id, id))
    setFocusedPaneId(target.id)
    setPreviewFiles((was) => {
      const next = new Set(was)
      if (!holder && shown && isFileTab(shown) && was.has(shown)) next.delete(shown)
      if (keep) next.delete(id)
      else if (!holder) next.add(id)
      return next
    })
    return target.id
  }
  const openFileTab = (path: string, keep: boolean, position?: FileLinkPosition) => {
    if (isPdfFile(path)) {
      void openPdf(path).then((opened) => { if (!opened) openEditorTab(path, keep) })
    } else {
      const paneId = openEditorTab(path, keep)
      if (position && paneId) setEditorJump({ path, position, workbenchId: wb.id, paneId })
    }
  }
  openChatEditorRef.current = ({ editorPath: path, origin, position }) => {
    // File checks can finish after the person has switched to another conversation or workbench.
    if (origin.workbenchId !== wb.id || origin.paneId !== focusedId || findPane(wb.layout, focusedId)?.sessionId !== origin.sessionId) return
    if (!position && /\.html?$/i.test(path)) previewHtmlBeside(path)
    else {
      const paneId = openEditorTab(path, false)
      setEditorJump(position && paneId ? { path, position, workbenchId: wb.id, paneId } : null)
    }
  }
  // A terminal's HTML link, modifier-clicked: shown beside the session when it is in its folder,
  // else opened as any file is.
  previewTerminalHtmlRef.current = (link) => {
    const absolute = /^([a-z]:[\\/]|[\\/])/i.test(link.target) ? link.target : `${(link.cwd ?? '').replace(/[\\/]+$/, '')}/${link.target}`
    const { relative } = pathsOf(absolute, link.cwd)
    if (relative && insidePath(relative)) previewHtmlBeside(absolute, link.sessionId)
    else terminals.openTerminalLink(link)
  }
  /** A file only looked at becomes one kept open (edited, or pressed twice). */
  const keepFile = (id: string) =>
    setPreviewFiles((was) => {
      if (!was.has(id)) return was
      const next = new Set(was)
      next.delete(id)
      return next
    })
  /** Shows a session's changes in the right sidebar (its pane in use), or hides them. */
  const toggleChangesOf = (sessionId: string) => {
    const holder = paneHolding(wb.layout, sessionId)
    if (holder) setFocusedPaneId(holder.id)
    toggleSideTab('changes')
  }

  /**
   * Opens the New session page: in a given pane (its ＋, as a new tab), or else
   * where openDraft puts it. The folder is the one asked for, else the pane's
   * own session's folder, else the most recent one.
   */
  const openNew = (opts: { paneId?: string; cwd?: string; worktreeName?: string; existingWorktree?: boolean; vendor?: VendorId } = {}) => {
    const fromPane = opts.paneId ? findPane(wb.layout, opts.paneId) : null
    const paneCwd = fromPane?.sessionId ? sessionsById.get(fromPane.sessionId)?.cwd : undefined
    const vendor = opts.vendor ?? defaultVendor(state.settings)
    const input = {
      vendor,
      launch: newSessionDefaults(state.settings, vendor),
      cwd: opts.cwd ?? (paneCwd || undefined),
      fallbackCwd: recentFolders(state.sessions)[0],
      preservedDrafts: new Set(worktreeAttempts.keys()),
      paneId: opts.paneId,
      focusedPaneId: focusedId,
    }
    const id = newId('s')
    const opened = openDraft(state, input, id)
    const worktreeName = opts.worktreeName
    if (worktreeName) setWorktreeDraft({ id: opened.session.id, name: worktreeName })
    else if (opts.existingWorktree) setWorktreeDraft((draft) => draft?.id === opened.session.id ? undefined : draft)
    update((s) => {
      const draft = openDraft(s, input, id)
      return worktreeName || opts.existingWorktree
        ? updateDraft(draft.state, draft.session.id, { useWorktree: !!worktreeName })
        : draft.state
    })
    const holder = paneHolding(activeWorkbench(opened.state).layout, opened.session.id)
    if (holder) setFocusedPaneId(holder.id)
  }
  openNewRef.current = openNew
  const folders = recentFolders(state.sessions)
  const keepWorktreeAttempt = (id: string, attempt?: DraftWorktreeAttempt) => {
    setWorktreeAttempts((before) => {
      const after = new Map(before)
      if (attempt) after.set(id, attempt)
      else after.delete(id)
      return after
    })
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
                <button className="mini" onClick={() => openPage(preview.url, true, paneId)}>{t('Open in browser')}</button>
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
    sessionsById,
    folders,
    onNewHere: (paneId: string) => openNew({ paneId }),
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
    defaultSessionView: defaultSessionView(state.settings),
    worktreeAttempts,
    worktreeDraft,
    defaultSessionAgent: defaultVendor(state.settings),
    onDraftVendor: (session: Session, vendor: VendorId) =>
      update((s) => updateDraft(s, session.id, { vendor, launch: newSessionDefaults(s.settings, vendor) })),
    onSetDefaultAgent: (vendor: VendorId) => update((s) => updateSettings(s, { defaultVendor: vendor })),
    onDraftFolder: (session: Session, cwd: string) => update((s) => updateDraft(s, session.id, { cwd })),
    onDraftOptions: (session: Session, launch: LaunchOptions) => update((s) => updateDraft(s, session.id, { launch })),
    onDraftWorktree: (session: Session, on: boolean) => update((s) => updateDraft(s, session.id, { useWorktree: on })),
    onDraftStart: async (session: Session, message: string, view: SessionView, attachments: DraftWorktreeAttempt['attachments'], useWorktree: boolean, choice?: WorktreeChoiceValue): Promise<string | null> => {
      if (!session.cwd) return null
      // In a worktree of its own: made first, and the session runs there. A failure is said on the page.
      let worktree: (SessionWorktree & { cwd: string }) | undefined
      if (useWorktree) {
        const typedLink = choice?.githubLink?.trim()
        const pullRequest = choice?.mode === 'pullRequest' ? pullRequestAsked(choice.pullRequest) : null
        const pullRequestUrl = pullRequest?.repo ? `https://github.com/${pullRequest.repo}/pull/${pullRequest.number}` : undefined
        const link = githubWorkItem(typedLink || pullRequestUrl)
        if (typedLink && !link) return t('Enter a GitHub issue or PR URL.')
        // On a branch that is there (worked on as it is), or on a new one.
        if (choice?.mode === 'branch' && !choice.branch) return t('Choose the branch to work on.')
        if (choice?.mode === 'pullRequest' && !pullRequest) return t('Enter a pull request number (#42) or URL.')
        const chosen = choice?.mode === 'branch'
          ? { branch: choice.branch }
          : choice?.mode === 'pullRequest'
            ? { pullRequest: choice.pullRequest }
            : { name: choice?.name, from: choice?.from, commit: choice?.commit }
        if (worktreeAttempts.get(session.id)?.creating) return null
        const attempt = { message, view, attachments, choice, creating: true }
        keepWorktreeAttempt(session.id, attempt)
        const made = await window.oyakata.createWorktree(session.cwd, { ...worktreeOptions(stateRef.current?.settings), ...chosen })
          .catch(() => ({ ok: false, error: 'Could not create the worktree.' } as const))
        // Closing the draft cancels the launch, even if Git has already begun making the checkout.
        if (!stateRef.current?.sessions.some((s) => s.id === session.id && s.draft)) {
          if (made.ok) void window.oyakata.removeWorktree(made.root, made.path, made.branch, { dropBranch: true })
          return null
        }
        if (!made.ok) {
          const error = t(made.error)
          keepWorktreeAttempt(session.id, { ...attempt, creating: false, error })
          return error
        }
        keepWorktreeAttempt(session.id)
        worktree = { cwd: made.cwd, root: made.root, path: made.path, branch: made.branch, ...(made.keepsBranch ? { keepsBranch: true as const } : {}) }
        if (link) worktree.githubLink = link.url
      } else {
        // A folder in a worktree there already: the session keeps which repository and branch it is
        // (it never deletes that worktree).
        const found = await window.oyakata.worktreeOf(session.cwd)
        if (found) worktree = { ...found, cwd: session.cwd }
      }
      // With running without asking forbidden, an agent that starts in that mode by itself is told one.

      const pinned = await launchToStartAfterReading(
        session.vendor,
        () => window.oyakata.defaultPermission(session.vendor, worktree?.cwd ?? session.cwd),
        () => ({ settings: stateRef.current?.settings, launch: stateRef.current?.sessions.find((s) => s.id === session.id)?.launch }),
      )
      if (pinned !== stateRef.current?.sessions.find((s) => s.id === session.id)?.launch) update((s) => updateDraft(s, session.id, { launch: pinned }))
      update((s) => startDraft(s, session.id, { message, view, worktree }))
      if (session.launch?.model) window.oyakata.rememberModel(session.vendor, session.launch.model)
      // Before the pane draws the session, so one that waits for it does not start first.
      if (useWorktree && worktree) setUpWorktree(session.id, worktree, session.cwd)
      // The first message, with its attached files, goes in once the agent has started and gone quiet.
      if (message.trim() || attachments.length) terminals.sendWhenReady(session.id, message, undefined, { vendor: session.vendor, attachments })
      else setTimeout(() => terminals.focusSession(session.id), 0)
      return null
    },
    onDraftCancel: (session: Session) => update((s) => removeSession(s, session.id)),
    folderGone,
    onRemove: (session: Session) => {
      if (confirm(removeQuestion(state, session))) void removeWithWorktree(session.id)
    },
    onMakeWorktreeAgain: async (session: Session): Promise<string | null> => {
      const tree = session.worktree
      if (!tree) return null
      const made = await window.oyakata.makeWorktreeAgain(tree.root, tree.path, tree.branch)
      if (!made.ok) return made.error
      setUpWorktree(session.id, tree)
      // Its folder is back: the session starts again, as for any folder that comes back.
      setGoneFolders((before) => {
        const next = new Set(before)
        next.delete(sessionFolder(session))
        return next
      })
      return null
    },
    onMoveFolder: (session: Session) =>
      void window.oyakata.pickFolder().then((cwd) => {
        if (!cwd) return
        update((s) => moveSession(s, session.id, cwd))
        // Its start was refused while the folder was not there: it starts now, in the new one.
        terminals.restart({ ...session, cwd })
      }),
    statusOf: (id: string) => statuses[id] ?? terminals.statusOf(id),
    focusedId,
    drag,
    onFocus: setFocusedPaneId,
    onDragStart: setDrag,
    onDragEnd: () => setDrag(null),
    onDrop: (targetPaneId: string, side: DropSide) => {
      if (drag) changeLayout((l) => dropSession(l, drag.sessionId, targetPaneId, side, drag.fromPaneId))
      setFocusedPaneId(targetPaneId)
      setDrag(null)
    },
    onSplit: (paneId: string, side: 'right' | 'bottom') => {
      // Worked out from the layout on screen, so the new pane is known now and takes the focus
      // (React may run an update later, which left the focus behind on a split by keys).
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
    onCloseTab: (paneId: string, sessionId: string) => closeFromLayout((l) => closeTab(l, paneId, sessionId)),
    onTabDrop: (paneId: string, index: number) => {
      if (drag) changeLayout((l) => moveTab(l, drag.sessionId, paneId, index))
      setFocusedPaneId(paneId)
      setDrag(null)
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
    onResize: (splitId: string, index: number, delta: number) => changeLayout((l) => resizeSplit(l, splitId, index, delta)),
    onHandOff: async (session: Session, vendor: VendorId) => {
      // The brief is read first, so the new session is opened with everything it needs.
      const text = await buildHandoff(session)
      const id = newId('s')
      update((s) => handOffSession(s, session.id, vendor, id)?.state ?? s)
      terminals.sendWhenReady(id, text)
    },
    // In its own terminal where it has one; else in a shell beside its chat.
    onSetupRetry: (sessionId: string) => terminals.retrySetup(sessionId),
    onSetupSkip: (sessionId: string) => terminals.startWithoutSetup(sessionId),
    onQuickCommands: (sessionId: string, at: { x: number; y: number }) => setQuickCommandsTarget({ sessionId, ...at, mode: 'run' }),
    onSignIn: (session: Session) => {
      if (!runsChatOnly(session)) {
        update((s) => setSessionView(s, session.id, 'terminal'))
        terminals.signInHere(session)
        setTimeout(() => terminals.focusSession(session.id), 0)
        return
      }
      const id = newId('s')
      const title = t('Sign in to {agent}', { agent: vendorById(session.vendor).label })
      update((s) => shellBeside(s, session.id, { title, id })?.state ?? s)
      terminals.signInBeside(session, id, vendorCommand(state.settings, session.vendor))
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
    onRewind: async (session: Session, req: RewindRequest): Promise<string | null> => {
      // As things are now, not as when the menu opened: a turn begun since is never stopped by a
      // rewind. And one rewind at a time for a session.
      const now = terminals.statusOf(session.id)
      if (now === 'working' || now === 'needs-approval' || now === 'background' || rewinding.current.has(session.id)) return t('Available when the chat is idle')
        if (req.vendor === 'codex') {
          if (isCompacting(session.id)) return t('Available when the chat is idle')
          const current = stateRef.current
          if (!current || current.sessions.find((s) => s.id === session.id)?.vendorSessionId !== session.vendorSessionId) return null
          const id = newId('s')
          const title = t('{title} (fork)', { title: session.title })
          if (req.text.trim()) addToChatDraft(id, req.text)
          update((s) => forkCodexChat(s, session.id, title, id, req.beforeTurn)?.state ?? s)
          return null
        }
        const moved = rewindConversation({ ...createInitialState(), sessions: [session] }, session.id, req.after).sessions[0]
        if (!moved || moved === session || !session.vendorSessionId) return null
      const conversation = session.vendorSessionId
      rewinding.current.add(session.id)
      try {
        if (req.mode !== 'conversation') {
          // Its files are put back only once it has really stopped: never under a running agent.
          // Nor is it started again while the old one may still run: Restart, in the pane's header, does.
          if (!(await window.oyakata.stopProcess(session.id))) {
            return t('The session did not stop in time, so its files were not put back. Once it has, restart it from the pane header.')
          }
          const settings = stateRef.current?.settings
          const res = await window.oyakata.rewindClaudeFiles({
            command: vendorCommand(settings, session.vendor),
            cwd: session.cwd,
            env: vendorEnv(settings, session.vendor),
            conversation,
            messageId: req.messageId,
          })
          if (!res.ok) {
            void terminals.continueInChat(session)
            return res.output || t('The files could not be put back.')
          }
          if (req.mode === 'code') {
            void terminals.continueInChat(session)
            return null
          }
        }
        update((s) => rewindConversation(s, session.id, req.after))
        if (req.text.trim()) addToChatDraft(session.id, req.text)
        void terminals.continueInChat(moved)
        return null
      } finally {
        rewinding.current.delete(session.id)
      }
    },
    onStartFresh: (session: Session) => {
      update((s) => setVendorSessionId(s, session.id, null))
      terminals.restart(session, { fresh: true })
    },
    // Copies a chat-only conversation to a new tab, or continues a terminal session as a chat.
    onContinueIn: (session: Session, form: ContinueIn) => {
      if (form === 'change-worktree') {
        setCodexWorktreeSession(session)
        return
      }
      if (form === 'fork-chat') {
        const title = t('{title} (fork)', { title: session.title })
        update((s) => forkCodexChat(s, session.id, title)?.state ?? s)
        return
      }
      if (form === 'terminal') {
        update((s) => continueInTerminal(s, session.id)?.state ?? s)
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
    onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => {
      update((s) => setLaunchOptions(s, session.id, launch, permissionChosen))
      const next = setLaunchOptions(state, session.id, launch, permissionChosen).sessions.find((s) => s.id === session.id)!
      // A chat-only session takes a new model or permission mode as it runs; it is not started again.
      const live = restart && usesClaudeStream(session) ? claudeStreamLiveChange(session.launch, launch) : null
      if (live) {
        void window.oyakata.streamSetOptions(session.id, live).then((ok) => !ok && terminals.restart(next))
        return
      }
      // A Codex chat takes them with its next turn: starting it again would end the turn under way.
      const nextTurn = restart && usesCodexAppServer(session) ? codexTurnOverrides(session.launch, launch) : null
      if (nextTurn) {
        void window.oyakata.codexSetTurnOptions(session.id, nextTurn).then((ok) => !ok && terminals.restart(next))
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
    pagesById,
    recentLocalPages: wb.recentLocalPages,
    onVisitBrowserAddress: (address: string) => update((s) => rememberLocalBrowserPage(s, wb.id, address)),
    onNewBrowserTab: (paneId: string) => openPage('', false, paneId),
    pageNotes: pageNotesSending,
    onEvenPanes: () => changeLayout((l) => evenLayout(l)),
  }

  showSessionRef.current = (id, highlight = false) => {
    // Archived since it was notified: brought back to the list first, as clicking it in the archive does.
    if (state.sessions.find((s) => s.id === id)?.archived) update((s) => unarchiveSession(s, id))
    const holding = state.workbenches.find((w) => w.id === state.activeWorkbenchId && paneHolding(w.layout, id)) ?? state.workbenches.find((w) => paneHolding(w.layout, id))
    const session = state.sessions.find((s) => s.id === id)
    if (!session) return
    jumpTo({ session, status: statuses[id] ?? terminals.statusOf(id), workbenchId: holding?.id ?? null, workbenchName: holding?.name ?? '' }, highlight)
  }

  const archiveSessions = (sessions: Session[]) => {
    const at = Date.now()
    for (const session of sessions) terminals.dispose(session.id)
    update((s) => sessions.reduce((next, session) => archiveSession(next, session.id, at), s))
    setArchiveUndo({ sessions, at })
  }
  archiveFinishedRef.current = archiveSessions

  const archiveWithWorktree = async (ids: readonly string[]) => {
    if (ids.length > 1) {
      const selected = new Set(ids)
      const sessions = stateRef.current?.sessions.filter((s) => selected.has(s.id) && s.worktree && !s.archived && !s.draft)
      if (sessions?.length && confirm(t('Archive {count} selected sessions? Any running processes stop. Worktree files are kept.', { count: sessions.length }))) {
        archiveSessions(sessions)
      }
      return
    }
    const id = ids[0]
    if (!id) return
    const session = stateRef.current?.sessions.find((s) => s.id === id)
    if (!session || session.archived) return
    const tree = session.worktree
    const dirty = tree && await window.oyakata.worktreeHasChanges(tree.root, tree.path).catch(() => false)
    const current = stateRef.current?.sessions.find((s) => s.id === id)
    if (!current || current.archived || current.worktree?.path !== tree?.path || current.worktree?.root !== tree?.root) return
    const working = terminals.mayBeWorking(id)
    const title = current.title ?? ''
    const changes = t('The worktree of "{title}" has uncommitted changes. Archiving keeps the files.', { title })
    const question = working ? t('"{title}" is working. Archive it anyway? It stops.', { title })
      : t('Archive "{title}"?', { title })
    if ((dirty || working) && !confirm(dirty ? `${changes}\n\n${question}` : question)) return
    archiveSessions([current])
  }

  /**
   * Removes a session (it stops). One in a worktree made for it takes the worktree and its branch
   * with it, unless another session works there. What that would lose (changes not committed, a
   * changed ignored file, commits in no other branch) is asked about first, before anything stops:
   * a no to the changes leaves the session as it was; a no to the commits keeps the branch. Once it
   * has stopped, all is looked at again as it is then (a session handed off from it meanwhile, a
   * commit made while the question was open), and when in doubt the worktree or branch is kept.
   */
  /** Removes the selected sessions one after another; each still asks about its own worktree and changes. */
  const removeSelectedWithWorktrees = async (ids: readonly string[]) => {
    if (!confirm(t('Remove {count} selected sessions? Each one that has a worktree asks before its files go.', { count: ids.length }))) return
    for (const id of ids) await removeWithWorktree(id)
  }

  const removeWithWorktree = async (id: string) => {
    const session = (stateRef.current ?? state).sessions.find((s) => s.id === id)
    if (!session) return
    const first = worktreeToDelete((stateRef.current ?? state).sessions, session)
    if (!first) {
      terminals.dispose(id)
      update((s) => removeSession(s, id))
      return
    }
    const askChanges = (files: string[]) =>
      confirm(t('The worktree of "{title}" has changes that are not committed ({files}). Delete them too?', { title: session.title, files: fileList(files) }))
    // A branch that was there before its worktree stays: nothing is asked about it.
    const askBranch = () => !first.keepsBranch && confirm(t('The branch {branch} has commits that are in no other branch. Delete it anyway?', { branch: first.branch }))
    const before = await window.oyakata.worktreeState(first.root, first.path, first.branch)
    const changed = [...before.changes, ...before.ignored]
    if (changed.length && !askChanges(changed)) return
    const branchAgreed = before.unmerged === true && askBranch()
    // Its process ends first: Windows will not delete a folder in use.
    await terminals.disposeWhenStopped(id)
    // As things are now: another session may have come into the worktree meanwhile.
    const now = stateRef.current
    const tree = now ? worktreeToDelete(now.sessions, now.sessions.find((s) => s.id === id) ?? session) : null
    if (!tree) {
      update((s) => removeSession(s, id))
      return
    }
    const lost = await window.oyakata.worktreeState(tree.root, tree.path, tree.branch)
    const changedNow = [...lost.changes, ...lost.ignored]
    // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
    if (changedNow.some((f) => !changed.includes(f)) && !askChanges(changedNow)) return
    // Committed meanwhile: asked now. Not found out: kept unless git finds it merged.
    const dropBranch = !tree.keepsBranch && (lost.unmerged === false || (lost.unmerged === true && (before.unmerged === true ? branchAgreed : askBranch())))
    let removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: changedNow.length > 0, dropBranch })
    // Changed since it was asked (the agent wrote as it stopped): asked again; a no keeps it, stopped.
    if (!removed.ok && removed.reason === 'changes') {
      const again = await window.oyakata.worktreeState(tree.root, tree.path, tree.branch)
      if (!askChanges([...again.changes, ...again.ignored])) return
      removed = await window.oyakata.removeWorktree(tree.root, tree.path, tree.branch, { discardChanges: true, dropBranch })
    }
    if (!removed.ok) {
      alert(t('The worktree could not be deleted: {error}', { error: removed.reason === 'error' ? (removed.error ?? '') : '' }))
      return
    }
    update((s) => removeSession(s, id))
  }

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
    if (terminals.pasteWithoutSending(s.id, message)) return null
    window.oyakata.copyText(message)
    return t('Its agent is not running: the message was copied, to paste once it runs.')
  }
  const fixChecks = async (s: Session): Promise<string | null> => {
    const pr = pullRequestOf(s)
    if (!pr || !s.worktree) return t('There is no pull request.')
    const made = await window.oyakata.fixChecksText(s.worktree.root, pr.number)
    if (!made.ok) return t(made.error)
    return draftForAgent(s, made.text)
  }

  const updatePullRequestState = async (root: string, branch: string, pr: PullRequest) => {
    const state = pr.state === 'closed' ? 'open' : 'closed'
    const question = state === 'open' ? 'Reopen pull request #{number}?' : 'Close pull request #{number}? The branch will be kept.'
    if (!confirm(`${t(question, { number: pr.number })}\n${pr.url}`)) return
    const reply = await window.oyakata.changePullRequestState(root, branch, pr.url, state).catch(() => ({ ok: false as const, error: 'The GitHub request failed.' }))
    if (!reply.ok) return alert(t(reply.error))
    setPulls((current) => current[root]?.[branch]?.url === pr.url
      ? { ...current, [root]: { ...current[root], [branch]: reply.pullRequest } }
      : current)
    if (state === 'open') readChecks([{ root, number: pr.number }])
  }
  /**
   * A past conversation (from the History tab or the jump palette): shown where a session holds
   * it already (brought back when archived), else resumed in a new session, as a tab of the pane
   * in use.
   */
  const resumeConversation = async (c: PastConversation, view?: 'terminal') => {
    const had = sessionOfConversation(state, c.vendor, c.id)
    if (had && !had.archived) return goTo(had.id, state.workbenches.find((w) => sessionsInLayout(w.layout).includes(had.id))?.id ?? null)
    if (view === 'terminal' && (await window.oyakata.missingFolders([c.cwd])).length) {
      window.alert(t('Its folder is not there.'))
      return
    }
    // In a folder of a worktree there: the session keeps which repository and branch it is (it never deletes that worktree).
    const tree = had ? null : await window.oyakata.worktreeOf(c.cwd).catch(() => null)
    const id = had?.id ?? newId('s')
    update((s) => {
      const r = resumePastConversation(s, { ...c, ...(tree ? { worktree: tree } : {}) }, id, view)
      return r ? updateLayout(r.state, r.state.activeWorkbenchId, (l) => setPaneSession(l, focusedId, r.session.id)) : s
    })
    setFocusedPaneId(focusedId)
    focusView(id)
  }
  // The History tab: the projects of the workbench shown, the project of the pane in use, and the conversations sessions hold.
  const shownProjects = [...new Set(sessionsInLayout(wb.layout).flatMap((id) => {
    const s = sessionsById.get(id)
    return s && !s.draft ? [projectFolder(s)] : []
  }))]
  const historyProps = {
    workbenchFolders: shownProjects,
    projectFolder: shownSession && !shownSession.draft ? projectFolder(shownSession) : sideFolder,
    inApp: new Set(state.sessions.flatMap((s) => (s.vendorSessionId && !s.draft && !s.archived ? [`${s.vendor}:${s.vendorSessionId}`] : []))),
    onResume: (c: PastConversation, view?: 'terminal') => void resumeConversation(c, view),
    commandFor: (vendor: VendorId) => vendorCommand(state.settings, vendor),
  }
  /** Opens an address in the built-in browser, in a pane or beside it. */
  const openPage = (url: string, reuse = false, paneId = focusedId, beside = false) => {
    const id = newId('w')
    const tab = webTabId(id)
    const address = reuse && /^https?:\/\//i.test(url) && URL.canParse(url) ? new URL(url) : null
    // A PDF opened again from the chat or files keeps the viewer and its place in the document.
    const findPage = (layout: LayoutNode, pages: readonly BrowserPage[]) => {
      let found: { pane: string; tab: string } | null = null
      for (const page of pages) {
        if (!page.url || (address ? !matchingWebAddress(page.url, address) : page.url.split('#', 1)[0] !== url)) continue
        const tab = webTabId(page.id)
        const holder = paneHolding(layout, tab)
        if (!holder) continue
        if (!address || holder.id === paneId) return { pane: holder.id, tab }
        if (!found || holder.sessionId === tab) found = { pane: holder.id, tab }
      }
      return found
    }
    const targetPane = (layout: LayoutNode) => {
      if (!address || isWebTab(findPane(layout, paneId)?.sessionId ?? '')) return paneId
      return panesOf(layout).find((pane) => isWebTab(pane.sessionId ?? ''))?.id ?? paneId
    }
    update((s) => {
      if (reuse) {
        const layout = s.workbenches.find((w) => w.id === wb.id)?.layout
        const found = layout && findPage(layout, s.browserPages ?? [])
        if (found) return updateLayout(s, wb.id, (l) => activateTab(l, found.pane, found.tab))
      }
      const opened = openBrowserPage(s, url, id)
      return updateLayout(opened.state, wb.id, (layout) => {
        const target = targetPane(layout)
        return beside && target === paneId && !isWebTab(findPane(layout, target)?.sessionId ?? '')
          ? splitPane(layout, target, 'right', tab).layout
          : setPaneSession(layout, target, tab)
      })
    })
    setFocusedPaneId((reuse ? findPage(wb.layout, shownPages)?.pane : undefined) ?? targetPane(wb.layout))
  }
  openPageRef.current = openPage
  /** Opens the scheduled tasks' page: where it already is in this workbench, else as a tab of the pane in use. */
  const openScheduled = (taskId?: string) => {
    if (taskId !== undefined) setScheduledChosen(taskId)
    const holder = paneHolding(wb.layout, SCHEDULED_TAB)
    changeLayout((l) => (holder ? activateTab(l, holder.id, SCHEDULED_TAB) : setPaneSession(l, focusedId, SCHEDULED_TAB)))
    setFocusedPaneId(holder ? holder.id : focusedId)
  }
  /** Shows a session in a workbench holding it (switching to it), else in the focused pane. */
  const goTo = (id: string, workbenchId: string | null, highlight = false) => {
    const target = state.workbenches.find((w) => w.id === workbenchId) ?? wb
    // Its workbench is in another window: that window comes to the front, and shows it.
    if (target.id !== wb.id && elsewhere.has(target.id)) return window.oyakata.showSessionInWindow(target.id, id, highlight)
    if (highlight) setJumpArrival((last) => ({ id, count: (last?.count ?? 0) + 1 }))
    const holder = paneHolding(target.layout, id)
    update((s) => updateLayout(target.id === s.activeWorkbenchId ? s : setActiveWorkbench(s, target.id), target.id, (l) => (holder ? activateTab(l, holder.id, id) : setPaneSession(l, focusedId, id))))
    setFocusedPaneId(holder ? holder.id : focusedId)
    focusView(id)
  }
  const switchBrowser = () => {
    const panes = panesOf(wb.layout)
    if (shownHere && isWebTab(shownHere)) {
      const earlier = beforeBrowser.get(wb.id)
      beforeBrowser.delete(wb.id)
      if (earlier) {
        const holder = paneHolding(wb.layout, earlier)
        if (holder) return paneProps.onActivate(holder.id, earlier)
      }
      const recent = recentTabs.get(focusedId)?.find((id) => !isWebTab(id) && tabsOf(activePane).includes(id))
      if (recent) return paneProps.onActivate(focusedId, recent)
      const other = panes.find((p) => p.sessionId && !isWebTab(p.sessionId))
      if (other?.sessionId) paneProps.onActivate(other.id, other.sessionId)
      return
    }
    if (shownHere) beforeBrowser.set(wb.id, shownHere)
    else beforeBrowser.delete(wb.id)
    const browserHere = tabsOf(activePane).find(isWebTab)
    if (browserHere) return paneProps.onActivate(focusedId, browserHere)
    const visibleBrowser = panes.find((p) => p.sessionId && isWebTab(p.sessionId))
    if (visibleBrowser?.sessionId) return paneProps.onActivate(visibleBrowser.id, visibleBrowser.sessionId)
    const browser = webTabsIn(wb.layout)[0]
    const holder = browser && paneHolding(wb.layout, browser)
    if (holder) return paneProps.onActivate(holder.id, browser)
    openPage('')
  }
  const removeWorkbenchWithConfirmation = (id: string) => {
    const target = state.workbenches.find((w) => w.id === id)
    if (!target || state.workbenches.length <= 1 ||
        !confirm(t('Remove the workbench "{name}"? Its sessions keep running.', { name: target.name }))) return
    closeFileTabs(() => stateRef.current, id, () => update((s) => removeWorkbench(s, id)))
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
  for (const key of Object.keys(shortcutActions)) delete shortcutActions[key as ShortcutId]
  Object.assign(shortcutActions, {
    newSession: () => openNew(),
    newTerminalTab: shownHere && isWebTab(shownHere)
      ? () => openPage('')
      : shownSession?.cwd && !shownSession.draft && !folderGone(shownSession)
      ? () => paneProps.onOpenShell(focusedId, shownSession.id)
      : undefined,
    // The page closed last comes back as a tab of the pane in use (nothing happens when none was closed).
    reopenClosedPage: () => {
      const url = closedPages.current.list.pop()
      if (url) openPage(url)
    },
    jump: () => setOverlay('jump'),
    annotateBrowser: shownHere && isWebTab(shownHere)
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
      const target = state.workbenches[Number(key) - 1]
      if (target) switchWorkbench(target.id)
    },
    removeHoveredWorkbench: (id?: string) => {
      if (id) removeWorkbenchWithConfirmation(id)
    },
    shortcuts: () => setOverlay('shortcuts'),
    settings: () => setShowSettings(true),
    clearUnread: window.oyakata.clearUnread,
    closeTab: () => {
      if (shownHere && isFileTab(shownHere)) return paneProps.onCloseTab(focusedId, shownHere)
      if (!shownSession) return
      if (shownSession.draft) update((s) => removeSession(s, shownSession.id))
      else changeLayout((l) => closeTab(l, focusedId, shownSession.id))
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
        ? () => setSearch((s) => ({ sessionId: shownSession.id, n: (s?.sessionId === shownSession.id ? s.n : 0) + 1 }))
        : undefined,
    modelMenu: shownSession && !shownSession.draft && !folderGone(shownSession) && hasLaunchOptions(shownSession.vendor)
      ? openChip('model')
      : undefined,
    effortMenu: openChip('effort'),
    permissionMenu: openChip('permission'),
  } satisfies Partial<Record<ShortcutId, (key?: string) => void>>)

  const view = (
    <div className={`app ${drag ? 'dragging' : ''} own-title-bar ${window.oyakata.platform === 'darwin' ? 'mac' : window.oyakata.platform === 'linux' ? 'linux' : ''}`}>
      {wb.color && <div className="window-band" data-color={wb.color} aria-hidden="true" />}
      <TopBar
        state={state}
        update={update}
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        workbench={{ name: wb.name, color: wb.color }}
        onNewSession={() => openNew()}
        onJump={() => setOverlay('jump')}
        onAgentActivity={() => setOverlay('activity')}
        onQuickOpen={sideFolder ? () => setOverlay('files') : undefined}
        onFindFileContents={sideFolder ? () => setOverlay('contents') : undefined}
        onSwitchBrowser={switchBrowser}
        onShortcuts={() => setOverlay('shortcuts')}
        onSessionResources={() => setOverlay('resources')}
      />
      <div className="body" style={{ gridTemplateColumns: side.open ? `${sidebarWidth}px 1fr ${sideWidth(side)}px` : `${sidebarWidth}px 1fr` }}>
        <SidebarResizer width={sidebarWidth} onChange={setSidebarWidth} />
        <Sidebar
          state={state}
          statuses={statuses}
          worktreeAttempts={worktreeAttempts}
          onShowDraft={(id) => showSessionRef.current(id)}
          elsewhere={elsewhere}
          onGoTo={goTo}
          onDropFiles={(id, files, workbenchId) => {
            attachDroppedFiles(id, files)
            if (workbenchId) goTo(id, workbenchId)
            else showSessionRef.current(id)
          }}
          onNew={(cwd) => openNew({ cwd })}
          onScheduled={openScheduled}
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
          onRemoveMany={(ids) => void removeSelectedWithWorktrees(ids)}
          onRemoveWorkbench={removeWorkbenchWithConfirmation}
          onArchive={(ids) => void archiveWithWorktree(ids)}
          onUnarchive={(id) => update((s) => unarchiveSession(s, id))}
          folderGone={folderGone}
          pullRequestOf={pullRequestOf}
          checksOf={checksOf}
          onFixChecks={fixChecks}
          onPullRequestState={updatePullRequestState}
          onDragStart={(id) => setDrag({ sessionId: id, fromPaneId: null })}
          onDragEnd={() => setDrag(null)}
          update={update}
          onNewWorkbench={newWorkbench}
          onSwitchWorkbench={switchWorkbench}
        />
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
        {side.open && <RightSidebar
          folder={sideFolder}
          busy={sideBusy}
          onOpenFile={openFileTab}
          onPreviewHtml={previewHtmlBeside}
          history={historyProps}
          notes={sideNotes}
          onAskToResolve={sideFolder && shownSession && shownSession.vendor !== 'shell' ? (paths) => draftForAgent(shownSession,
            ['Review and resolve the Git conflicts in this checkout.',
              'Use git status to check the operation and inspect the base, current, and incoming versions before editing.',
              'Preserve unrelated changes. Leave the merge or rebase in progress and explain the proposed resolutions.',
              'Conflicting files:', ...paths.map((path) => JSON.stringify(path))].join('\n')) : undefined}
          reviewSessionId={sideFolder && shownSession && usesCodexAppServer(shownSession) ? shownSession.id : undefined}
        />}
        <BrowserLayer pages={shownPages} openPages={state.browserPages} cleanUserAgent={state.settings?.cleanBrowserUserAgent === true} onChange={(id, change) => update((s) => setBrowserPage(s, id, change))} />
      </div>
      <UsageBar state={state} update={update} />
      <ImageViewer />
      {codexWorktreeSession && <CodexWorktreeDialog session={codexWorktreeSession} onClose={() => setCodexWorktreeSession(null)} />}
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
          onPreview={(preview) => {
            const sessionId = quickCommandsSession.id
            const pane = paneHolding(wb.layout, sessionId)
            if (!pane) return false
            const id = newId('s')
            terminals.prepareCommandShell(id, {
              preview: preview.id,
              onStarted: (url) => setCommandPreviews((was) => [
                ...was, { sessionId, shellId: id, workbenchId: wb.id, name: preview.name, url },
              ]),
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
              const preview = { sessionId, shellId: id, workbenchId: wb.id, name: command.name, url: command.previewUrl }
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
          statusOf={paneProps.statusOf}
          currentSessionId={shownHere}
          currentFolder={shownSession && !shownSession.draft ? shownSession.cwd : undefined}
          initialQuery={paletteQuery}
          activityOnly={overlay === 'activity'}
          pullRequestNumberOf={(session) => pullRequestOf(session)?.number}
          openTabs={panesOf(wb.layout).flatMap((pane) => tabsOf(pane).flatMap((id) => {
            const file = isFileTab(id) ? fileTabPath(id) : isHtmlPreviewTab(id) ? htmlPreviewPath(id) : null
            if (file) return [{ id, paneId: pane.id, title: file.split(/[\\/]/).pop() || file, detail: file }]
            const page = isWebTab(id) ? pagesById.get(webTabPage(id)) : undefined
            return page?.url ? [{ id, paneId: pane.id, title: page.title || page.url, detail: page.url }] : []
          }))}
          onOpenTab={paneProps.onActivate}
          onJump={jumpTo}
          onCreateWorktree={(cwd, worktreeName) => openNew({ cwd, worktreeName })}
          onOpenWorktree={(cwd) => openNew({ cwd, existingWorktree: true })}
          inApp={historyProps.inApp}
          onResume={historyProps.onResume}
          onClose={closePalette}
        />
      )}
      {overlay === 'files' && sideFolder && <QuickOpen folder={sideFolder} initialQuery={paletteQuery}
        onOpen={(path) => openFileTab(path, true)} onClose={closePalette} />}
      {overlay === 'contents' && sideFolder && <FileContentPalette key={sideFolder} folder={sideFolder} onClose={closePalette}
        onOpen={(path, match) => {
          const paneId = openEditorTab(path, true)
          if (paneId) setEditorJump({ path, match, workbenchId: wb.id, paneId })
        }} />}
      {canUndoArchive && (
        <div className="archive-undo">
          <span role="status">{archiveUndo.sessions.length === 1
            ? t('Archived "{title}"', { title: archiveUndo.sessions[0]!.title })
            : t('Archived {count} sessions', { count: archiveUndo.sessions.length })}</span>
          <button type="button" className="mini" onClick={() => {
            const { sessions, at } = archiveUndo
            setArchiveUndo(null)
            update((state) => sessions.reduce((s, { id, pinned, unread }) => {
              if (!s.sessions.some((session) => session.id === id && session.archived && session.archivedAt === at)) return s
              const restored = unarchiveSession(s, id)
              return setSessionUnread(setSessionPinned(restored, id, !!pinned), id, !!unread)
            }, state))
          }}>{t('Undo')}</button>
        </div>
      )}
    </div>
  )
  return <RequestedChangeContext.Provider value={changeToShow}>{view}</RequestedChangeContext.Provider>
}
