// The sidebar at the window's right: the files and the changes of the folder of the pane in use,
// the agents' past conversations, and the side chat of the pane's session once it has one.
// Opened and closed from the top bar; closed, nothing of it shows and nothing of it runs. Whether
// it is open, its tab and its width are view preferences of this window, like the left sidebar's.

import { keysForPlatform } from '@oyakata/core'
import { useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react'
import type { BranchTree } from './branchRecovery'
import { AllChanges, ChangesView } from './changes'
import { onDownloadStarted } from './farDownload'
import { FarDownloads } from './farDownloads'
import { FileTree } from './fileTree'
import { HistoryView, type HistoryDestination } from './history'
import type { FarConversation, FileLinkPosition, PastConversation, Session, VendorId } from '@oyakata/core'
import type { ChangesNotes } from './diffNotes'
import { t } from './i18n'
import { useKeptScroll } from './keptScroll'
import { SideChat } from './sideChat'
import { leaveSideChat, setSideChatPlace, useSideChat } from './sideChats'
import { putInMessageBox } from './sideQuestion'
import * as terminals from './terminalPool'
import { loadJson, saveJson } from './storage'
import { createListeners } from './listeners'

export type SideTab = 'files' | 'changes' | 'history' | 'chat'

export interface SideFolder {
  path: string
  name: string
  holds?: boolean
}

/** Chosen in place of a folder: the changes of all of them. */
export const ALL_FOLDERS = '*'

const KEY = 'oyakata.rightSidebar'
const WIDTH_DEFAULT = 300
const WIDTH_MIN = 200
/** Wide enough for a diff side by side; never more than half the window. */
const WIDTH_MAX = 1000
/** What the middle (the panes) keeps at the least: the sidebar gives way first. */
export const MIDDLE_MIN = 380
/** The left sidebar's width, as the window last drew it (see useSideWidth). */
let leftWidth = 0

interface Side {
  open: boolean
  tab: SideTab
  /** Its tab other than a side chat's: shown for a session that has none. */
  other: Exclude<SideTab, 'chat'>
  width: number
}

function load(): Side {
  const raw = (loadJson(KEY) ?? {}) as Partial<Side>
  // Side chats end with the app: it opens on another tab.
  const last = raw.tab === 'chat' ? raw.other : raw.tab
  const tab = last === 'changes' || last === 'history' ? last : 'files'
  return {
    open: raw.open === true,
    tab,
    other: tab,
    width: typeof raw.width === 'number' && raw.width > 0 ? raw.width : WIDTH_DEFAULT,
  }
}

let side = load()
const { subscribe, tell } = createListeners()

function set(next: Partial<Side>, keep = true): void {
  side = { ...side, ...next, ...(next.tab && next.tab !== 'chat' ? { other: next.tab } : {}) }
  tell()
  if (!keep) return
  saveJson(KEY, side)
}

export function useSide(): Side {
  return useSyncExternalStore(subscribe, () => side)
}

/** Opens or closes the sidebar, on the tab it had. */
export function toggleSide(): void {
  openedForChat = false
  set({ open: !side.open })
}

/** Opens the sidebar on a tab, or keeps it open there. */
export function showSideTab(tab: SideTab): void {
  set({ open: true, tab })
}

/** Opens the sidebar on a tab; closes it when it was open on that tab already. */
export function toggleSideTab(tab: SideTab): void {
  set(side.open && side.tab === tab ? { open: false } : { open: true, tab })
}

/** The least a side chat is shown in here: with less room, it is over the message box. */
const CHAT_MIN = 260
/** The sidebar was closed when a side chat opened it: it closes with that. */
let openedForChat = false

setSideChatPlace(() => {
  if (window.innerWidth - leftWidth - MIDDLE_MIN < CHAT_MIN) return false
  if (!side.open) openedForChat = true
  set({ open: true, tab: 'chat', width: Math.max(side.width, CHAT_MIN) })
  return true
})

/** Escape in the side chat: the sidebar is as it was before, and the message box has the keyboard. */
function closeSideChat(sessionId: string): void {
  set(openedForChat ? { open: false, tab: side.other } : { tab: side.other })
  openedForChat = false
  leaveSideChat(sessionId)
  putInMessageBox(sessionId)
}

// A download shows how it goes on below the files.
onDownloadStarted(() => {
  if (!side.open || side.tab !== 'files') set({ open: true, tab: 'files' })
})

/**
 * Keeps the width between its least and the smallest of its most, half the window, and what leaves the
 * middle its least beside the left sidebar.
 */
function clamp(width: number): number {
  const max = Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, Math.floor(window.innerWidth / 2), window.innerWidth - leftWidth - MIDDLE_MIN))
  return Math.round(Math.min(Math.max(width, WIDTH_MIN), max))
}

/** The width the sidebar takes in the window: none while it is closed. */
export function sideWidth(s: Side): number {
  return s.open ? clamp(s.width) : 0
}

const subscribeWindow = (tell: () => void): (() => void) => {
  window.addEventListener('resize', tell)
  return () => window.removeEventListener('resize', tell)
}

/**
 * The width the sidebar takes beside a left sidebar `left` wide, drawn again as the window changes: a
 * sidebar made wide narrows as the window does, and never pushes the middle below its least.
 */
export function useSideWidth(left: number): number {
  const s = useSide()
  useSyncExternalStore(subscribeWindow, () => window.innerWidth)
  leftWidth = left
  return sideWidth(s)
}

/** The top bar's button that opens and closes the sidebar. */
export function SideToggle() {
  const { open } = useSide()
  return (
    <button className="side-toggle" aria-pressed={open} aria-label={t('Files, changes and history')} title={`${t('Files, changes and history')} (${keysForPlatform('Ctrl+Shift+L')})`} onClick={toggleSide}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" />
        <path d="M10 3v10" stroke="currentColor" />
        {open && <rect x="10.5" y="3" width="3.5" height="10" rx="1" fill="currentColor" opacity=".35" />}
      </svg>
    </button>
  )
}

/**
 * The sidebar itself, for the folder of the pane in use (`folder` null: that pane shows no
 * session, or one whose folder is not there). `busy` changes when its agent starts or ends a turn,
 * when the changes are looked at again.
 */
export function RightSidebar(props: {
  folder: string | null
  /**
   * The folders it can show for this session, when there are others: the session's own first. One that
   * `holds` repositories is in none itself: it has files, and its changes are those of the repositories.
   */
  folders?: readonly SideFolder[]
  /** The Changes tab shows all of those folders. */
  allFolders?: boolean
  /** One of them chosen, or ALL_FOLDERS. */
  onFolder?: (folder: string) => void
  busy: boolean
  onOpenFile: (path: string, keep: boolean, position?: FileLinkPosition) => void
  onPreviewHtml: (path: string) => void
  /** Opens the search for words in the files of `folder` (the Files tab's button). */
  onFindInFiles?: () => void
  /** For the History tab (see HistoryView). */
  history: {
    workbenchFolders: readonly string[]; projectFolder: string | null; inApp: ReadonlySet<string>; archived: ReadonlySet<string>; names: ReadonlyMap<string, string>
    far?: readonly FarConversation[]; accountOf: (c: PastConversation) => string | undefined; onForgetFar: (c: PastConversation) => void
    onResume: (c: PastConversation, view?: HistoryDestination) => void; commandFor: (vendor: VendorId) => string
  }
  /** Notes on the folder's changes, for an agent (the Changes tab). */
  notes?: ChangesNotes
  onAskToResolve?: (paths: string[]) => string | null
  /** Puts a message for the shown session's agent in its box; the reason when it could not. */
  onAskAgent?: (message: string) => string | null
  /** Where a branch is opened in a worktree, and what opens it. */
  branchTree: BranchTree
  /** The folders of the agents at work, asked before the branch is switched under one. */
  workingFolders: () => readonly string[]
  reviewSessionId?: string
  /** The session whose agent can write a draft of a commit message or a pull request's text. */
  draftSessionId?: string
  /** The session shown, for its side chat. */
  session?: Session
}) {
  const chat = useSideChat(props.session)
  const kept = useSide()
  // Beside a session with no side chat, the tab there was before.
  const s = kept.tab === 'chat' && !chat ? { ...kept, tab: kept.other } : kept
  const tabs: SideTab[] = chat ? ['files', 'changes', 'history', 'chat'] : ['files', 'changes', 'history']
  const { folder } = props
  // Files are one folder's; only the changes can be all of them.
  const several = !!folder && !!props.folders && props.folders.length > 1
  const all = several && s.tab === 'changes' && (props.allFolders === true || props.folders!.some((f) => f.path === folder && f.holds))
  const choices = props.folders?.filter((f) => s.tab !== 'changes' || !f.holds) ?? []
  const name = folder ? folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder : ''
  // Where the list of files was being read, for each folder (the changes keep their own place).
  const body = useRef<HTMLDivElement>(null)
  useKeptScroll(body, s.tab === 'files' && folder ? `files\0${folder}` : null)
  return (
    <aside className="right-side" aria-label={t('Files, changes and history')}>
      <SideResizer width={sideWidth(s)} />
      <header className="right-side-head">
        {several && props.folders!.some((f) => f.path === folder) ? (
          <select className="right-side-folder" aria-label={t('Folder')} title={all ? undefined : folder} value={all ? ALL_FOLDERS : folder} onChange={(e) => props.onFolder?.(e.currentTarget.value)}>
            {s.tab === 'changes' && <option value={ALL_FOLDERS}>{t('All folders')}</option>}
            {choices.map((f) => <option key={f.path} value={f.path} title={f.path}>{f.name}</option>)}
          </select>
        ) : (
          <span className="right-side-folder" title={folder ?? ''}>
            {name || t('No folder')}
          </span>
        )}
        {s.tab === 'files' && folder && props.onFindInFiles && (
          <button className="mini icon" aria-label={t('Find text in project files')} title={`${t('Find text in project files')} (${keysForPlatform('Ctrl+Shift+F')})`} onClick={props.onFindInFiles}>
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10.4 10.4l3.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        )}
        <button className="mini" aria-label={t('Close')} title={t('Close')} onClick={toggleSide}>
          ×
        </button>
      </header>
      <div className="right-side-tabs" role="tablist">
        {tabs.map((tab) => (
          <button key={tab} role="tab" aria-selected={s.tab === tab} className={s.tab === tab ? 'on' : ''} onClick={() => { openedForChat = false; set({ tab }) }}>
            {tab === 'files' ? t('Files') : tab === 'changes' ? t('Changes') : tab === 'chat' ? t('Side chat') : t('History')}
          </button>
        ))}
      </div>
      <div className="right-side-body" role="tabpanel" ref={body}>
        {s.tab === 'chat' && props.session ? (
          <SideChat session={props.session} onClose={() => closeSideChat(props.session!.id)} />
        ) : s.tab === 'history' ? (
          <HistoryView {...props.history} />
        ) : !folder ? (
          <p className="changes-none">{t('Open a session to see its files')}</p>
        ) : s.tab === 'files' ? (
          <FileTree key={folder} folder={folder} onOpen={props.onOpenFile} />
        ) : all ? (
          <AllChanges folders={choices} busy={props.busy} onFolder={(path) => props.onFolder?.(path)} onOpenFile={props.onOpenFile} />
        ) : (
          <ChangesView folder={folder} busy={props.busy} notes={props.notes} reviewSessionId={props.reviewSessionId} draftSessionId={props.draftSessionId} onAskToResolve={props.onAskToResolve} onAskAgent={props.onAskAgent}
            workingFolders={props.workingFolders} branchTree={props.branchTree}
            onOpenFile={props.onOpenFile} onPreviewHtml={props.onPreviewHtml} />
        )}
      </div>
      {s.tab === 'files' && <FarDownloads />}
    </aside>
  )
}

/** The sidebar's left edge: drag to resize, double-click for the default width. */
function SideResizer(props: { width: number }) {
  const start = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = props.width
    document.body.classList.add('resizing-col')
    terminals.holdTerminalSizes(true)
    const move = (ev: MouseEvent) => set({ width: clamp(startWidth - (ev.clientX - startX)) }, false)
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-col')
      terminals.holdTerminalSizes(false)
      set({})
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div
      className="sidebar-resizer right-side-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Sidebar width')}
      aria-valuenow={props.width}
      title={t('Drag to resize the sidebar. Double-click for the default width.')}
      onMouseDown={start}
      onDoubleClick={() => set({ width: WIDTH_DEFAULT })}
    />
  )
}
