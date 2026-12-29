// The sidebar: the workbenches and the sessions of each, grouped, sorted and filtered as this
// window keeps it, with their rows' menus and drags.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
  activeWorkbench,
  type AgentChild,
  cleanName,
  githubWorkItem,
  hidesBotsSection,
  hidesDetachedWorktrees,
  projectFolder,
  repositoryPreference,
  setRepositoryPreference,
  nestStartedSessions,
  folderName,
  listedSessions,
  setSessionPinned,
  setSessionGithubLink,
  githubWorkItemName,
  pullRequestName,
  setSessionPullRequest,
  unlinkPullRequest,
  setSessionFolded,
  snoozeTimes,
  sessionsBehindMore,
  putBehindMore,
  isQuiet,
  staysListed,
  groupSessions,
  DEFAULT_LIST_VIEW,
  parseListView,
  listedProjectKey,
  projectKey,
  NO_PROJECT_KEY,
  type ListView,
  parseShelf,
  setProjectPinned,
  projectMuted,
  setProjectMuted,
  shelfAsListed,
  archivedJobs,
  botConversationIds,
  shapedSessions,
  archiveProject,
  shelfKeysOf,
  unarchiveProject,
  projectsComingBack,
  shelveGroups,
  runningSessions,
  renameWorkbench,
  renameSession,
  sessionsToSleep,
  sleepWorkbench,
  setWorkbenchFolded,
  setWorkbenchGroup,
  renameWorkbenchGroup,
  removeWorkbenchGroup,
  moveWorkbenchGroup,
  workbenchGroupNames,
  behindMoreWorkbench,
  listedWorkbenches,
  moveWorkbench,
  updateSettings,
  setSessionsParent,
  parentsInList,
  vendorById,
  modelNameFromId,
  addAttention,
  workbenchAttention,
  type AttentionSummary,
  webTabPage,
  computerPagesKept,
  webTabsIn,
  sessionsInLayout,
  setWorkbenchColor,
  workbenchesShowing,
  botSessionTest,
  botWorkbenchIds,
  botWorkSessions,
  type AppState,
  type Bot,
  type LinkedPullRequest,
  type PullRequest,
  type PullRequestCheck,
  type Session,
  type Workbench,
  type SessionStatus,
  keysForPlatform,
  SHORTCUTS,
  shortcutKeysNow,
  isClosed,
  vendorCommand,
  worktreeToDelete,
} from '@oyakata/core'
import { useComputersWaiting } from './browser'
import { ComputerSessions } from './computerSessions'
import * as terminals from './terminalPool'
import { AgentMark, BranchIcon } from './agentMark'
import { ArchivedView } from './archivedView'
import { ArchivedWorkbenches } from './archivedWorkbenches'
import { runTimes } from './runTimes'
import { infoOf } from './terminalStores'
import { isMenuKey } from './popup'
import { archivableSessions } from './appHooks/workbenchArchive'
import { currentLanguage, dateLocale, t } from './i18n'
import { SnoozeDialog, snoozeTimeText } from './snooze'
import { itemsOf, useItems } from './items'
import { ShowSuggestionChange } from './reviewSuggestion'
import { ChecksMark, PullRequestActivityDialog, type SeenCommit } from './checks'
import { PullRequestMergeDialog, PullRequestReviewersDialog } from './pullRequestLand'
import { GitHubIssuesDialog } from './githubIssues'
import { LinkPullRequestDialog } from './linkPullRequest'
import { MERGE_PULL_REQUEST_EVENT, PULL_REQUEST_CHANGED_EVENT, SHOW_PULL_REQUEST_EVENT, useDetachedWorktreePaths, type MergePullRequestAsk, type ShowPullRequestAsk } from './gitHead'
import { knownPlace, useSameProjects } from './sameProjects'
import { NEW_FOR_BOT, ScheduledTaskLinks } from './scheduled'
import { BotFace, botStopText, useBotWakes } from './bots'
import { resetTimeText } from './limitBand'
import { SubagentDialog } from './subagentDialog'
import type { RepositoryPullRequest } from './appHooks/usePullRequests'
import { RowPullRequests } from './rowPullRequests'
import { rowWidth } from './rowWidth'
import { ArrowIcon, AttentionBadge, AttentionDot, ClockIcon, ListIcon, MutedIcon, PinIcon, ProjectMark, PlusIcon, PullRequestBadge, PullRequestsBadge, SessionStatusBadge, StatusBadge, WindowIcon } from './badges'
import type { DraftWorktreeAttempt } from './newSession'
import { askToRemove, showsChat } from './appHelpers'
import { DRAG_TYPE } from './appTypes'
import { useTabHold } from './tabHold'
import { machineOf, placeName } from './moveSends'
import { canChangeLocation, ListViewMenu, PaneActionsMenu, SessionRowMenu, WorkbenchGroupMenu, WorkbenchRowMenu, WorkbenchSortMenu } from './menus'
import { loadItem, loadJson, saveJson } from './storage'

/** The agent and, when known, its model: two sessions of one vendor tell apart by it. */
function agentOf(session: Session): string {
  const info = infoOf(session.id)
  const id = info?.model ?? session.launch?.model
  const named = id ? (info?.model === id && info.modelName) || modelNameFromId(id) : ''
  // An alias (opus, sonnet) as the model menu writes it, until the agent names its model.
  const model = /^[a-z]+$/.test(named) ? named.charAt(0).toUpperCase() + named.slice(1) : named
  return model ? `${vendorById(session.vendor).label} (${model})` : vendorById(session.vendor).label
}

// Which projects are folded in the sidebar. A view preference of this window only, so it is not part of the saved state.
const COLLAPSED_KEY = 'oyakata.collapsedProjects'
const PROJECT_ORDER_KEY = 'oyakata.projectOrder'
/** The projects pinned and archived: kept like their order, as a preference of this window. */
const PROJECT_SHELF_KEY = 'oyakata.projectShelf'
/** A workbench's row being dragged to another place in the list. */
const WORKBENCH_DRAG_TYPE = 'application/x-oyakata-workbench'
/** How long what has moved in the list waits, once the pointer is away from it, to be shown all at once. */
const SETTLE_MS = 3000

function loadSidebarKeys(key: string): string[] {
  const raw = loadJson(key)
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
}

function saveSidebarKeys(key: string, keys: string[]): void {
  saveJson(key, keys)
}

// How the sidebar groups, sorts and filters sessions, also a view preference of this window.
const LIST_VIEW_KEY = 'oyakata.listView'

// A project's "Show more", opened: this many sessions at first, and this many more each time asked.
const MORE_FIRST = 10
const MORE_STEP = 25

function loadListView(): ListView {
  return parseListView(loadJson(LIST_VIEW_KEY) ?? null)
}

function saveListView(view: ListView): void {
  saveJson(LIST_VIEW_KEY, view)
}

/** The sidebar: its lists, which scroll, and the way into the settings, which stays at its foot. */
export function Sidebar({ onSettings, ...lists }: Parameters<typeof SidebarLists>[0] & { onSettings: () => void }) {
  const keys = shortcutKeysNow(SHORTCUTS.find((s) => s.id === 'settings')!, lists.state.settings?.shortcutKeys)
  return (
    <aside className="sidebar">
      <SidebarLists {...lists} />
      <div className="sidebar-foot">
        <button className="side-nav" aria-label={t('Settings')} title={`${t('Settings')} (${keysForPlatform(keys)})`} onClick={onSettings}>
          <span aria-hidden="true">⚙</span>
          {t('Settings')}
        </button>
      </div>
    </aside>
  )
}

function SidebarLists(props: {
  state: AppState
  worktreeAttempts: ReadonlyMap<string, DraftWorktreeAttempt>
  onShowDraft: (id: string) => void
  onSuggestionChange: (folder: string, file?: import('@oyakata/core').BranchFile) => void
  statuses: Record<string, SessionStatus>
  /** Whether a session's worktree was taken away outside the app. */
  folderGone: (session: Session) => boolean
  /** The pull request of a session's branch, when one was found. */
  pullRequestOf: (session: Session) => PullRequest | undefined
  /** The repository and branch its pull request is looked for in. */
  branchOf: (session: Session) => { root: string; branch: string } | undefined
  /** Its checks (CI), when read. */
  checksOf: (session: Session) => readonly PullRequestCheck[] | undefined
  /** Puts a message asking its agent to fix the failing checks in its box: why it could not be, or null. */
  /** For a session that works in several repositories: the pull request in each (see usePullRequests). */
  pullRequestsOf: (session: Session) => RepositoryPullRequest[]
  /** The pull requests linked to it by address that are to be shown with it. */
  linkedPullRequestsOf: (session: Session) => LinkedPullRequest[]
  unreadLinksOf: (session: Session) => string[]
  checksAt: (root: string, number: number) => readonly PullRequestCheck[] | undefined
  /** `of`: the one of another repository than the session's own. */
  onFixChecks: (session: Session, of?: RepositoryPullRequest) => Promise<string | null>
  /** Whether auto-fix is on for a session, and turning it on or off. */
  autoFixOn: (session: Session) => boolean
  onToggleAutoFix: (session: Session) => void
  onPullRequestState: (root: string, branch: string, pr: PullRequest) => Promise<void>
  /** The branch's pull request `was` is now `now` (merged from its menu). */
  pullCheckout: (root: string, branch: string) => { id: string; folder: string; show: () => void } | undefined
  onPullRequestChanged: (root: string, branch: string, was: PullRequest, now: PullRequest) => void
  /** Opens the New session page, with this folder chosen when given (a project's ＋). */
  onNew: (cwd?: string, issue?: string) => void
  /** Opens the settings at a project's repository preferences. */
  onProjectSettings: (folder: string) => void
  /** The bots made: listed in a group of their own, their workbenches and conversations out of the other lists. */
  bots: readonly Bot[]
  /**
   * Opens a bot's workbench (made again if it was removed), with `work` (one of its sessions) shown
   * beside its conversation; and the dialog that makes one.
   */
  onOpenBot: (id: string, work?: string) => void
  onNewBot: () => void
  /** A bot's menu: a new conversation, its settings, removing it. */
  onNewBotConversation: (id: string) => void
  onBotSettings: (id: string) => void
  onRemoveBot: (id: string) => void
  /** Opens the scheduled tasks' page, choosing a task when given. */
  onScheduled: (taskId?: string) => void
  /** Opens the items' page; offered with no items too, as they are added there. */
  onItems: () => void
  /** Opens the items' page on the pull requests of the repository this folder is in. */
  onPullRequests: (folder: string) => void
  /** How many sessions wait for the person, and the way to answer them in turn. */
  turns: number
  onYourTurn: () => void
  selectedScheduledTask: string | null
  /** The sessions on screen in this window's workbench, and the one in the pane in use. */
  shownSessionIds: ReadonlySet<string>
  focusedSessionId: string | null
  onShow: (id: string, split?: boolean) => void
  onRemove: (id: string) => void
  onChangeLocation: (session: Session) => void
  /** Removes several sessions (a selection), each asking about its own worktree. */
  onRemoveMany: (ids: readonly string[]) => void
  onRemoveWorkbench: (id: string) => void
  /** Puts a workbench away whole; brings it back as it was; deletes it from the archive with its sessions. */
  onArchiveWorkbench: (id: string) => void
  onRestoreWorkbench: (id: string) => void
  /** Makes a new workbench with the panes, folders and agents of this one. */
  onWorkbenchLike: (id: string) => void
  onRemoveArchivedWorkbench: (id: string) => void
  /** Puts a session away (it stops), or brings it back to the list. */
  onArchive: (ids: readonly string[]) => void
  onUnarchive: (ids: readonly string[]) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  /** Opens a workbench under the tab being dragged; unset while none is that can go to another. */
  onHoldTab?: (id: string) => void
  /** How far the picture of that tab reaches to the right of the pointer. */
  tabAhead?: number
  /** The workbench it was dragged from, while another is open under it. */
  tabHome?: string
  update: (fn: (s: AppState) => AppState) => void
  /** A workbench was switched or added; the focused pane is forgotten. */
  onNewWorkbench: () => void
  onSwitchWorkbench: (id: string) => void
  /** The workbenches other windows show. */
  elsewhere: ReadonlySet<string>
  /** Shows a session in a workbench holding it (its window, when another window shows it). */
  onGoTo: (sessionId: string, workbenchId: string) => void
  onDropFiles: (sessionId: string, files: File[], workbenchId?: string) => void
  /** Opens a session of another computer in that computer's tab. */
  onOpenComputerChat: (pageId: string, sessionId: string) => void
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
  const setAllFolded = (keys: string[], fold: boolean) =>
    setFolded((prev) => {
      const next = [...prev.filter((k) => !keys.includes(k)), ...(fold ? keys : [])]
      saveSidebarKeys(COLLAPSED_KEY, next)
      return next
    })
  const [editingWb, setEditingWb] = useState<string | null>(null)
  const [wbMenu, setWbMenu] = useState<{ workbenchId: string; x: number; y: number; keyboardFrom?: HTMLElement } | null>(null)
  const closeWbMenu = useCallback(() => setWbMenu(null), [])
  // A group's name being typed: a new one for a workbench (from null) or the one it has now.
  const [groupEdit, setGroupEdit] = useState<{ from: string | null; workbenchId?: string } | null>(null)
  const groupEditCancelled = useRef(false)
  const [groupMenu, setGroupMenu] = useState<{ name: string; x: number; y: number; keyboardFrom?: HTMLElement } | null>(null)
  const closeGroupMenu = useCallback(() => setGroupMenu(null), [])
  // A workbench's row put away or brought back with the keyboard: once the row is gone, the keyboard goes to the workbench shown.
  const workbenchList = useRef<HTMLElement>(null)
  // Enter and Escape replace the input with a button. A renamed group can move or join another.
  // Tab and clicks choose their own destination.
  const returnToRow = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (editingWb || groupEdit || !returnToRow.current) return
    const key = returnToRow.current
    returnToRow.current = null
    if (document.activeElement === document.body) {
      workbenchList.current?.querySelector<HTMLButtonElement>(`[data-wb-row="${CSS.escape(key)}"]`)?.focus()
    }
  }, [editingWb, groupEdit])
  const leavingRow = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!leavingRow.current || leavingRow.current.isConnected) return
    leavingRow.current = null
    if (document.activeElement === document.body) workbenchList.current?.querySelector<HTMLElement>('.workbench[aria-current="true"]')?.focus()
  })
  const menuWorkbench = wbMenu ? props.state.workbenches.find((w) => w.id === wbMenu.workbenchId) : undefined
  const [botMenu, setBotMenu] = useState<{ botId: string; x: number; y: number; from: HTMLElement } | null>(null)
  const closeBotMenu = useCallback(() => setBotMenu(null), [])
  const menuBot = botMenu ? props.bots.find((b) => b.id === botMenu.botId) : undefined
  const menuBotHome = menuBot ? props.state.sessions.find((s) => s.id === menuBot.homeSessionId) : undefined
  const [showScheduledTasks, setShowScheduledTasks] = useState(false)
  const language = currentLanguage()
  const ranAt = useMemo(() => runTimes(props.state.sessions, dateLocale), [props.state.sessions, language])
  const openItems = useItems().filter((i) => !isClosed(i)).length
  // On a first run, until its first session has started (see spreadFirstWorkbench), the sidebar shows only the way
  // to one. Anyone who has used the app sees it as before, sessions or none.
  const started = !props.state.workbenches.some((w) => w.spreadsOnFirstSession)
  // The subagent whose conversation is open to read.
  const [readingChild, setReadingChild] = useState<{ sessionId: string; child: AgentChild } | null>(null)
  const [listView, setListView] = useState<ListView>(loadListView)
  const [foldedChildren, setFoldedChildren] = useState<ReadonlySet<string>>(() => new Set())
  // Sessions whose finished subagents are shown one by one; folded at first, and not kept.
  const [openDoneChildren, setOpenDoneChildren] = useState<ReadonlySet<string>>(() => new Set())
  const [sleepingSessions, setSleepingSessions] = useState<ReadonlySet<string>>(() => new Set())
  // A worktree's, put to sleep from here or another window, and those of finished scheduled runs.
  useEffect(() => window.oyakata.onWorktreeSlept((ids) => setSleepingSessions((previous) => new Set([...previous, ...ids]))), [])
  const [selectedSessionRows, setSelectedSessionRows] = useState<readonly string[]>([])
  const selectionAnchor = useRef<string | null>(null)
  const [projectOrder, setProjectOrder] = useState(() => loadSidebarKeys(PROJECT_ORDER_KEY))
  const [shelf, setShelf] = useState(() => parseShelf(loadJson(PROJECT_SHELF_KEY)))
  // A change is applied to what is saved now, not to what this window read when it opened: another
  // window may have pinned or archived something since, and that stays.
  // When the storage cannot be written (it is full), what this window holds is the latest it has: it is built on.
  const heldShelf = useRef<typeof shelf | null>(null)
  const changeShelf = (change: (latest: typeof shelf) => typeof shelf) => {
    const next = change(heldShelf.current ?? parseShelf(loadJson(PROJECT_SHELF_KEY)))
    setShelf(next)
    saveJson(PROJECT_SHELF_KEY, next)
    heldShelf.current = loadItem(PROJECT_SHELF_KEY) === JSON.stringify(next) ? null : next
  }
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== PROJECT_SHELF_KEY) return
      heldShelf.current = null
      setShelf(parseShelf(loadJson(PROJECT_SHELF_KEY)))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const [projectMenu, setProjectMenu] = useState<{ key: string; x: number; y: number; from: HTMLElement } | null>(null)
  const closeProjectMenu = useCallback(() => setProjectMenu(null), [])
  // Why a project was not archived, shown under its heading for a while.
  const [shelfNote, setShelfNote] = useState<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!shelfNote) return
    const timer = setTimeout(() => setShelfNote(null), 8000)
    return () => clearTimeout(timer)
  }, [shelfNote])
  const draggedProject = useRef<string | null>(null)
  const draggedWorkbench = useRef<Workbench | null>(null)
  const [workbenchDrop, setWorkbenchDrop] = useState<string | null>(null)
  // The order as it was when the pointer came onto the list: a click does not move the rows from under it.
  const [heldWorkbenches, setHeldWorkbenches] = useState<readonly string[] | null>(null)
  // How many sessions each project has in this window's workbench, taken only when the window opens and when
  // another workbench is switched to: the projects it works in come first, and adding a tab later moves nothing.
  const [inWorkbench, setInWorkbench] = useState<ReadonlyMap<string, number>>(() => new Map())
  const preferences = props.state.settings?.repositoryPreferences
  const mutedFolders = useMemo(() => (preferences ?? []).filter((saved) => saved.muted).map((saved) => saved.folder), [preferences])
  const { same, known: sameKnown } = useSameProjects(props.state.sessions, mutedFolders)
  // What was saved of a project is under the path it had then: looked up under each path it has.
  const shelfListed = shelfAsListed(shelf, same)
  const orderListed = [...new Set(projectOrder.map((key) => same.get(key)?.key ?? key))]
  const pathsOf = (key: string) => [key, ...[...same].filter(([, listed]) => listed.key === key).map(([path]) => path)]
  const loaded = props.state.workbenches.length > 0 && props.state.sessions.length > 0
  // The workbench the counts were last taken for; null until the first time, so opening the window is not a switch.
  const countedFor = useRef<string | null>(null)
  const stateNow = useRef(props.state)
  stateNow.current = props.state
  useEffect(() => {
    if (!loaded) return
    const { workbenches, activeWorkbenchId, sessions } = stateNow.current
    const current = workbenches.find((w) => w.id === activeWorkbenchId)
    const shown = new Set(current ? sessionsInLayout(current.layout) : [])
    const counts = new Map<string, number>()
    for (const s of sessions) {
      if (!shown.has(s.id)) continue
      const key = listedProjectKey(projectFolder(s), window.oyakata.platform, same)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    setInWorkbench(counts)
    // Switching to a workbench opens the projects it works in (a fold left from before would hide them).
    // Opening the window keeps the folds as they were saved, and nothing else is folded.
    const switchedFrom = countedFor.current
    countedFor.current = activeWorkbenchId
    if (switchedFrom !== null && switchedFrom !== activeWorkbenchId && counts.size) {
      setFolded((prev) => {
        if (!prev.some((k) => counts.has(k))) return prev
        const next = prev.filter((k) => !counts.has(k))
        saveSidebarKeys(COLLAPSED_KEY, next)
        return next
      })
    }
  }, [props.state.activeWorkbenchId, loaded, JSON.stringify([...same])])
  // While the pointer is over the list or pressed on it, the order stays as it was shown (a row
  // does not move away as it is about to be pressed); it follows the new order once the pointer leaves.
  const [sessionsPointerOver, setSessionsPointerOver] = useState(false)
  const [sessionsPressed, setSessionsPressed] = useState(false)
  const shownDrafts = useRef<ReactNode>(null)
  const shownOrder = useRef<{ basis: string; groups: string[]; rows: Map<string, string[]> } | null>(null)
  // What has moved while the pointer was away is shown three seconds after the first move, all at once.
  const [, setSettled] = useState(0)
  const settleNow = useRef(false)
  const waitingToSettle = useRef(false)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (waitingToSettle.current && !settleTimer.current) {
      settleTimer.current = setTimeout(() => {
        settleTimer.current = null
        settleNow.current = true
        setSettled((n) => n + 1)
      }, SETTLE_MS)
    } else if (!waitingToSettle.current && settleTimer.current) {
      clearTimeout(settleTimer.current)
      settleTimer.current = null
    }
  })
  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current) }, [])
  // What was behind "Show more", and what of it was on screen: held with the order, for the same reason.
  const shownBehind = useRef<{ basis: string; behind: ReadonlySet<string>; onScreen: ReadonlySet<string> } | null>(null)
  /** How many more than the first ten an opened "Show more" lists, by group. */
  const [moreShown, setMoreShown] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!sessionsPressed) return
    // After the click that a release brings: a row moved before it would not be the one clicked.
    let after: ReturnType<typeof setTimeout> | undefined
    const release = () => { after ??= setTimeout(() => setSessionsPressed(false)) }
    const events = ['pointerup', 'pointercancel', 'dragend', 'drop'] as const
    for (const name of events) window.addEventListener(name, release)
    return () => {
      clearTimeout(after)
      for (const name of events) window.removeEventListener(name, release)
    }
  }, [sessionsPressed])
  const [projectDrop, setProjectDrop] = useState<string | null>(null)
  const clearSessionSelection = () => {
    setSelectedSessionRows([])
    selectionAnchor.current = null
  }
  const changeListView = (view: ListView) => {
    clearSessionSelection()
    setListView(view)
    saveListView(view)
  }
  const statusOf = (id: string) => props.statuses[id] ?? terminals.statusOf(id)
  const turnEnds = terminals.useTurnEnds()
  const items = useItems()
  const botWakes = useBotWakes()
  // Drafts (New session pages) are listed once they start; archived sessions go at the end, folded.
  // A bot's conversations are listed under it (see the Bots group), not with the projects.
  const isBotSession = botSessionTest(props.bots, window.oyakata.platform)
  const { listed: allListed, archived } = listedSessions(props.state.sessions)
  const listed = props.bots.length ? allListed.filter((s) => !isBotSession(s)) : allListed
  const hideDetached = hidesDetachedWorktrees(props.state.settings)
  const detachedWorktrees = useDetachedWorktreePaths(listed, hideDetached)
  const worktreeDrafts = props.state.sessions.filter((s) => s.draft && props.worktreeAttempts.has(s.id) && !props.worktreeAttempts.get(s.id)?.trust?.terminal)
  // The archived session being read: it stays archived until Unarchive is pressed.
  const [reading, setReading] = useState<string | null>(null)
  const readingSession = reading ? props.state.sessions.find((x) => x.id === reading && x.archived) : undefined
  const [rowMenu, setRowMenu] = useState<{ sessionId: string; x: number; y: number; from?: HTMLButtonElement; keyboardFrom?: HTMLButtonElement } | null>(null)
  const closeRowMenu = useCallback(() => setRowMenu(null), [])
  // Dragging sessions onto a session's row puts them under it; onto a folder's heading takes them out.
  const draggedSessions = useRef<string[] | null>(null)
  const [nestDropRow, setNestDropRow] = useState<string | null>(null)
  const [takeOutDropHead, setTakeOutDropHead] = useState<string | null>(null)
  const [prActivity, setPrActivity] = useState<{ root: string; branch: string; pr: PullRequest; from?: HTMLElement } | null>(null)
  const [issues, setIssues] = useState<{ folder: string; from?: HTMLElement } | null>(null)
  const [linkPull, setLinkPull] = useState<{ sessionId: string; from?: HTMLElement } | null>(null)
  const linkPullSession = linkPull && props.state.sessions.find((s) => s.id === linkPull.sessionId)
  /** Only a session that knows its branch has a pull request to tie. */
  const canLink = (s: Session) => !s.archived && !!s.worktree?.branch
  /** What is linked to a session by hand, each with what takes it off. */
  const linksOf = (s: Session) => {
    const { pullRequest: tied, githubLink } = s.worktree ?? {}
    const byAddress = [...props.linkedPullRequestsOf(s).map((o) => o.pullRequest.url), ...props.unreadLinksOf(s)]
    return [
      ...(tied ? [{ name: '#' + tied, onUnlink: () => props.update((st) => setSessionPullRequest(st, s.id, null)) }] : []),
      ...(githubLink ? [{ name: githubWorkItemName(githubLink), onUnlink: () => props.update((st) => setSessionGithubLink(st, s.id, null)) }] : []),
      ...byAddress.map((url) => ({ name: pullRequestName(url), onUnlink: () => props.update((st) => unlinkPullRequest(st, s.id, url)) })),
    ]
  }
  /** Showing the branch's session closes what would stay over it: the pull request's screen. */
  const uncovered = (checkout: ReturnType<typeof props.pullCheckout>) => checkout && {
    ...checkout,
    show: () => {
      setPrActivity(null)
      checkout.show()
    },
  }
  const closePrActivity = useCallback(() => {
    setPrActivity(null)
    prActivity?.from?.focus()
  }, [prActivity])
  const [prLand, setPrLand] = useState<{ kind: 'merge' | 'reviewers'; root: string; branch: string; pr: PullRequest; seen?: SeenCommit; from?: HTMLElement } | null>(null)
  const closePrLand = useCallback(() => {
    setPrLand(null)
    // Merged from its own view, that has no button for it any more: its × takes the keyboard.
    const from = prLand?.from
    if (from?.isConnected) from.focus()
    else document.querySelector<HTMLElement>('dialog.pr-activity[open] .modal-head button:last-child')?.focus()
  }, [prLand])
  const [renaming, setRenaming] = useState<string | null>(null)
  /** The session a time of the user's own is being picked for. */
  const [snoozing, setSnoozing] = useState<string | null>(null)
  // From Changes after a push: the same dialog as from the row's menu, for the repository of the folder's session.
  const sessionsNow = useRef(props.state.sessions)
  sessionsNow.current = props.state.sessions
  const branchOfNow = useRef(props.branchOf)
  branchOfNow.current = props.branchOf
  useEffect(() => {
    const ask = (event: Event) => {
      const { folder, branch, pr } = (event as CustomEvent<MergePullRequestAsk>).detail
      const session = sessionsNow.current.find((s) => !s.archived && !s.draft && (s.worktree?.path ?? s.cwd) === folder)
      const root = (session && branchOfNow.current(session)?.root) ?? folder
      setPrLand({ kind: 'merge', root, branch, pr, from: document.activeElement instanceof HTMLElement ? document.activeElement : undefined })
    }
    const show = (event: Event) => {
      setPrActivity({ ...(event as CustomEvent<ShowPullRequestAsk>).detail, from: document.activeElement instanceof HTMLElement ? document.activeElement : undefined })
    }
    window.addEventListener(MERGE_PULL_REQUEST_EVENT, ask)
    window.addEventListener(SHOW_PULL_REQUEST_EVENT, show)
    return () => {
      window.removeEventListener(MERGE_PULL_REQUEST_EVENT, ask)
      window.removeEventListener(SHOW_PULL_REQUEST_EVENT, show)
    }
  }, [])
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
  const listContext = { platform: window.oyakata.platform, statusOf, detachedWorktrees, hideDetached, sameProjects: same, startOfToday: new Date().setHours(0, 0, 0, 0) }
  const groups = groupSessions(listed, listView, listContext)
  const workbenchSort = props.state.settings?.workbenchSort
  const botWorkbenches = botWorkbenchIds(props.bots)
  const orderedNow = listedWorkbenches(props.state).filter((w) => !botWorkbenches.has(w.id))
  // The bot whose workbench is shown: named by its group when that is folded, not by the workbenches'.
  const shownBot = props.bots.find((b) => b.workbenchId === activeWorkbench(props.state).id)
  // Behind "Show more": asleep, or put there by hand; but one a window shows is kept in the list while it is.
  // So is the one a tab is being dragged from: the rows do not move under the pointer.
  const onScreenWb = (w: Workbench) => w.id === props.state.activeWorkbenchId || props.elsewhere.has(w.id) || w.id === props.tabHome
  const behindWb = (w: Workbench) => behindMoreWorkbench(w) && !onScreenWb(w)
  const held = workbenchSort === 'recent' && heldWorkbenches
  const workbenchOrder = (held ? [...orderedNow].sort((a, b) => held.indexOf(a.id) - held.indexOf(b.id)) : [...orderedNow]).sort((a, b) => Number(behindWb(a)) - Number(behindWb(b)))
  const asleepCount = workbenchOrder.filter(behindWb).length
  const computersWaiting = useComputersWaiting(props.state.browserPages ?? [])
  /** What waits in a workbench, on the other computers it has in a tab too. */
  const withComputers = (w: Workbench) => webTabsIn(w.layout).reduce((sum, id) => {
    const there = computersWaiting.get(webTabPage(id))
    return there ? addAttention(sum, there) : sum
  }, workbenchAttention(w, statusOf, (id) => turnEnds.get(id)))
  // What waits in those behind it (also those asleep), said on its row while it is closed.
  const behindAttention = workbenchOrder.filter(behindWb).reduce<AttentionSummary>((sum, w) => addAttention(sum, withComputers(w)), { needsApproval: 0, waiting: 0 })
  const sleepingOpen = isFolded('open:wb-asleep')
  const tabHold = useTabHold(props.onHoldTab, props.tabAhead)
  // Those awake, then, while it is open, those asleep, and last the "Show more" row (null), so its button is under what it shows.
  // A group's heading, with those in it; closed, only the one a window shows stays under it. The heading with
  // `fresh` is the field for a new group's name. Those in no group are listed first, as before.
  type WorkbenchRow = Workbench | null | { heading: string; members: Workbench[]; fresh?: true }
  const visibleWorkbenches = workbenchOrder.filter((w) => !behindWb(w))
  const groupNames = workbenchGroupNames(props.state)
  const workbenchGroupRows: WorkbenchRow[] = groupNames.flatMap((name) => {
    const members = visibleWorkbenches.filter((w) => w.group === name)
    if (!members.length) return []
    const shown = isFolded(`closed:wbg:${name}`) ? members.filter(onScreenWb) : members
    return [{ heading: name, members }, ...shown]
  })
  const workbenchRows: WorkbenchRow[] = [
    ...visibleWorkbenches.filter((w) => !w.group),
    ...(groupEdit?.from === null ? [{ heading: '', members: [], fresh: true as const }] : []),
    ...workbenchGroupRows,
    ...(sleepingOpen ? workbenchOrder.filter(behindWb) : []),
    ...(asleepCount ? [null] : []),
  ]
  const commitGroupName = (value: string) => {
    const edit = groupEdit
    setGroupEdit(null)
    if (groupEditCancelled.current) { groupEditCancelled.current = false; return }
    if (!edit) return
    props.update((s) => (edit.from === null ? (edit.workbenchId ? setWorkbenchGroup(s, edit.workbenchId, value) : s) : renameWorkbenchGroup(s, edit.from, value)))
  }
  const projectChoices = () => groupSessions(listed, { ...DEFAULT_LIST_VIEW, sortBy: 'name', ascending: true }, listContext)
  if (listView.groupBy === 'folder' && projectOrder.length) {
    const ranks = new Map(orderListed.map((key, i) => [key, i]))
    const rank = (key: string) => ranks.get(key) ?? ranks.size
    groups.sort((a, b) => rank(a.key) - rank(b.key))
  }
  // The projects with the most sessions in this workbench come first (unless they are left as arranged); the same
  // count keeps the order above. The counts are taken only when the window opens or another workbench is switched to.
  if (listView.groupBy === 'folder' && listView.projectsBy !== 'hand' && inWorkbench.size) groups.sort((a, b) => (inWorkbench.get(b.key) ?? 0) - (inWorkbench.get(a.key) ?? 0))
  // The pinned projects first; the archived ones leave the list and are under Archived. One with a session
  // started since it was archived comes back, and is taken off the shelf below.
  const shelvable = (g: { key: string; label: string; detail?: string }) => g.label !== '' && !!g.detail && g.key !== NO_PROJECT_KEY
  const foldersOf = (g: { detail?: string; sessions: Session[] }) => [...new Set([...(g.detail ? [g.detail] : []), ...g.sessions.map(projectFolder)])]
  const preferencesOf = (g: { detail?: string; sessions: Session[] }) => foldersOf(g).map((folder) => repositoryPreference(props.state.settings, folder, window.oyakata.platform))
  const muted = (g: { detail?: string; sessions: Session[] }) => !!g.detail && foldersOf(g).some((folder) => projectMuted(props.state.settings, { cwd: folder }, window.oyakata.platform, knownPlace))
  const toggleMuted = (g: { detail?: string; sessions: Session[] }) => props.update((s) => setProjectMuted(s, foldersOf(g), !muted(g), window.oyakata.platform, knownPlace))
  // Whether a project comes back is judged on the whole project, whatever a filter hides: a session of it
  // that runs again (resumed under its old id) brings it back too.
  const back = (from: typeof shelf, sameProjects: typeof same | undefined) => listView.groupBy === 'folder' && Object.keys(from.archived).length
    ? projectsComingBack(groupSessions(listed, DEFAULT_LIST_VIEW, { ...listContext, hideDetached: false, sameProjects }), from, shelvable, statusOf)
    : undefined
  // Told path by path: one put away under another path before they were one, with nothing new in it, stays saved.
  // With a session that runs or is new, all the paths are taken off, once it is known which they are.
  const comingBack = back(shelf, undefined)
  const shelved = listView.groupBy === 'folder' ? shelveGroups(groups, shelfListed, shelvable, same.size ? back(shelfListed, same) : comingBack) : null
  if (shelved) groups.splice(0, groups.length, ...shelved.shown)
  const archivedProjects = shelved?.archived ?? []
  useEffect(() => {
    if (comingBack?.size && sameKnown) changeShelf((latest) => shelfKeysOf(comingBack, latest, same).reduce(unarchiveProject, latest))
  })
  // What the user chose (the view, a pin, a move under another, a session added or removed) shows at once;
  // only the movement that comes of activity (what was last active) waits: while the pointer is on the list,
  // and then three seconds more, all of what changed meanwhile shown at once.
  const orderBasis = JSON.stringify([listView, hideDetached, orderListed, shelfListed, [...inWorkbench], listed.map((s) => [s.id, s.pinned, s.archived, s.nestedUnder, s.foldedAt, s.snooze?.until])])
  const holding = sessionsPointerOver || sessionsPressed || !!rowMenu
  const orderOf = (keys: string[], rows: Map<string, string[]>) => JSON.stringify(keys.map((key) => [key, rows.get(key)]))
  const kept = shownOrder.current
  const differs = !!kept && kept.basis === orderBasis && orderOf(groups.map((g) => g.key), new Map(groups.map((g) => [g.key, g.sessions.map((s) => s.id)]))) !== orderOf(kept.groups, kept.rows)
  const holdOrder = differs && (holding || !settleNow.current)
  settleNow.current = false
  waitingToSettle.current = differs && !holding
  if (holdOrder && kept) {
    // Keep the order last shown until it settles.
    const rankIn = (keys: string[]) => {
      const ranks = new Map(keys.map((key, i) => [key, i]))
      return (key: string) => ranks.get(key) ?? ranks.size
    }
    const groupRank = rankIn(kept.groups)
    groups.sort((a, b) => groupRank(a.key) - groupRank(b.key))
    groups.forEach((g, i) => {
      const rowRank = rankIn(kept.rows.get(g.key) ?? [])
      groups[i] = { ...g, sessions: [...g.sessions].sort((a, b) => rowRank(a.id) - rowRank(b.id)) }
    })
  }
  if (!holdOrder || kept?.basis !== orderBasis) {
    shownOrder.current = { basis: orderBasis, groups: groups.map((g) => g.key), rows: new Map(groups.map((g) => [g.key, g.sessions.map((s) => s.id)])) }
  }
  // Quiet sessions go behind their project's "Show more". Not while the list is narrowed to a status:
  // what was asked for is all shown.
  const foldsQuiet = listView.groupBy === 'folder' && !listView.statusFilter
  const behindNow = new Set(foldsQuiet ? groups.flatMap((g) => [...sessionsBehindMore(g.sessions, statusOf, Date.now())]) : [])
  const onScreenNow = [...behindNow].filter((id) => props.shownSessionIds.has(id))
  const heldBehind = (holding || holdOrder) && shownBehind.current?.basis === orderBasis ? shownBehind.current : null
  const behind: ReadonlySet<string> = heldBehind?.behind ?? behindNow
  // One on screen stays in sight with "Show more" closed.
  const keptInSight: ReadonlySet<string> = new Set([...(heldBehind?.onScreen ?? []), ...onScreenNow])
  shownBehind.current = { basis: orderBasis, behind, onScreen: keptInSight }
  /** A group's rows: those in its list, then those behind "Show more" that are shown. */
  const splitGroup = (group: (typeof groups)[number]) => {
    const quiet = group.sessions.filter((s) => behind.has(s.id))
    const open = isFolded(`open:more:${group.key}`)
    const limit = MORE_FIRST + (moreShown[group.key] ?? 0)
    return {
      open,
      main: group.sessions.filter((s) => !behind.has(s.id) || (!open && keptInSight.has(s.id))),
      more: open ? quiet.filter((s, i) => i < limit || keptInSight.has(s.id)) : [],
      // What the button counts: closed, those it would bring out; open, all that are behind it.
      count: open ? quiet.length : quiet.filter((s) => !keptInSight.has(s.id)).length,
      rest: open ? quiet.filter((s, i) => i >= limit && !keptInSight.has(s.id)).length : 0,
    }
  }
  // Shift selects in the order shown, including children placed under their parents.
  const groupRows = groups.map((group) => {
    if (group.label && isFolded(group.key)) return []
    const { open, main, more, count, rest } = splitGroup(group)
    // One row under what is shown: "Show more (n)" while closed; while open, "Show n more" (if any are left) and "Show less".
    return [
      ...nestStartedSessions(main),
      ...nestStartedSessions(more),
      ...(count ? [{ button: 'foot' as const, open, count, rest, next: Math.min(rest, MORE_STEP) }] : []),
    ]
  })
  const projectKeys = listView.groupBy === 'folder' ? groups.filter((g) => g.label !== '').map((g) => g.key) : []
  const allFolded = projectKeys.every(isFolded)
  const visibleSessionRows = groupRows.flatMap((rows) => rows.flatMap((row) => 'session' in row ? [row.session.id] : []))
  // The workbenches put away whole, each with its sessions under it, before the sessions put away on their own.
  const { jobs, alone } = archivedJobs(props.state)
  const aloneIds = new Set(alone.map((s) => s.id))
  const archivedAlone = jobs.length ? archived.filter((s) => aloneIds.has(s.id)) : archived
  const visibleAlone = isFolded('open:archived') ? archivedAlone : []
  const visibleArchived = isFolded('open:archived') ? [...jobs.flatMap((j) => (isFolded(`open:awb:${j.workbench.id}`) ? j.sessions : [])), ...archivedAlone] : []
  for (const s of visibleArchived) visibleSessionRows.push(s.id)
  const selected = new Set(selectedSessionRows)
  const selectedHere = visibleSessionRows.filter((id) => selected.has(id))
  const clickSession = (event: ReactMouseEvent<HTMLButtonElement>, session: Session) => {
    const toggle = event.ctrlKey || event.metaKey
    if (toggle || event.shiftKey) {
      const anchor = selectionAnchor.current
      const from = anchor ? visibleSessionRows.indexOf(anchor) : -1
      const to = visibleSessionRows.indexOf(session.id)
      if (event.shiftKey && from >= 0 && to >= 0) {
        const range = visibleSessionRows.slice(Math.min(from, to), Math.max(from, to) + 1)
        setSelectedSessionRows(toggle ? [...new Set([...selectedHere, ...range])] : range)
      } else {
        selectionAnchor.current = session.id
        setSelectedSessionRows(toggle && !selected.has(session.id)
          ? [...selectedHere, session.id]
          : toggle ? selectedHere.filter((id) => id !== session.id) : [session.id])
      }
      return
    }
    selectionAnchor.current = session.id
    setSelectedSessionRows([])
    if (session.archived) {
      setReading(session.id)
      return
    }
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
  /** Whether what is being dragged from the list may go under this session: its own project (a worktree counts as its repository), never itself or its own. */
  const canNestUnder = (target: Session) => {
    const ids = draggedSessions.current
    if (!ids || target.draft || target.archived) return false
    return ids.every((id) => {
      const one = props.state.sessions.find((s) => s.id === id)
      return !!one && id !== target.id && listedProjectKey(projectFolder(one), window.oyakata.platform, same) === listedProjectKey(projectFolder(target), window.oyakata.platform, same) && !underOf(target.id, id)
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
      'data-nest-drop': nestDropRow === s.id ? t('Nest under {name}', { name: s.title }) : undefined,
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
  const bulkMenu = !!menuSession && !!menuFrom && selectedHere.length > 1 && selectedHere.includes(menuSession.id) &&
    sessionList.current?.contains(menuFrom)
  /** An archived session's row: opened to be read, with its menu. */
  const archivedRow = (s: Session, mark: boolean) => (
    <li key={s.id}>
      <button
        className="session"
        data-vendor={s.vendor}
        title={t('Click to read it. Unarchive brings it back.')}
        aria-pressed={selected.has(s.id)}
        onClick={(e) => clickSession(e, s)}
        onContextMenu={(e) => {
          e.preventDefault()
          setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
        }}
        onKeyDown={(e) => sessionKeys(e, s.id)}
      >
        {mark && <AgentMark vendor={s.vendor} size={14} />}
        <span className="s-title">{s.title}</span>
      </button>
    </li>
  )
  const archiveOf = menuWorkbench && archivableSessions(props.state, menuWorkbench.id, props.bots)
  const selectedArchived = bulkMenu ? visibleArchived.filter((s) => selected.has(s.id)).length : 0
  const menuProject = projectMenu ? groups.find((g) => g.key === projectMenu.key) : undefined
  /** Archives a project, unless a session of it runs: those are told, and nothing is stopped. */
  const archiveGroup = (g: (typeof groups)[number]) => {
    const all = groupSessions(listed, DEFAULT_LIST_VIEW, { ...listContext, hideDetached: false }).find((x) => x.key === g.key)?.sessions ?? g.sessions
    const running = runningSessions(all, statusOf)
    if (running.length) {
      setShelfNote({ key: g.key, text: t('Not archived: {project} has sessions running. Stop or archive them first.', { project: g.label }) })
      return
    }
    changeShelf((latest) => pathsOf(g.key).reduce((next, path) => archiveProject(next, path, all.map((s) => s.id)), latest))
  }
  const canReorderProjects = listView.groupBy === 'folder' && !listView.statusFilter && groups.length > 1
  const saveProjectOrder = (keys: string[]) => {
    setProjectOrder(keys)
    saveSidebarKeys(PROJECT_ORDER_KEY, keys)
  }
  const moveProject = (source: string, target: string, after: boolean) => {
    if (source === target) return
    const keys = [...new Set([...orderListed, ...groups.map((group) => group.key)])].filter((key) => key !== source)
    const at = keys.indexOf(target)
    if (at < 0) return
    keys.splice(at + Number(after), 0, source)
    saveProjectOrder(keys)
    // Moved by hand, they stay as arranged: the workbench would put them back otherwise.
    if (listView.projectsBy !== 'hand') changeListView({ ...listView, projectsBy: 'hand' })
  }
  const afterMiddle = (event: ReactDragEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientY >= box.top + box.height / 2
  }

  /** When a session put away until a time comes back. */
  const returnLine = (s: Session) => (s.snooze && putBehindMore(s) ? `\n${t('Returns to the list {time}', { time: snoozeTimeText(s.snooze.until) })}` : '')
  const snoozingSession = snoozing ? props.state.sessions.find((s) => s.id === snoozing && !s.archived) : undefined

  /** What a row's hover says of a session in a worktree: the branch checked out there. */
  const worktreeLine = (s: Session) => (s.worktree ? `\n${t('Worktree: {branch}', { branch: props.branchOf(s)?.branch ?? s.worktree.branch })}` : '')

  /** A workbench's sessions, listed under its row (or a bot's). */
  /** `onShow`: what a click on a session does, instead of showing it in this workbench. */
  const workbenchSessionList = (inIt: readonly Session[], w: Workbench, onShow?: (id: string) => void) => (
      <ul className="sessions" aria-label={t('Sessions in {name}', { name: w.name })}>
        {nestStartedSessions(inIt).map(({ session: s, depth: startedDepth }) => (
          <li key={s.id} className={startedDepth ? "started-here" : undefined} style={startedDepth ? ({ "--depth": startedDepth } as CSSProperties) : undefined}>
            <button
              className={`session ${s.unread ? 'unread' : ''}`}
              data-session-id={s.id}
              data-vendor={s.vendor}
              title={`${s.title}${worktreeLine(s)}\n${t('Click to show it in this workbench')}`}
              aria-keyshortcuts="Shift+F10 ContextMenu"
              {...fileDrop(s, w.id)}
              onClick={() => (onShow ? onShow(s.id) : props.onGoTo(s.id, w.id))}
              onKeyDown={(e) => sessionKeys(e, s.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
              }}
            >
              <span className="s-line" ref={rowWidth}>
                <AgentMark vendor={s.vendor} size={14} />
                <span className="s-title">{s.title}</span>
                <SessionStatusBadge sessionId={s.id} status={statusOf(s.id)} />
              </span>
            </button>
          </li>
        ))}
      </ul>
  )

  const draftRows = worktreeDrafts.length > 0 && (
    <ul className="sessions" aria-label={t('New worktrees')}>
      {worktreeDrafts.map((s) => {
        const attempt = props.worktreeAttempts.get(s.id)!
        const label = attempt.waits ? t('Waiting its turn') : attempt.creating ? t('Creating a worktree…') : attempt.trust ? t('Trust this folder?') : attempt.trustPullRequest ? t('Trust this pull request?') : t('Worktree creation failed')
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
  )
  // They stand above the sessions: one that comes or goes would move the row being pressed from under the pointer.
  if (!sessionsPressed) shownDrafts.current = draftRows
  return (
    <div className="sidebar-list">
      {props.turns > 0 && (
        <button className="side-turn" onClick={props.onYourTurn}>
          {t('Your turn')}
          <span className="turn-count">{props.turns}</span>
        </button>
      )}
      <button className="side-new block" onClick={open}>
        <PlusIcon /> {t('New session')}
      </button>
      <div className="scheduled-nav">
        <button className="side-nav" onClick={() => props.onScheduled()}>
          <ClockIcon />
          {t('Scheduled')}
        </button>
        <button className="wb-twisty chevron" aria-expanded={showScheduledTasks}
          aria-label={t(showScheduledTasks ? 'Hide scheduled tasks' : 'Show scheduled tasks')} title={t(showScheduledTasks ? 'Hide scheduled tasks' : 'Show scheduled tasks')}
          onClick={() => setShowScheduledTasks(!showScheduledTasks)}>
          {showScheduledTasks ? '⌄' : '›'}
        </button>
      </div>
      {showScheduledTasks && <ScheduledTaskLinks chosen={props.selectedScheduledTask} onChoose={props.onScheduled} />}
      {/* Items and Bots wait for a first session: before one, they are only more to read. */}
      {(started || openItems > 0) && (
      <button className="side-nav" onClick={props.onItems}>
        <ListIcon />
        {t('Items')}
        {openItems > 0 && <span className="side-nav-count">{openItems}</span>}
      </button>
      )}
      {readingChild && (
        <SubagentDialog sessionId={readingChild.sessionId} agentId={readingChild.child.id}
          title={readingChild.child.description || readingChild.child.type || t('Subagent')} done={!!readingChild.child.done}
          onClose={() => setReadingChild(null)} />
      )}

      {/* Bots: sessions that keep a role and a memory. Shown with none made too, once a session has started, so there is a way in; hidden in the settings, or from its menu, for someone who has no use for them. */}
      {(props.bots.length > 0 || (started && !hidesBotsSection(props.state.settings))) && (
        <section className="side-section bots" aria-label={t('Bots')}>
          <div className="section-head">
            <button className="section-toggle" aria-expanded={!isFolded('section:bots')} onClick={() => toggleFolded('section:bots')}>
              <span className="chevron" aria-hidden="true">{isFolded('section:bots') ? '›' : '⌄'}</span>
              <span className="section-name">{t('Bots')}</span>
              {isFolded('section:bots') && shownBot && <span className="section-current">{shownBot.name}</span>}
            </button>
            {/* With none yet, New bot is right below: one way in is enough. */}
            {props.bots.length > 0 && <button className="head-action" title={t('New bot')} aria-label={t('New bot')} onClick={props.onNewBot}><PlusIcon /></button>}
          </div>
          {!isFolded('section:bots') && !props.bots.length && (
            <div className="bots-empty">
              <button type="button" className="bots-new" onClick={props.onNewBot}><PlusIcon /> {t('New bot')}</button>
              {/* What a bot is, once an agent has been started: before that it is only more to read. */}
              {props.state.sessions.some((s) => !s.draft && s.vendor !== 'shell') && <>
              <p>{t('A session that keeps its role and what it learns from one conversation to the next.')}</p>
              <button type="button" className="link-button" onClick={() => props.update((s) => updateSettings(s, { hideBotsSection: true }))}
                title={t('Turn it back on in Settings, under Appearance.')}>{t('Hide this group')}</button>
              </>}
            </div>
          )}
          {!isFolded('section:bots') && props.bots.length > 0 && (
            <ul className="workbench-list bot-list">
              {props.bots.map((b) => {
                const w = props.state.workbenches.find((x) => x.id === b.workbenchId)
                const home = props.state.sessions.find((s) => s.id === b.homeSessionId)
                const work = botWorkSessions(props.state, b, window.oyakata.platform)
                // Its work is shown under it at first, as it is in its workbench.
                const open = !isFolded(`fold:bot:${b.id}`)
                const atWork = work.filter((s) => ['working', 'background'].includes(statusOf(s.id))).length
                const own = itemsOf(items, b.id)
                // One line under its name: its question for you first, then why it is stopped, then what it does.
                const stop = botWakes[b.id]?.stop ?? (b.paused ? { kind: 'paused' as const } : null)
                // Then, once it has woken by itself today, how many more times it may.
                const wakes = botWakes[b.id]
                const left = wakes && wakes.wakes > 0 ? t('{n} wakes left today', { n: Math.max(0, wakes.allowed - wakes.wakes) }) : ''
                // The look it makes next, small, when nothing more pressing is said (a stale time, from before the app was asleep, is left out).
                const nextLook = wakes?.nextLookAt !== undefined && wakes.nextLookAt > Date.now() ? t('Next look {time}', { time: resetTimeText(wakes.nextLookAt) }) : ''
                // The row has room for one of them (about 155px at the sidebar's first width): when few wakes are left that is what matters, else when it looks next.
                const fewLeft = wakes && wakes.wakes > 0 && wakes.allowed - wakes.wakes <= 5
                const line = own.ask?.ask?.question || (stop ? botStopText(stop) : home?.note || (atWork ? t('{n} at work', { n: atWork }) : fewLeft ? left : nextLook || left))
                return (
                  <Fragment key={b.id}>
                    <li className={w && w.id === props.state.activeWorkbenchId ? 'on' : ''}>
                      <button className="wb-twisty chevron" aria-expanded={open} disabled={!work.length}
                        aria-label={open ? t('Hide its sessions') : t('Show its sessions')} title={open ? t('Hide its sessions') : t('Show its sessions')}
                        onClick={() => toggleFolded(`fold:bot:${b.id}`)}>
                        {work.length ? (open ? '⌄' : '›') : ''}
                      </button>
                      <button className="workbench bot" data-bot-id={b.id}
                        draggable={!!home && !home.archived}
                        onDragStart={(e) => {
                          // Its conversation is dragged as any session is: onto a pane of any workbench.
                          if (!home) return
                          e.dataTransfer.setData(DRAG_TYPE, home.id)
                          e.dataTransfer.effectAllowed = 'move'
                          draggedSessions.current = [home.id]
                          props.onDragStart(home.id)
                        }}
                        onDragEnd={() => {
                          endNestDrag()
                          props.onDragEnd()
                        }}
                        aria-current={w && w.id === props.state.activeWorkbenchId ? 'true' : undefined}
                        title={props.elsewhere.has(b.workbenchId) ? t('Open in another window. Click to go to it.') : t('Click to open its conversation')}
                        aria-keyshortcuts="Shift+F10 ContextMenu"
                        onClick={() => props.onOpenBot(b.id)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setBotMenu({ botId: b.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
                          e.preventDefault()
                          const r = e.currentTarget.getBoundingClientRect()
                          setBotMenu({ botId: b.id, x: r.left + 16, y: r.bottom, from: e.currentTarget })
                        }}>
                        <BotFace bot={b} />
                        <span className="bot-text">
                          <span className="wb-name">{b.name}</span>
                          {line && <span className={own.ask ? 'bot-line asks' : 'bot-line'}>{line}</span>}
                        </span>
                        {props.elsewhere.has(b.workbenchId) && <WindowIcon className="wb-elsewhere" label={t('In another window')} />}
                        {own.open.length > 0 && <span className="wb-count" title={t('{n} open items', { n: own.open.length })}>{own.open.length}</span>}
                        {w && <AttentionBadge summary={withComputers(w)} />}
                      </button>
                    </li>
                    {open && w && work.length > 0 && <li className="wb-sessions">{workbenchSessionList(work, w, (id) => props.onOpenBot(b.id, id))}</li>}
                  </Fragment>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {/* Workbenches: saved views of the sessions. Oyakata's own; neither reference app has them. */}
      <section className="side-section" aria-label={t('Workbenches')} ref={workbenchList}>
        <div className="section-head">
          <button className="section-toggle" aria-expanded={!isFolded('section:workbenches')} onClick={() => toggleFolded('section:workbenches')}>
            <span className="chevron" aria-hidden="true">
              {isFolded('section:workbenches') ? '›' : '⌄'}
            </span>
            <span className="section-name">{t('Workbenches')}</span>
            {isFolded('section:workbenches') && !shownBot && <span className="section-current">{activeWorkbench(props.state).name}</span>}
          </button>
          <WorkbenchSortMenu sort={workbenchSort}
            onPick={(sort) => {
              setHeldWorkbenches(null)
              props.update((s) => updateSettings(s, { workbenchSort: sort }))
            }} />
          <button
            className="head-action"
            title={t('New workbench')}
            aria-label={t('New workbench')}
            onClick={props.onNewWorkbench}
          >
            <PlusIcon />
          </button>
        </div>
        {tabHold.note}
        {!isFolded('section:workbenches') && (
          <ul className="workbench-list"
            onPointerEnter={() => { if (workbenchSort === 'recent') setHeldWorkbenches(orderedNow.map((w) => w.id)) }}
            onPointerLeave={() => setHeldWorkbenches(null)}>
            {workbenchRows.map((w) => {
              if (w && 'heading' in w) {
                const name = w.heading
                const closed = isFolded(`closed:wbg:${name}`)
                if (w.fresh || groupEdit?.from === name) return (
                  <li key={w.fresh ? 'group:new' : 'group:' + name} className="wb-group">
                    <input
                      className="wb-edit"
                      autoFocus
                      defaultValue={w.fresh ? '' : name}
                      aria-label={t('Group name')}
                      onBlur={(e) => commitGroupName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key !== 'Enter' && e.key !== 'Escape') return
                        // Enter would also click the button that takes focus during this keydown.
                        e.preventDefault()
                        groupEditCancelled.current = e.key === 'Escape'
                        const next = groupEditCancelled.current ? '' : cleanName(e.currentTarget.value)
                        const group = next || groupEdit?.from
                        returnToRow.current = group ? 'group:' + group : 'workbench:' + groupEdit?.workbenchId
                        e.currentTarget.blur()
                      }}
                    />
                  </li>
                )
                const attention = w.members.reduce<AttentionSummary>((sum, m) => addAttention(sum, withComputers(m)), { needsApproval: 0, waiting: 0 })
                return (
                  <li key={'group:' + name} className={['wb-group', workbenchDrop === 'group:' + name ? 'project-drop-before' : ''].filter(Boolean).join(' ')}
                    onDragOver={(event) => {
                      if (!draggedWorkbench.current || !event.dataTransfer.types.includes(WORKBENCH_DRAG_TYPE)) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      setWorkbenchDrop('group:' + name)
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setWorkbenchDrop(null)
                    }}
                    onDrop={(event) => {
                      const from = draggedWorkbench.current
                      if (!from || !event.dataTransfer.types.includes(WORKBENCH_DRAG_TYPE)) return
                      event.preventDefault()
                      props.update((s) => setWorkbenchGroup(s, from.id, name))
                      draggedWorkbench.current = null
                      setWorkbenchDrop(null)
                    }}>
                    <button
                      type="button"
                      className="wb-group-head"
                      data-wb-row={'group:' + name}
                      aria-expanded={!closed}
                      title={t('Click to fold or open. Right-click for more.')}
                      onClick={() => toggleFolded(`closed:wbg:${name}`)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setGroupMenu({ name, x: e.clientX, y: e.clientY })
                      }}
                      aria-keyshortcuts="Shift+F10 ContextMenu"
                      onKeyDown={(e) => {
                        if (!isMenuKey(e)) return
                        e.preventDefault()
                        const { left, bottom } = e.currentTarget.getBoundingClientRect()
                        setGroupMenu({ name, x: left, y: bottom, keyboardFrom: e.currentTarget })
                      }}
                    >
                      <span className="chevron" aria-hidden="true">{closed ? '›' : '⌄'}</span>
                      <span className="wb-name">{name}</span>
                      {closed && <span className="wb-count" title={t('{n} workbenches', { n: w.members.length })}>{w.members.length}</span>}
                      {closed && <AttentionBadge summary={attention} />}
                    </button>
                  </li>
                )
              }
              // Those asleep are behind this, as a project's quiet sessions are.
              if (!w) return (
                <li key="more" className="more-sessions">
                  <button type="button" aria-expanded={sleepingOpen} onClick={(event) => {
                    const button = event.currentTarget
                    toggleFolded('open:wb-asleep')
                    // Closing pulls the button up; keep it in sight.
                    if (sleepingOpen) requestAnimationFrame(() => button.scrollIntoView({ block: 'nearest' }))
                  }}>
                    {sleepingOpen ? t('Show less') : t('Show more ({n})', { n: asleepCount })}
                    {!sleepingOpen && <AttentionBadge summary={behindAttention} />}
                    <ArrowIcon up={sleepingOpen} />
                  </button>
                </li>
              )
              // Folded, as it is at first: how many sessions it holds and how they are; opened, the sessions.
              const open = isFolded(`open:wb:${w.id}`)
              const inIt = sessionsInLayout(w.layout).flatMap((id) => props.state.sessions.filter((s) => s.id === id && !s.draft))
              return (
              <Fragment key={w.id}>
              <li ref={rowWidth} className={[w.id === props.state.activeWorkbenchId ? 'on' : '', w.asleep ? 'asleep' : '', tabHold.over === w.id ? 'tab-over' : '',
                workbenchDrop === 'before:' + w.id ? 'project-drop-before' : workbenchDrop === 'after:' + w.id ? 'project-drop-after' : ''].filter(Boolean).join(' ')}
                data-removable-workbench={props.state.workbenches.length > 1 && editingWb !== w.id ? w.id : undefined}
                draggable={!workbenchSort && editingWb !== w.id && props.state.workbenches.length > 1}
                onDragStart={(event) => {
                  draggedWorkbench.current = w
                  event.dataTransfer.setData(WORKBENCH_DRAG_TYPE, w.id)
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(event) => {
                  // A tab held over it opens it: not one another window shows, nor one behind "Show more", whose row
                  // would move from under the pointer, and which would start its sessions if it is asleep.
                  if (w.id !== props.state.activeWorkbenchId && !props.elsewhere.has(w.id) && !behindWb(w) && tabHold.onOver(event, w.id)) return
                  const from = draggedWorkbench.current
                  // Among its own kind: one asleep is listed behind "Show more" wherever it is moved.
                  if (!from || from.id === w.id || !!from.asleep !== !!w.asleep || !event.dataTransfer.types.includes(WORKBENCH_DRAG_TYPE)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setWorkbenchDrop((afterMiddle(event) ? 'after:' : 'before:') + w.id)
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                  setWorkbenchDrop(null)
                  tabHold.onLeave(w.id)
                }}
                onDrop={(event) => {
                  const from = draggedWorkbench.current
                  if (!from || !event.dataTransfer.types.includes(WORKBENCH_DRAG_TYPE)) return
                  event.preventDefault()
                  const after = afterMiddle(event)
                  // Dropped among another group's, it joins that group (or leaves its own, among those in none).
                  props.update((s) => {
                    const moved = moveWorkbench(s, from.id, w.id, after)
                    const group = s.workbenches.find((x) => x.id === w.id)?.group
                    return s.workbenches.find((x) => x.id === from.id)?.group === group ? moved : setWorkbenchGroup(moved, from.id, group ?? null, true)
                  })
                  draggedWorkbench.current = null
                  setWorkbenchDrop(null)
                }}
                onDragEnd={() => {
                  draggedWorkbench.current = null
                  setWorkbenchDrop(null)
                }}>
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
                      // Read now: when another change waits to be drawn, the function runs once the event is over, with no element.
                      const name = e.currentTarget.value
                      props.update((s) => renameWorkbench(s, w.id, name))
                      setEditingWb(null)
                    }}
                    onKeyDown={(e) => {
                      // Enter and Esc in the middle of a Japanese (IME) conversion belong to the conversion.
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key !== 'Enter' && e.key !== 'Escape') return
                      e.preventDefault()
                      returnToRow.current = 'workbench:' + w.id
                      if (e.key === 'Enter') e.currentTarget.blur()
                      else setEditingWb(null)
                    }}
                  />
                ) : (
                  <button
                    className="workbench"
                    data-wb-row={'workbench:' + w.id}
                    aria-current={w.id === props.state.activeWorkbenchId ? 'true' : undefined}
                    title={[inIt.length > 0 && t('{n} sessions', { n: inIt.length }), props.elsewhere.has(w.id) ? t('Open in another window. Click to go to it.') : t('Click to switch. Double-click to rename.')].filter(Boolean).join('\n')}
                    onClick={() => props.onSwitchWorkbench(w.id)}
                    onDoubleClick={() => setEditingWb(w.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setWbMenu({ workbenchId: w.id, x: e.clientX, y: e.clientY })
                    }}
                    aria-keyshortcuts="Shift+F10 ContextMenu"
                    onKeyDown={(e) => {
                      if (!isMenuKey(e)) return
                      e.preventDefault()
                      const { left, bottom } = e.currentTarget.getBoundingClientRect()
                      setWbMenu({ workbenchId: w.id, x: left, y: bottom, keyboardFrom: e.currentTarget })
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
                    <AttentionBadge summary={withComputers(w)} />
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
                  {workbenchSessionList(inIt, w)}
                </li>
              )}
              </Fragment>
              )
            })}
          </ul>
        )}
      </section>

      {shownDrafts.current}

      {/* The sessions of other computers open in a tab, under a heading for each. */}
      <ComputerSessions
        pages={computerPagesKept(props.state, props.elsewhere)}
        waiting={computersWaiting}
        nameOf={(computer) => props.state.settings?.otherComputers?.find((c) => c.id === computer)?.name ?? computer}
        isFolded={isFolded}
        toggleFolded={toggleFolded}
        onOpen={props.onOpenComputerChat}
      />

      {/* Sessions, grouped by project by default. */}
      <section className="side-section" aria-label={t('Sessions')} ref={sessionList}
        onPointerEnter={() => setSessionsPointerOver(true)}
        onPointerLeave={() => setSessionsPointerOver(false)}
        onPointerDown={() => setSessionsPressed(true)}>
        <div className="section-head">
          <button className="section-toggle" aria-expanded={!isFolded('section:sessions')} onClick={() => toggleFolded('section:sessions')}>
            <span className="chevron" aria-hidden="true">
              {isFolded('section:sessions') ? '›' : '⌄'}
            </span>
            <span className="section-name">{listView.groupBy === 'folder' ? t('Projects') : t('Sessions')}</span>
          </button>
          <ListViewMenu view={listView} onChange={changeListView} projectChoices={projectChoices}
            resetProjectOrder={projectOrder.length ? () => saveProjectOrder([]) : undefined}
            allFolded={allFolded} onFoldAll={projectKeys.length ? () => setAllFolded(projectKeys, !allFolded) : undefined} />
          <button className="head-action" title={t('New session')} aria-label={t('New session in a folder')} onClick={open}>
            <PlusIcon />
          </button>
        </div>
        {!isFolded('section:sessions') && (
          <>
            {listed.length === 0 && <p className="hint">{t('No sessions yet.')}</p>}
            {listed.length > 0 && groups.length === 0 && archivedProjects.length === 0 && (
              <p className="hint">{t(listView.projectFilter || hideDetached ? 'No sessions match these filters.' : 'No sessions match this status.')}</p>
            )}
            {groups.map((g, index) => {
              const folded = g.label !== '' && isFolded(g.key)
              // Folder names are the user's own; status and date headings are the app's words.
              const heading = listView.groupBy === 'folder' && g.key !== NO_PROJECT_KEY ? g.label : t(g.label)
              const badge = listView.groupBy === 'folder' && g.detail
                ? preferencesOf(g).find((saved) => saved?.badge)?.badge : undefined
              return (
                <section key={g.key} className="project" aria-label={g.label ? heading : t('All sessions')}>
                  {g.label !== '' && (
                    <div
                      onContextMenu={shelvable(g) ? (e) => {
                        e.preventDefault()
                        setProjectMenu({ key: g.key, x: e.clientX, y: e.clientY, from: e.currentTarget })
                      } : undefined}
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
                        {shelfListed.pinned.includes(g.key) && shelvable(g) && <PinIcon />}
                        {shelvable(g) && muted(g) && <MutedIcon />}
                        <span className="chevron" aria-hidden="true">
                          {folded ? '›' : '⌄'}
                        </span>
                        {folded && <AttentionDot sessions={g.sessions} statuses={props.statuses} />}
                        {badge && <ProjectMark badge={badge} />}
                      </button>
                      {listView.groupBy === 'folder' && g.detail && (
                        <button
                          className="row-action"
                          title={t('New session in {folder}', { folder: heading })}
                          aria-label={t('New session in {folder}', { folder: heading })}
                          onClick={() => openIn(g.detail!)}
                        >
                          <PlusIcon />
                        </button>
                      )}
                    </div>
                  )}
                  {shelfNote?.key === g.key && <p className="hint" role="status">{shelfNote.text}</p>}
                  {!folded && (
                    <ul className="sessions">
                      {groupRows[index]!.map((row) => {
                        if ('button' in row) {
                          return (
                            <li key="more" className="more-sessions">
                              {row.open && row.rest > 0 && (
                                <button
                                  key="next"
                                  type="button"
                                  onClick={(event) => {
                                    // The button goes when nothing is left; the focus moves to "Show less" and stays on the list.
                                    if (row.next >= row.rest) event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[aria-expanded]')?.focus()
                                    setMoreShown((previous) => ({ ...previous, [g.key]: (previous[g.key] ?? 0) + MORE_STEP }))
                                  }}
                                >
                                  {t('Show {n} more', { n: row.next })}
                                  <ArrowIcon />
                                </button>
                              )}
                              <button
                                key="toggle"
                                type="button"
                                aria-expanded={row.open}
                                onClick={(event) => {
                                  const button = event.currentTarget
                                  // Closed, it opens at the first ten again.
                                  setMoreShown(({ [g.key]: _shown, ...others }) => others)
                                  toggleFolded(`open:more:${g.key}`)
                                  // Closing pulls the button up; keep it in sight.
                                  if (row.open) requestAnimationFrame(() => button.scrollIntoView({ block: 'nearest' }))
                                }}
                              >
                                {row.open ? t('Show less') : t('Show more ({n})', { n: row.count })}
                                <ArrowIcon up={row.open} />
                              </button>
                            </li>
                          )
                        }
                        const { session: s, depth: startedDepth } = row
                        const status = statusOf(s.id)
                        const shownIn = workbenchesShowing(props.state, s.id)
                        const shownInWorkbenches = props.state.workbenches.filter((w) => sessionsInLayout(w.layout).includes(s.id))
                        const children = terminals.childrenOf(s.id)
                        const childrenOpen = !foldedChildren.has(s.id)
                        // Two or more finished ones take one line, so they do not push the next sessions down.
                        const finished = children.filter((c) => c.done)
                        const foldsDone = finished.length > 1
                        const doneOpen = foldsDone && openDoneChildren.has(s.id)
                        const childRow = (c: AgentChild) => (
                          <li key={c.id} className="subagent" title={c.type ? t(c.done ? 'A subagent ({type}) has finished' : 'A subagent ({type}) is working', { type: c.type }) : t(c.done ? 'A subagent has finished' : 'A subagent is working')}>
                            <span className="subagent-mark" aria-hidden="true">↳</span>
                            <button type="button" className="subagent-open" aria-label={t('Read what {name} did', { name: c.description || c.type || t('Subagent') })}
                              onClick={() => setReadingChild({ sessionId: s.id, child: c })}>
                              <span className="subagent-title">{c.description || c.type || t('Subagent')}</span>
                            </button>
                            <StatusBadge status={c.done ? 'quiet' : 'working'} short />
                          </li>
                        )
                        const workItem = githubWorkItem(s.worktree?.githubLink)
                        const machine = machineOf(s.cwd)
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
                            <button
                              className={`session ${s.unread ? 'unread' : ''}${s.note ? ' has-note' : ''}${props.shownSessionIds.has(s.id) ? ' open' : ''}${props.focusedSessionId === s.id ? ' focused' : ''}`}
                              data-session-id={s.id}
                              data-vendor={s.vendor}
                              aria-pressed={selected.has(s.id)}
                              aria-keyshortcuts="F2 Shift+F10 ContextMenu"
                              {...nestDrop(s)}
                              onClick={(e) => clickSession(e, s)}
                              onDoubleClick={(e) => { if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) setRenaming(s.id) }}
                              onKeyDown={(e) => sessionKeys(e, s.id, true)}
                              onContextMenu={(e) => {
                                e.preventDefault()
                                setRowMenu({ sessionId: s.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                              }}
                              title={`${s.title}${s.note ? `\n${t('Note: {note}', { note: s.note })}` : ''}\n${agentOf(s)} · ${machine ? placeName(s.cwd) : folderName(s.cwd)}${props.branchOf(s) && !s.worktree ? ` · ${props.branchOf(s)!.branch}` : ''} · ${shownIn.length ? t('In: {names}', { names: shownIn.join(', ') }) : t('Not in any workbench')}${worktreeLine(s)}${returnLine(s)}${s.startedBy ? `\n${t('Started by {name}', { name: s.startedBy })}` : ''}\n${t('Click to show in the focused pane, or drag onto a pane (edges open a new pane)')}\n${t('Double-click to rename')}`}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData(DRAG_TYPE, s.id)
                                e.dataTransfer.effectAllowed = 'move'
                                // A selected row drags the whole selection; another row, only itself.
                                draggedSessions.current = selectedHere.length > 1 && selected.has(s.id) ? selectedHere : [s.id]
                                props.onDragStart(s.id)
                              }}
                              onDragEnd={() => {
                                endNestDrag()
                                props.onDragEnd()
                              }}
                            >
                              <span className="s-line" ref={rowWidth}>
                                <AgentMark vendor={s.vendor} size={14} />
                                <span className="s-title">{s.title}</span>
                                {ranAt.has(s.id) && <time className="s-day" dateTime={new Date(s.createdAt).toISOString()} title={new Date(s.createdAt).toLocaleString(dateLocale())}>{ranAt.get(s.id)}</time>}
                                {machine && <span className="s-machine" title={machine.label}>{machine.name}</span>}
                                {props.linkedPullRequestsOf(s).length ? (
                                  <RowPullRequests of={[
                                    ...(s.worktree?.others?.length
                                      ? props.pullRequestsOf(s).flatMap((o) => (o.pr ? [{ root: o.root, pr: o.pr, checks: props.checksAt(o.root, o.pr.number), onFix: () => props.onFixChecks(s, o) }] : []))
                                      : [props.pullRequestOf(s)].flatMap((pr) => (pr ? [{ root: props.branchOf(s)?.root, pr, checks: props.checksOf(s), autoFix: props.autoFixOn(s), onFix: () => props.onFixChecks(s) }] : []))),
                                    ...props.linkedPullRequestsOf(s).map((o) => ({ pr: o.pullRequest, checks: o.checks })),
                                  ]} />
                                ) : s.worktree?.others?.length ? (
                                  <>
                                    <PullRequestsBadge of={props.pullRequestsOf(s)} />
                                    {props.pullRequestsOf(s).map((o) => o.pr && <ChecksMark key={o.root} root={o.root} pr={o.pr} checks={props.checksAt(o.root, o.pr.number)} onFix={() => props.onFixChecks(s, o)} />)}
                                  </>
                                ) : (
                                  <>
                                    <PullRequestBadge pr={props.pullRequestOf(s)} autoFix={props.autoFixOn(s)} />
                                    {props.pullRequestOf(s) && <ChecksMark root={props.branchOf(s)?.root} pr={props.pullRequestOf(s)!} checks={props.checksOf(s)} onFix={() => props.onFixChecks(s)} />}
                                  </>
                                )}
                                {s.pinned && <PinIcon />}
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
                                  <SessionStatusBadge sessionId={s.id} status={status} />
                                )}
                              </span>
                              {/* What its agent says it is doing now (oyakata session note), a line under the name. */}
                              {s.note && <span className="s-note">{s.note}</span>}
                            </button>
                            {/* At the row's right, not its left: a button before the icon moved the icon and title over
                                for the sessions that have subagents, so they looked like children of the row above. */}
                            {children.length > 0 && (
                              <button type="button" className="row-action subagent-toggle" aria-expanded={childrenOpen}
                                aria-label={t('Subagents for {title}', { title: s.title })} title={t('Subagents for {title}', { title: s.title })}
                                onClick={() => setFoldedChildren((previous) => {
                                  const next = new Set(previous)
                                  if (next.has(s.id)) next.delete(s.id)
                                  else next.add(s.id)
                                  return next
                                })}>
                                {childrenOpen ? '▾' : '▸'}
                              </button>
                            )}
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
                                void askToRemove(props.state, s).then((yes) => { if (yes) props.onRemove(s.id) })
                              }}
                            >
                              ×
                            </button>
                          </li>
                          {childrenOpen && (foldsDone ? children.filter((c) => !c.done) : children).map(childRow)}
                          {childrenOpen && foldsDone && (
                            <li className="subagent">
                              <span className="subagent-mark" aria-hidden="true">↳</span>
                              <button type="button" className="subagent-open" aria-expanded={doneOpen}
                                onClick={() => setOpenDoneChildren((previous) => {
                                  const next = new Set(previous)
                                  if (next.has(s.id)) next.delete(s.id)
                                  else next.add(s.id)
                                  return next
                                })}>
                                <span className="subagent-title">{t('{count} done', { count: finished.length })}</span>
                                <span aria-hidden="true">{doneOpen ? '▾' : '▸'}</span>
                              </button>
                            </li>
                          )}
                          {childrenOpen && doneOpen && finished.map(childRow)}
                          </Fragment>
                        )
                      })}
                    </ul>
                  )}
                </section>
              )
            })}
            {(archivedAlone.length > 0 || jobs.length > 0 || archivedProjects.length > 0) && (
              <section className="project archived" aria-label={t('Archived')}>
                <div className="project-head">
                  <button className="project-toggle" aria-expanded={isFolded('open:archived')} onClick={() => toggleFolded('open:archived')}>
                    <span className="project-name">{t('Archived ({n})', { n: jobs.length + archivedAlone.length + archivedProjects.length })}</span>
                    <span className="chevron" aria-hidden="true">
                      {isFolded('open:archived') ? '⌄' : '›'}
                    </span>
                  </button>
                </div>
                {isFolded('open:archived') && archivedProjects.length > 0 && (
                  <ul className="sessions">
                    {archivedProjects.map((g) => (
                      <li key={g.key}>
                        <button
                          className="session archived-project"
                          title={t('Unarchive project: {folder}', { folder: g.detail ?? g.label })}
                          onClick={() => changeShelf((latest) => pathsOf(g.key).reduce(unarchiveProject, latest))}
                        >
                          <span className="s-title">{g.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {isFolded('open:archived') && jobs.length > 0 && (
                  <ArchivedWorkbenches
                    jobs={jobs}
                    isOpen={(id) => isFolded(`open:awb:${id}`)}
                    onToggle={(id) => toggleFolded(`open:awb:${id}`)}
                    row={(s) => archivedRow(s, false)}
                    onRestore={props.onRestoreWorkbench}
                    onRemove={props.onRemoveArchivedWorkbench}
                    onKeysLeave={(row) => { leavingRow.current = row }}
                  />
                )}
                {visibleAlone.length > 0 && <ul className="sessions">{visibleAlone.map((s) => archivedRow(s, true))}</ul>}
              </section>
            )}
          </>
        )}
      </section>
      {readingSession && (
        <ArchivedView
          key={readingSession.id}
          session={readingSession}
          command={vendorCommand(props.state.settings, readingSession.vendor)}
          onUnarchive={() => {
            props.onUnarchive([readingSession.id])
            props.onShow(readingSession.id)
          }}
          onClose={() => setReading(null)}
        />
      )}
      {wbMenu && menuWorkbench && (
        <WorkbenchRowMenu
          at={wbMenu}
          keyboardFrom={wbMenu.keyboardFrom}
          here={menuWorkbench.id === props.state.activeWorkbenchId}
          elsewhere={props.elsewhere.has(menuWorkbench.id)}
          canRemove={props.state.workbenches.length > 1}
          asleep={menuWorkbench.asleep === true}
          onSameShape={shapedSessions(props.state, menuWorkbench.id, botConversationIds(props.bots)).length ? () => props.onWorkbenchLike(menuWorkbench.id) : undefined}
          archive={typeof archiveOf === 'number' ? { sessions: archiveOf, run: () => {
            leavingRow.current = wbMenu.keyboardFrom ?? null
            props.onArchiveWorkbench(menuWorkbench.id)
          } } : undefined}
          onSleep={() => {
            const ids = sessionsToSleep(props.state, menuWorkbench.id)
            props.update((s) => sleepWorkbench(s, menuWorkbench.id))
            terminals.sleepSessions(ids)
          }}
          more={menuWorkbench.asleep ? undefined : {
            behind: menuWorkbench.foldedAt !== undefined,
            toggle: () => props.update((s) => setWorkbenchFolded(s, menuWorkbench.id, menuWorkbench.foldedAt !== undefined ? null : Date.now())),
          }}
          onOpen={() => window.oyakata.openWindow(menuWorkbench.id)}
          onRename={() => setEditingWb(menuWorkbench.id)}
          groups={{
            names: workbenchGroupNames(props.state),
            current: menuWorkbench.group,
            onPick: (name) => props.update((st) => setWorkbenchGroup(st, menuWorkbench.id, name)),
            onNew: () => setGroupEdit({ from: null, workbenchId: menuWorkbench.id }),
          }}
          color={menuWorkbench.color}
          onColor={(color) => props.update((st) => setWorkbenchColor(st, menuWorkbench.id, color))}
          onRemove={() => props.onRemoveWorkbench(menuWorkbench.id)}
          onClose={closeWbMenu}
        />
      )}
      {groupMenu && (
        <WorkbenchGroupMenu
          at={groupMenu}
          keyboardFrom={groupMenu.keyboardFrom}
          canMoveUp={workbenchGroupNames(props.state).indexOf(groupMenu.name) > 0}
          canMoveDown={workbenchGroupNames(props.state).indexOf(groupMenu.name) < workbenchGroupNames(props.state).length - 1}
          onRename={() => setGroupEdit({ from: groupMenu.name })}
          onMove={(down) => props.update((st) => moveWorkbenchGroup(st, groupMenu.name, down))}
          onRemove={() => props.update((st) => removeWorkbenchGroup(st, groupMenu.name))}
          onClose={closeGroupMenu}
        />
      )}
      {botMenu && menuBot && (
        <PaneActionsMenu
          target={{ tab: null, x: botMenu.x, y: botMenu.y, from: botMenu.from }}
          label={menuBot.name}
          actions={[
            ...(menuBotHome && !menuBotHome.archived ? [{ label: t('Show in this workbench'), run: () => props.onShow(menuBotHome.id) }] : []),
            // What it did by itself (given by a schedule or another session) was said there, not in the conversation with the person.
            ...(props.state.sessions.some((s) => s.id === menuBot.workSessionId && !s.archived) ? [{ label: t('Open its work conversation'), run: () => props.onOpenBot(menuBot.id, menuBot.workSessionId) }] : []),
            { label: t('New conversation'), run: () => props.onNewBotConversation(menuBot.id) },
            { label: t('New task'), run: () => props.onScheduled(`${NEW_FOR_BOT}${menuBot.id}`) },
            { label: t('Bot settings…'), run: () => props.onBotSettings(menuBot.id) },
            // Past its wakes for today: ten more, for today only.
            ...(botWakes[menuBot.id]?.stop?.kind === 'limit' ? [{ label: t('Allow 10 more wakes today'), run: () => void window.oyakata.allowMoreWakes(menuBot.id) }] : []),
            { label: t('Remove bot…'), run: () => props.onRemoveBot(menuBot.id) },
          ]}
          onClose={closeBotMenu}
        />
      )}
      {projectMenu && menuProject && (
        <PaneActionsMenu
          target={{ tab: null, x: projectMenu.x, y: projectMenu.y, from: projectMenu.from }}
          label={menuProject.label}
          actions={[
            { label: t(shelfListed.pinned.includes(menuProject.key) ? 'Unpin' : 'Pin to the top'), run: () => changeShelf((latest) => pathsOf(menuProject.key).reduce((next, path) => setProjectPinned(next, path, !shelfListed.pinned.includes(menuProject.key)), latest)) },
            { label: t(muted(menuProject) ? 'Unmute notifications' : 'Mute notifications'), run: () => toggleMuted(menuProject) },
            ...(menuProject.detail ? [{ label: t('Project settings'), run: () => props.onProjectSettings(menuProject.detail!) }] : []),
            { label: t('Archive'), run: () => archiveGroup(menuProject) },
          ]}
          onClose={closeProjectMenu}
        />
      )}
      {rowMenu && bulkMenu && menuFrom && (
        <PaneActionsMenu
          target={{ tab: null, x: rowMenu.x, y: rowMenu.y, from: menuFrom }}
          label={t('Sessions')}
          actions={[
            ...(selectedHere.every((id) => nestedParents.has(id)) ? [{
              label: t('Make {count} selected sessions top-level', { count: selectedHere.length }),
              run: () => props.update((st) => setSessionsParent(st, selectedHere, '')),
            }] : []),
            ...(selectedArchived === 0 ? [{
              label: t('Archive {count} selected sessions', { count: selectedHere.length }),
              run: () => {
                props.onArchive(selectedHere)
                clearSessionSelection()
              },
            }] : []),
            ...(selectedArchived === selectedHere.length ? [{
              label: t('Unarchive'),
              run: () => {
                props.onUnarchive(selectedHere)
                clearSessionSelection()
              },
            }] : []),
            {
              label: t('Remove {count} selected sessions…', { count: selectedHere.length }),
              run: () => {
                props.onRemoveMany(selectedHere)
                clearSessionSelection()
              },
            },
          ]}
          onClose={closeRowMenu}
        />
      )}
      {rowMenu && menuSession && !bulkMenu && (
        <SessionRowMenu
          at={rowMenu}
          keyboardFrom={rowMenu.keyboardFrom}
          session={menuSession}
          onSplit={() => props.onShow(menuSession.id, true)}
          pullRequest={props.pullRequestOf(menuSession)}
          pullRequestAt={props.branchOf(menuSession)}
          otherPullRequests={props.pullRequestsOf(menuSession).slice(1)}
          linkedPullRequests={props.linkedPullRequestsOf(menuSession).map((o) => o.pullRequest)}
          onPullRequestActivity={(root, branch, pr) => setPrActivity({ root, branch, pr, from: rowMenu.keyboardFrom ?? rowMenu.from })}
          onPullRequestState={props.onPullRequestState}
          onPullRequestLand={(kind, root, branch, pr) => setPrLand({ kind, root, branch, pr, from: rowMenu.keyboardFrom ?? rowMenu.from })}
          // Not in an ordinary folder: whoever switches the branch there would have it fix the wrong one.
          autoFix={menuSession.worktree && showsChat(menuSession) ? { on: props.autoFixOn(menuSession), toggle: () => props.onToggleAutoFix(menuSession) } : undefined}
          onGitHubIssues={() => setIssues({ folder: menuSession.cwd, from: rowMenu.keyboardFrom ?? rowMenu.from })}
          onProjectPullRequests={() => props.onPullRequests(menuSession.cwd)}
          onLinkPullRequest={canLink(menuSession) || linksOf(menuSession).length ? () => setLinkPull({ sessionId: menuSession.id, from: rowMenu.keyboardFrom ?? rowMenu.from }) : undefined}
          onRename={() => setRenaming(menuSession.id)}
          onTakeOut={nestedParents.has(menuSession.id) ? () => props.update((st) => setSessionsParent(st, [menuSession.id], '')) : undefined}
          onToggleRead={() => window.oyakata.setUnread(menuSession.id, !menuSession.unread)}
          onTogglePin={() => props.update((s) => setSessionPinned(s, menuSession.id, !menuSession.pinned))}
          // Offered in the project list only. A week-quiet one comes back by being used or pinned, not from here.
          more={!foldsQuiet || menuSession.archived || staysListed(menuSession, statusOf(menuSession.id)) || isQuiet(menuSession, Date.now()) ? undefined : {
            behind: putBehindMore(menuSession),
            toggle: () => props.update((s) => setSessionFolded(s, menuSession.id, putBehindMore(menuSession) ? null : Date.now())),
            until: (time) => props.update((s) => setSessionFolded(s, menuSession.id, Date.now(), time)),
            choose: () => setSnoozing(menuSession.id),
          }}
          onSleepWorktree={worktreeCanSleep && menuWorktreePath ? () => {
            if (!confirm(t('Put this worktree to sleep? Its running sessions stop. Select a session to start it again.'))) return
            void window.oyakata.sleepWorktree(menuSession.id, menuWorktreePath).catch(() => {})
          } : undefined}
          onChangeLocation={!menuSession.archived && canChangeLocation(menuSession) ? () => props.onChangeLocation(menuSession) : undefined}
          worktreeGoes={!!worktreeToDelete(props.state.sessions, menuSession)}
          onArchive={() => (menuSession.archived ? props.onUnarchive([menuSession.id]) : props.onArchive([menuSession.id]))}
          onRemove={() => {
            void askToRemove(props.state, menuSession).then((yes) => { if (yes) props.onRemove(menuSession.id) })
          }}
          onClose={closeRowMenu}
        />
      )}
      {snoozingSession && <SnoozeDialog title={snoozingSession.title} initial={snoozeTimes(Date.now()).tomorrow} onClose={() => setSnoozing(null)}
        onPick={(time) => { props.update((s) => setSessionFolded(s, snoozingSession.id, Date.now(), time)); setSnoozing(null) }} />}
      {prActivity && <ShowSuggestionChange.Provider value={(folder, file) => {
        closePrActivity()
        props.onSuggestionChange(folder, file)
      }}>
        <PullRequestActivityDialog root={prActivity.root} pr={prActivity.pr} onClose={closePrActivity}
          onMerge={prActivity.branch ? (seen) => setPrLand({ kind: 'merge', root: prActivity.root, branch: prActivity.branch, pr: prActivity.pr, seen, from: document.activeElement instanceof HTMLElement ? document.activeElement : undefined }) : undefined} />
      </ShowSuggestionChange.Provider>}
      {prLand?.kind === 'merge' && <PullRequestMergeDialog root={prLand.root} branch={prLand.branch} pr={prLand.pr} seen={prLand.seen} onClose={closePrLand}
        // A fork's branch can have the name of one here: only a session on this very pull request can bring it up to date.
        checkout={props.state.sessions.some((s) => props.pullRequestOf(s)?.url === prLand.pr.url || props.pullRequestsOf(s).some((o) => o.pr?.url === prLand.pr.url)) ? uncovered(props.pullCheckout(prLand.root, prLand.branch)) : undefined}
        deleteMergedIn={repositoryPreference(props.state.settings, prLand.root, window.oyakata.platform)?.deleteMergedIn}
        onDeleteMergedIn={(deleteMergedIn) => props.update((s) => setRepositoryPreference(s, prLand.root, { deleteMergedIn }, window.oyakata.platform))}
        method={repositoryPreference(props.state.settings, prLand.root, window.oyakata.platform)?.mergeMethod}
        onMethodChange={(mergeMethod) => props.update((s) => setRepositoryPreference(s, prLand.root, { mergeMethod }, window.oyakata.platform))}
        onChanged={(now) => {
          props.onPullRequestChanged(prLand.root, prLand.branch, prLand.pr, now)
          setPrActivity((shown) => shown?.pr.url === now.url ? { ...shown, pr: { ...shown.pr, ...now } } : shown)
          window.dispatchEvent(new Event(PULL_REQUEST_CHANGED_EVENT))
        }} />}
      {prLand?.kind === 'reviewers' && <PullRequestReviewersDialog root={prLand.root} branch={prLand.branch} pr={prLand.pr} onClose={closePrLand} />}
      {linkPull && linkPullSession && <LinkPullRequestDialog root={canLink(linkPullSession) ? linkPullSession.worktree!.root : undefined} links={linksOf(linkPullSession)}
        onLinked={(found) => {
          props.update((st) => ('issue' in found ? setSessionGithubLink(st, linkPull.sessionId, found.issue) : setSessionPullRequest(st, linkPull.sessionId, found.pullRequest.number)))
          setLinkPull(null)
          linkPull.from?.focus()
        }}
        onClose={() => {
          setLinkPull(null)
          linkPull.from?.focus()
        }} />}
      {issues && <GitHubIssuesDialog folder={issues.folder} onStart={(token) => props.onNew(issues.folder, token)} onClose={() => {
        setIssues(null)
        issues.from?.focus()
      }} />}
    </div>
  )
}
