import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
  activeWorkbench,
  defaultSessionView,
  newSessionView,
  canHandOffFrom,
  handOffSession,
  shellBeside,
  worktreeSetup,
  githubWorkItem,
  setupLaunch,
  shellLaunch,
  WINDOWS_SHELL_PRESETS,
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
  repositoryPreference,
  resumePastConversation,
  sessionOfConversation,
  type PastConversation,
  type OpenChangeRequest,
  closedBrowserPages,
  nestStartedSessions,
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
  canResume,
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
  closeTabsBeside,
  listedSessions,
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
  matchShortcut,
  type JumpItem,
  type SessionWorktree,
  type ShortcutId,
  groupSessions,
  DEFAULT_LIST_VIEW,
  isDefaultListView,
  parseListView,
  projectKey,
  type GroupBy,
  type ListView,
  type SessionGroup,
  type SortBy,
  defaultVendor,
  hasChatView,
  hasLaunchOptions,
  newSessionDefaults,
  FILE_PATH_DRAG,
  resolvedTheme,
  resolvedLanguage,
  setLaunchOptions,
  setSessionView,
  type SessionView,
  CHAT_TEXT_SIZES,
  chatTextSize,
  terminalFontSize,
  terminalScrollback,
  terminalLook,
  cleanFontFamily,
  editorWordWrap,
  updateSettings,
  themeSetting,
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
  conversationOf,
  isHistoryVendor,
  removeWorkbench,
  renameWorkbench,
  renameSession,
  cleanName,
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
  sessionsToSleep,
  sleepWorkbench,
  wakeWorkbench,
  setPaneSession,
  setVendorSessionId,
  setLaunchParent,
  setSessionsParent,
  sameFolder,
  parentsInList,
  rewindConversation,
  splitPane,
  updateLayout,
  openDraft,
  pruneDrafts,
  recentFolders,
  startDraft,
  updateDraft,
  STATUS_LABEL,
  STATUS_FILTERS,
  STATUS_SHORT_LABEL,
  pullRequestAsked,
  vendorById,
  workbenchAttention,
  sessionsInLayout,
  setWorkbenchColor,
  WORKBENCH_COLORS,
  type WorkbenchColor,
  workbenchesShowing,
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
import type { AppInfo, UpdateStatus } from '../../shared/api'
import { insidePath, type FileLinkPosition } from '@oyakata/core'
import * as terminals from './terminalPool'
import { setChatTerminal } from './chatTerminal'
import { CodexWorktreeDialog } from './codexWorktree'
import { isCompacting } from './compacting'
import { MenuItem, MenuList, menuKeys, OPEN_CHIP_EVENT, SessionOptionsChips, setSkippingAllowed } from './agents'
import { NewSessionPage, type WorktreeChoiceValue } from './newSession'
import { AgentMark, BranchIcon, STATUS_ICON } from './agentMark'
import { AppMenu, useAppShortcuts } from './appMenu'
import { SessionResources } from './sessionResources'
import { FileContentPalette, JumpPalette, QuickOpen, ShortcutSheet } from './palettes'
import { ConversationVisits } from './conversationVisits'
import { BrowserBar, BrowserDownloadShelf, BrowserLayer, BrowserSlot, usePageTabTitle } from './browser'
import { OPEN_IN_BROWSER_EVENT } from './browserOpen'
import { AnnotateButton, PageNotesTray, togglePagePick, type PageNotesActions } from './pageNotes'
import { pathsOf, TerminalLinkMenu, TerminalSearch } from './terminalSearch'
import { QuickCommandsMenu, type QuickCommandsTarget } from './quickCommandsMenu'
import { fileManagerName, openFileWith, openPdf, OPEN_CHAT_EDITOR_EVENT, OPEN_PDF_EVENT, useEditors, type OpenChatEditor } from './files'
import { setLanguage, systemLanguage, t } from './i18n'
import { SettingsDialog } from './settings'
import { addToChatDraft, insertChatReference, ChatView, cycleTranscriptView, keptChatViews, restoreChatViews, useTranscriptViewOptions, type RewindRequest } from './chat'
import { attachDroppedFiles } from './draftAttachments'
import { ChecksMark, PullRequestActivityDialog } from './checks'
import { GitHubIssuesDialog } from './githubIssues'
import { UsageBar } from './usage'
import { buildHandoff, handOffTargets } from './handoff'
import { useDetachedWorktreePaths } from './gitHead'
import { startAgentRenames } from './agentRename'
import { ImageViewer } from './imageViewer'
import { RequestedChangeContext } from './requestedChange'
import { RightSidebar, SideToggle, sideWidth, toggleSide, toggleSideTab, useSide, showSideTab } from './rightSidebar'
import { needsFileChoice, forgetFileEdits, hasFileEdits, pendingFileSaves, setEditorFinalNewline } from './editorDocument'
import { HtmlPreview } from './htmlPreview'
import { EditorJumpContext, FileEditor, setEditorLook, type EditorJump } from './fileEditor'
import { ScheduledPage, ScheduledTaskLinks } from './scheduled'
import { SignInBar } from './signIn'
import { WorktreeSetupBar } from './worktreeSetupBar'
import { useWorkingMark } from './spin'
import type { DraftWorktreeAttempt } from './newSession'

// The chat view talks to the terminals drawn in this window.
setChatTerminal(terminals)

/** Whether a system appearance preference matches, kept current. */
function useSystemAppearance(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMatches(mq.matches)
    mq.addEventListener('change', onChange)
    onChange()
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

/** Draws the app, the window frame and every terminal in the chosen theme and text size. */
function useAppearance(settings: AppState['settings'] | undefined, loaded: boolean): void {
  const systemDark = useSystemAppearance('(prefers-color-scheme: dark)')
  const forcedColors = useSystemAppearance('(forced-colors: active)')
  const setting = themeSetting(settings)
  // Until the saved state is read, the theme the window was made in (see main.tsx), not the
  // system's: the two differ when the app is set apart from the system.
  const [startTheme] = useState<'light' | 'dark'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))
  const theme = loaded ? resolvedTheme(settings, systemDark) : startTheme
  const fontSize = terminalFontSize(settings)
  const scrollback = terminalScrollback(settings)
  const { fontFamily, lineHeight, padding, cursor, cursorBlink } = terminalLook(settings)
  const appFont = cleanFontFamily(settings?.appFontFamily)
  const accent = settings?.accentColor
  const density = settings?.interfaceDensity
  const terminalChoice = settings?.terminalColorTheme
  const terminalTheme = terminalChoice === 'light' || terminalChoice === 'dark' || terminalChoice === 'midnight' ? terminalChoice : theme
  const terminalPalette = terminalChoice ? settings?.terminalPalettes?.[terminalChoice] : undefined
  useEffect(() => {
    const root = document.documentElement
    if (accent) root.dataset.accent = accent
    else delete root.dataset.accent
    if (density) root.dataset.density = density
    else delete root.dataset.density
  }, [accent, density])
  useEffect(() => {
    const root = document.documentElement.style
    if (appFont) root.setProperty('--app-font', `${appFont}, var(--default-app-font)`)
    else root.removeProperty('--app-font')
  }, [appFont])
  useEffect(() => {
    if (loaded) window.oyakata.setTheme(setting)
  }, [setting, loaded])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.editorTheme = forcedColors
      ? (systemDark ? 'hc-black' : 'hc-light')
      : (theme === 'dark' ? 'vs-dark' : 'vs')
    terminals.setAppearance({ theme: terminalTheme, palette: terminalPalette, forcedColors, fontSize, scrollback, fontFamily, lineHeight, padding, cursor, cursorBlink })
  }, [theme, terminalTheme, terminalPalette, systemDark, forcedColors, fontSize, scrollback, fontFamily, lineHeight, padding, cursor, cursorBlink])
  // The chat view's text and code sizes, as CSS variables the chat's styles use.
  const chat = CHAT_TEXT_SIZES[chatTextSize(settings)]
  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--chat-text', `${chat.text}px`)
    root.setProperty('--chat-code', `${chat.code}px`)
    root.setProperty('--chat-leading', String(chat.leading))
  }, [chat.text, chat.code, chat.leading])
}

/** A session being dragged from the sidebar (no pane) or from a pane header. */
interface DragSource {
  sessionId: string
  fromPaneId: string | null
}

const DRAG_TYPE = 'application/x-oyakata-session'

/** The unread count as a picture for the taskbar button: a red disc with the number (9+ above nine). */
function countBadge(count: number): string | null {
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

/**
 * What removing a session asks: saying so when its worktree and branch go with it, or why they
 * stay, and that its conversation is not removed with it.
 */
function removeQuestion(state: AppState, session: Session): string {
  const tree = worktreeToDelete(state.sessions, session)
  const question = removeWorktreeQuestion(session, tree)
  const note = conversationNote(session, tree !== null)
  return note ? `${question}\n\n${note}` : question
}

/** What is left of a session's conversation once it is removed; null when it has none. */
function conversationNote(session: Session, folderGoes: boolean): string | null {
  const has = conversationOf(session)
  if (!has) return null
  // The History tab resumes one it lists while its folder is there.
  const resumable = !folderGoes && isHistoryVendor(session.vendor)
  if (has === 'maybe') return resumable ? t('Any conversation record is kept: you can resume it from the History tab.') : t('Any conversation record is kept.')
  return resumable ? t('Its conversation is kept: you can resume it from the History tab.') : t('Its conversation is kept.')
}

/** What the session menu says removing does. */
function removeDetail(session: Session): string {
  const has = conversationOf(session)
  if (has === 'one') return t('Stops it; its conversation is kept')
  return has === 'maybe' ? t('Stops it; any conversation record is kept') : t('Stops it and takes it off the list')
}

function removeWorktreeQuestion(session: Session, tree: ReturnType<typeof worktreeToDelete>): string {
  if (tree?.keepsBranch) return t('Stop and remove "{title}"? Its worktree is deleted too; the branch {branch} stays.', { title: session.title, branch: tree.branch })
  if (tree) return t('Stop and remove "{title}"? Its worktree and the branch {branch} are deleted too.', { title: session.title, branch: tree.branch })
  // One there already is left as it is.
  if (session.worktree && !session.worktree.existing) return t('Stop and remove "{title}"? Its worktree stays: another session works in it.', { title: session.title })
  return t('Stop and remove "{title}"?', { title: session.title })
}

/** A few file names for a question, and how many more. */
function fileList(files: readonly string[]): string {
  const shown = files.slice(0, 3).join(', ')
  return files.length > 3 ? t('{files} and {count} more', { files: shown, count: files.length - 3 }) : shown
}

/** How often the worktrees of sessions are looked for, to notice one taken away outside the app. */
const WORKTREE_LOOK_MS = 5000
/** How long a change to the state waits before it goes to the main process, so a burst goes once. */
const STATE_SEND_MS = 50

/** How often the pull requests of the sessions' branches are looked up again (also when the window comes back). */
const PULL_REQUEST_LOOK_MS = 2 * 60_000
/** While a pull request's checks run and its session is shown, they are read this often (else with the pull requests). */
const CHECKS_RUNNING_LOOK_MS = 60_000

/** The open pull requests of the sessions' branches (each its repository and number), of the sessions given when `only`. */
function openPullRequests(sessions: readonly Session[], pulls: Record<string, Record<string, PullRequest>>, only?: ReadonlySet<string>): { root: string; number: number }[] {
  const found = new Map<string, { root: string; number: number }>()
  for (const s of sessions) {
    if (s.draft || s.archived || !s.worktree?.branch || (only && !only.has(s.id))) continue
    const pr = pulls[s.worktree.root]?.[s.worktree.branch]
    if (pr && (pr.state === 'open' || pr.state === 'draft')) found.set(`${s.worktree.root}\n${pr.number}`, { root: s.worktree.root, number: pr.number })
  }
  return [...found.values()]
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

type CommandPreview = {
  sessionId: string
  shellId: string
  workbenchId: string
  name: string
  url: string
  stop?: 'stopping' | 'failed'
}

function canStopCommandPreview(preview: CommandPreview): boolean {
  return preview.stop !== 'stopping' && terminals.statusOf(preview.shellId) !== 'not-started'
}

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
  useEffect(() => window.oyakata.onNotificationClick((id, highlight) => showSessionRef.current(id, highlight)), [])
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
    if (loaded) panesShown = true
  }, [loaded])
  // A notification clicked while the window was folded: its session is shown once the page is up.
  useEffect(() => {
    if (loaded) void window.oyakata.pendingNotificationClick().then((id) => id && showSessionRef.current(id))
  }, [loaded])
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
      if (!made.ok) return { ok: false, error: `The worktree could not be made: ${made.error}` }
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

  if (!state || !active || !activePane) return <div className="loading">{t('Loading…')}</div>
  // Every text below is drawn in this language (see i18n.ts).
  setLanguage(resolvedLanguage(state.settings, systemLanguage()))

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
        if (typedLink && !link) return t('Enter a GitHub issue or pull request URL.')
        // On a branch that is there (worked on as it is), or on a new one.
        if (choice?.mode === 'branch' && !choice.branch) return t('Choose the branch to work on.')
        if (choice?.mode === 'pullRequest' && !pullRequest) return t('Type a pull request’s number (#42) or its address.')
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
    findInTerminal:
      shownSession && !shownSession.draft && (shownSession.vendor === 'codex' || (!(shownSession.view === 'chat' && hasChatView(shownSession.vendor)) && !runsChatOnly(shownSession)))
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
      {overlay === 'shortcuts' && <ShortcutSheet onClearUnread={window.oyakata.clearUnread} onClose={() => setOverlay(null)} />}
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

type PaneProps = {
  commandPreviewsFor: (sessionId: string, paneId: string) => ReactNode
  workbenchId: string
  sessionsById: Map<string, Session>
  /** The scheduled task chosen on its page ('new' for one being made), or none. */
  scheduledChosen: string | null
  onChooseScheduled: (id: string | null) => void
  /** Shows a session wherever it is (a scheduled run's). */
  onOpenSession: (id: string) => void
  folders: string[]
  onNewHere: (paneId: string) => void
  onNewTabSearch: (paneId: string, mode: NewTabSearch, query: string) => void
  onNewShellDraft: (paneId: string) => void
  defaultSessionView: SessionView
  defaultSessionAgent: VendorId
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  worktreeDraft?: { id: string; name: string }
  onDraftVendor: (session: Session, vendor: VendorId) => void
  onSetDefaultAgent: (vendor: VendorId) => void
  onDraftFolder: (session: Session, cwd: string) => void
  onDraftOptions: (session: Session, launch: LaunchOptions) => void
  /** Starts a draft; resolves to why it could not (making its worktree failed), or null. */
  onDraftStart: (session: Session, message: string, view: SessionView, attachments: DraftWorktreeAttempt['attachments'], useWorktree: boolean, choice?: WorktreeChoiceValue) => Promise<string | null>
  onDraftWorktree: (session: Session, on: boolean) => void
  onDraftCancel: (session: Session) => void
  /** Whether a session's folder is not there (its worktree taken away, a folder moved, a drive not connected). */
  folderGone: (session: Session) => boolean
  /** Asks, then removes a session (with its worktree when it was made for it). */
  onRemove: (session: Session) => void
  /** A session's worktree taken away outside the app, made again where it was: why it could not be, or null. */
  onMakeWorktreeAgain: (session: Session) => Promise<string | null>
  /** Asks for the folder a session's folder became, moves the session there and starts it. */
  onMoveFolder: (session: Session) => void
  statusOf: (sessionId: string) => SessionStatus
  focusedId: string
  drag: DragSource | null
  onFocus: (paneId: string) => void
  onDragStart: (source: DragSource) => void
  onDragEnd: () => void
  onDrop: (paneId: string, side: DropSide) => void
  onSplit: (paneId: string, side: 'right' | 'bottom') => void
  onClose: (paneId: string) => void
  onResize: (splitId: string, index: number, delta: number) => void
  onStartFresh: (session: Session) => void
  /** Takes a chat back to before one of its messages (see rewindConversation), that message put back in its box. */
  onRewind: (session: Session, req: RewindRequest) => Promise<string | null>
  openSessionNamed?: (name: string) => (() => void) | null
  /** Starts the sign-in of the agent of a session, when it no longer works. */
  onSignIn: (session: Session) => void
  /** A session's worktree setup run again, or waited for no longer (and its bar closed). */
  onSetupRetry: (sessionId: string) => void
  onSetupSkip: (sessionId: string) => void
  onQuickCommands: (sessionId: string, at: { x: number; y: number }) => void
  onContinueIn: (session: Session, form: ContinueIn) => void
  onHandOff: (session: Session, vendor: VendorId) => void
  commandFor: (vendor: VendorId) => string
  /** Whether an agent is in the new session list (see the settings). */
  shownFor: (vendor: VendorId) => boolean
  recentModels?: NonNullable<AppState['settings']>['recentModels']
  onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => void
  onSetView: (session: Session, view: SessionView) => void
  onRename: (session: Session, title: string) => void
  onToggleChatPin: (sessionId: string) => void
  onActivate: (paneId: string, sessionId: string) => void
  onCloseTab: (paneId: string, sessionId: string) => void
  onOpenShell: (paneId: string, sessionId: string, side?: 'right' | 'bottom', windowsShell?: WindowsShellPreset) => void
  /** The terminal being searched, and how many times Ctrl+F asked (to give the box the keyboard again). */
  search: { sessionId: string; n: number } | null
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
  referenceFile: (path: string) => ((firstLine: number, lastLine: number) => void) | undefined
  /** The pages of the app's browser, by ID (see browser.tsx). */
  pagesById: ReadonlyMap<string, BrowserPage>
  recentLocalPages?: readonly string[]
  onVisitBrowserAddress: (address: string) => void
  onNewBrowserTab: (paneId: string) => void
  pageNotes: PageNotesActions
}

/** What a pane needs for the New session page. */
type DraftActions = Pick<PaneProps, 'folders' | 'defaultSessionView' | 'defaultSessionAgent' | 'onDraftVendor' | 'onSetDefaultAgent' | 'onDraftFolder' | 'onDraftOptions' | 'onDraftStart' | 'onDraftWorktree' | 'onDraftCancel' | 'worktreeAttempts' | 'worktreeDraft'>

/** A split lays its children out with draggable borders between them; a pane shows a session. */
function LayoutView(props: PaneProps & { node: LayoutNode }) {
  const { node, ...rest } = props
  if (node.kind === 'pane') {
    const session = node.sessionId ? (props.sessionsById.get(node.sessionId) ?? null) : null
    // Tabs of sessions and pages no longer there are left out; files stay.
    const tabIds = tabsOf(node).filter((id) => isFileTab(id) || isHtmlPreviewTab(id) || isScheduledTab(id) || (isWebTab(id) ? props.pagesById.has(webTabPage(id)) : props.sessionsById.has(id)))
    return (
      <Pane
        key={node.id}
        paneId={node.id}
        workbenchId={props.workbenchId}
        session={session}
        commandPreviews={session && showsChat(session) ? props.commandPreviewsFor(session.id, node.id) : null}
        tabIds={tabIds}
        shownFile={node.sessionId && (isFileTab(node.sessionId) || isHtmlPreviewTab(node.sessionId)) ? node.sessionId : null}
        shownPage={node.sessionId && isWebTab(node.sessionId) && props.pagesById.has(webTabPage(node.sessionId)) ? node.sessionId : null}
        shownScheduled={!!node.sessionId && isScheduledTab(node.sessionId)}
        scheduled={{ folders: props.folders, chosen: props.scheduledChosen, onChoose: props.onChooseScheduled, onOpenSession: props.onOpenSession, commandFor: props.commandFor }}
        pagesById={props.pagesById}
        recentLocalPages={props.recentLocalPages}
        onVisitBrowserAddress={props.onVisitBrowserAddress}
        onNewBrowserTab={props.onNewBrowserTab}
        pageNotes={props.pageNotes}
        previewFiles={props.previewFiles}
        onKeepFile={props.onKeepFile}
        jumpArrival={props.jumpArrival}
        folderOfFile={props.folderOfFile}
        referenceFile={props.referenceFile}
        tabs={tabsOf(node).flatMap((id) => props.sessionsById.get(id) ?? [])}
        statusOf={props.statusOf}
        status={session ? props.statusOf(session.id) : 'not-started'}
        focused={node.id === props.focusedId}
        drag={props.drag}
        onFocus={() => props.onFocus(node.id)}
        onDragStart={props.onDragStart}
        onDragEnd={props.onDragEnd}
        onDrop={(side) => props.onDrop(node.id, side)}
        onTabDrop={(index) => props.onTabDrop(node.id, index)}
        onActivate={(sessionId) => props.onActivate(node.id, sessionId)}
        onCloseTab={(sessionId) => props.onCloseTab(node.id, sessionId)}
        onOpenShell={(sessionId, side, windowsShell) => props.onOpenShell(node.id, sessionId, side, windowsShell)}
        searchRequest={session && props.search?.sessionId === session.id ? props.search.n : 0}
        onCloseSearch={props.onCloseSearch}
        onCloseOtherTabs={(sessionId) => props.onCloseOtherTabs(node.id, sessionId)}
        onCloseTabsBeside={(sessionId, side) => props.onCloseTabsBeside(node.id, sessionId, side)}
        canClosePane={props.canClosePane}
        onEvenPanes={props.onEvenPanes}
        onSplit={(side) => props.onSplit(node.id, side)}
        onClose={() => props.onClose(node.id)}
        onNewHere={() => props.onNewHere(node.id)}
        onNewTabSearch={(mode, query) => props.onNewTabSearch(node.id, mode, query)}
        onNewShellDraft={() => props.onNewShellDraft(node.id)}
        draft={props}
        onStartFresh={props.onStartFresh}
        onSignIn={props.onSignIn}
        onRewind={props.onRewind}
        openSessionNamed={props.openSessionNamed}
        onSetupRetry={props.onSetupRetry}
        onSetupSkip={props.onSetupSkip}
        onQuickCommands={props.onQuickCommands}
        onContinueIn={props.onContinueIn}
        onHandOff={props.onHandOff}
        commandFor={props.commandFor}
        shownFor={props.shownFor}
        recentModels={props.recentModels}
        onApplyOptions={props.onApplyOptions}
        onSetView={props.onSetView}
        onRename={props.onRename}
        onToggleChatPin={props.onToggleChatPin}
        folderGone={session ? props.folderGone(session) : false}
        onRemove={props.onRemove}
        onMakeWorktreeAgain={props.onMakeWorktreeAgain}
        onMoveFolder={props.onMoveFolder}
      />
    )
  }
  return (
    <div className={`split split-${node.direction}`}>
      {node.children.map((child, i) => (
        <SplitChild key={child.id} size={node.sizes[i]!}>
          {i > 0 && (
            <Divider
              direction={node.direction}
              onResize={(delta) => props.onResize(node.id, i - 1, delta)}
            />
          )}
          <LayoutView node={child} {...rest} />
        </SplitChild>
      ))}
    </div>
  )
}

function SplitChild(props: { size: number; children: ReactNode }) {
  return (
    <div className="split-child" style={{ flex: `${props.size} 1 0` }}>
      {props.children}
    </div>
  )
}

/** The border before a split child. Dragging it moves the border; the change is a fraction of the split. */
// The sidebar's width, a view preference of this window, like the folded projects.
const SIDEBAR_WIDTH_KEY = 'oyakata.sidebarWidth'
const SIDEBAR_DEFAULT = 240
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 520

/** Keeps the sidebar between its minimum and the smaller of its maximum and half the window. */
function clampSidebar(width: number): number {
  const max = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(window.innerWidth / 2)))
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), max))
}

function loadSidebarWidth(): number {
  try {
    const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return Number.isFinite(n) && n > 0 ? clampSidebar(n) : SIDEBAR_DEFAULT
  } catch {
    return SIDEBAR_DEFAULT
  }
}

function saveSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width))
  } catch {
    // Only a convenience.
  }
}

/** The sidebar's right edge: drag to resize, double-click for the default width. */
function SidebarResizer(props: { width: number; onChange: (width: number) => void }) {
  const start = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = props.width
    let last = startWidth
    document.body.classList.add('resizing-col')
    terminals.holdTerminalSizes(true)
    const move = (ev: MouseEvent) => {
      last = clampSidebar(startWidth + ev.clientX - startX)
      props.onChange(last)
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-col')
      terminals.holdTerminalSizes(false)
      saveSidebarWidth(last)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Sidebar width')}
      aria-valuenow={props.width}
      title={t('Drag to resize the sidebar. Double-click for the default width.')}
      style={{ left: props.width - 3 }}
      onMouseDown={start}
      onDoubleClick={() => {
        props.onChange(SIDEBAR_DEFAULT)
        saveSidebarWidth(SIDEBAR_DEFAULT)
      }}
    />
  )
}

function Divider(props: { direction: 'row' | 'column'; onResize: (delta: number) => void }) {
  const horizontal = props.direction === 'row'
  const start = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const container = e.currentTarget.parentElement?.parentElement
    if (!container) return
    const rect = container.getBoundingClientRect()
    const total = horizontal ? rect.width : rect.height
    if (total <= 0) return
    let last = horizontal ? e.clientX : e.clientY
    document.body.classList.add(horizontal ? 'resizing-col' : 'resizing-row')
    terminals.holdTerminalSizes(true)
    const move = (ev: MouseEvent) => {
      const pos = horizontal ? ev.clientX : ev.clientY
      if (pos === last) return
      props.onResize((pos - last) / total)
      last = pos
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-col', 'resizing-row')
      terminals.holdTerminalSizes(false)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div
      className={`divider divider-${props.direction}`}
      role="separator"
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      title={t('Drag to resize')}
      onMouseDown={start}
    />
  )
}

/** The app name, a mark on development builds, and a prompt when an update is ready. */
function Brand() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [update, setUpdate] = useState<UpdateStatus>({ kind: 'none' })
  useEffect(() => {
    void window.oyakata.appInfo().then(setInfo)
    void window.oyakata.updateStatus().then(setUpdate)
    return window.oyakata.onUpdateStatus(setUpdate)
  }, [])
  return (
    <>
      <span className="brand">Oyakata</span>
      {info && (
        <span className="app-version" title={`Oyakata ${info.version}`}>
          {info.version}
        </span>
      )}
      {info?.isDevBuild && (
        <span className="dev-mark" title={t('Running from source. Its data is kept apart from the installed app.')}>
          {t('Dev')}
        </span>
      )}
      {update.kind === 'ready' && (
        <button
          className="update-ready"
          title={t('Sessions resume after the restart. Otherwise the update is installed when you quit.')}
          onClick={() => void terminals.agreeToRestartForUpdate().then((ok) => ok && window.oyakata.restartToUpdate())}
        >
          {t('Update {version} ready · Restart', { version: update.version })}
        </button>
      )}
    </>
  )
}

/** The top bar is also the window's title bar on Windows: it drags the window, and the window buttons sit over its right end. */
function TopBar(props: {
  state: AppState
  update: (fn: (s: AppState) => AppState) => void
  showSettings: boolean
  setShowSettings: (show: boolean) => void
  onNewSession: () => void
  onJump: () => void
  onAgentActivity: () => void
  /** Unset while the pane in use shows no session's folder. */
  onQuickOpen?: () => void
  onFindFileContents?: () => void
  onSwitchBrowser: () => void
  onShortcuts: () => void
  onSessionResources: () => void
  /** The workbench this window shows, named by the bar so windows can be told apart. */
  workbench: { name: string; color?: string }
}) {
  const { state, update, showSettings, setShowSettings } = props

  return (
    <header className="topbar">
      <AppMenu
        onNewSession={props.onNewSession}
        onJump={props.onJump}
        onAgentActivity={props.onAgentActivity}
        onQuickOpen={props.onQuickOpen}
        onFindFileContents={props.onFindFileContents}
        onSwitchBrowser={props.onSwitchBrowser}
        onShortcuts={props.onShortcuts}
        onSessionResources={props.onSessionResources}
        onSettings={() => setShowSettings(true)}
        onCheckForUpdates={() => {
          window.oyakata.checkForUpdates()
          setShowSettings(true)
        }}
      />
      <Brand />
      <span className="window-workbench" title={props.workbench.name}>
        <span className="wb-dot" data-color={props.workbench.color} aria-hidden="true" />
        <span className="window-workbench-name">{props.workbench.name}</span>
      </span>
      <span className="topbar-spacer" />
      <SideToggle />
      <button className="settings-btn" aria-label={t('Settings')} title={t('Settings')} onClick={() => setShowSettings(true)}>
        ⚙ {t('Settings')}
      </button>
      {showSettings && <SettingsDialog state={state} update={update} onClose={() => setShowSettings(false)} />}
      {window.oyakata.platform === 'linux' && <WindowButtons />}
    </header>
  )
}

/**
 * Linux, where the window has no frame: its buttons at the top bar's right end, where and as
 * Windows draws them over it.
 */
function WindowButtons() {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    void window.oyakata.windowMaximized().then(setMaximized)
    return window.oyakata.onWindowMaximized(setMaximized)
  }, [])
  return (
    <div className="window-buttons">
      <button aria-label={t('Minimize')} title={t('Minimize')} onClick={() => window.oyakata.menuAction('minimize')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <rect x="0" y="4.5" width="10" height="1" fill="currentColor" />
        </svg>
      </button>
      <button aria-label={maximized ? t('Restore') : t('Maximize')} title={maximized ? t('Restore') : t('Maximize')} onClick={() => window.oyakata.menuAction('maximize')}>
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="2.5" width="7" height="7" />
            <path d="M2.5 2.5V0.5h7v7h-2" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button className="close" aria-label={t('Close')} title={t('Close')} onClick={() => window.oyakata.menuAction('close')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" stroke="currentColor">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  )
}

// Which projects are folded in the sidebar. A view preference of this window only, so it is not part of the saved state.
const COLLAPSED_KEY = 'oyakata.collapsedProjects'
const PROJECT_ORDER_KEY = 'oyakata.projectOrder'

function loadSidebarKeys(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

function saveSidebarKeys(key: string, keys: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(keys))
  } catch {
    // View preferences are conveniences; it is fine to forget them.
  }
}

// How the sidebar groups, sorts and filters sessions, also a view preference of this window.
const LIST_VIEW_KEY = 'oyakata.listView'

function loadListView(): ListView {
  try {
    return parseListView(JSON.parse(localStorage.getItem(LIST_VIEW_KEY) ?? 'null'))
  } catch {
    return DEFAULT_LIST_VIEW
  }
}

function saveListView(view: ListView): void {
  try {
    localStorage.setItem(LIST_VIEW_KEY, JSON.stringify(view))
  } catch {
    // A convenience only.
  }
}

/** On a folded group: a mark when one of its sessions needs the user, so folding never hides that. */
function AttentionDot(props: { sessions: Session[]; statuses: Record<string, SessionStatus> }) {
  const statusOf = (s: Session) => props.statuses[s.id] ?? terminals.statusOf(s.id)
  const approval = props.sessions.filter((s) => statusOf(s) === 'needs-approval').length
  const waiting = props.sessions.filter((s) => ['waiting', 'quiet'].includes(statusOf(s))).length
  const summary = { needsApproval: approval, waiting }
  return <AttentionBadge summary={summary} />
}

function Sidebar(props: {
  state: AppState
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  onShowDraft: (id: string) => void
  statuses: Record<string, SessionStatus>
  /** Whether a session's worktree was taken away outside the app. */
  folderGone: (session: Session) => boolean
  /** The pull request of a session's branch, when one was found. */
  pullRequestOf: (session: Session) => PullRequest | undefined
  /** Its checks (CI), when read. */
  checksOf: (session: Session) => readonly PullRequestCheck[] | undefined
  /** Puts a message asking its agent to fix the failing checks in its box: why it could not be, or null. */
  onFixChecks: (session: Session) => Promise<string | null>
  onPullRequestState: (root: string, branch: string, pr: PullRequest) => Promise<void>
  /** Opens the New session page, with this folder chosen when given (a project's ＋). */
  onNew: (cwd?: string) => void
  /** Opens the scheduled tasks' page, choosing a task when given. */
  onScheduled: (taskId?: string) => void
  selectedScheduledTask: string | null
  /** The sessions on screen in this window's workbench, and the one in the pane in use. */
  shownSessionIds: ReadonlySet<string>
  focusedSessionId: string | null
  onShow: (id: string, split?: boolean) => void
  onRemove: (id: string) => void
  /** Removes several sessions (a selection), each asking about its own worktree. */
  onRemoveMany: (ids: readonly string[]) => void
  onRemoveWorkbench: (id: string) => void
  /** Puts a session away (it stops), or brings it back to the list. */
  onArchive: (ids: readonly string[]) => void
  onUnarchive: (id: string) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  update: (fn: (s: AppState) => AppState) => void
  /** A workbench was switched or added; the focused pane is forgotten. */
  onNewWorkbench: () => void
  onSwitchWorkbench: (id: string) => void
  /** The workbenches other windows show. */
  elsewhere: ReadonlySet<string>
  /** Shows a session in a workbench holding it (its window, when another window shows it). */
  onGoTo: (sessionId: string, workbenchId: string) => void
  onDropFiles: (sessionId: string, files: File[], workbenchId?: string) => void
}) {
  // The subagents running under each session: listed under it.
  useSyncExternalStore(terminals.onChildren, terminals.childrenVersion)
  const open = () => props.onNew()
  /** The ＋ on a project: the New session page, with that folder chosen. */
  const openIn = (folder: string) => props.onNew(folder)
  // Folded sections and groups, by key ('section:…', a folder key, 'status:…', 'date:…').
  const [folded, setFolded] = useState(() => loadSidebarKeys(COLLAPSED_KEY))
  const isFolded = (key: string) => folded.includes(key)
  const toggleFolded = (key: string) =>
    setFolded((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
      saveSidebarKeys(COLLAPSED_KEY, next)
      return next
    })
  const [editingWb, setEditingWb] = useState<string | null>(null)
  const [wbMenu, setWbMenu] = useState<{ workbenchId: string; x: number; y: number } | null>(null)
  const closeWbMenu = useCallback(() => setWbMenu(null), [])
  const menuWorkbench = wbMenu ? props.state.workbenches.find((w) => w.id === wbMenu.workbenchId) : undefined
  const [showScheduledTasks, setShowScheduledTasks] = useState(false)
  const [listView, setListView] = useState<ListView>(loadListView)
  const [pullFilter, setPullFilter] = useState<PullFilter>()
  const [foldedChildren, setFoldedChildren] = useState<ReadonlySet<string>>(() => new Set())
  const [sleepingSessions, setSleepingSessions] = useState<ReadonlySet<string>>(() => new Set())
  const [selectedWorktreeRows, setSelectedWorktreeRows] = useState<readonly string[]>([])
  const worktreeSelectionAnchor = useRef<string | null>(null)
  const [projectOrder, setProjectOrder] = useState(() => loadSidebarKeys(PROJECT_ORDER_KEY))
  const draggedProject = useRef<string | null>(null)
  const [projectDrop, setProjectDrop] = useState<string | null>(null)
  const clearWorktreeSelection = () => {
    setSelectedWorktreeRows([])
    worktreeSelectionAnchor.current = null
  }
  const changeListView = (view: ListView) => {
    clearWorktreeSelection()
    setListView(view)
    saveListView(view)
  }
  const statusOf = (id: string) => props.statuses[id] ?? terminals.statusOf(id)
  // Drafts (New session pages) are listed once they start; archived sessions go at the end, folded.
  const { listed, archived } = listedSessions(props.state.sessions)
  const detachedWorktrees = useDetachedWorktreePaths(listed, !!listView.hideDetached)
  const worktreeDrafts = props.state.sessions.filter((s) => s.draft && props.worktreeAttempts.has(s.id))
  const [rowMenu, setRowMenu] = useState<{ sessionId: string; x: number; y: number; from?: HTMLButtonElement; keyboardFrom?: HTMLButtonElement } | null>(null)
  const closeRowMenu = useCallback(() => setRowMenu(null), [])
  // Dragging sessions onto a session's row puts them under it; onto a folder's heading takes them out.
  const draggedSessions = useRef<string[] | null>(null)
  const [nestDropRow, setNestDropRow] = useState<string | null>(null)
  const [takeOutDropHead, setTakeOutDropHead] = useState<string | null>(null)
  const [prActivity, setPrActivity] = useState<{ root: string; pr: PullRequest; from?: HTMLElement } | null>(null)
  const [issues, setIssues] = useState<{ folder: string; from?: HTMLElement } | null>(null)
  const closePrActivity = useCallback(() => {
    setPrActivity(null)
    prActivity?.from?.focus()
  }, [prActivity])
  const [renaming, setRenaming] = useState<string | null>(null)
  const sessionList = useRef<HTMLElement>(null)
  const renameReturn = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (renaming !== null || renameReturn.current === null) return
    const id = renameReturn.current
    renameReturn.current = null
    sessionList.current?.querySelector<HTMLButtonElement>(`button.session[data-session-id="${CSS.escape(id)}"]`)?.focus()
  }, [renaming])
  const sessionKeys = (e: ReactKeyboardEvent<HTMLButtonElement>, id: string, canRename = false) => {
    if (e.defaultPrevented || e.target !== e.currentTarget || e.nativeEvent.isComposing || e.keyCode === 229 ||
      e.ctrlKey || e.metaKey || e.altKey) return
    if (canRename && e.key === 'F2' && !e.shiftKey) {
      e.preventDefault()
      if (!e.repeat) setRenaming(id)
    } else if ((e.key === 'F10' && e.shiftKey) || (e.key === 'ContextMenu' && !e.shiftKey)) {
      e.preventDefault()
      if (e.repeat) return
      const row = e.currentTarget
      const { left, bottom } = row.getBoundingClientRect()
      setRowMenu({ sessionId: id, x: left, y: bottom, keyboardFrom: row })
    }
  }
  const [fileDropRow, setFileDropRow] = useState<string | null>(null)
  const fileDrop = (session: Session, workbenchId?: string) => {
    if (session.draft || session.archived || !showsChat(session) || props.folderGone(session)) return {}
    const row = `${workbenchId ?? 'projects'}:${session.id}`
    return {
      'data-file-drop': fileDropRow === row || undefined,
      onDragOver: (e: ReactDragEvent<HTMLButtonElement>) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setFileDropRow(row)
      },
      onDragLeave: (e: ReactDragEvent<HTMLButtonElement>) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
        setFileDropRow((current) => current === row ? null : current)
      },
      onDrop: (e: ReactDragEvent<HTMLButtonElement>) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setFileDropRow(null)
        const files = Array.from(e.dataTransfer.files)
        if (files.length) props.onDropFiles(session.id, files, workbenchId)
      },
    }
  }
  const menuSession = rowMenu ? props.state.sessions.find((s) => s.id === rowMenu.sessionId) : undefined
  const [detachedTerminals, setDetachedTerminals] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let live = true
    let received = false
    const off = window.oyakata.onDetachedTerminalIds((ids) => {
      received = true
      setDetachedTerminals(new Set(ids))
    })
    void window.oyakata.detachedTerminalIds().then((ids) => {
      if (live && !received) setDetachedTerminals(new Set(ids))
    }, () => {})
    return () => { live = false; off() }
  }, [])
  const menuWorktreePath = menuSession?.worktree?.path
  const sleepGroup = menuWorktreePath && !menuSession?.archived
    ? listed.filter((s) => s.worktree?.path && projectKey(s.worktree.path, window.oyakata.platform) === projectKey(menuWorktreePath, window.oyakata.platform))
    : []
  const sleepTargets = sleepGroup.filter((s) => !['not-started', 'exited'].includes(statusOf(s.id)))
  const openWindowTabs = sleepTargets.length ? new Set(props.state.workbenches
    .filter((w) => w.id === props.state.activeWorkbenchId || props.elsewhere.has(w.id))
    .flatMap((w) => sessionsInLayout(w.layout))) : null
  const worktreeCanSleep = sleepTargets.length > 0 && sleepGroup.every((s) =>
    !openWindowTabs?.has(s.id) && !detachedTerminals.has(s.id) &&
    !['working', 'background', 'needs-approval'].includes(statusOf(s.id)))
  const listContext = { platform: window.oyakata.platform, statusOf, detachedWorktrees, startOfToday: new Date().setHours(0, 0, 0, 0) }
  const matchingPulls = pullFilter ? listed.filter((s) => (props.pullRequestOf(s)?.state ?? 'none') === pullFilter) : listed
  const groups = groupSessions(matchingPulls, listView, listContext)
  const projectChoices = () => groupSessions(listed, { ...DEFAULT_LIST_VIEW, sortBy: 'name', ascending: true }, listContext)
  if (listView.groupBy === 'folder' && projectOrder.length) {
    const ranks = new Map(projectOrder.map((key, i) => [key, i]))
    const rank = (key: string) => ranks.get(key) ?? ranks.size
    groups.sort((a, b) => rank(a.key) - rank(b.key))
  }
  const visibleWorktreeRows = groups
    .filter((group) => !group.label || !isFolded(group.key))
    .flatMap((group) => group.sessions.filter((s) => s.worktree).map((s) => s.id))
  const selectedHere = visibleWorktreeRows.filter((id) => selectedWorktreeRows.includes(id))
  const clickSession = (event: ReactMouseEvent<HTMLButtonElement>, session: Session) => {
    const toggle = event.ctrlKey || event.metaKey
    if (session.worktree && !event.altKey && (toggle || event.shiftKey)) {
      const anchor = worktreeSelectionAnchor.current
      const from = anchor ? visibleWorktreeRows.indexOf(anchor) : -1
      const to = visibleWorktreeRows.indexOf(session.id)
      if (event.shiftKey && from >= 0 && to >= 0) {
        const range = visibleWorktreeRows.slice(Math.min(from, to), Math.max(from, to) + 1)
        setSelectedWorktreeRows(toggle ? [...new Set([...selectedHere, ...range])] : range)
      } else {
        worktreeSelectionAnchor.current = session.id
        setSelectedWorktreeRows(toggle && !selectedHere.includes(session.id)
          ? [...selectedHere, session.id]
          : toggle ? selectedHere.filter((id) => id !== session.id) : [session.id])
      }
      return
    }
    worktreeSelectionAnchor.current = session.worktree ? session.id : null
    setSelectedWorktreeRows([])
    // React also receives a click before the double-click event. Show the session only once.
    if (event.detail < 2) {
      if (sleepingSessions.has(session.id)) setSleepingSessions((previous) => {
        const next = new Set(previous)
        next.delete(session.id)
        return next
      })
      props.onShow(session.id, event.altKey)
    }
  }
  // Who is under whom now (among the sessions listed), for "Take out from under" and for not choosing a session's own child.
  const nestedParents = parentsInList(listed)
  const underOf = (id: string, ancestor: string) => {
    for (let at: string | undefined = id, hops = 0; at && hops < 1000; at = nestedParents.get(at), hops++) if (at === ancestor) return true
    return false
  }
  /** Whether what is being dragged from the list may go under this session: its own folder, never itself or its own. */
  const canNestUnder = (target: Session) => {
    const ids = draggedSessions.current
    if (!ids || target.draft || target.archived) return false
    return ids.every((id) => {
      const one = props.state.sessions.find((s) => s.id === id)
      return !!one && id !== target.id && sameFolder(one.cwd, target.cwd, window.oyakata.platform) && !underOf(target.id, id)
    })
  }
  const endNestDrag = () => {
    draggedSessions.current = null
    setNestDropRow(null)
    setTakeOutDropHead(null)
  }
  /** A session row as a place to drop sessions on (and still one to drop files on). */
  const nestDrop = (s: Session) => {
    const files = fileDrop(s) as Record<string, any>
    return {
      ...files,
      'data-nest-drop': nestDropRow === s.id ? t('Put under {name}', { name: s.title }) : undefined,
      onDragOver: (e: ReactDragEvent<HTMLButtonElement>) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE) && canNestUnder(s)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setNestDropRow(s.id)
        } else files.onDragOver?.(e)
      },
      onDragLeave: (e: ReactDragEvent<HTMLButtonElement>) => {
        files.onDragLeave?.(e)
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
        setNestDropRow((current) => current === s.id ? null : current)
      },
      onDrop: (e: ReactDragEvent<HTMLButtonElement>) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE) && canNestUnder(s)) {
          e.preventDefault()
          e.stopPropagation()
          const ids = draggedSessions.current ?? []
          endNestDrag()
          props.update((st) => setSessionsParent(st, ids, s.id))
        } else files.onDrop?.(e)
      },
    }
  }
  const menuFrom = rowMenu?.keyboardFrom ?? rowMenu?.from
  const bulkArchive = !!menuSession && !!menuFrom && selectedHere.length > 1 && selectedHere.includes(menuSession.id)
  const canReorderProjects = listView.groupBy === 'folder' && !listView.statusFilter && !pullFilter && groups.length > 1
  const saveProjectOrder = (keys: string[]) => {
    setProjectOrder(keys)
    saveSidebarKeys(PROJECT_ORDER_KEY, keys)
  }
  const moveProject = (source: string, target: string, after: boolean) => {
    if (source === target) return
    const keys = [...new Set([...projectOrder, ...groups.map((group) => group.key)])].filter((key) => key !== source)
    const at = keys.indexOf(target)
    if (at < 0) return
    keys.splice(at + Number(after), 0, source)
    saveProjectOrder(keys)
  }
  const afterMiddle = (event: ReactDragEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientY >= box.top + box.height / 2
  }

  return (
    <aside className="sidebar">
      <button className="side-new block" onClick={open}>
        ＋ {t('New session')}
      </button>
      <div className="scheduled-nav">
        <button className="side-nav" onClick={() => props.onScheduled()}>
          <ClockIcon />
          {t('Scheduled')}
        </button>
        <button className="wb-twisty chevron" aria-expanded={showScheduledTasks}
          aria-label={t(showScheduledTasks ? 'Hide scheduled tasks' : 'Show scheduled tasks')}
          onClick={() => setShowScheduledTasks(!showScheduledTasks)}>
          {showScheduledTasks ? '⌄' : '›'}
        </button>
      </div>
      {showScheduledTasks && <ScheduledTaskLinks chosen={props.selectedScheduledTask} onChoose={props.onScheduled} />}

      {/* Workbenches: saved views of the sessions. Oyakata's own; neither reference app has them. */}
      <section className="side-section" aria-label={t('Workbenches')}>
        <div className="section-head">
          <button className="section-toggle" aria-expanded={!isFolded('section:workbenches')} onClick={() => toggleFolded('section:workbenches')}>
            <span className="chevron" aria-hidden="true">
              {isFolded('section:workbenches') ? '›' : '⌄'}
            </span>
            <span className="section-name">{t('Workbenches')}</span>
            {isFolded('section:workbenches') && <span className="section-current">{activeWorkbench(props.state).name}</span>}
          </button>
          <button
            className="head-action"
            title={t('New workbench')}
            aria-label={t('New workbench')}
            onClick={props.onNewWorkbench}
          >
            ＋
          </button>
        </div>
        {!isFolded('section:workbenches') && (
          <ul className="workbench-list">
            {props.state.workbenches.map((w) => {
              // Folded, as it is at first: how many sessions it holds and how they are; opened, the sessions.
              const open = isFolded(`open:wb:${w.id}`)
              const inIt = sessionsInLayout(w.layout).flatMap((id) => props.state.sessions.filter((s) => s.id === id && !s.draft))
              return (
              <Fragment key={w.id}>
              <li className={[w.id === props.state.activeWorkbenchId ? 'on' : '', w.asleep ? 'asleep' : ''].filter(Boolean).join(' ')}
                data-removable-workbench={props.state.workbenches.length > 1 && editingWb !== w.id ? w.id : undefined}>
                <button
                  className="wb-twisty chevron"
                  aria-expanded={open}
                  aria-label={open ? t('Hide its sessions') : t('Show its sessions')}
                  title={open ? t('Hide its sessions') : t('Show its sessions')}
                  disabled={!inIt.length}
                  onClick={() => toggleFolded(`open:wb:${w.id}`)}
                >
                  {inIt.length ? (open ? '⌄' : '›') : ''}
                </button>
                {editingWb === w.id ? (
                  <input
                    className="wb-edit"
                    autoFocus
                    defaultValue={w.name}
                    aria-label={t('Workbench name')}
                    onBlur={(e) => {
                      props.update((s) => renameWorkbench(s, w.id, e.currentTarget.value))
                      setEditingWb(null)
                    }}
                    onKeyDown={(e) => {
                      // Enter and Esc in the middle of a Japanese (IME) conversion belong to the conversion.
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setEditingWb(null)
                    }}
                  />
                ) : (
                  <button
                    className="workbench"
                    aria-current={w.id === props.state.activeWorkbenchId ? 'true' : undefined}
                    title={props.elsewhere.has(w.id) ? t('Open in another window. Click to go to it.') : t('Click to switch. Double-click to rename.')}
                    onClick={() => props.onSwitchWorkbench(w.id)}
                    onDoubleClick={() => setEditingWb(w.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setWbMenu({ workbenchId: w.id, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <span className="wb-dot" data-color={w.color} aria-hidden="true" />
                    <span className="wb-name">{w.name}</span>
                    {w.asleep && <span className="wb-asleep">{t('Sleeping')}</span>}
                    {props.elsewhere.has(w.id) && <WindowIcon className="wb-elsewhere" label={t('In another window')} />}
                    {!open && inIt.length > 0 && (
                      <span className="wb-count" title={t('{n} sessions', { n: inIt.length })}>
                        {inIt.length}
                      </span>
                    )}
                    <AttentionBadge summary={workbenchAttention(w, statusOf)} />
                  </button>
                )}
                {props.state.workbenches.length > 1 && editingWb !== w.id && (
                  <button
                    className="row-action"
                    aria-label={t('Remove workbench {name}', { name: w.name })}
                    title={t('Remove this workbench (its sessions keep running)')}
                    onClick={() => props.onRemoveWorkbench(w.id)}
                  >
                    ×
                  </button>
                )}
              </li>
              {open && inIt.length > 0 && (
                <li className="wb-sessions">
                  <ul className="sessions" aria-label={t('Sessions in {name}', { name: w.name })}>
                    {nestStartedSessions(inIt).map(({ session: s, depth: startedDepth }) => (
                      <li key={s.id} className={startedDepth ? "started-here" : undefined} style={startedDepth ? ({ "--depth": startedDepth } as CSSProperties) : undefined}>
                        <button
                          className={`session ${s.unread ? 'unread' : ''}`}
                          data-session-id={s.id}
                          data-vendor={s.vendor}
                          title={`${s.title}\n${t('Click to show it in this workbench')}`}
                          aria-keyshortcuts="Shift+F10 ContextMenu"
                          {...fileDrop(s, w.id)}
                          onClick={() => props.onGoTo(s.id, w.id)}
                          onKeyDown={(e) => sessionKeys(e, s.id)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                          }}
                        >
                          <AgentMark vendor={s.vendor} size={14} />
                          <span className="s-title">{s.title}</span>
                          <StatusBadge status={statusOf(s.id)} short />
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              )}
              </Fragment>
              )
            })}
          </ul>
        )}
      </section>

      {worktreeDrafts.length > 0 && (
        <ul className="sessions" aria-label={t('New worktrees')}>
          {worktreeDrafts.map((s) => {
            const attempt = props.worktreeAttempts.get(s.id)!
            const label = attempt.creating ? t('Making a worktree…') : t('Worktree creation failed')
            return (
              <li key={s.id}>
                <button className="session" title={s.cwd} onClick={() => props.onShowDraft(s.id)}>
                  <BranchIcon />
                  <span className="s-title">{attempt.choice?.name.trim() || folderName(s.cwd)}</span>
                  <span className="worktree-draft-status">{label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {/* Sessions, grouped by project by default. */}
      <section className="side-section" aria-label={t('Sessions')} ref={sessionList}>
        <div className="section-head">
          <button className="section-toggle" aria-expanded={!isFolded('section:sessions')} onClick={() => toggleFolded('section:sessions')}>
            <span className="chevron" aria-hidden="true">
              {isFolded('section:sessions') ? '›' : '⌄'}
            </span>
            <span className="section-name">{listView.groupBy === 'folder' ? t('Projects') : t('Sessions')}</span>
          </button>
          <ListViewMenu view={listView} onChange={changeListView} projectChoices={projectChoices}
            pullFilter={pullFilter} onPullFilterChange={(value) => { setPullFilter(value); clearWorktreeSelection() }}
            resetProjectOrder={projectOrder.length ? () => saveProjectOrder([]) : undefined} />
          <button className="head-action" title={t('New session')} aria-label={t('New session in a folder')} onClick={open}>
            ＋
          </button>
        </div>
        {!isFolded('section:sessions') && (
          <>
            {listed.length === 0 && <p className="hint">{t('No sessions yet.')}</p>}
            {listed.length > 0 && groups.length === 0 && (
              <p className="hint">{t(listView.projectFilter || listView.hideDetached ? 'No sessions match these filters.' : 'No sessions match this status.')}</p>
            )}
            {groups.map((g, index) => {
              const folded = g.label !== '' && isFolded(g.key)
              // Folder names are the user's own; status and date headings are the app's words.
              const heading = listView.groupBy === 'folder' ? g.label : t(g.label)
              const badge = listView.groupBy === 'folder' && g.detail
                ? repositoryPreference(props.state.settings, g.detail, window.oyakata.platform)?.badge : undefined
              return (
                <section key={g.key} className="project" aria-label={g.label ? heading : t('All sessions')}>
                  {g.label !== '' && (
                    <div
                      className={`project-head${takeOutDropHead === g.key ? ' project-drop-out' : ''}${projectDrop === 'before:' + g.key ? ' project-drop-before' : projectDrop === 'after:' + g.key ? ' project-drop-after' : ''}`}
                      draggable={canReorderProjects}
                      onDragStart={(event) => {
                        if (!canReorderProjects) return
                        draggedProject.current = g.key
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('application/x-oyakata-project', g.key)
                      }}
                      onDragOver={(event) => {
                        if (draggedSessions.current && event.dataTransfer.types.includes(DRAG_TYPE)) {
                          event.preventDefault()
                          event.dataTransfer.dropEffect = 'move'
                          setTakeOutDropHead(g.key)
                          return
                        }
                        if (!canReorderProjects || !draggedProject.current || g.key === draggedProject.current) return
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                        setProjectDrop((afterMiddle(event) ? 'after:' : 'before:') + g.key)
                      }}
                      onDragLeave={(event) => {
                        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                          setProjectDrop(null)
                          setTakeOutDropHead(null)
                        }
                      }}
                      onDrop={(event) => {
                        if (draggedSessions.current && event.dataTransfer.types.includes(DRAG_TYPE)) {
                          event.preventDefault()
                          const ids = draggedSessions.current
                          endNestDrag()
                          props.update((st) => setSessionsParent(st, ids, ''))
                          return
                        }
                        if (!canReorderProjects || !draggedProject.current) return
                        event.preventDefault()
                        moveProject(draggedProject.current, g.key, afterMiddle(event))
                        draggedProject.current = null
                        setProjectDrop(null)
                      }}
                      onDragEnd={() => { draggedProject.current = null; setProjectDrop(null) }}
                    >
                      <button
                        className="project-toggle"
                        aria-expanded={!folded}
                        aria-keyshortcuts={canReorderProjects ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                        title={g.detail ?? heading}
                        onClick={() => toggleFolded(g.key)}
                        onKeyDown={(event) => {
                          if (!canReorderProjects || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                            event.nativeEvent.isComposing || event.keyCode === 229 ||
                            (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                          const down = event.key === 'ArrowDown'
                          const target = groups[index + (down ? 1 : -1)]
                          if (!target) return
                          event.preventDefault()
                          moveProject(g.key, target.key, down)
                        }}
                      >
                        <span className={`project-name${listView.groupBy === 'folder' && g.sessions.some((s) => s.worktree && s.unread) ? ' unread' : ''}`}>{heading}</span>
                        <span className="chevron" aria-hidden="true">
                          {folded ? '›' : '⌄'}
                        </span>
                        {folded && <AttentionDot sessions={g.sessions} statuses={props.statuses} />}
                        {badge && <span className={`project-badge ${badge.shape}`} style={{ backgroundColor: badge.color }} aria-hidden="true" />}
                      </button>
                      {listView.groupBy === 'folder' && g.detail && (
                        <button
                          className="row-action"
                          title={t('New session in {folder}', { folder: heading })}
                          aria-label={t('New session in {folder}', { folder: heading })}
                          onClick={() => openIn(g.detail!)}
                        >
                          ＋
                        </button>
                      )}
                    </div>
                  )}
                  {!folded && (
                    <ul className="sessions">
                      {nestStartedSessions(g.sessions).map(({ session: s, depth: startedDepth }) => {
                        const status = statusOf(s.id)
                        const shownIn = workbenchesShowing(props.state, s.id)
                        const shownInWorkbenches = props.state.workbenches.filter((w) => sessionsInLayout(w.layout).includes(s.id))
                        const children = terminals.childrenOf(s.id)
                        const childrenOpen = !foldedChildren.has(s.id)
                        const workItem = githubWorkItem(s.worktree?.githubLink)
                        if (renaming === s.id) {
                          return (
                            <li key={s.id} className={startedDepth ? "started-here" : undefined} style={startedDepth ? ({ "--depth": startedDepth } as CSSProperties) : undefined}>
                              <input
                                className="wb-edit session-edit"
                                autoFocus
                                defaultValue={s.title}
                                aria-label={t('Session name')}
                                onFocus={(e) => e.currentTarget.select()}
                                onBlur={(e) => {
                                  const title = e.currentTarget.value.trim()
                                  // Unchanged, nothing is saved (the name is not marked as chosen now).
                                  if (title && title !== s.title) props.update((st) => renameSession(st, s.id, title, Date.now()))
                                  setRenaming(null)
                                }}
                                onKeyDown={(e) => {
                                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                  if (e.key === 'Enter') {
                                    renameReturn.current = s.id
                                    e.currentTarget.blur()
                                  } else if (e.key === 'Escape') {
                                    e.stopPropagation()
                                    renameReturn.current = s.id
                                    setRenaming(null)
                                  }
                                }}
                              />
                            </li>
                          )
                        }
                        return (
                          <Fragment key={s.id}>
                          <li className={startedDepth ? "started-here" : undefined} style={startedDepth ? ({ "--depth": startedDepth } as CSSProperties) : undefined}>
                            {children.length > 0 && (
                              <button type="button" className="row-action subagent-toggle" aria-expanded={childrenOpen}
                                aria-label={t('Subagents for {title}', { title: s.title })}
                                onClick={() => setFoldedChildren((previous) => {
                                  const next = new Set(previous)
                                  if (next.has(s.id)) next.delete(s.id)
                                  else next.add(s.id)
                                  return next
                                })}>
                                {childrenOpen ? '▾' : '▸'}
                              </button>
                            )}
                            <button
                              className={`session ${s.unread ? 'unread' : ''}${props.shownSessionIds.has(s.id) ? ' open' : ''}${props.focusedSessionId === s.id ? ' focused' : ''}`}
                              data-session-id={s.id}
                              data-vendor={s.vendor}
                              aria-pressed={s.worktree ? selectedHere.includes(s.id) : undefined}
                              aria-keyshortcuts="F2 Shift+F10 ContextMenu"
                              {...nestDrop(s)}
                              onClick={(e) => clickSession(e, s)}
                              onDoubleClick={(e) => { if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) setRenaming(s.id) }}
                              onKeyDown={(e) => sessionKeys(e, s.id, true)}
                              onContextMenu={(e) => {
                                e.preventDefault()
                                setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                              }}
                              title={`${s.title}${s.note ? `\n${t('Note: {note}', { note: s.note })}` : ''}\n${vendorById(s.vendor).label} · ${folderName(s.cwd)} · ${shownIn.length ? t('In: {names}', { names: shownIn.join(', ') }) : t('Not in any workbench')}${s.startedBy ? `\n${t('Started by {name}', { name: s.startedBy })}` : ''}\n${t('Click to show in the focused pane, or drag onto a pane (edges open a new pane)')}\n${t('Double-click to rename')}`}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData(DRAG_TYPE, s.id)
                                e.dataTransfer.effectAllowed = 'move'
                                // A selected row drags the whole selection; another row, only itself.
                                draggedSessions.current = selectedHere.length > 1 && selectedHere.includes(s.id) ? selectedHere : [s.id]
                                props.onDragStart(s.id)
                              }}
                              onDragEnd={() => {
                                endNestDrag()
                                props.onDragEnd()
                              }}
                            >
                              <AgentMark vendor={s.vendor} size={14} />
                              <span className="s-title">{s.title}</span>
                              <PullRequestBadge pr={props.pullRequestOf(s)} />
                              {props.pullRequestOf(s) && <ChecksMark root={s.worktree?.root} pr={props.pullRequestOf(s)!} checks={props.checksOf(s)} onFix={() => props.onFixChecks(s)} />}
                              {/* What its agent says it is doing now (oyakata session note): a mark, the words in the row's tooltip. */}
                              {s.note && (
                                <svg className="s-note" width="11" height="11" viewBox="0 0 16 16" role="img" aria-label={t('Note: {note}', { note: s.note })}>
                                  <title>{t('Note: {note}', { note: s.note })}</title>
                                  <path d="M3 2h10a1 1 0 0 1 1 1v6.6L9.6 14H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm6 11.2L13.2 9H9v4.2ZM4.5 5h7v1.2h-7V5Zm0 2.6h4.5v1.2H4.5V7.6Z" fill="currentColor" fillRule="evenodd" />
                                </svg>
                              )}
                              {s.pinned && (
                                <svg className="s-pin" width="11" height="11" viewBox="0 0 16 16" role="img" aria-label={t('Pinned')}>
                                  <title>{t('Pinned')}</title>
                                  <path d="M10.5 1.5 14.5 5.5 12.6 6.2 9.8 9 10.3 12.6 9.3 13.6 6.4 10.7 2.5 14.6 1.4 14.6 1.4 13.5 5.3 9.6 2.4 6.7 3.4 5.7 7 6.2 9.8 3.4Z" fill="currentColor" />
                                </svg>
                              )}
                              {shownInWorkbenches.length > 0 && (
                                <span className="wb-dots">
                                  {shownInWorkbenches.map((w) => (
                                    <span key={w.id} className="wb-dot" data-color={w.color} title={t('Open in {name}', { name: w.name })} />
                                  ))}
                                </span>
                              )}
                              {/* Only while it is not running: working, or asking for an approval, shows as such. */}
                              {props.folderGone(s) && (status === 'not-started' || status === 'exited') ? (
                                <span
                                  className="status st-gone"
                                  title={s.worktree ? t('Its worktree {path} is gone', { path: s.worktree.path }) : t('Its folder {path} is not there', { path: s.cwd })}
                                >
                                  {s.worktree ? t('Worktree gone') : t('Folder missing')}
                                </span>
                              ) : sleepingSessions.has(s.id) && (status === 'not-started' || status === 'exited') ? (
                                <span className="status st-gone">{t('Sleeping')}</span>
                              ) : (
                                <StatusBadge status={status} short />
                              )}
                            </button>
                            {workItem && (
                              <a className="s-worktree-link" href={workItem.url} target="_blank" rel="noreferrer"
                                title={workItem.url}
                                aria-label={t(workItem.kind === 'issues' ? 'Linked issue #{number}' : 'Linked PR #{number}', { number: workItem.number })}>
                                #{workItem.number}
                              </a>
                            )}
                            <button
                              className="row-action s-remove"
                              aria-label={t('Remove {title}', { title: s.title })}
                              title={t('Stop and remove this session')}
                              onClick={() => {
                                if (confirm(removeQuestion(props.state, s))) props.onRemove(s.id)
                              }}
                            >
                              ×
                            </button>
                          </li>
                          {childrenOpen && children.map((c) => (
                            <li key={c.id} className="subagent" title={c.type ? t('A subagent ({type}) is working', { type: c.type }) : t('A subagent is working')}>
                              <span className="subagent-mark" aria-hidden="true">↳</span>
                              <span className="subagent-title">{c.description || c.type || t('Subagent')}</span>
                              <StatusBadge status="working" short />
                            </li>
                          ))}
                          </Fragment>
                        )
                      })}
                    </ul>
                  )}
                </section>
              )
            })}
            {archived.length > 0 && (
              <section className="project archived" aria-label={t('Archived')}>
                <div className="project-head">
                  <button className="project-toggle" aria-expanded={isFolded('open:archived')} onClick={() => toggleFolded('open:archived')}>
                    <span className="project-name">{t('Archived ({n})', { n: archived.length })}</span>
                    <span className="chevron" aria-hidden="true">
                      {isFolded('open:archived') ? '⌄' : '›'}
                    </span>
                  </button>
                </div>
                {isFolded('open:archived') && (
                  <ul className="sessions">
                    {archived.map((s) => (
                      <li key={s.id}>
                        <button
                          className="session"
                          data-vendor={s.vendor}
                          title={t('Click to bring it back and show it')}
                          onClick={() => {
                            props.onUnarchive(s.id)
                            props.onShow(s.id)
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                          }}
                        >
                          <AgentMark vendor={s.vendor} size={14} />
                          <span className="s-title">{s.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </section>
      {wbMenu && menuWorkbench && (
        <WorkbenchRowMenu
          at={wbMenu}
          here={menuWorkbench.id === props.state.activeWorkbenchId}
          elsewhere={props.elsewhere.has(menuWorkbench.id)}
          canRemove={props.state.workbenches.length > 1}
          asleep={menuWorkbench.asleep === true}
          onSleep={() => {
            const ids = sessionsToSleep(props.state, menuWorkbench.id)
            props.update((s) => sleepWorkbench(s, menuWorkbench.id))
            terminals.sleepSessions(ids)
          }}
          onOpen={() => window.oyakata.openWindow(menuWorkbench.id)}
          onRename={() => setEditingWb(menuWorkbench.id)}
          color={menuWorkbench.color}
          onColor={(color) => props.update((st) => setWorkbenchColor(st, menuWorkbench.id, color))}
          onRemove={() => props.onRemoveWorkbench(menuWorkbench.id)}
          onClose={closeWbMenu}
        />
      )}
      {rowMenu && bulkArchive && menuFrom && (
        <PaneActionsMenu
          target={{ tab: null, x: rowMenu.x, y: rowMenu.y, from: menuFrom }}
          label={t('Selected worktrees')}
          actions={[
            ...(selectedHere.some((id) => nestedParents.has(id)) ? [{ label: t('Take {count} selected sessions out from under', { count: selectedHere.length }), run: () => {
              props.update((st) => setSessionsParent(st, selectedHere, ''))
            } }] : []), {
            label: t('Archive {count} selected sessions', { count: selectedHere.length }), run: () => {
            props.onArchive(selectedHere)
            setSelectedWorktreeRows([])
            worktreeSelectionAnchor.current = null
          } }, { label: t('Remove {count} selected sessions…', { count: selectedHere.length }), run: () => {
            props.onRemoveMany(selectedHere)
            setSelectedWorktreeRows([])
            worktreeSelectionAnchor.current = null
          } }]}
          onClose={closeRowMenu}
        />
      )}
      {rowMenu && menuSession && !bulkArchive && (
        <SessionRowMenu
          at={rowMenu}
          keyboardFrom={rowMenu.keyboardFrom}
          session={menuSession}
          onSplit={() => props.onShow(menuSession.id, true)}
          pullRequest={props.pullRequestOf(menuSession)}
          onPullRequestActivity={(root, pr) => setPrActivity({ root, pr, from: rowMenu.keyboardFrom ?? rowMenu.from })}
          onPullRequestState={props.onPullRequestState}
          onGitHubIssues={() => setIssues({ folder: menuSession.cwd, from: rowMenu.keyboardFrom ?? rowMenu.from })}
          onRename={() => setRenaming(menuSession.id)}
          onTakeOut={nestedParents.has(menuSession.id) ? () => props.update((st) => setSessionsParent(st, [menuSession.id], '')) : undefined}
          onToggleRead={() => window.oyakata.setUnread(menuSession.id, !menuSession.unread)}
          onTogglePin={() => props.update((s) => setSessionPinned(s, menuSession.id, !menuSession.pinned))}
          onSleepWorktree={worktreeCanSleep && menuWorktreePath ? () => {
            if (!confirm(t('Put this worktree to sleep? Its running sessions stop. Select a session to start it again.'))) return
            void window.oyakata.sleepWorktree(menuSession.id, menuWorktreePath).then((ids) => {
              if (ids.length) setSleepingSessions((previous) => new Set([...previous, ...ids]))
            }, () => {})
          } : undefined}
          onArchive={() => (menuSession.archived ? props.onUnarchive(menuSession.id) : props.onArchive([menuSession.id]))}
          onRemove={() => {
            if (confirm(removeQuestion(props.state, menuSession))) props.onRemove(menuSession.id)
          }}
          onClose={closeRowMenu}
        />
      )}
      {prActivity && <PullRequestActivityDialog root={prActivity.root} pr={prActivity.pr} onClose={closePrActivity} />}
      {issues && <GitHubIssuesDialog folder={issues.folder} onClose={() => {
        setIssues(null)
        issues.from?.focus()
      }} />}
    </aside>
  )
}

/**
 * Opens a session's folder (its worktree's, for one in a worktree) in an editor installed here or
 * in the system's file manager. Any session has them; failing (the folder has gone), it says why.
 */
function OpenInItems(props: { folder: string; pick: (fn: () => void) => () => void }) {
  const editors = useEditors()
  const say = (why: string) => why && alert(t(why))
  return (
    <>
      <hr />
      <p className="menu-note">{t('Open in')}</p>
      {editors.map((e) => (
        <MenuItem key={e.id} label={e.label} onPick={props.pick(() => void openFileWith(props.folder, undefined, `editor:${e.id}`).then(say))} />
      ))}
      <MenuItem label={fileManagerName()} onPick={props.pick(() => void window.oyakata.openFile(props.folder).then(say))} />
      <hr />
    </>
  )
}

/** A window, for a workbench shown in another one. */
function WindowIcon(props: { className?: string; label: string }) {
  return (
    <svg className={props.className} viewBox="0 0 16 16" width="12" height="12" role="img" aria-label={props.label}>
      <title>{props.label}</title>
      <rect x="1.5" y="4.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" />
      <path d="M5.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v7" fill="none" stroke="currentColor" />
    </svg>
  )
}

/** Closes a menu on Esc (taken first: it must not reach a terminal, where it would stop the agent) or a click outside it. */
function useMenuDismiss(ref: React.RefObject<HTMLDivElement | null>, onClose: () => void, keyboardFrom?: HTMLElement): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
      keyboardFrom?.focus()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [ref, onClose, keyboardFrom])
}

type PaneMenuTarget = { tab: string | null; x: number; y: number; from: HTMLElement }
type NewTabSearch = 'jump' | 'files' | 'browser'

function PaneActionsMenu(props: {
  target: PaneMenuTarget
  label: string
  actions: readonly { label: string; run: () => void }[]
  search?: (mode: NewTabSearch, query: string) => void
  canFindFiles?: boolean
  onOpenWindowsShell?: (preset: WindowsShellPreset) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [choosingShell, setChoosingShell] = useState(false)
  const [wsl, setWsl] = useState(false)
  const [gitBash, setGitBash] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  useMenuDismiss(ref, props.onClose, props.target.from)
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, .menu-item')?.focus()
  }, [props.target, choosingShell])
  useEffect(() => {
    if (!choosingShell) return
    let live = true
    void window.oyakata.hasWindowsWslShell().then((available) => { if (live) setWsl(available) }, () => {})
    void window.oyakata.findGitBash().then((found) => { if (live) setGitBash(found) }, () => {})
    return () => { live = false }
  }, [choosingShell])
  const term = query.trim()
  const actions = choosingShell ? WINDOWS_SHELL_PRESETS.filter((preset) => (wsl || preset.id !== 'wsl') && (gitBash || preset.id !== 'git-bash'))
    .map((preset) => ({ label: t(preset.label), run: () => props.onOpenWindowsShell?.(preset.id) })) : [
    ...props.actions.filter(({ label }) => !term || label.toLocaleLowerCase().includes(term.toLocaleLowerCase())),
    ...(props.search && term ? [
      { label: t('Find sessions and tabs'), run: () => props.search?.('jump', term) },
      ...(props.canFindFiles ? [{ label: t('Find files by name'), run: () => props.search?.('files', term) }] : []),
      { label: t('Open address or search the web'), run: () => props.search?.('browser', term) },
    ] : []),
  ]
  return (
    <div ref={ref} className="options-menu tab-menu" role="menu" aria-label={choosingShell ? t('Open terminal with…') : props.label}
      style={{ left: Math.max(4, Math.min(props.target.x, window.innerWidth - 268)), top: Math.max(4, Math.min(props.target.y, window.innerHeight - 170)) }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}>
      {!choosingShell && props.search && <input type="search" className="palette-input pane-actions-query" value={query} data-shortcut-capture
        aria-label={t('Search new tab options')} placeholder={t('Search new tab options')}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return
          const first = ref.current?.querySelector<HTMLElement>('.menu-item')
          if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus() }
          if (event.key === 'Enter') { event.preventDefault(); first?.click() }
        }} />}
      <MenuList>
        {choosingShell && (
          <button type="button" className="menu-item" role="menuitem" onClick={() => setChoosingShell(false)}>
            <span className="mi-text"><span className="mi-label">‹ {t('Back to new tab options')}</span></span>
          </button>
        )}
        {actions.map(({ label, run }) => (
          <button key={label} type="button" className="menu-item" role="menuitem" onClick={() => { props.onClose(); run() }}>
            <span className="mi-text"><span className="mi-label">{label}</span></span>
          </button>
        ))}
        {!choosingShell && !term && props.onOpenWindowsShell && <MenuItem label={t('Open terminal with…')} arrow onPick={() => setChoosingShell(true)} />}
      </MenuList>
    </div>
  )
}

/** A workbench's menu in the sidebar (right-click on its row). */
function WorkbenchRowMenu(props: {
  at: { x: number; y: number }
  /** The one this window shows. */
  here: boolean
  /** Shown in another window. */
  elsewhere: boolean
  canRemove: boolean
  /** Put to sleep already. */
  asleep: boolean
  onSleep: () => void
  onOpen: () => void
  onRename: () => void
  color: WorkbenchColor | undefined
  onColor: (color: WorkbenchColor) => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useMenuDismiss(ref, props.onClose)
  const pick = (fn: () => void) => () => {
    props.onClose()
    fn()
  }
  return (
    <div
      ref={ref}
      className="options-menu tab-menu workbench-menu"
      role="menu"
      aria-label={t('Workbench')}
      style={{ left: Math.min(props.at.x, window.innerWidth - 268), top: Math.min(props.at.y, window.innerHeight - 140) }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <MenuList>
        {props.elsewhere ? (
          <MenuItem label={t('Go to its window')} onPick={pick(props.onOpen)} />
        ) : (
          !props.here && <MenuItem label={t('Open in new window')} onPick={pick(props.onOpen)} />
        )}
        <MenuItem label={t('Rename…')} onPick={pick(props.onRename)} />
        <div className="wb-colors" role="radiogroup" aria-label={t('Color')}>
          {WORKBENCH_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={props.color === c}
              aria-label={t(c)}
              className="wb-dot wb-swatch"
              data-color={c}
              onClick={() => {
                props.onColor(c)
                props.onClose()
              }}
            />
          ))}
        </div>
        {/* Not one a window shows: shown, it wakes. Opening it wakes it. */}
        {!props.here && !props.elsewhere && !props.asleep && (
          <MenuItem label={t('Sleep')} detail={t('Stops its sessions to free memory and CPU. Opening it wakes it.')} onPick={pick(props.onSleep)} />
        )}
        {props.canRemove && (
          <>
            <hr />
            <MenuItem label={t('Remove…')} detail={t('Its sessions keep running')} onPick={pick(props.onRemove)} />
          </>
        )}
      </MenuList>
    </div>
  )
}

/** A session's menu in the sidebar (right-click on its row). */
function SessionRowMenu(props: {
  at: { x: number; y: number }
  keyboardFrom?: HTMLButtonElement
  session: Session
  pullRequest?: PullRequest
  onPullRequestActivity: (root: string, pr: PullRequest) => void
  onPullRequestState: (root: string, branch: string, pr: PullRequest) => Promise<void>
  onGitHubIssues: () => void
  onSplit: () => void
  onRename: () => void
  onToggleRead: () => void
  onTakeOut?: () => void
  onTogglePin: () => void
  onSleepWorktree?: () => void
  onArchive: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useMenuDismiss(ref, onClose, props.keyboardFrom)
  useLayoutEffect(() => {
    if (props.keyboardFrom) ref.current?.querySelector<HTMLElement>('.menu-item')?.focus()
  }, [props.keyboardFrom])
  const pick = (fn: () => void) => () => {
    onClose()
    fn()
  }
  const { session, pullRequest } = props
  const { worktree } = session
  const top = Math.max(8, Math.min(props.at.y, window.innerHeight - 320))
  return (
    <div
      ref={ref}
      className="options-menu tab-menu session-menu"
      role="menu"
      aria-label={t('Session')}
      style={{ left: Math.max(8, Math.min(props.at.x, window.innerWidth - 248)), top, maxHeight: `calc(100vh - ${top + 8}px)`, overflowY: 'auto' }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => menuKeys(e.nativeEvent)}
    >
      <MenuList>
        {!session.archived && <MenuItem label={t('Rename…')} onPick={pick(props.onRename)} />}
        {!session.archived && <MenuItem label={session.unread ? t('Mark as read') : t('Mark as unread')} onPick={pick(props.onToggleRead)} />}
        {!session.archived && <MenuItem label={session.pinned ? t('Unpin') : t('Pin to the top')} onPick={pick(props.onTogglePin)} />}
        {props.onTakeOut && <MenuItem label={t('Take out from under')} onPick={pick(props.onTakeOut)} />}
        {!session.archived && <MenuItem label={t('Open in split view')} hint={t(window.oyakata.platform === 'darwin' ? 'Option+click' : 'Alt+click')} onPick={pick(props.onSplit)} />}
        {!session.archived && <OpenInItems folder={session.cwd} pick={pick} />}
        {props.onSleepWorktree && <MenuItem label={t('Sleep worktree')} onPick={pick(props.onSleepWorktree)} />}
        {pullRequest && worktree && (
          <>
            <MenuItem
              label={t('Open pull request #{number}', { number: String(pullRequest.number) })}
              detail={t(PULL_REQUEST_STATE_LABEL[pullRequest.state])}
              onPick={pick(() => void window.oyakata.openPullRequest(worktree.root, worktree.branch))}
            />
            <MenuItem label={t('Copy pull request link')} onPick={pick(() => window.oyakata.copyText(pullRequest.url))} />
            <MenuItem label={t('Copy pull request number')} onPick={pick(() => window.oyakata.copyText('#' + pullRequest.number))} />
            <MenuItem label={t('Show pull request activity')} onPick={pick(() => props.onPullRequestActivity(worktree.root, pullRequest))} />
            {pullRequest.state !== 'merged' && <MenuItem
              label={t(pullRequest.state === 'closed' ? 'Reopen pull request…' : 'Close pull request…')}
              onPick={pick(() => void props.onPullRequestState(worktree.root, worktree.branch, pullRequest))}
            />}
          </>
        )}
        {!session.archived && <MenuItem label={t('GitHub issues…')} onPick={pick(props.onGitHubIssues)} />}
        <MenuItem
          label={session.archived ? t('Unarchive') : t('Archive')}
          detail={session.archived ? t('Back to the list') : t('Out of the list and every workbench; it stops')}
          onPick={pick(props.onArchive)}
        />
        <hr />
        <MenuItem label={t('Remove…')} detail={removeDetail(session)} onPick={pick(props.onRemove)} />
      </MenuList>
    </div>
  )
}

const GROUP_BY_LABEL: Record<GroupBy, () => string> = {
  folder: () => t('Folder'),
  status: () => t('Status'),
  date: () => t('Date'),
  none: () => t('None'),
}
const SORT_BY_LABEL: Record<SortBy, () => string> = { updated: () => t('Last updated'), created: () => t('Created'), name: () => t('Name') }

/** The ⚙ on the sessions heading: how they are grouped, sorted and filtered. */
type PullFilter = PullRequest['state'] | 'none'
const PULL_FILTERS: readonly PullFilter[] = ['open', 'draft', 'merged', 'closed', 'none']
const pullFilterLabel = (state: PullFilter) => t(state === 'none' ? 'No pull request' : PULL_REQUEST_STATE_LABEL[state])

function ListViewMenu(props: {
  view: ListView; onChange: (view: ListView) => void; projectChoices: () => SessionGroup[]; resetProjectOrder?: () => void
  pullFilter?: PullFilter; onPullFilterChange: (value?: PullFilter) => void
}) {
  const { view } = props
  const [choosingProject, setChoosingProject] = useState(false)
  const choices = choosingProject || view.projectFilter ? props.projectChoices() : []
  const projectLabel = view.projectFilter && (choices.find((group) => group.key === view.projectFilter)?.label ?? folderName(view.projectFilter))
  const [at, setAt] = useState<{ left: number; offset: number; above: boolean } | null>(null)
  const close = useCallback(() => {
    setChoosingProject(false)
    setAt(null)
  }, [])
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.stopPropagation()
      if (choosingProject) setChoosingProject(false)
      else {
        close()
        trigger.current?.focus()
      }
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [at, choosingProject, close])
  useLayoutEffect(() => {
    if (!at) return
    const selector = choosingProject ? '.project-filter-back' : '.list-view-menu button'
    ref.current?.querySelector<HTMLButtonElement>(selector)?.focus()
  }, [at, choosingProject])
  const set = (patch: Partial<ListView>) => props.onChange({ ...view, ...patch })
  const pickProject = (projectFilter?: string) => {
    set({ projectFilter })
    close()
    trigger.current?.focus()
  }
  const byName = view.sortBy === 'name'
  const filter = STATUS_FILTERS.find((g) => g.key === view.statusFilter)
  return (
    <div className="list-view-tools" ref={ref}>
      {projectLabel && (
        <button
          className="session-filter"
          aria-label={t('Clear project filter ({project})', { project: projectLabel })}
          title={t('Clear project filter ({project})', { project: projectLabel })}
          onClick={() => {
            set({ projectFilter: undefined })
            trigger.current?.focus()
          }}
        >
          <span>{projectLabel}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {filter && (
        <button
          className="session-filter"
          aria-label={t('Clear status filter ({status})', { status: t(filter.label) })}
          title={t('Clear status filter ({status})', { status: t(filter.label) })}
          onClick={() => {
            set({ statusFilter: undefined })
            trigger.current?.focus()
          }}
        >
          <span>{t(filter.label)}</span>
          <span aria-hidden="true">×</span>
        </button>
      )}
      {props.pullFilter && (
        <button type="button" className="session-filter" aria-label={t('Clear pull request filter')}
          onClick={() => { props.onPullFilterChange(); trigger.current?.focus() }}>
          <span>{pullFilterLabel(props.pullFilter)}</span><span aria-hidden="true">×</span>
        </button>
      )}
      <button
        ref={trigger}
        className="head-action"
        title={t('Group, sort and filter')}
        aria-label={t('Group, sort and filter')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          if (at) return close()
          const r = e.currentTarget.getBoundingClientRect()
          const below = window.innerHeight - r.bottom
          const above = below < 520 && r.top > below
          setAt({
            left: Math.max(8, Math.min(r.left, window.innerWidth - 268)),
            offset: (above ? window.innerHeight - r.top : r.bottom) + 4,
            above,
          })
        }}
      >
        ⚙
      </button>
      {at && (
        <div
          className="options-menu list-view-menu"
          role="menu"
          aria-label={t(choosingProject ? 'Filter by project' : 'Group, sort and filter')}
          onKeyDown={(event) => menuKeys(event.nativeEvent)}
          style={{ left: at.left, [at.above ? 'bottom' : 'top']: at.offset, maxHeight: `calc(100vh - ${at.offset + 8}px)` }}
        >
          {choosingProject ? (
            <MenuList>
              <button className="menu-item project-filter-back" role="menuitem" onClick={() => setChoosingProject(false)}>
                ‹ {t('Back to filters')}
              </button>
              <MenuItem label={t('All projects')} checked={view.projectFilter === undefined} onPick={() => pickProject()} />
              {choices.map((group) => (
                <MenuItem
                  key={group.key}
                  label={group.label}
                  detail={group.detail}
                  checked={view.projectFilter === group.key}
                  onPick={() => pickProject(group.key)}
                />
              ))}
            </MenuList>
          ) : <MenuList>
            <MenuItem label={t('Filter by project')} hint={projectLabel || undefined} arrow onPick={() => setChoosingProject(true)} />
            <hr />
            <p className="menu-heading">{t('Filter by status')}</p>
            <MenuItem label={t('All sessions')} checked={view.statusFilter === undefined} onPick={() => set({ statusFilter: undefined })} />
            {STATUS_FILTERS.map((g) => (
              <MenuItem key={g.key} label={t(g.label)} checked={view.statusFilter === g.key} onPick={() => set({ statusFilter: g.key })} />
            ))}
            <MenuItem label={t('Hide detached worktrees')} toggle checked={!!view.hideDetached}
              onPick={() => { set({ hideDetached: view.hideDetached ? undefined : true }); close(); trigger.current?.focus() }} />
            <hr />
            <p className="menu-heading">{t('Filter by pull request')}</p>
            <MenuItem label={t('Any pull request status')} checked={props.pullFilter === undefined} onPick={() => props.onPullFilterChange()} />
            {PULL_FILTERS.map((state) => (
              <MenuItem key={state} label={pullFilterLabel(state)} checked={props.pullFilter === state} onPick={() => props.onPullFilterChange(state)} />
            ))}
            <hr />
            <p className="menu-heading">{t('Group by')}</p>
            {(Object.keys(GROUP_BY_LABEL) as GroupBy[]).map((g) => (
              <MenuItem key={g} label={GROUP_BY_LABEL[g]()} checked={view.groupBy === g} onPick={() => set({ groupBy: g })} />
            ))}
            <hr />
            <p className="menu-heading">{t('Sort by')}</p>
            {(Object.keys(SORT_BY_LABEL) as SortBy[]).map((s) => (
              <MenuItem key={s} label={SORT_BY_LABEL[s]()} checked={view.sortBy === s} onPick={() => set({ sortBy: s })} />
            ))}
            <hr />
            <MenuItem label={byName ? t('Z to A') : t('Newest first')} checked={!view.ascending} onPick={() => set({ ascending: false })} />
            <MenuItem label={byName ? t('A to Z') : t('Oldest first')} checked={view.ascending} onPick={() => set({ ascending: true })} />
            <hr />
            <button
              className="menu-item"
              role="menuitem"
              disabled={isDefaultListView(view) && !props.resetProjectOrder && !props.pullFilter}
              onClick={() => {
                if (props.pullFilter) props.onPullFilterChange()
                props.onChange(DEFAULT_LIST_VIEW)
                props.resetProjectOrder?.()
                close()
                trigger.current?.focus()
              }}
            >
              <span className="mi-text">
                <span className="mi-label">{t('Reset to default')}</span>
              </span>
            </button>
          </MenuList>}
        </div>
      )}
    </div>
  )
}

/**
 * A tab's right-click menu: whether the session is shown as a chat
 * or as its terminal (two views of the same running agent), and closing the tab.
 */
type ContinueIn = 'chat' | 'terminal' | 'fork-chat' | 'change-worktree'

const TRANSCRIPT_VIEW_LABEL = { normal: 'Normal', thinking: 'Thinking summaries', verbose: 'Verbose' } as const

function TranscriptViewItems(props: { session: Session; onClose: () => void }) {
  const { view, choices, select } = useTranscriptViewOptions(props.session)
  return (
    <>
      <p className="menu-note">{t('Transcript view')} · Ctrl+O</p>
      {choices.map((choice) => (
        <MenuItem key={choice} label={t(TRANSCRIPT_VIEW_LABEL[choice])} checked={view === choice} onPick={() => {
          select(choice)
          props.onClose()
        }} />
      ))}
      <hr />
    </>
  )
}

function TabMenu(props: {
  at: { x: number; y: number }
  session: Session
  onView: (view: SessionView) => void
  /** Continues the conversation the other way: in a terminal (as a copy) or as a chat with no terminal. */
  onContinueIn: (form: ContinueIn) => void
  /** Edits the session's name in place on its tab; unset for a new session not yet started. */
  onRename?: () => void
  onOpenTerminalWindow?: () => void
  onOpenShell?: (side?: 'right' | 'bottom') => void
  onCloseTab: () => void
  /** Closes the pane's other tabs; unset when the pane has no others. */
  onCloseOthers?: () => void
  /** Close the tabs to the left or right of this one; unset when there are none there. */
  onCloseLeft?: () => void
  onCloseRight?: () => void
  /** Closes the pane; unset when it is the only one. */
  onClosePane?: () => void
  /** Shown with more than one pane. */
  onEvenPanes?: () => void
  /** Stops this conversation and starts a new one in the same folder; unset when there is none to leave. */
  onNewConversation?: () => void
  /** The agents the conversation can be handed to; unset when it cannot be. */
  handOffTargets?: readonly { id: VendorId; label: string }[]
  onHandOff?: (vendor: VendorId) => void
  onQuickCommands?: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    // Taken first: Esc closes the menu and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [onClose])
  const view = props.session.view ?? 'terminal'
  const top = Math.max(4, Math.min(props.at.y, window.innerHeight - 230))
  const pick = (fn: () => void) => () => {
    fn()
    onClose()
  }
  // The branch its folder is on as the menu opens (none for a folder that is not a repository, or on a detached HEAD).
  const [branch, setBranch] = useState<string | null>(null)
  const folder = props.session.draft ? undefined : props.session.cwd
  useEffect(() => {
    if (!folder) return
    let live = true
    void window.oyakata.gitHead(folder).then((head) => live && setBranch(head && 'branch' in head ? head.branch : null), () => {})
    return () => {
      live = false
    }
  }, [folder])
  // The name other Claude Code sessions send messages to.
  const [messageName, setMessageName] = useState<string | null>(null)
  const { vendor, vendorSessionId } = props.session
  useEffect(() => {
    if (vendor !== 'claude' || !vendorSessionId) return
    let live = true
    void window.oyakata.messageName(vendorSessionId).then((name) => live && setMessageName(name))
    return () => {
      live = false
    }
  }, [vendor, vendorSessionId])
  return (
    <div
      ref={ref}
      className="options-menu tab-menu"
      role="menu"
      aria-label={t('Tab')}
      style={{ left: Math.max(4, Math.min(props.at.x, window.innerWidth - 268)), top, maxHeight: window.innerHeight - top - 4, overflowY: 'auto' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <MenuList>
        {!props.session.draft && hasChatView(props.session.vendor) && !runsChatOnly(props.session) && (
          <>
            <p className="menu-note">{t('Show as')}</p>
            <MenuItem label={t('Chat')} checked={view === 'chat'} onPick={pick(() => props.onView('chat'))} />
            <MenuItem label={t('Terminal')} checked={view === 'terminal'} onPick={pick(() => props.onView('terminal'))} />
            <hr />
          </>
        )}
        {!props.session.draft && vendor === 'claude' && (view === 'chat' || runsChatOnly(props.session)) && (
          <TranscriptViewItems session={props.session} onClose={onClose} />
        )}
        {!props.session.draft && runsChatOnly(props.session) && !!props.session.vendorSessionId && (
          <>
            {usesCodexAppServer(props.session) && (
              <>
                <MenuItem
                  label={t('Fork conversation')}
                  detail={t('Copy the conversation to a new chat tab. Both chats use the same files.')}
                  onPick={pick(() => props.onContinueIn('fork-chat'))}
                />
                <MenuItem label={t('Change working location…')} onPick={pick(() => props.onContinueIn('change-worktree'))} />
              </>
            )}
            <MenuItem
              label={t('Continue in terminal')}
              detail={t('A new terminal tab with a copy of this conversation. This chat stays.')}
              onPick={pick(() => props.onContinueIn('terminal'))}
            />
            <hr />
          </>
        )}
        {!props.session.draft && (props.session.vendor === 'claude' || props.session.vendor === 'codex') && !runsChatOnly(props.session) && (
          <>
            <MenuItem
              label={t('Continue in chat')}
              detail={t('Stops this terminal and continues the conversation as a chat.')}
              onPick={pick(() => props.onContinueIn('chat'))}
            />
            <hr />
          </>
        )}
        {props.onRename && (
          <>
            <MenuItem label={t('Rename…')} detail={t('Or double-click the tab')} onPick={pick(props.onRename)} />
            <hr />
          </>
        )}
        {messageName && (
          <>
            <MenuItem label={t('Copy message name')} detail={messageName} onPick={pick(() => window.oyakata.copyText(messageName))} />
            <hr />
          </>
        )}
        {!props.session.draft && view === 'terminal' && !runsChatOnly(props.session) && <MenuItem label={t('Copy session ID')}
          onPick={pick(() => window.oyakata.copyText(props.session.id))} />}
        {props.onOpenTerminalWindow && <MenuItem label={t('Open terminal in new window')} onPick={pick(props.onOpenTerminalWindow)} />}
        {props.onQuickCommands && <MenuItem label={t('Quick commands…')} onPick={pick(props.onQuickCommands)} />}
        {branch && folder && (
          <>
            {/* Read again as it is picked: an agent may have switched branches since the menu opened. */}
            <MenuItem label={t('Copy branch name')} detail={branch} onPick={pick(() => void window.oyakata.gitHead(folder).then((head) => {
              if (head && 'branch' in head) window.oyakata.copyText(head.branch)
            }, () => {}))} />
            <hr />
          </>
        )}
        {!props.session.draft && <OpenInItems folder={props.session.cwd} pick={pick} />}
        {props.onOpenShell && <MenuItem label={t('Open terminal here')} onPick={pick(() => props.onOpenShell?.())} />}
        {props.onOpenShell && view === 'terminal' && !runsChatOnly(props.session) && (
          <>
            <MenuItem label={t('Split terminal right')} onPick={pick(() => props.onOpenShell?.('right'))} />
            <MenuItem label={t('Split terminal down')} onPick={pick(() => props.onOpenShell?.('bottom'))} />
          </>
        )}
        {props.onNewConversation && <MenuItem label={t('New conversation')} onPick={pick(props.onNewConversation)} />}
        {props.handOffTargets?.map((v) => <MenuItem key={v.id} label={t('Hand off to {agent}', { agent: v.label })} onPick={pick(() => props.onHandOff?.(v.id))} />)}
        <MenuItem label={t('Close tab')} detail={`Ctrl+W · ${t('The session keeps running')}`} onPick={pick(props.onCloseTab)} />
        {props.onCloseOthers && <MenuItem label={t('Close other tabs')} onPick={pick(props.onCloseOthers)} />}
        {props.onCloseLeft && <MenuItem label={t('Close tabs to the left')} onPick={pick(props.onCloseLeft)} />}
        {props.onCloseRight && <MenuItem label={t('Close tabs to the right')} onPick={pick(props.onCloseRight)} />}
        {props.onEvenPanes && <MenuItem label={t('Make the panes the same size')} detail="Ctrl+Shift+B" onPick={pick(props.onEvenPanes)} />}
        {props.onClosePane && <MenuItem label={t('Close pane')} detail="Ctrl+Shift+W" onPick={pick(props.onClosePane)} />}
      </MenuList>
    </div>
  )
}

/** Status in words, color and a shape, so it never relies on color alone. */
function StatusBadge(props: { status: SessionStatus; short?: boolean }) {
  const label = (props.short ? STATUS_SHORT_LABEL : STATUS_LABEL)[props.status]
  const mark = useWorkingMark('turn', props.status === 'working' || props.status === 'background')
  return (
    <span className={`status st-${props.status}`} title={t(STATUS_LABEL[props.status])}>
      <span className="st-icon" aria-hidden="true" ref={mark}>
        {STATUS_ICON[props.status]}
      </span>
      {t(label)}
    </span>
  )
}

const PULL_REQUEST_STATE_LABEL: Record<PullRequest['state'], string> = { open: 'Open for review', draft: 'Draft', merged: 'Merged', closed: 'Closed' }

/** The pull request of a session's branch, by its number, in the color of its state. */
function PullRequestBadge(props: { pr: PullRequest | undefined }) {
  const { pr } = props
  if (!pr) return null
  const label = t('Pull request #{number}: {state}', { number: String(pr.number), state: t(PULL_REQUEST_STATE_LABEL[pr.state]) })
  return (
    <span className={`s-pr pr-${pr.state}`} title={label} aria-label={label}>
      {/* Two branches: one coming back to the other (a pull request), or joined into it (merged). */}
      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="4" cy="3.5" r="1.75" />
        <circle cx="4" cy="12.5" r="1.75" />
        {pr.state === 'merged' ? (
          <>
            <circle cx="12" cy="9" r="1.75" />
            <path d="M4 5.25v5.5M4 5.25c0 2.5 2.5 3.75 6.25 3.75" />
          </>
        ) : (
          <>
            <circle cx="12" cy="12.5" r="1.75" />
            <path d="M4 5.25v5.5M12 10.75V6.5a2 2 0 0 0-2-2H7.5M9 3 7.5 4.5 9 6" />
          </>
        )}
      </svg>
      #{pr.number}
    </span>
  )
}

/** Count of sessions in a workbench that need the user. */
function AttentionBadge(props: { summary: { needsApproval: number; waiting: number } }) {
  const { needsApproval, waiting } = props.summary
  const parts: string[] = []
  if (needsApproval) parts.push(needsApproval === 1 ? t('{count} needs approval', { count: needsApproval }) : t('{count} need approval', { count: needsApproval }))
  if (waiting) parts.push(t('{count} waiting', { count: waiting }))
  if (parts.length === 0) return null
  const label = parts.join(', ')
  return (
    <span className={`wb-badge ${needsApproval ? 'approval' : 'waiting'}`} title={label} aria-label={label}>
      {needsApproval ? `! ${needsApproval}` : ''}
      {needsApproval && waiting ? ' · ' : ''}
      {waiting ? `✓ ${waiting}` : ''}
    </span>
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

/** The folder a session runs in: its worktree's, or the one it was started in. */
function showsChat(session: Session | null | undefined): boolean {
  return !!session && ((session.view === 'chat' && hasChatView(session.vendor)) || runsChatOnly(session))
}

function sessionFolder(session: Session): string {
  return session.worktree?.path ?? session.cwd
}

/**
 * In a pane, a session whose folder is not there (moved, renamed, on a drive not connected):
 * what happened, choosing the folder it became, and removing it. It starts again by itself
 * when the folder comes back.
 */
function FolderGone(props: { session: Session; onChoose: () => void; onRemove: () => void }) {
  const resumes = Boolean(props.session.vendorSessionId)
  return (
    <div className="pane-gone" role="status">
      <h3>{t('This session’s folder is not there')}</h3>
      <p>{t('{path} is not there: it was moved or renamed, or it is on a drive that is not connected. The session does not start, as in another folder it would work on other files.', { path: props.session.cwd })}</p>
      <p>{t('It starts by itself when the folder is back. If it moved, choose where it is now.')}</p>
      {resumes && <p>{t('Its conversation then goes on from where it was. If the agent cannot find it there, it stops; New conversation in the pane header starts a new one.')}</p>}
      <div className="pane-gone-actions">
        <button className="mini" onClick={props.onChoose}>
          {t('Choose the folder…')}
        </button>
        <button className="mini" onClick={props.onRemove}>
          {t('Remove the session')}
        </button>
      </div>
    </div>
  )
}

/**
 * In a pane, a session whose worktree was taken away outside the app: what happened, making it
 * again where it was (on its branch, when that is still there: the session then goes on), and
 * removing the session.
 */
/** Why the main process could not make a worktree again, in the app's language (git's own words stay as they are). */
function whyInWords(why: string): string {
  const branch = /^Its branch (.+) is not there either\.$/.exec(why)?.[1]
  return branch ? t('Its branch {branch} is not there either.', { branch }) : t(why)
}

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
      <p>{t('{path} was taken away outside Oyakata, so the session does not start: in another folder it would work on other files.', { path: tree.path })}</p>
      {tree.branch && <p>{t('Its branch {branch} may still be there, in {repo}: made again on it, the session goes on (what was not committed went with the folder).', { branch: tree.branch, repo: folderName(tree.root) })}</p>}
      {refused && <p className="pane-gone-why">{t('It could not be made again: {why}', { why: whyInWords(refused) })}</p>}
      <div className="pane-gone-actions">
        {tree.branch && (
          <button className="mini" disabled={making} onClick={again}>
            {making ? t('Making it again…') : t('Make it again')}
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

function Pane(props: {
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
  onDragStart: (source: DragSource) => void
  onDragEnd: () => void
  onDrop: (side: DropSide) => void
  /** A dragged session dropped on the tab row, before the tab at `index` (or at the end). */
  onTabDrop: (index: number) => void
  onActivate: (sessionId: string) => void
  onCloseTab: (sessionId: string) => void
  onOpenShell: (sessionId: string, side?: 'right' | 'bottom', windowsShell?: WindowsShellPreset) => void
  /** Above 0 while the shown session's terminal is being searched; each Ctrl+F counts one up. */
  searchRequest: number
  onCloseSearch: () => void
  onCloseOtherTabs: (sessionId: string) => void
  onCloseTabsBeside: (sessionId: string, side: 'left' | 'right') => void
  onEvenPanes: () => void
  canClosePane: boolean
  onSplit: (side: 'right' | 'bottom') => void
  onClose: () => void
  /** The ＋: the New session page in this pane (a new tab when it holds sessions). */
  onNewHere: () => void
  onNewTabSearch: (mode: NewTabSearch, query: string) => void
  onNewShellDraft: () => void
  draft: DraftActions
  onStartFresh: (session: Session) => void
  /** Takes a chat back to before one of its messages (see rewindConversation), that message put back in its box. */
  onRewind: (session: Session, req: RewindRequest) => Promise<string | null>
  /** Opens the session a message came from, by its name, or null when there is none. */
  openSessionNamed?: (name: string) => (() => void) | null
  /** Starts the sign-in of the agent of a session, when it no longer works. */
  onSignIn: (session: Session) => void
  /** A session's worktree setup run again, or waited for no longer (and its bar closed). */
  onSetupRetry: (sessionId: string) => void
  onSetupSkip: (sessionId: string) => void
  onQuickCommands: (sessionId: string, at: { x: number; y: number }) => void
  onContinueIn: (session: Session, form: ContinueIn) => void
  onHandOff: (session: Session, vendor: VendorId) => void
  commandFor: (vendor: VendorId) => string
  /** Whether an agent is in the new session list (see the settings). */
  shownFor: (vendor: VendorId) => boolean
  recentModels?: NonNullable<AppState['settings']>['recentModels']
  onApplyOptions: (session: Session, launch: LaunchOptions, restart: boolean, permissionChosen: boolean) => void
  onSetView: (session: Session, view: SessionView) => void
  onRename: (session: Session, title: string) => void
  onToggleChatPin: (sessionId: string) => void
  /** The shown session's folder is not there (its worktree taken away, a folder moved, a drive not connected). */
  folderGone: boolean
  onRemove: (session: Session) => void
  /** A session's worktree taken away outside the app, made again where it was: why it could not be, or null. */
  onMakeWorktreeAgain: (session: Session) => Promise<string | null>
  onMoveFolder: (session: Session) => void
  /** Every tab's ID in order: sessions and files (see isFileTab). */
  tabIds: string[]
  /** The file shown, when the shown tab is one. */
  shownFile: string | null
  /** The page of the app's browser shown (its tab's ID), when the shown tab is one. */
  shownPage: string | null
  /** The scheduled tasks' page is the shown tab. */
  shownScheduled: boolean
  scheduled: Parameters<typeof ScheduledPage>[0]
  pagesById: ReadonlyMap<string, BrowserPage>
  recentLocalPages?: readonly string[]
  onVisitBrowserAddress: (address: string) => void
  onNewBrowserTab: (paneId: string) => void
  /** Where notes on parts of a page can go, and how (see pageNotes.tsx). */
  pageNotes: PageNotesActions
  previewFiles: ReadonlySet<string>
  onKeepFile: (id: string) => void
  jumpArrival: { id: string; count: number } | null
  folderOfFile: (path: string) => string | null
  referenceFile: (path: string) => ((firstLine: number, lastLine: number) => void) | undefined
}) {
  // A pane just made (split off, or opened) comes in with a short fade; not the ones there at the start.
  const [fresh] = useState(() => panesShown && !seenPanes.has(props.paneId))
  seenPanes.add(props.paneId)
  const bodyRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const [dropSide, setDropSide] = useState<DropSide | null>(null)
  const [tabDropAt, setTabDropAt] = useState<number | null>(null)
  const [tabMenu, setTabMenu] = useState<{ sessionId: string; x: number; y: number } | null>(null)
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
  const menuIndex = menuSession ? props.tabIds.indexOf(menuSession.id) : -1
  const auxiliaryTab = paneMenu?.tab
  const auxiliaryIndex = auxiliaryTab ? props.tabIds.indexOf(auxiliaryTab) : -1
  const { session } = props
  const tabById = new Map(props.tabs.map((tab) => [tab.id, tab]))
  // The tab shown: a session's, a file's, or a page's.
  const shownFile = props.shownFile
  const shownPage = props.shownPage
  const shownTab = shownFile ?? shownPage ?? (props.shownScheduled ? SCHEDULED_TAB : null) ?? session?.id ?? null
  // With more tabs than the row holds it scrolls sideways; the one shown stays in view.
  useEffect(() => {
    headRef.current?.querySelector('.tab[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [shownTab, props.tabIds.length])
  // Two or more tabs: one of them can be dragged to an edge of this same pane to split it off.
  const tabbed = props.tabIds.length > 1
  // The New session page: nothing runs until it is started.
  const isDraft = session?.draft === true
  // Its worktree was taken away outside the app: it is not started (anywhere else either) and says
  // so. One still running goes on as it is.
  const gone = Boolean(session && !isDraft && props.folderGone && (props.status === 'not-started' || props.status === 'exited'))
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
  const acceptsDrop = props.drag !== null && (!isSource || tabbed)
  // A chat-only session (Claude Code's stream mode) is always a chat: it has no terminal.
  const chat = showsChat(session)
  // Back from the chat: the terminal was hidden, so fit and redraw it.
  useEffect(() => {
    if (session && !session.draft && !chat) terminals.showSession(session.id)
  }, [chat, session])
  const startDrag = (e: ReactDragEvent<HTMLElement>, sessionId: string) => {
    e.stopPropagation()
    e.dataTransfer.setData(DRAG_TYPE, sessionId)
    e.dataTransfer.effectAllowed = 'move'
    props.onDragStart({ sessionId, fromPaneId: props.paneId })
  }
  // The tab row (or the single header) takes drops as a new tab at the pointer.
  const rowDrop = {
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      if (!props.drag) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      const at = tabIndexAt(e, props.tabIds.length)
      if (at !== tabDropAt) setTabDropAt(at)
    },
    onDragLeave: () => setTabDropAt(null),
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      if (!props.drag) return
      e.preventDefault()
      e.stopPropagation()
      props.onTabDrop(tabIndexAt(e, props.tabIds.length))
      setTabDropAt(null)
    },
  }
  // The ＋ sits right after the tabs (or among the buttons of an empty pane).
  const paneMenuEvents = (tab: string | null) => ({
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
      aria-label={t('New session in this pane')} aria-haspopup="menu" aria-expanded={paneMenu?.tab === null}
      onClick={props.onNewHere} {...paneMenuEvents(null)}>
      ＋
    </button>
  )
  const canOpenShell = session && !isDraft && session.cwd && !props.folderGone
  const sessionShown = session && !isDraft && !shownFile && !shownPage && !props.shownScheduled
  const canStartFresh = sessionShown && !!session.vendorSessionId && canResume(session.vendor) && ['running', 'waiting', 'exited'].includes(props.status)
  const handOffTo = sessionShown && !!session.vendorSessionId && canHandOffFrom(session.vendor) ? handOffTargets(session.vendor) : []
  const startFresh = () => {
    if (!session) return
    if (confirm(t('Start a new conversation in "{title}"? The current one will no longer be resumed here.', { title: session.title }))) props.onStartFresh(session)
  }
  const moreActions = [
    ...(canStartFresh ? [{ label: t('New conversation'), run: startFresh }] : []),
    ...handOffTo.map((v) => ({ label: t('Hand off to {agent}', { agent: v.label }), run: () => session && props.onHandOff(session, v.id) })),
    { label: t('Split right'), run: () => props.onSplit('right') },
    { label: t('Split down'), run: () => props.onSplit('bottom') },
    ...(props.canClosePane ? [{ label: t('Make the panes the same size'), run: props.onEvenPanes }] : []),
  ]
  const paneButtons = (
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
  )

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
        title={preview ? `${path}\n${t('Only looked at: the next file opened takes its place. Double-click to keep it open.')}` : path}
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
        <button
          className="tab-x"
          aria-label={t('Close tab {title}', { title: name })}
          title={t('Close')}
          onClick={(e) => {
            e.stopPropagation()
            props.onCloseTab(id)
          }}
        >
          ×
        </button>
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
      dropBefore={tabDropAt === i}
      onActivate={() => props.onActivate(id)}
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
        <button
          className="tab-x"
          aria-label={t('Close tab {title}', { title: t('Scheduled') })}
          title={t('Close')}
          onClick={(e) => {
            e.stopPropagation()
            props.onCloseTab(id)
          }}
        >
          ×
        </button>
      </div>
    )
  }

  /** One tab of the row: a session, a file (see fileTab), a page (see webTab) or the scheduled tasks' page. */
  const renderTab = (id: string, i: number) => {
    if (isFileTab(id) || isHtmlPreviewTab(id)) return fileTab(id, i)
    if (isScheduledTab(id)) return scheduledTab(id, i)
    if (isWebTab(id)) return webTab(id, i)
    const tab = tabById.get(id)
    if (!tab) return null
    const st = props.statusOf(tab.id)
    const on = tab.id === shownTab
    const renameFromTitle = on && !tab.draft && tab.vendor === 'claude' && showsChat(tab)
    return (
      <div
        key={tab.id}
        role="tab"
        aria-selected={on}
        tabIndex={on ? 0 : -1}
        className={`tab ${on ? 'on' : ''} ${tab.unread ? 'unread' : ''} ${tabDropAt === i ? 'drop-before' : ''} ${props.drag?.sessionId === tab.id ? 'dragging' : ''}`}
        data-vendor={tab.vendor}
        title={`${tab.draft ? t('New session') : tab.title}\n${vendorById(tab.vendor).label} · ${folderName(tab.cwd)} · ${t(STATUS_LABEL[st])}${!tab.draft && hasChatView(tab.vendor) ? `\n${t('Right-click to show it as a chat or as its terminal')}` : ''}${!tab.draft ? `\n${t('Double-click to rename')}` : ''}`}
        onContextMenu={(e) => {
          e.preventDefault()
          setTabMenu({ sessionId: tab.id, x: e.clientX, y: e.clientY })
        }}
        draggable={renaming !== tab.id}
        onDragStart={(e) => startDrag(e, tab.id)}
        onDragEnd={props.onDragEnd}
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
            title={t('Rename…')}
            onClick={(e) => {
              e.stopPropagation()
              setRenaming(tab.id)
            }}
          >
            {tab.title}
          </button>
        ) : (
          <span className="tab-title">{tab.draft ? t('New session') : tab.title}</span>
        )}
        <TabStatus status={st} />
        <button
          className="tab-x"
          aria-label={t('Close tab {title}', { title: tab.title })}
          title={t('Close this tab (the session keeps running)')}
          onClick={(e) => {
            e.stopPropagation()
            props.onCloseTab(tab.id)
          }}
        >
          ×
        </button>
      </div>
    )
  }

  return (
    <section
      className={`pane ${props.focused ? 'focused' : ''} ${isSource && !tabbed ? 'drag-source' : ''}${fresh ? ' pane-new' : ''}`}
      data-vendor={session?.vendor}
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
        ]} />}
      {moreMenu && <PaneActionsMenu target={moreMenu} label={t('Pane options')} onClose={closeMoreMenu} actions={moreActions} />}
      {paneMenu && auxiliaryTab && auxiliaryIndex >= 0 && <PaneActionsMenu target={paneMenu} label={t('Tab actions')} onClose={closePaneMenu}
        actions={[
          { label: t('Close tab'), run: () => props.onCloseTab(auxiliaryTab) },
          ...(auxiliaryIndex > 0 ? [{ label: t('Close tabs to the left'), run: () => props.onCloseTabsBeside(auxiliaryTab, 'left') }] : []),
          ...(auxiliaryIndex < props.tabIds.length - 1 ? [{ label: t('Close tabs to the right'), run: () => props.onCloseTabsBeside(auxiliaryTab, 'right') }] : []),
        ]} />}
      {tabMenu && menuSession && (
        <TabMenu
          at={tabMenu}
          session={menuSession}
          onView={(view) => {
            if (menuSession.id !== shownTab) props.onActivate(menuSession.id)
            props.onSetView(menuSession, view)
          }}
          onContinueIn={(form) => props.onContinueIn(menuSession, form)}
          onQuickCommands={menuSession.draft || !menuSession.cwd ? undefined : () => props.onQuickCommands(menuSession.id, tabMenu)}
          onRename={menuSession.draft ? undefined : () => setRenaming(menuSession.id)}
          onOpenTerminalWindow={menuSession.id === shownId && terminals.canOpenTerminalWindow(menuSession.id) ? () => terminals.openTerminalWindow(menuSession) : undefined}
          onOpenShell={menuSession.draft || !menuSession.cwd ? undefined : (side) => props.onOpenShell(menuSession.id, side)}
          onCloseTab={() => props.onCloseTab(menuSession.id)}
          onCloseOthers={tabbed ? () => props.onCloseOtherTabs(menuSession.id) : undefined}
          onCloseLeft={menuIndex > 0 ? () => props.onCloseTabsBeside(menuSession.id, 'left') : undefined}
          onCloseRight={menuIndex >= 0 && menuIndex < props.tabIds.length - 1 ? () => props.onCloseTabsBeside(menuSession.id, 'right') : undefined}
          onClosePane={props.canClosePane ? props.onClose : undefined}
          onEvenPanes={props.canClosePane ? props.onEvenPanes : undefined}
          onNewConversation={!menuSession.draft && menuSession.vendorSessionId && canResume(menuSession.vendor) && ['running', 'waiting', 'exited'].includes(props.statusOf(menuSession.id)) ? () => {
            if (confirm(t('Start a new conversation in "{title}"? The current one will no longer be resumed here.', { title: menuSession.title }))) props.onStartFresh(menuSession)
          } : undefined}
          handOffTargets={!menuSession.draft && menuSession.vendorSessionId && canHandOffFrom(menuSession.vendor) ? handOffTargets(menuSession.vendor) : undefined}
          onHandOff={(vendor) => props.onHandOff(menuSession, vendor)}
          onClose={closeTabMenu}
        />
      )}
      {shownFile || shownPage || props.shownScheduled ? (
        <>
          <header ref={headRef} className={`pane-head tabbed ${tabDropAt !== null ? 'tab-drop' : ''}`} {...rowDrop}>
            <div className="tab-row" role="tablist" aria-label={t('Sessions in this pane')}>
              {props.tabIds.map(renderTab)}
              <div className={`tab-end ${tabDropAt === props.tabIds.length ? 'drop-before' : ''}`}>{newButton}</div>
            </div>
            {shownFile && !isHtmlPreviewTab(shownFile) && <div ref={setFileTools} />}
            {paneButtons}
          </header>
          {shownFile && isHtmlPreviewTab(shownFile) ? (
            <HtmlPreview key={shownFile} path={htmlPreviewPath(shownFile)} />
          ) : shownFile ? (
            <FileEditor
              key={shownFile}
              tools={fileTools}
              paneId={props.paneId}
              workbenchId={props.workbenchId}
              path={fileTabPath(shownFile)}
              folder={props.folderOfFile(fileTabPath(shownFile))}
              onReference={props.referenceFile(fileTabPath(shownFile))}
              onEdited={() => props.onKeepFile(shownFile)}
            />
          ) : shownPage ? (
            <div className="web-body">
              <BrowserBar
                key={shownPage}
                pageId={webTabPage(shownPage)}
                initialUrl={props.pagesById.get(webTabPage(shownPage))?.url ?? ''}
                recentLocalPages={props.recentLocalPages}
                onVisitAddress={props.onVisitBrowserAddress}
                onNewTab={() => props.onNewBrowserTab(props.paneId)}
                onAnnotate={() => void togglePagePick(webTabPage(shownPage), props.pageNotes.add)}
                tools={<AnnotateButton pageId={webTabPage(shownPage)} notes={props.pageNotes} />}
              />
              <BrowserDownloadShelf pageId={webTabPage(shownPage)} />
              <PageNotesTray pageId={webTabPage(shownPage)} notes={props.pageNotes} />
              <BrowserSlot pageId={webTabPage(shownPage)} />
            </div>
          ) : props.shownScheduled ? (
            <ScheduledPage {...props.scheduled} />
          ) : null}
        </>
      ) : session ? (
        <>
          {/* Tabs even for one session: each says by its mark which agent it runs. */}
          <header ref={headRef} className={`pane-head tabbed ${tabDropAt !== null ? 'tab-drop' : ''}`} {...rowDrop}>
            <div className="tab-row" role="tablist" aria-label={t('Sessions in this pane')}>
                {props.tabIds.map(renderTab)}
                <div className={`tab-end ${tabDropAt === props.tabIds.length ? 'drop-before' : ''}`}>
                  {newButton}
                </div>
            </div>
            {isDraft && (
              <button className="mini" title={t('Close the New session page')} onClick={() => props.draft.onDraftCancel(session)}>
                {t('Cancel')}
              </button>
            )}
            {/* Not while its worktree is gone: it would not start (its pane says why). */}
            {props.status === 'exited' && !gone && (
              <button
                className="mini"
                title={session.vendorSessionId ? t('Start again and resume the conversation') : t('Start again')}
                onClick={() => terminals.restart(session)}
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
              commandFor={props.commandFor}
              shownFor={props.shownFor}
              onPickVendor={(vendor) => props.draft.onDraftVendor(session, vendor)}
              onSetDefaultAgent={props.draft.onSetDefaultAgent}
              onPickFolder={(cwd) => props.draft.onDraftFolder(session, cwd)}
              onOptions={(launch) => props.draft.onDraftOptions(session, launch)}
              onStart={(message, view, attachments, useWorktree, choice) => props.draft.onDraftStart(session, message, view, attachments, useWorktree, choice)}
              onToggleWorktree={(on) => props.draft.onDraftWorktree(session, on)}
            />
          )}
          {gone && session.worktree && <WorktreeGone session={session} onRemove={() => props.onRemove(session)} onMakeAgain={() => props.onMakeWorktreeAgain(session)} />}
          {gone && !session.worktree && <FolderGone session={session} onChoose={() => props.onMoveFolder(session)} onRemove={() => props.onRemove(session)} />}
          {/* Placed before the terminal, so it sits over its top right corner. */}
          {!isDraft && !gone && !chat && props.searchRequest > 0 && (
            <TerminalSearch key={`search:${session.id}`} sessionId={session.id} focusRequest={props.searchRequest} onClose={props.onCloseSearch} />
          )}
          {!isDraft && !gone && (
            <WorktreeSetupBar
              key={`setup:${session.id}`}
              sessionId={session.id}
              onRetry={() => props.onSetupRetry(session.id)}
              onStartAnyway={() => props.onSetupSkip(session.id)}
              onDismiss={() => props.onSetupSkip(session.id)}
            />
          )}
          {!isDraft && !gone && (
            <SignInBar key={`sign-in:${session.id}`} session={session} status={props.status} onSignIn={() => props.onSignIn(session)} onContinue={() => terminals.continueAfterSignIn(session)} />
          )}
          {/* The terminal stays attached while the chat is shown: it is the same running agent. */}
          {!gone && (!isDraft || chat) && (
            <div
              className="pane-main"
              onKeyDown={chat && !isDraft ? (event) => {
                const target = event.target
                if (event.defaultPrevented || !(target instanceof Element) || !event.currentTarget.contains(target)) return
                const id = matchShortcut(event.nativeEvent)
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
                    if (!e.dataTransfer.types.includes(FILE_PATH_DRAG)) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'copy'
                  }}
                  onDrop={(e) => {
                    const dropped = e.dataTransfer.getData(FILE_PATH_DRAG)
                    if (!dropped || !session) return
                    // A file from the file tree: its path is written where the cursor is, as typed.
                    e.preventDefault()
                    e.stopPropagation()
                    // A path that would press Enter when pasted (a line break in its name) is not written.
                    const typed = terminals.typedPath(session, dropped)
                    if (typed === null) return
                    terminals.pasteWithoutSending(session.id, typed)
                    terminals.focusSession(session.id)
                  }}
                />
              )}
              {chat && <ChatView
                key={session.id}
                session={session}
                paneId={props.paneId}
                workbenchId={props.workbenchId}
                status={props.status}
                commandPreviews={props.commandPreviews}
                searchRequest={session.vendor === 'codex' ? props.searchRequest : 0}
                onCloseSearch={props.onCloseSearch}
                onShowTerminal={() => props.onSetView(session, 'terminal')}
                onRewind={(req) => props.onRewind(session, req)}
                openSessionNamed={props.openSessionNamed}
              />}
            </div>
          )}
          {!isDraft && !gone && hasLaunchOptions(session.vendor) && (
            <footer className="pane-foot">
              <SessionOptionsChips
                session={session}
                status={props.status}
                command={props.commandFor(session.vendor)}
                recentModels={props.recentModels?.[session.vendor]}
                onApply={(launch, restart, permissionChosen) => props.onApplyOptions(session, launch, restart, permissionChosen)}
              />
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
          <div className="pane-empty">
            <span>
              {props.focused
                ? t('Pick a session in the sidebar, or drag one here.')
                : t('Click to focus this pane, or drag a session here.')}
            </span>
            <button className="mini empty-new" onClick={props.onNewHere}>
              ＋ {t('New session here')}
            </button>
          </div>
        </>
      )}
      {acceptsDrop && (
        // Covers the terminal while dragging, so the drop lands here and not in xterm.
        // It starts below the header, which takes drops as tabs.
        <div
          className="drop-target"
          style={{ top: shownTab ? (headRef.current?.offsetHeight ?? 0) : 0 }}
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
          {dropSide && <div className={`drop-zone zone-${dropSide}`} />}
        </div>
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

/** The status of a tab as a symbol only; the words are in its tooltip and the pane's badge. */
function TabStatus(props: { status: SessionStatus }) {
  const { status } = props
  const mark = useWorkingMark('turn', status === 'working' || status === 'background')
  if (status === 'not-started' || status === 'running') return null
  return (
    <span className={`tab-status ts-${status}`} title={t(STATUS_LABEL[status])} aria-label={t(STATUS_LABEL[status])} ref={mark}>
      {STATUS_ICON[status]}
    </span>
  )
}

/** Whether a workbench's sessions start when the app opens (see startInTurn): not one put to sleep. */
function wakesOnOpen(workbench: Workbench): boolean {
  return !workbench.asleep
}

/** A page's tab: a globe, and its title as the page says. */
/** A clock: the scheduled tasks' mark, in the sidebar and on their page's tab. */
function ClockIcon(props: { className?: string }) {
  return (
    <svg className={props.className} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" />
      <path d="M6 3.2V6l1.8 1.2" fill="none" stroke="currentColor" strokeLinecap="round" />
    </svg>
  )
}

function PageTab(props: { id: string; page: BrowserPage | undefined; on: boolean; dropBefore: boolean; onActivate: () => void; onClose: () => void; menuEvents: Pick<React.HTMLAttributes<HTMLDivElement>, 'onContextMenu' | 'onKeyDown'> }) {
  const title = usePageTabTitle(props.page)
  return (
    <div
      role="tab"
      aria-selected={props.on}
      tabIndex={props.on ? 0 : -1}
      className={`tab web-tab ${props.on ? 'on' : ''} ${props.dropBefore ? 'drop-before' : ''}`}
      title={props.page?.url || title}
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
      <svg className="file-tab-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" />
        <path d="M1.5 6h9M6 1.5c-1.6 1.4-1.6 7.6 0 9M6 1.5c1.6 1.4 1.6 7.6 0 9" fill="none" stroke="currentColor" />
      </svg>
      <span className="tab-title">{title}</span>
      <button
        className="tab-x"
        aria-label={t('Close tab {title}', { title })}
        title={t('Close')}
        onClick={(e) => {
          e.stopPropagation()
          props.onClose()
        }}
      >
        ×
      </button>
    </div>
  )
}
