// The chat view: a session's conversation shown as messages, with a message
// box. It is a second view of the same
// running agent as the terminal: messages are read from the vendor's own
// conversation file, and what is sent goes to the terminal (see core/chat.ts).

import { createContext, isValidElement, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type MutableRefObject, type ReactNode, type SyntheticEvent, type RefObject } from 'react'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  appendChatQuote,
  beginCompaction,
  isCompactCommand,
  pathPieces,
  fileLinkPosition,
  fileLinkTarget,
  type FileLinkPosition,
  isDrivePath,
  isCodexCompactCommand,
  isCodexPlanCommand,
  usesCodexAppServer,
  isNetworkPath,
  askAnswerKeys,
  shownConversation,
  type ShownCache,
  type TranscriptView,
  formatChatQuote,
  type ChangedFile,
  filesChangedSince,
  type DiffLine,
  toolsIn,
  type ChatShown,
  type ChatTurnSteps,
  isFeedbackChoice,
  screenChoices,
  selectorOpen,
  codexModelSwitchMenu,
  type CodexModelSwitchMenu,
  type AskQuestion,
  type AskSelection,
  type KeyStep,
  latestTodos,
  type ChatTodo,
  summarizeToolRun,
  type ChatToolRun,
  type ToolKind,
  reduceChat,
  shedToolDetail,
  steeredIn,
  undelivered,
  unshownMessages,
  vendorById,
  type ApprovalRequest,
  type ChatAttachment,
  type ChatEntry,
  type ChatItem,
  type CodexChatTurn,
  type ChatAsk,
  type ChatTool,
  type SentMessage,
  type Session,
  type SessionStatus,
  streamingReplyText,
  runsChatOnly,
  type ApprovalAnswer,
  parseSessionMail,
} from '@oyakata/core'
import { SessionMailCard } from './sessionMailCard'
import { CodexFollowUpList, useCodexFollowUps } from './codexFollowUps'
import { DRAFT_ATTACHMENT_MAX_BYTES, type CodexFollowUpEdit } from '../../shared/api'
import { useStreamMessagesQueued, useStreamingReply } from './streamingReplies'
import * as approvals from './approvals'
import { chatTerminal, LINK_MENU_EVENT, OPEN_CHIP_EVENT, type TerminalLink } from './chatTerminal'
import { onFirstMessage, waitingFirstMessage } from './firstMessages'
import { currentLanguage, t } from './i18n'
import { fileExists, openFile, showChatImage, type ChatFileOrigin } from './files'
import { Diagram } from './diagram'
import { recordSteer, useSteerTimes } from './steers'
import { isCompacting, nextNoted, useCompacting, useCompactionAskedSince } from './compacting'
import { ATTACH_EVENT, AttachmentList, useFileDrop, type PendingAttachment } from './attachments'
import { draftFiles, sendWithAttachments, useSessionAttachments } from './draftAttachments'
import { PickerList, PlusMenu, usePicker } from './composerPicker'
import { STILL, useWorkingMark } from './spin'
import { ChatTasks } from './chatTasks'
import type { CodexSideReply } from '../../shared/api'
import { ChatFind, rangeOfChatMatch, type ChatFindMatch, type ChatFindOutside } from './chatFind'
import { turnAtHeight, turnFrom, turnTops, type ChatOutline } from '../../shared/chatOutline'
import { RowHeights, rowAtHeight, widthStep } from './chatHeights'
import type { DiffHit } from './changesFind'

/**
 * A session's conversation as read so far, and where in its file the reading got to. Kept while
 * its chat is hidden (another tab in front, another workbench); its file is not followed then.
 * Brought back, the chat is there at once, as it was, and only what was written since is read,
 * rather than the whole file again, which for a long conversation (or one holding images, a few
 * megabytes a line) takes a poll or more of the file per few megabytes. One chat shown in two
 * panes shares it. The ones hidden longest are let go beyond KEEP_HIDDEN.
 */
interface Conversation {
  /** The session, its agent and its conversation's ID: a new conversation is read anew. */
  key: string
  sessionId: string
  vendor: Session['vendor']
  vendorSessionId: string | undefined
  view: ConversationView
  /** Where in the file the reading got to (the end of the last whole line read). */
  at: number
  /**
   * Where in the file the items start: a long conversation is read from its end, and what comes
   * before is read when the chat is scrolled up to it (readEarlier). 0 once all is in.
   */
  before: number
  /**
   * Where in the file the items end, when they are a part of it away from its end that the chat
   * went to (a match its find found there, see readPart); the file is not followed then. Null when
   * the items run to the end of the file, and it is followed.
   */
  after: number | null
  /** Where in the file the part being gone to is (see readPart); null when none is. */
  partAt: number | null
  /** An outline of the file is being asked for (see askOutline). */
  outlining: boolean
  listeners: Set<() => void>
  /** Chats showing it now. */
  shown: number
  hiddenSince: number
  /** Stops following the file, while shown; null when it is not followed. */
  stop: (() => void) | null
  /** Items before this were kept short already (see keepShort). */
  shortUpTo: number
  /** Calls read again in full when opened, kept so from then on. */
  opened: Set<string>
  codexTurn: CodexChatTurn
}
interface ConversationView {
  items: ChatItem[]
  loaded: boolean
  /** Where in the file the items start and end (see Conversation). */
  before: number
  after: number | null
  /** A part of the file being read: before the items, after them, or elsewhere (in their place). */
  reading?: 'earlier' | 'later' | 'part'
  /** How long the parts not read would be, turn by turn (see askOutline). */
  outline?: ChatOutline
  /** The part gone to last (see readPart): where, and what its line shows first (`kind:id`). */
  landed?: { at: number; key?: string }
}
const conversations = new Map<string, Conversation>()
/**
 * The newest items of a conversation keep their tool calls whole; older calls are kept short
 * (shedToolDetail: the start of a result, no edit lines), the rest read again when opened. A long
 * conversation held hundreds of megabytes of results the page shows only when a call is opened.
 */
const KEEP_WHOLE = 300
/**
 * Calls are kept short this many items at a time. Changing an older item makes the chat work out
 * the whole conversation again (shownConversation keeps the older turns only while they are as
 * they were): done for each line added, that doubled the page's work while an agent wrote.
 */
const SHORT_BATCH = 500

/** Long clipboard text is kept as a file rather than added to the prompt. */
const LARGE_PASTE_BYTES = 32 * 1024

/** Keeps the calls that have become old short, once enough have; only what has become old since the last time is looked at. */
function keepShort(c: Conversation, items: ChatItem[]): void {
  const end = items.length - KEEP_WHOLE
  if (end - c.shortUpTo < SHORT_BATCH) return
  for (let i = c.shortUpTo; i < end; i++) {
    const item = items[i]!
    if (item.kind === 'tool' && !c.opened.has(item.id)) items[i] = shedToolDetail(item)
  }
  c.shortUpTo = Math.max(c.shortUpTo, end)
}

/** At most this many calls read again in full are kept so. */
const OPENED_MAX = 300

/** Reads calls kept short again in full, from the conversation's file, and puts them back. */
async function readWhole(c: Conversation, toolIds: readonly string[]): Promise<void> {
  const ids = toolIds.filter((id) => !c.opened.has(id))
  if (!ids.length || !c.vendorSessionId) return
  for (const id of ids) c.opened.add(id)
  // Kept for the calls opened most recently.
  for (const id of c.opened) {
    if (c.opened.size <= OPENED_MAX) break
    c.opened.delete(id)
  }
  const entries = await window.oyakata.readToolDetail(c.vendor, c.vendorSessionId, ids)
  const calls = new Map(entries.flatMap((e) => (e.kind === 'tool' ? [[e.id, e] as const] : [])))
  if (!calls.size || conversations.get(c.sessionId) !== c) return
  const items = [...c.view.items]
  let changed = false
  items.forEach((item, i) => {
    const call = item.kind === 'tool' ? calls.get(item.id) : undefined
    if (!call || item.kind !== 'tool' || !item.cut) return
    // The call as read, with its result; what was added to it since (answers) is kept.
    const whole = reduceChat([call], entries.filter((e) => e.kind === 'tool-result' && e.toolId === item.id))[0]
    if (whole?.kind !== 'tool') return
    const { cut: _short, ...kept } = { ...item, ...whole }
    items[i] = kept
    changed = true
  })
  if (!changed) return
  c.view = { ...c.view, items }
  for (const l of c.listeners) l()
}

/** Reads calls kept short again, for the conversation the chat shows (see readWhole). */
const ReadWhole = createContext<(toolIds: readonly string[]) => void>(() => {})

/** Once a row is open, reads again in full the calls it shows that were kept short (null: none). */
function useWholeWhenOpen(open: boolean, toolIds: readonly string[] | null): void {
  const read = useContext(ReadWhole)
  // Compared as text: the list is made anew on each render.
  const ids = toolIds?.join(' ') ?? ''
  useEffect(() => {
    if (open && ids) read(ids.split(' '))
  }, [open, ids, read])
}

/** Conversations kept while no chat shows them. */
const KEEP_HIDDEN = 8

function conversationFor(session: Session): Conversation {
  const vendorSessionId = session.vendorSessionId
  const key = `${session.id}\n${session.vendor}\n${vendorSessionId ?? ''}`
  const old = conversations.get(session.id)
  if (old?.key === key) return old
  old?.stop?.()
  // A new session has no conversation until its first message; its ID comes with that.
  const c: Conversation = {
    key,
    sessionId: session.id,
    vendor: session.vendor,
    vendorSessionId,
    view: { items: [], loaded: !vendorSessionId, before: 0, after: null },
    at: 0,
    before: 0,
    after: null,
    partAt: null,
    outlining: false,
    listeners: new Set(),
    shown: 0,
    hiddenSince: 0,
    stop: null,
    shortUpTo: 0,
    opened: new Set(),
    codexTurn: { firstUserIn: null },
  }
  conversations.set(session.id, c)
  return c
}

function changed(c: Conversation): void {
  for (const l of c.listeners) l()
}

/**
 * Asks for an outline of a long conversation the chat has read only part of, so that the parts not
 * read take about the room they would (see shared/chatOutline.ts). Asked again, it is read on from
 * where it got to, for what was written since.
 */
function askOutline(c: Conversation): void {
  if (c.outlining || !c.vendorSessionId) return
  c.outlining = true
  void window.oyakata.outlineChat(c.vendor, c.vendorSessionId).catch(() => null).then((outline) => {
    c.outlining = false
    if (!outline || conversations.get(c.sessionId) !== c) return
    c.view = { ...c.view, outline }
    changed(c)
  })
}

/**
 * Follows the conversation's file from where its reading got to (the first time, from its start,
 * or the end of a long one: what comes before is read when the chat is scrolled up to it). Not
 * while the chat shows a part away from its end (see readPart).
 */
function follow(c: Conversation): void {
  if (c.stop || !c.vendorSessionId || c.after !== null) return
  const off = window.oyakata.onChatEntries((id, entries, reset, at, caughtUp, before) => {
    if (id !== c.sessionId) return
    c.at = at
    if (reset) {
      c.shortUpTo = 0
      c.codexTurn.firstUserIn = null
      c.before = before ?? 0
    }
    const items = reduceChat(reset ? [] : c.view.items, entries, c.codexTurn)
    keepShort(c, items)
    // Loaded once read to the end: a long conversation read from its start comes oldest first, in
    // pieces, and is not shown (nor scrolled to where it was read) until it is all there.
    const done = caughtUp !== false
    // Read anew (reset): a part being read is for what was there before, and is dropped.
    if (reset) c.partAt = null
    c.view = { ...c.view, items, loaded: reset ? done : c.view.loaded || done, before: c.before, after: null, reading: reset ? undefined : c.view.reading }
    // Given only its end: how long what came before would be.
    if (reset && c.before > 0) askOutline(c)
    changed(c)
  })
  void window.oyakata.watchChat(c.sessionId, c.vendor, c.vendorSessionId, c.at, true)
  c.stop = () => {
    off()
    window.oyakata.unwatchChat(c.sessionId)
    c.stop = null
  }
}

/**
 * Reads the part of a long conversation before its items (it was read from its end) and puts it
 * before them, its calls kept short as the older ones are (see keepShort).
 */
async function readEarlier(c: Conversation): Promise<void> {
  const before = c.before
  if (before <= 0 || c.view.reading || !c.vendorSessionId) return
  c.view = { ...c.view, reading: 'earlier' }
  changed(c)
  // Not read (gone, or the app could not): nothing more is asked for.
  const { entries, from } = await window.oyakata.readOlderChat(c.vendor, c.vendorSessionId, before).catch(() => ({ entries: [], from: 0 }))
  // Let go of, or read anew meanwhile (see follow), or gone elsewhere (readPart).
  if (conversations.get(c.sessionId) !== c || c.before !== before || c.view.reading !== 'earlier') return
  const known = new Set(c.view.items.map((i) => `${i.kind}:${i.id}`))
  const older = reduceChat([], entries, { firstUserIn: null }).flatMap((i) => {
    if (known.has(`${i.kind}:${i.id}`)) return []
    return [i.kind === 'tool' && !c.opened.has(i.id) ? shedToolDetail(i) : i]
  })
  c.before = from
  c.shortUpTo += older.length
  c.view = { ...c.view, items: [...older, ...c.view.items], before: from, reading: undefined }
  changed(c)
}

/**
 * Goes to a part of a long conversation away from its items (a match the chat's find found there):
 * a few megabytes around `at` (where a line starts) take their place, and the file is no longer
 * followed, until the chat reads on to its end (readLater) or goes back to it (readLatest). Before
 * and after the part, the rest is read as the chat is scrolled to it, as from the end.
 */
async function readPart(c: Conversation, at: number): Promise<void> {
  if (!c.vendorSessionId || c.partAt === at || (at >= c.before && (c.after === null || at < c.after))) return
  c.partAt = at
  c.view = { ...c.view, reading: 'part' }
  changed(c)
  const part = await window.oyakata.readChatPart(c.vendor, c.vendorSessionId, at).catch(() => null)
  // Gone elsewhere meanwhile, or back to the end.
  if (conversations.get(c.sessionId) !== c || c.partAt !== at) return
  c.partAt = null
  if (!part?.entries.length) {
    c.view = { ...c.view, reading: undefined }
    changed(c)
    return
  }
  c.stop?.()
  c.shortUpTo = 0
  c.codexTurn.firstUserIn = null
  const items = reduceChat([], part.entries, c.codexTurn)
  keepShort(c, items)
  c.before = part.from
  c.at = part.to
  c.after = part.end ? null : part.to
  c.view = { items, loaded: true, before: c.before, after: c.after, outline: c.view.outline, landed: { at, key: part.landing } }
  // It runs to the end: followed from there, as before.
  if (c.shown > 0) follow(c)
  // How long what comes before and after it would be (read on, for what was written since).
  askOutline(c)
  changed(c)
}

/** A part on its way at `at` (see readPart) is not gone to after all. */
function dropPart(c: Conversation, at: number): void {
  if (c.partAt !== at) return
  c.partAt = null
  c.view = { ...c.view, reading: undefined }
  changed(c)
}

/** Reads on from the end of a part the chat went to (see readPart), towards the end of the file. */
async function readLater(c: Conversation): Promise<void> {
  const after = c.after
  if (after === null || c.view.reading || !c.vendorSessionId) return
  c.view = { ...c.view, reading: 'later' }
  changed(c)
  const part = await window.oyakata.readChatPart(c.vendor, c.vendorSessionId, after, true).catch(() => null)
  if (conversations.get(c.sessionId) !== c || c.after !== after || c.view.reading !== 'later') return
  // Not there, or shorter than the part now (replaced): to its end, read anew (asked again, it would be again).
  if (!part) {
    c.view = { ...c.view, reading: undefined }
    readLatest(c)
    return
  }
  const items = reduceChat(c.view.items, part.entries, c.codexTurn)
  keepShort(c, items)
  c.at = part.to
  c.after = part.end ? null : part.to
  c.view = { ...c.view, items, after: c.after, reading: undefined }
  if (c.shown > 0) follow(c)
  changed(c)
}

/** Back to the end of the conversation from a part the chat went to (readPart): read from its end again, and followed. */
function readLatest(c: Conversation): void {
  if (c.after === null) {
    // Still at the end: a part on its way is not gone to.
    if (c.view.reading !== 'part') return
    c.partAt = null
    c.view = { ...c.view, reading: undefined }
    changed(c)
    return
  }
  c.partAt = null
  c.after = null
  c.before = 0
  c.at = 0
  c.shortUpTo = 0
  c.codexTurn.firstUserIn = null
  c.view = { items: [], loaded: false, before: 0, after: null, outline: c.view.outline }
  if (c.shown > 0) follow(c)
  changed(c)
}

/** Lets go of the conversations hidden longest, beyond the ones kept. */
function trimConversations(): void {
  const hidden = [...conversations.values()].filter((c) => c.shown === 0).sort((a, b) => b.hiddenSince - a.hiddenSince)
  for (const c of hidden.slice(KEEP_HIDDEN)) conversations.delete(c.sessionId)
}

/** Follows the session's conversation file while the chat is shown; kept a while after (see Conversation). */
function useConversation(session: Session): ConversationView {
  const c = conversationFor(session)
  useEffect(() => {
    c.shown++
    // Kept while it is shown. Made (or kept) as this chat was drawn, it was not shown yet when
    // another chat hidden meanwhile let go of the conversations hidden longest (trimConversations),
    // and may have been let go of with them: the next draw would make it again, read from its
    // start, and let go of it again, over and over.
    if (!conversations.has(c.sessionId)) conversations.set(c.sessionId, c)
    follow(c)
    return () => {
      c.shown--
      if (c.shown > 0) return
      // Hidden: its file is no longer read, until it is shown again.
      c.stop?.()
      c.hiddenSince = Date.now()
      trimConversations()
    }
  }, [c])
  return useSyncExternalStore(
    useCallback(
      (on: () => void) => {
        c.listeners.add(on)
        return () => c.listeners.delete(on)
      },
      [c],
    ),
    () => c.view,
  )
}

const SAFE_IMAGE = /^(https?:|data:image\/(png|jpeg|gif|webp);base64,)/

/** The least and the most time between the steps of an answer typed into the agent's selector. */
const STEP_MIN_MS = 250
const STEP_MAX_MS = 3000

/**
 * Answers an agent's selector (a question, a plan approval) by typing its steps one at a time,
 * each once the screen shows the one before was taken (it changed), or after a while. Sent on a
 * set beat, a busy computer could have the selector get the next key before it was ready for it
 * (a choice and the words after it as one). False when the session's terminal is not running.
 */
function typeStepByStep(sessionId: string, steps: readonly KeyStep[]): boolean {
  const term = chatTerminal()
  let screen = term.screenLines(sessionId).join('\n')
  if (!steps.length || !term.typeKeys(sessionId, [steps[0]!])) return false
  let next = 1
  let since = Date.now()
  const look = () => {
    if (next >= steps.length) return
    const now = term.screenLines(sessionId).join('\n')
    const waited = Date.now() - since
    if ((now !== screen && waited >= STEP_MIN_MS) || waited >= STEP_MAX_MS) {
      if (!term.typeKeys(sessionId, [steps[next]!])) return
      screen = now
      next++
      since = Date.now()
    }
    setTimeout(look, 50)
  }
  setTimeout(look, 50)
  return true
}

/** Code copied from the chat, with the line endings the platform's editors expect. */
function clipboardCode(code: string): string {
  return navigator.userAgent.includes('Windows') ? code.replace(/\r?\n/g, '\r\n') : code
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5l3 3 7-7" />
    </svg>
  )
}

/** Copies text on explicit request and shows brief confirmation. */
function CopyTextButton(props: { label: string; read: () => string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = () => {
    const text = props.read()
    if (!text) return
    window.oyakata.copyText(text)
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  const label = t(copied ? 'Copied' : props.label)
  return (
    <button type="button" className={`code-copy${copied ? ' copied' : ''}`} onClick={copy} aria-label={label} title={label}>
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

/** A fenced code block: its language and a copy button above it, or the button on hover without a language. */
function CodeBlock(props: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(props.children) ? props.children : null
  const text = typeof code?.props.children === 'string' ? code.props.children.replace(/\n$/, '') : ''
  const language = /language-([\w+#.-]+)/.exec(code?.props.className ?? '')?.[1]
  return (
    <div className={`code-block${language ? '' : ' bare'}`}>
      {language ? (
        <div className="code-head">
          <span className="code-lang">{language}</span>
          {text && <CopyTextButton label="Copy code" read={() => clipboardCode(text)} />}
        </div>
      ) : (
        text && (
          <div className="code-float">
            <CopyTextButton label="Copy code" read={() => clipboardCode(text)} />
          </div>
        )
      )}
      {/* A diagram's code is drawn as the diagram; the copy button above still copies the code. */}
      {language === 'mermaid' && text ? <Diagram code={text} fallback={<pre>{props.children}</pre>} /> : <pre>{props.children}</pre>}
    </div>
  )
}

/** A Markdown tree node, as far as the file-path pass reads it. */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  data?: { hName?: string; hProperties?: Record<string, unknown>; hChildren?: unknown[] }
}

/**
 * Marks the file paths a reply names, in its words and in inline code that holds a path and
 * nothing else, so they can be opened. Code blocks and links are left as they are.
 */
function remarkFilePaths() {
  const visit = (node: MdNode): void => {
    if (node.type === 'code' || node.type === 'link' || node.type === 'linkReference' || !node.children) return
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type === 'inlineCode') {
        const [only, ...rest] = pathPieces(child.value ?? '')
        if (only?.path && !rest.length) child.data = { ...child.data, hProperties: { ...child.data?.hProperties, dataPath: only.path } }
        return [child]
      }
      if (child.type !== 'text') {
        visit(child)
        return [child]
      }
      const pieces = pathPieces(child.value ?? '')
      if (!pieces.some((p) => p.path)) return [child]
      return pieces.map((p) =>
        p.path
          ? { type: 'filePath', data: { hName: 'span', hProperties: { dataPath: p.path }, hChildren: [{ type: 'text', value: p.text }] } }
          : { type: 'text', value: p.text },
      )
    })
  }
  return (tree: MdNode) => visit(tree)
}

/**
 * A file path in a reply. Once it is found on disk (from the session's folder when it is
 * relative), a click opens it the way the app opens files; until then, or when it is not
 * there, it stays plain text.
 */
function FilePath(props: { path: string; children: ReactNode; code?: boolean; position?: FileLinkPosition }) {
  const { folder, origin } = useContext(ChatLocation)
  const [there, setThere] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    // Another computer's files are never looked at (the main process refuses them too).
    if (isNetworkPath(props.path)) return
    let live = true
    void fileExists(props.path, folder).then((found) => live && setThere(found))
    return () => {
      live = false
    }
  }, [props.path, folder])
  const content = props.code ? <code>{props.children}</code> : props.children
  if (!there) return <>{content}</>
  return (
    <>
      <button
        type="button"
        className="file-link"
        // The paths in a reply are for the mouse; Tab keeps to the box and the cards.
        tabIndex={-1}
        title={t('Open {path}', { path: props.path })}
        onClick={(e) => {
          // A double click selects a word (to quote it); it opens nothing, and never twice.
          if (e.detail > 1) return
          void openFile(props.path, folder, origin, props.position).then((why) => setProblem(why ? t(why) : ''))
        }}
        onContextMenu={(e) => showPathMenu(e, props.path, folder)}
      >
        {content}
      </button>
      {problem && <span className="file-link-problem"> ({problem})</span>}
    </>
  )
}

/**
 * Right-click on a file the chat names (a path in a reply, a tool's file, a changed file): open
 * it, open it in the editor, show it in its folder, or copy its path, as for a path in a terminal.
 */
function showPathMenu(e: React.MouseEvent, path: string, folder: string): void {
  showLinkMenu(e, { kind: 'file', target: path, sessionId: '', cwd: folder || undefined })
}

function showLinkMenu(e: React.MouseEvent, link: TerminalLink): void {
  e.preventDefault()
  e.stopPropagation()
  window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail: { link, x: e.clientX, y: e.clientY, fromChat: true } }))
}

/** Tools whose one line is the file they work on. */
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookRead', 'NotebookEdit', 'View image'])

/** The file a tool call works on, when it is one file: for the menu on its row. */
function toolFile(tool: ChatTool): string | null {
  if (tool.edits?.length === 1) return tool.edits[0]!.path
  return FILE_TOOLS.has(tool.name) && tool.summary ? tool.summary : null
}

/** Keeps a link to a Windows drive (`C:\…`), which the default check takes for a scheme. */
function chatUrl(url: string): string {
  return isDrivePath(url) ? url : defaultUrlTransform(url)
}

const MARKDOWN: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  p: ({ children }) => <p dir="auto">{children}</p>,
  ul: ({ node: _node, ...props }) => <ul {...props} dir="auto" />,
  ol: ({ node: _node, ...props }) => <ol {...props} dir="auto" />,
  th: ({ node: _node, ...props }) => <th {...props} dir="auto" />,
  td: ({ node: _node, ...props }) => <td {...props} dir="auto" />,
  a: ({ href, children }) => {
    const file = fileLinkTarget(href)
    if (file) return <FilePath path={file} position={fileLinkPosition(href)}>{children}</FilePath>
    const webAddress = href && /^https?:\/\//i.test(href) ? href : null
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={webAddress ? (e) => {
          const open = chatTerminal().openWebLink
          if (!open) return
          e.preventDefault()
          open(webAddress, e.shiftKey)
        } : undefined}
        onContextMenu={webAddress ? (e) => {
          if (!chatTerminal().remote) showLinkMenu(e, { kind: 'url', target: webAddress, sessionId: '' })
        } : undefined}
      >
        {children}
      </a>
    )
  },
  span: ({ node: _node, children, ...rest }) => {
    const path = (rest as Record<string, unknown>)['data-path']
    return typeof path === 'string' ? <FilePath path={path}>{children}</FilePath> : <span {...rest}>{children}</span>
  },
  code: ({ node: _node, children, ...rest }) => {
    const path = (rest as Record<string, unknown>)['data-path']
    return typeof path === 'string' ? (
      <FilePath path={path} code>
        {children}
      </FilePath>
    ) : (
      <code {...rest}>{children}</code>
    )
  },
  img: ({ src, alt }) => (typeof src === 'string' && SAFE_IMAGE.test(src) ? <img src={src} alt={alt ?? ''} /> : null),
  table: ({ children }) => <MessageTable>{children}</MessageTable>,
}

function MessageTable({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null)
  const csv = () => {
    if (!table.current) return ''
    return Array.from(table.current.rows, (row) =>
      Array.from(row.cells, (cell) => {
        const value = cell.innerText
        return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
      }).join(',')).join('\r\n')
  }
  return (
    <div className="md-table">
      <table ref={table}>{children}</table>
      {!chatTerminal().remote && <div className="md-table-actions">
        <CopyTextButton label="Copy table as CSV" read={csv} />
      </div>}
    </div>
  )
}

const REMARK_PLUGINS = [remarkGfm, remarkFilePaths]

/**
 * Markdown with tables and openable file paths. Raw HTML in a message is shown as text, never run. An agent's reply
 * in the conversation is quotable: text selected in it can be added to the message box.
 */
const MessageText = memo(function MessageText(props: { text: string; quotable?: boolean; findCurrent?: boolean; copy?: boolean }) {
  return (
    <div className="md" data-quotable={props.quotable ? '' : undefined} data-chat-find-current={props.findCurrent ? '' : undefined}>
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN} urlTransform={chatUrl}>
        {props.text}
      </Markdown>
      {props.copy && <div className="chat-reply-actions">
        <CopyTextButton label="Copy message" read={() => props.text} />
      </div>}
    </div>
  )
})

/**
 * At the end of the conversation while the agent works: how long its turn has run, and what it
 * is doing now (the call still running, or thinking). Counted from when the app saw the turn
 * start; the count moves once a second, and only while the turn goes on.
 */
function WorkingRow(props: { items: readonly ChatItem[]; asking: boolean; compacting: boolean; compactingSince?: number; compactFromHistory: boolean }) {
  // From the message that started the turn, when its time is recorded; else from now.
  const [shownAt] = useState(() => Date.now())
  // Looked for again only when the conversation changes, from its end.
  const startedAt = useMemo(() => {
    for (let i = props.items.length - 1; i >= 0; i--) {
      const item = props.items[i]!
      if (item.kind === 'user' || (item.kind === 'notice' && item.startsTurn)) return 'at' in item && typeof item.at === 'number' ? item.at : undefined
    }
    return undefined
  }, [props.items])
  // The count moves only while the row can be seen: not in a pane in the back (another tab or
  // workbench) or with the window hidden. Seen again, it shows the time from the start.
  const ref = useRef<HTMLParagraphElement>(null)
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let onScreen = false
    let timer: ReturnType<typeof setInterval> | null = null
    const update = () => {
      const run = onScreen && !document.hidden
      if (run && !timer) {
        tick()
        timer = setInterval(tick, 1000)
      } else if (!run && timer) {
        clearInterval(timer)
        timer = null
      }
    }
    const seen = new IntersectionObserver((entries) => {
      onScreen = entries.some((e) => e.isIntersecting)
      update()
    })
    seen.observe(el)
    document.addEventListener('visibilitychange', update)
    return () => {
      seen.disconnect()
      document.removeEventListener('visibilitychange', update)
      if (timer) clearInterval(timer)
    }
  }, [])
  const last = props.items[props.items.length - 1]
  // Codex chat-only compaction is an operation. A prompt can start with the same words.
  const requested = props.compactFromHistory && last?.kind === 'user' && isCompactCommand(last.text)
  // One that began by itself counts from when it did, not from the turn's start.
  const compactSince = useRef<number | null>(null)
  if (!props.compacting) compactSince.current = null
  else compactSince.current ??= Date.now()
  const compacting = props.compactingSince !== undefined || props.compacting || requested
  const turnStart = startedAt && startedAt <= shownAt ? startedAt : shownAt
  const since = props.compactingSince ?? (requested ? turnStart : compactSince.current ?? turnStart)
  const doing = props.asking ? t('Waiting for your answer') : last?.kind === 'tool' && last.result === undefined ? `${last.name} ${last.summary}`.trim() : t('Thinking')
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const mark = useWorkingMark('twinkle')
  return (
    <p className="chat-working" role="status" ref={ref}>
      {/* Twinkles from the page's one clock for it (spin.ts). */}
      <span className="chat-working-mark" aria-hidden="true" ref={mark}>
        {STILL}
      </span>
      {compacting ? (
        <>
          <span className="chat-working-doing">{t('Compacting the session')}</span> <span className="chat-working-time">{elapsedText(seconds)}</span> · <span className="chat-working-doing">{t('usually 1–2 min')}</span>
        </>
      ) : (
        <><span className="chat-working-time">{elapsedText(seconds)}</span> · <span className="chat-working-doing">{doing}</span></>
      )}
    </p>
  )
}

/** A count in the language's short form, to three figures: 108K, or 10.8万 in Japanese. */
function compactNumber(n: number): string {
  return new Intl.NumberFormat(currentLanguage(), { notation: 'compact', maximumSignificantDigits: 3 }).format(n)
}

/** 7s, 1m 05s, 1h 02m: short, as the turn's time is shown while it runs. */
function elapsedText(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const m = Math.floor(seconds / 60)
  if (m < 60) return `${m}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** A row shows at most this many images at its end; more, and the last place counts the rest ("+N"). */
const ROW_IMAGES = 4
/** The bounds of an image at the end of a row, in CSS pixels. */
const THUMB_HEIGHT = 25
const THUMB_MAX_WIDTH = 80

/**
 * Images a tool gave (an image made, a screenshot, an image file read), small at the end of its
 * row, seen without opening it. Clicked, one opens over the app; "+N" opens the row, where each
 * call shows its own.
 */
function RowImages(props: { tools: readonly ChatTool[] }) {
  const images = props.tools.flatMap((tool) => tool.images ?? []).filter((src) => SAFE_CHAT_IMAGE.test(src))
  if (!images.length) return null
  const shown = images.length > ROW_IMAGES ? images.slice(0, ROW_IMAGES - 1) : images
  return (
    <span className="row-images">
      {shown.map((src, i) => (
        <Thumb key={`${i}:${src}`} src={src} name={t('Image {n}', { n: i + 1 })} />
      ))}
      {images.length > shown.length && <span className="row-images-more">+{images.length - shown.length}</span>}
    </span>
  )
}

/**
 * Small images made at the size they are shown, once, and kept: a row that comes back (its tab
 * brought forward, scrolled back to) draws at once, and a large image is not decoded at its full
 * size for a 25-pixel picture. The ones used longest ago go beyond the limit.
 */
const thumbsLoading = new Map<string, Promise<ImageBitmap | null>>()
const thumbsReady = new Map<string, ImageBitmap | null>()
const KEEP_THUMBS = 300

function loadThumb(src: string): Promise<ImageBitmap | null> {
  const known = thumbsLoading.get(src)
  if (known) return known
  const loading = (async () => {
    const img = new Image()
    // Read by the app's own address, which allows it: the picture can be drawn on a canvas.
    img.crossOrigin = 'anonymous'
    img.src = src
    await img.decode()
    const scale = Math.min(THUMB_MAX_WIDTH / img.naturalWidth, THUMB_HEIGHT / img.naturalHeight) * window.devicePixelRatio
    const height = Math.max(1, Math.round(img.naturalHeight * scale))
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    return createImageBitmap(img, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
  })()
    .catch(() => null)
    .then((bitmap) => {
      thumbsReady.set(src, bitmap)
      return bitmap
    })
  thumbsLoading.set(src, loading)
  for (const old of [...thumbsLoading.keys()].slice(0, Math.max(0, thumbsLoading.size - KEEP_THUMBS))) {
    thumbsLoading.delete(old)
    thumbsReady.get(old)?.close()
    thumbsReady.delete(old)
  }
  return loading
}

function Thumb(props: { src: string; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState(() => thumbsReady.get(props.src))
  useEffect(() => {
    if (bitmap !== undefined) return
    let live = true
    void loadThumb(props.src).then((b) => live && setBitmap(b))
    return () => {
      live = false
    }
  }, [props.src, bitmap])
  useLayoutEffect(() => {
    const c = canvas.current
    if (!c || !bitmap) return
    c.width = bitmap.width
    c.height = bitmap.height
    c.getContext('2d')?.drawImage(bitmap, 0, 0)
  }, [bitmap])
  // One that cannot be read is left out.
  if (bitmap === null) return null
  const width = bitmap ? Math.min(THUMB_MAX_WIDTH, (bitmap.width / bitmap.height) * THUMB_HEIGHT) : THUMB_HEIGHT
  return (
    <button
      type="button"
      className="row-image"
      title={t('Click to enlarge')}
      data-viewer-url={props.src}
      data-viewer-name={props.name}
      onClick={(e) => {
        // In a row's heading: the row stays as it is.
        e.preventDefault()
        e.stopPropagation()
        showChatImage(props.src, props.name, e.currentTarget)
      }}
    >
      <canvas ref={canvas} role="img" aria-label={props.name} style={{ width, height: THUMB_HEIGHT }} />
    </button>
  )
}

/** One image the user attached, shown large above their message; opened over the app when clicked. */
function ChatImage(props: { src: string; name: string }) {
  if (!SAFE_CHAT_IMAGE.test(props.src)) return null
  return (
    <button type="button" className="chat-image" title={t('Click to enlarge')} data-viewer-url={props.src} data-viewer-name={props.name} onClick={(e) => showChatImage(props.src, props.name, e.currentTarget)}>
      <img src={props.src} alt={props.name} decoding="async" draggable={false} />
    </button>
  )
}

/** An image of the chat: a pasted one as its data, or one a tool gave as the app's address for it. */
const SAFE_CHAT_IMAGE = /^(data:image\/(png|jpeg|gif|webp);base64,|oyakata-image:\/\/(chat|codex)\/)/

/** A tool row's state and the mark it shows. */
function toolState(tool: ChatTool): { state: 'running' | 'error' | 'done'; icon: string; label: string } {
  const state = tool.result === undefined ? 'running' : tool.isError ? 'error' : 'done'
  return { state, icon: state === 'running' ? '◐' : state === 'error' ? '✕' : '✓', label: state === 'running' ? t('Running') : state === 'error' ? t('Failed') : t('Done') }
}

/**
 * Questions put to the user: the first question and its answer on the row, in view; opened, every
 * question with its answer.
 */
function AskRow(props: { tool: ChatTool; asks: readonly ChatAsk[] }) {
  const { tool, asks } = props
  const { state, icon, label } = toolState(tool)
  const remembered = useRememberedOpen(`tool:${tool.id}`)
  const first = asks[0]!
  const unanswered = tool.result === undefined ? t('Waiting for an answer') : t('Not answered')
  return (
    <details className={`chat-tool chat-ask ${state}`} {...remembered}>
      <summary>
        <span className="tool-icon" aria-label={label}>
          {icon}
        </span>
        <span className="ask-question" dir="auto">{first.question}</span>
        {asks.length > 1 && <span className="ask-more">{t('and {n} more', { n: asks.length - 1 })}</span>}
        {first.answer !== undefined ? <span className="ask-answer">{first.answer}</span> : tool.result !== undefined && <span className="ask-answer none">{unanswered}</span>}
      </summary>
      <div className="ask-list">
        {asks.map((a, i) => (
          <div key={i} className="ask-item">
            <div className="ask-item-question" dir="auto">{a.question}</div>
            <div className={`ask-item-answer${a.answer === undefined ? ' none' : ''}`}>{a.answer ?? unanswered}</div>
          </div>
        ))}
        {tool.isError && tool.result && <pre className="tool-result">{tool.result}</pre>}
      </div>
    </details>
  )
}

/** A plan longer than this (in characters or lines) shows its first lines until it is opened. */
const PLAN_LONG_CHARS = 900
const PLAN_LONG_LINES = 20
const PLAN_PREVIEW_LINES = 10

/** The plan the agent asked to go ahead with, in view, and whether it was approved. */
function PlanRow(props: { tool: ChatTool; plan: string }) {
  const { tool, plan } = props
  const { state, icon, label } = toolState(tool)
  const lines = plan.split('\n')
  const long = plan.length > PLAN_LONG_CHARS || lines.length > PLAN_LONG_LINES
  const [open, setOpen] = useState(false)
  const verdict = tool.result === undefined ? null : tool.isError ? t('Not approved') : t('Approved')
  const feedback = tool.isError ? planFeedback(tool.result) : ''
  return (
    <div className={`chat-plan ${state}`}>
      <div className="chat-plan-head">
        <span className="tool-icon" aria-label={label}>
          {icon}
        </span>
        <span className="tool-name">{t('Plan')}</span>
        {verdict && <span className="chat-plan-verdict">{verdict}</span>}
      </div>
      <MessageText text={long && !open ? lines.slice(0, PLAN_PREVIEW_LINES).join('\n') : plan} />
      {long && (
        <button className="mini chat-plan-more" onClick={() => setOpen(!open)}>
          {open ? t('Show less') : t('Show more')}
        </button>
      )}
      {feedback ? <div className="chat-plan-feedback">{t('What to change: {words}', { words: feedback })}</div> : tool.isError && tool.result && <pre className="tool-result">{tool.result}</pre>}
    </div>
  )
}

/** What the user asked to change in a plan, from the words its refusal sent the agent. */
function planFeedback(result: string | undefined): string {
  return /the user said:\s*([\s\S]+)$/i.exec(result ?? '')?.[1]?.trim() ?? ''
}

function ToolRow(props: { tool: ChatTool }) {
  const { tool } = props
  if (tool.asks?.length) return <AskRow tool={tool} asks={tool.asks} />
  if (tool.plan) return <PlanRow tool={tool} plan={tool.plan} />
  return <PlainToolRow tool={tool} />
}

function PlainToolRow(props: { tool: ChatTool }) {
  const { tool } = props
  const { folder } = useContext(ChatLocation)
  const file = toolFile(tool)
  const state = tool.result === undefined ? 'running' : tool.isError ? 'error' : 'done'
  const icon = state === 'running' ? '◐' : state === 'error' ? '✕' : '✓'
  const remembered = useRememberedOpen(`tool:${tool.id}`)
  useWholeWhenOpen(remembered.open, tool.cut ? [tool.id] : null)
  return (
    <>
      <details className={`chat-tool ${state}`} {...remembered}>
        <summary>
          <span className="tool-icon" aria-label={state === 'running' ? t('Running') : state === 'error' ? t('Failed') : t('Done')}>
            {icon}
          </span>
          <span className="tool-name">{tool.name}</span>
          <span className="tool-summary" onContextMenu={file ? (e) => showPathMenu(e, file, folder) : undefined}>
            {tool.summary}
          </span>
          {tool.edits && <LineCounts added={tool.edits.reduce((n, e) => n + e.added, 0)} removed={tool.edits.reduce((n, e) => n + e.removed, 0)} />}
          <RowImages tools={[tool]} />
        </summary>
        {/* An edit shows what it changed; a failed one also says why. */}
        {tool.edits && !tool.cut && tool.edits.map((e, i) => <DiffView key={i} lines={e.lines} />)}
        {/* Kept short (an old call): read again from the file as it opens. */}
        {tool.cut ? (
          <p className="tool-loading">{t('Loading…')}</p>
        ) : (
          tool.result !== undefined && (!tool.edits || tool.isError) && (tool.result || !tool.images?.length) && <pre className="tool-result">{tool.result || t('(no output)')}</pre>
        )}
      </details>
      </>
  )
}

/** Where the conversation and the files it names belong. */
const ChatLocation = createContext<{ folder: string; origin?: ChatFileOrigin }>({ folder: '' })

/** The user's messages Send now brought into a turn, marked as such. */
const NO_STEERED_MESSAGES: ReadonlySet<string> = new Set()
const SentNow = createContext(NO_STEERED_MESSAGES)
const ChatFindTarget = createContext<string | undefined>(undefined)
/**
 * Rows the person opened or closed (a tool call, a turn's steps, its changes), by their block: one
 * that leaves the page as the person reads elsewhere comes back as it was.
 */
const openRows = new Map<string, boolean>()
function useRememberedOpen(key: string): { open: boolean; onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => void } {
  const [open, setOpen] = useState(() => openRows.get(key) ?? false)
  return {
    open,
    onToggle: (e) => {
      const now = e.currentTarget.open
      if (now === open) return
      setOpen(now)
      openRows.delete(key)
      openRows.set(key, now)
      // Kept for the rows opened most recently.
      if (openRows.size > 2000) openRows.delete(openRows.keys().next().value!)
    },
  }
}

/** Brings the conversation back to its latest and follows it again (answering the agent does). */
const FollowLatest = createContext<() => void>(() => {})

/** Keep the number of blocks the browser lays out bounded, even when reading far back. */
const CHAT_WINDOW = 80
const CHAT_OVERSCAN = 20
/** Scrolled up this close to the top of what is read of a long conversation, what came before is read. */
const EARLIER_AT_PX = 300
/** Scrolled into a part of a long conversation not read, it is read once the scrolling rests this long. */
const UNREAD_WAIT_MS = 150
/** The most room the parts not read take: a browser lays out no taller page than about 16 million pixels. */
const UNREAD_MAX_PX = 8_000_000

/**
 * Where each session's chat was, for when it is shown again (another workbench, another tab,
 * and back): following its end, or the block at the top of the view (which block, `key`, and
 * its place on the page, the page starting at `from`) and how far down it started.
 */
const chatViews = new Map<string, { atEnd: boolean; from: number | null; index: number; top: number; key?: string }>()

/**
 * Where each chat was being read, and which rows were opened or closed, for a page that is folded
 * (the window closed to its icon a while): the main process keeps it, and gives it to the page that
 * loads after (restoreChatViews). What each message box holds is kept by the page's own storage.
 */
/** A block's key on the page, which stays as other blocks come and go. */
function blockKey(block: { kind: string; id: string }): string {
  return `${block.kind}:${block.id}`
}

export function keptChatViews(): unknown {
  return { views: [...chatViews], open: [...openRows], transcriptViews: [...transcriptViews] }
}

export function restoreChatViews(kept: unknown): void {
  const k = kept as { views?: unknown; open?: unknown; transcriptViews?: unknown } | null
  if (!k || typeof k !== 'object') return
  if (Array.isArray(k.open)) for (const e of k.open) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'boolean' && !openRows.has(e[0])) openRows.set(e[0], e[1])
  if (Array.isArray(k.transcriptViews)) {
    for (const entry of k.transcriptViews) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === 'thinking' || entry[1] === 'verbose')) transcriptViews.set(entry[0], entry[1])
    }
  }
  if (!Array.isArray(k.views)) return
  for (const entry of k.views) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    const v = entry[1] as Record<string, unknown> | null
    if (!v || typeof v.atEnd !== 'boolean' || typeof v.index !== 'number' || typeof v.top !== 'number') continue
    if (v.from !== null && typeof v.from !== 'number') continue
    const key = typeof v.key === 'string' ? v.key : undefined
    if (!chatViews.has(entry[0])) chatViews.set(entry[0], { atEnd: v.atEnd, from: v.from as number | null, index: v.index, top: v.top, ...(key ? { key } : {}) })
  }
}

/** A path as short as it can be: from the session's folder when it is inside it. */
function shortPath(path: string, folder: string): string {
  const norm = (p: string) => p.replace(/\\/g, '/')
  const p = norm(path)
  const f = norm(folder).replace(/\/$/, '')
  return f && p.toLowerCase().startsWith(`${f.toLowerCase()}/`) ? p.slice(f.length + 1) : p
}

/** Lines added and removed, in their colors: "+3 −1". */
function LineCounts(props: { added: number; removed: number }) {
  return (
    <span className="line-counts">
      <span className="added">+{props.added}</span> <span className="removed">−{props.removed}</span>
    </span>
  )
}

// How diffs are shown, the same for every diff and kept for this viewer: line numbers and wrapping.
interface DiffPrefs {
  numbers: boolean
  wrap: boolean
}
const DIFF_PREFS_KEY = 'oyakata.diffView'
let diffPrefs: DiffPrefs = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(DIFF_PREFS_KEY) ?? '{}') as Partial<DiffPrefs>
    return { numbers: saved.numbers !== false, wrap: saved.wrap !== false }
  } catch {
    return { numbers: true, wrap: true }
  }
})()
const diffPrefListeners = new Set<() => void>()
function setDiffPrefs(next: DiffPrefs): void {
  diffPrefs = next
  try {
    localStorage.setItem(DIFF_PREFS_KEY, JSON.stringify(next))
  } catch {
    // Kept for this window only.
  }
  for (const l of diffPrefListeners) l()
}
function useDiffPrefs(): DiffPrefs {
  return useSyncExternalStore(
    (l) => {
      diffPrefListeners.add(l)
      return () => diffPrefListeners.delete(l)
    },
    () => diffPrefs,
  )
}

/** Where each change (a run of added and removed lines) starts, and the line after it ends. */
function changeRuns(lines: readonly DiffLine[]): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  lines.forEach((l, i) => {
    const changed = l.kind === 'add' || l.kind === 'del'
    const last = runs[runs.length - 1]
    if (changed && last && last.end === i) last.end = i + 1
    else if (changed) runs.push({ start: i, end: i + 1 })
  })
  return runs
}

/** Notes on a diff's lines (see diffNotes.tsx): what shows under a line, and leaving one on it. */
export interface DiffLineNotes {
  /** Under a line: its notes, and the box while one is being written there. */
  under: (line: DiffLine) => ReactNode
  /** A note begun on a line (one in the file as changed: kept or added). */
  onAdd: (line: DiffLine) => void
}

/**
 * Changed lines, marked as added (+), removed (−) or kept, with their numbers in the file when
 * known. Its bar steps through the changes (also F7 and Shift+F7 while the diff has the focus)
 * and turns line numbers and wrapping on and off. With `notes`, a line of the file as changed
 * takes a note (its + in the margin), shown under it.
 */
export function DiffView(props: {
  lines: readonly DiffLine[]
  notes?: DiffLineNotes
  lineControls?: ReadonlyMap<number, ReactNode>
  ignoreTrim?: boolean
  trimUnavailable?: boolean
  onToggleIgnoreTrim?: () => void
  findMatch?: DiffHit
}) {
  const prefs = useDiffPrefs()
  const ref = useRef<HTMLPreElement>(null)
  const mark = useRef<HTMLElement>(null)
  const [chosen, setAt] = useState(-1)
  const hasNotes = !!props.notes
  const lineKeys = useMemo(() => {
    if (!hasNotes) return undefined
    const occurrences = new Map<string, number>()
    return props.lines.map((line, index) => {
      const coordinate = line.newNo !== undefined ? `after:${line.newNo}` : line.oldNo !== undefined ? `before:${line.oldNo}` : null
      if (coordinate === null) return index
      // An editor belongs to a file line, even when revealing context moves its displayed row.
      const occurrence = occurrences.get(coordinate) ?? 0
      occurrences.set(coordinate, occurrence + 1)
      return `${coordinate}:${occurrence}`
    })
  }, [hasNotes, props.lines])
  const runs = changeRuns(props.lines)
  // The lines can be replaced (an edit's result brings its line numbers) with fewer changes.
  const at = chosen < runs.length ? chosen : -1
  const known = props.lines.some((l) => l.oldNo !== undefined || l.newNo !== undefined)
  const numbers = known && prefs.numbers
  useLayoutEffect(() => { mark.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [props.findMatch])
  if (!props.lines.length) return null
  const go = (step: 1 | -1) => {
    if (!runs.length) return
    const next = at < 0 ? (step > 0 ? 0 : runs.length - 1) : (at + step + runs.length) % runs.length
    setAt(next)
    const pre = ref.current
    const line = pre?.children[runs[next]!.start] as HTMLElement | undefined
    // The diff is the lines' offset parent (position: relative), so offsetTop is from its top.
    if (pre && line) pre.scrollTop = line.offsetTop - 6
  }
  const current = at >= 0 ? runs[at] : undefined
  return (
    <div className="diff-box">
      <div className="diff-tools" role="toolbar" aria-label={t('Diff')}>
        {runs.length > 0 && (
          <span className="diff-count" aria-live="polite">
            {at >= 0 ? t('{n} of {total}', { n: at + 1, total: runs.length }) : t(runs.length === 1 ? '1 change' : '{n} changes', { n: runs.length })}
          </span>
        )}
        <button className="mini" disabled={runs.length === 0} title={t('Previous change (Shift+F7)')} aria-label={t('Previous change')} onClick={() => go(-1)}>
          ↑
        </button>
        <button className="mini" disabled={runs.length === 0} title={t('Next change (F7)')} aria-label={t('Next change')} onClick={() => go(1)}>
          ↓
        </button>
        <button
          className="mini"
          aria-pressed={numbers}
          disabled={!known}
          aria-label={t('Line numbers')}
          title={known ? t('Line numbers') : t('Line numbers are not known for this change')}
          onClick={() => setDiffPrefs({ ...prefs, numbers: !prefs.numbers })}
        >
          #
        </button>
        <button className="mini" aria-pressed={prefs.wrap} title={t('Wrap long lines')} aria-label={t('Wrap long lines')} onClick={() => setDiffPrefs({ ...prefs, wrap: !prefs.wrap })}>
          ↩
        </button>
        {props.onToggleIgnoreTrim && (
          <button
            className="mini"
            disabled={props.trimUnavailable}
            aria-pressed={props.ignoreTrim}
            title={t('Hide changes to leading and trailing whitespace')}
            aria-label={t('Hide changes to leading and trailing whitespace')}
            onClick={props.onToggleIgnoreTrim}
          >¶</button>
        )}
      </div>
      {props.trimUnavailable && (
        <p className="changes-note">{t('This diff is truncated. Hiding whitespace-only changes is unavailable.')}</p>
      )}
      {props.ignoreTrim && runs.length === 0 && (
        <p className="changes-note">{t('Only leading or trailing whitespace changed.')}</p>
      )}
      <pre
        ref={ref}
        className={`diff ${prefs.wrap ? '' : 'nowrap'} ${numbers ? 'numbered' : ''}`}
        tabIndex={0}
        aria-label={t('Changes')}
        onKeyDown={(e) => {
          // Ctrl+Shift+A: a note on the change shown now (the first one before any is stepped to),
          // on the diff itself; the box being written in keeps its own keys.
          const noteKey = !e.altKey && !e.metaKey && (
            e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a' ||
            !e.ctrlKey && !e.shiftKey && e.key === 'c'
          )
          if (props.notes && e.target === e.currentTarget && noteKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            const run = current ?? runs[0]
            const line = run ? props.lines.slice(run.start, run.end).find((l) => l.newNo !== undefined) : props.lines.find((l) => l.newNo !== undefined)
            if (line) {
              e.preventDefault()
              props.notes.onAdd(line)
            }
            return
          }
          if (e.key !== 'F7') return
          e.preventDefault()
          go(e.shiftKey ? -1 : 1)
        }}
      >
        {props.lines.map((l, i) =>
          l.kind === 'gap' ? (
            <span key={i} className="diff-line gap">
              {props.lineControls?.get(i) ?? '⋯'}{'\n'}
            </span>
          ) : (
            <span key={lineKeys?.[i] ?? i} className={`diff-line ${l.kind} ${current && i >= current.start && i < current.end ? 'current' : ''}`}>
              {props.lineControls?.get(i)}
              {props.notes && l.newNo !== undefined && (
                <button
                  type="button"
                  className="diff-note-add"
                  aria-label={t('Add a note on line {n}', { n: l.newNo })}
                  title={t('Add a note on line {n}', { n: l.newNo })}
                  aria-keyshortcuts="C"
                  onClick={() => props.notes?.onAdd(l)}
                  onKeyDown={(e) => {
                    if (e.key !== 'c' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                    e.preventDefault()
                    if (!e.repeat) props.notes?.onAdd(l)
                  }}
                />
              )}
              {numbers && (
                <>
                  <span className="diff-no">{l.oldNo ?? ''}</span>
                  <span className="diff-no">{l.newNo ?? ''}</span>
                </>
              )}
              {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
              {' '}{props.findMatch?.line === i ? <>
                {l.text.slice(0, props.findMatch.start)}
                <mark className="diff-find-hit" ref={mark}>{l.text.slice(props.findMatch.start, props.findMatch.end)}</mark>
                {l.text.slice(props.findMatch.end)}
              </> : l.text}
              {'\n'}
              {/* Inside the line, so the lines stay the diff's children one for one (stepping through changes counts them). */}
              {props.notes?.under(l)}
            </span>
          ),
        )}
      </pre>
    </div>
  )
}

/**
 * The files a finished turn changed, after its answer: how many and how many lines. It opens
 * to list them; a file opens to its changes, and Open opens the file itself.
 */
function TurnChangesCard(props: { id: string; files: readonly ChangedFile[]; toolIds: readonly string[]; cut?: boolean }) {
  const { folder, origin } = useContext(ChatLocation)
  const [shown, setShown] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const added = props.files.reduce((n, f) => n + f.added, 0)
  const removed = props.files.reduce((n, f) => n + f.removed, 0)
  const open = (path: string) => void openFile(path, folder, origin).then((why) => setProblem(why ? `${shortPath(path, folder)}: ${t(why)}` : ''))
  const remembered = useRememberedOpen(`turn-changes:${props.id}`)
  useWholeWhenOpen(remembered.open, props.cut ? props.toolIds : null)
  return (
    <details className="turn-changes" {...remembered}>
      <summary>
        <span>{t(props.files.length === 1 ? 'Changed 1 file' : 'Changed {n} files', { n: props.files.length })}</span>
        <LineCounts added={added} removed={removed} />
      </summary>
      <ul className="changed-files">
        {props.files.map((f) => (
          <li key={f.path} className={shown === f.path ? 'open' : ''}>
            <div className="changed-file">
              <button
                type="button"
                className="changed-file-name"
                aria-expanded={shown === f.path}
                onClick={() => setShown(shown === f.path ? null : f.path)}
                onContextMenu={(e) => showPathMenu(e, f.path, folder)}
              >
                {shortPath(f.path, folder)}
              </button>
              <LineCounts added={f.added} removed={f.removed} />
              <button type="button" className="mini" onClick={() => open(f.path)}>
                {t('Open')}
              </button>
            </div>
            {shown === f.path && f.edits.map((e, i) => <DiffView key={i} lines={e.lines} />)}
          </li>
        ))}
      </ul>
      {problem && <div className="composer-note ask">{problem}</div>}
    </details>
  )
}

/** What a run of tool calls did, in words: "Read 2 files · Ran 1 command". */
function runSentence(kinds: readonly { kind: ToolKind; count: number }[]): string {
  const words: Record<ToolKind, [string, string]> = {
    read: ['Read 1 file', 'Read {n} files'],
    search: ['Searched once', 'Searched {n} times'],
    edit: ['Edited 1 file', 'Edited {n} files'],
    run: ['Ran 1 command', 'Ran {n} commands'],
    fetch: ['Fetched 1 page', 'Fetched {n} pages'],
    agent: ['Ran 1 agent', 'Ran {n} agents'],
    image: ['Generated 1 image', 'Generated {n} images'],
    other: ['1 other tool call', '{n} other tool calls'],
  }
  return kinds.map(({ kind, count }) => t(words[kind][count === 1 ? 0 : 1], { n: count })).join(' · ')
}

/**
 * Tool calls an agent made between two replies, as one row: what they did, or the call
 * still going while it works. It opens to list the calls.
 */
/** One thing in the conversation as shown: a message, a tool call, a run of calls, or a folded turn's work. */
// Older blocks keep the same object as the conversation grows. The language can change independently.
const ShownBlock = memo(function ShownBlock(props: { block: ChatShown; language: ReturnType<typeof currentLanguage> }) {
  const { block } = props
  if (block.kind === 'turn-steps') return <TurnStepsRow steps={block} />
  if (block.kind === 'turn-changes') return <TurnChangesCard id={block.id} files={block.files} toolIds={block.toolIds} cut={block.cut} />
  if (block.kind === 'tool-run') return <ToolRunRow run={block} />
  return <ChatMessage item={block} />
})

/**
 * The work of a finished turn before its answer (the agent's notes and its tool calls), as
 * one row: how many steps, and what the calls did. It opens to show them.
 */
function TurnStepsRow(props: { steps: ChatTurnSteps }) {
  const { blocks } = props.steps
  const found = useContext(ChatFindTarget)
  const showsMatch = !!found && blocks.some((block) => block.id === found)
  const tools = toolsIn(blocks)
  const { kinds, failed } = summarizeToolRun(tools)
  const count = blocks.reduce((n, b) => n + (b.kind === 'tool-run' ? b.tools.length : 1), 0)
  const remembered = useRememberedOpen(`turn-steps:${props.steps.id}`)
  return (
    <>
      <details className="turn-steps" {...remembered} open={remembered.open || showsMatch}>
        <summary>
          <span className="turn-steps-count">{t(count === 1 ? '1 step' : '{n} steps', { n: count })}</span>
          {kinds.length > 0 && <span className="turn-steps-sentence">· {runSentence(kinds)}</span>}
          {failed > 0 && <span className="tool-run-failed">· {t('{n} failed', { n: failed })}</span>}
          <RowImages tools={tools} />
        </summary>
        <div className="turn-steps-body">
          {blocks.map((block) => (
            <ShownBlock key={`${block.kind}:${block.id}`} block={block} language={currentLanguage()} />
          ))}
        </div>
      </details>
    </>
  )
}

/** What the agent thought on the way, as one faint row that opens to show it. */
function ThinkingRow(props: { id: string; text: string }) {
  const remembered = useRememberedOpen(`thinking:${props.id}`)
  return (
    <details className="chat-thinking" {...remembered}>
      <summary>
        <span className="chat-thinking-mark" aria-hidden="true">
          ∴
        </span>
        {t('Thought')}
      </summary>
      <div className="chat-thinking-body">
        <MessageText text={props.text} />
      </div>
    </details>
  )
}

function ToolRunRow(props: { run: ChatToolRun }) {
  const { tools } = props.run
  const { kinds, failed, running } = summarizeToolRun(tools)
  const state = running ? 'running' : failed ? 'error' : 'done'
  const icon = state === 'running' ? '◐' : state === 'error' ? '✕' : '✓'
  const remembered = useRememberedOpen(`tool-run:${props.run.id}`)
  return (
    <>
      <details className={`chat-tool chat-tool-run ${state}`} {...remembered}>
        <summary>
          <span className="tool-icon" aria-label={state === 'running' ? t('Running') : state === 'error' ? t('Failed') : t('Done')}>
            {icon}
          </span>
          {running ? (
            <>
              <span className="tool-name">{running.name}</span>
              <span className="tool-summary">{running.summary}</span>
            </>
          ) : (
            <span className="tool-run-sentence">{runSentence(kinds)}</span>
          )}
          {failed > 0 && <span className="tool-run-failed">· {t('{n} failed', { n: failed })}</span>}
          <RowImages tools={tools} />
        </summary>
        <div className="tool-run-calls">
          {tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} />
          ))}
        </div>
      </details>
    </>
  )
}

/** Text pasted into a message beside typed words: a card marked Pasted, its first lines until opened. */
function PastedText(props: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = props.text.split('\n').length
  return (
    // Only the head opens and closes it, so the pasted text can be selected and copied.
    <div className={`chat-pasted${open ? ' open' : ''}`}>
      <button type="button" className="chat-pasted-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chat-pasted-tag">{t('Pasted')}</span>
        {lines > 1 && <span className="chat-pasted-lines">{t('{n} lines', { n: lines })}</span>}
        <span className="chat-pasted-toggle" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      <div className="chat-pasted-text" dir="auto">{props.text}</div>
    </div>
  )
}

/**
 * Taking a chat-only session back to before one of its messages, between turns.
 */
const Rewind = createContext<{
  vendor: 'claude' | 'codex'
  busy: boolean
  /** Resolves with why it could not, or null once done. */
  go: (req: RewindRequest) => Promise<string | null>
  /** The files putting them back to before this message changes. */
  filesSince: (messageId: string) => ChangedFile[]
} | null>(null)

/**
 * What a rewind puts back, as the agent's own rewind offers it: the files and the conversation,
 * only the conversation, or only the files. `after`: where the conversation stood before the
 * message `messageId`; `text`: the message, put back in the box.
 */
export type RewindRequest = { text: string } & (
  | { vendor: 'claude'; mode: 'both' | 'conversation' | 'code'; after: string | null; messageId: string }
  | { vendor: 'codex'; beforeTurn: string }
)
type RewindMode = Extract<RewindRequest, { vendor: 'claude' }>['mode']

/** "Rewind to here" beside a message the user typed, offering what the agent's own rewind does. */
function RewindOffer(props: { item: Extract<ChatItem, { kind: 'user' }> }) {
  const rewind = useContext(Rewind)
  const [open, setOpen] = useState(false)
  const [doing, setDoing] = useState(false)
  const [failed, setFailed] = useState('')
  const { item } = props
  const codex = rewind?.vendor === 'codex'
  const point = codex ? item.codexTurnId : item.after
  const files = useMemo(() => (open && rewind ? rewind.filesSince(item.id) : []), [open, rewind, item.id])
  const busy = !!rewind?.busy
  // A turn begun while the menu is open (a message sent, one from another session) closes it.
  useEffect(() => {
    if (busy && !doing) {
      setOpen(false)
      setFailed('')
    }
  }, [busy, doing])
  if (!rewind || point === undefined) return null
  const text = item.parts ? item.parts.map((p) => p.text).join('\n') : item.text
  const close = () => {
    setOpen(false)
    setFailed('')
  }
  const go = (mode: RewindMode) => {
    setDoing(true)
    setFailed('')
    const request: RewindRequest = codex && point !== null
      ? { vendor: 'codex', beforeTurn: point, text }
      : { vendor: 'claude', mode, after: point, messageId: item.id, text }
    void rewind.go(request).then((why) => {
      setDoing(false)
      if (why) setFailed(why)
      else close()
    })
  }
  const choice = (mode: RewindMode, label: string, first = false) => (
    <button type="button" role="menuitem" autoFocus={first} disabled={doing || busy} onClick={() => go(mode)}>
      {label}
    </button>
  )
  return (
    <div className={`chat-rewind${open ? ' open' : ''}`}>
      <button
        type="button"
        className="chat-rewind-button"
        disabled={rewind.busy}
        title={rewind.busy ? t('Available when the chat is idle') : t('Rewind to here')}
        aria-label={t('Rewind to here')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        ↶
      </button>
      {open && (
        <div className="chat-rewind-menu" role="menu" onKeyDown={(e) => e.key === 'Escape' && close()}>
          <p className="chat-rewind-note">
            {codex ? (item.images.length
                ? t('Continue in a new chat from before this message. Its text goes back into the box. Its pictures stay in the original chat.')
                : t('Continue in a new chat from before this message. Its text goes back into the box and the original chat is kept.'))
              : item.images.length
              ? t('Go on from before this message. Its text is put back in the box, but not its pictures. The conversation as it is now stays in the history.')
              : t('Go on from before this message, which is put back in the box. The conversation as it is now stays in the history.')}
          </p>
          {codex && <p className="chat-rewind-note">{t('Files stay as they are. Both chats use the same files.')}</p>}
          {files.length > 0 && (
            <div className="chat-rewind-files">
              <p className="chat-rewind-note">{t('Putting the code back changes these files:')}</p>
              <ul>
                {files.map((f) => (
                  <li key={f.path} title={f.path}>
                    <span className="chat-rewind-path">{f.path}</span> <LineCounts added={f.added} removed={f.removed} />
                  </li>
                ))}
              </ul>
              <p className="chat-rewind-note">{t('What a command (Bash) or a subagent changed, and folders made, removed or moved, are not put back.')}</p>
            </div>
          )}
          {files.length > 0 && choice('both', t('Restore code and conversation'), true)}
          {choice('conversation', t('Restore conversation'), files.length === 0)}
          {files.length > 0 && choice('code', t('Restore code'))}
          <button type="button" role="menuitem" disabled={doing} onClick={close}>
            {t('Never mind')}
          </button>
          {failed && (
            <p className="chat-rewind-failed" role="alert">
              {failed}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** Finds the session a message came from by its name: what opens it, or null when it is gone. */
const NO_SENDER = (): null => null
const SenderOpener = createContext<(name: string) => (() => void) | null>(NO_SENDER)

function ChatMessage(props: { item: ChatItem }) {
  const { item } = props
  const sentNow = useContext(SentNow)
  const findCurrent = useContext(ChatFindTarget) === item.id
  const openerFor = useContext(SenderOpener)
  switch (item.kind) {
    case 'user': {
      // A message another session sent is its own card, never the words of the person at the keyboard.
      const mail = item.images.length === 0 ? parseSessionMail(item.text) : null
      if (mail) {
        return (
          <div className="chat-mail-row" data-chat-find-current={findCurrent ? '' : undefined}>
            <SessionMailCard mail={mail} onOpenSender={openerFor(mail.from) ?? undefined} />
          </div>
        )
      }
      return (
        <div className={`chat-user${sentNow.has(item.id) ? ' sent-now' : ''}`} data-chat-find-current={findCurrent ? '' : undefined}>
          {sentNow.has(item.id) && <span className="chat-sent-now-label">{t('Sent now')}</span>}
          {item.images.length > 0 && (
            <div className={`chat-images${item.images.length > 1 ? ' many' : ''}`}>
              {item.images.map((src, i) => (
                <ChatImage key={i} src={src} name={t('Pasted image {n}', { n: i + 1 })} />
              ))}
            </div>
          )}
          {item.parts
            ? item.parts.map((part, i) => (part.pasted ? <PastedText key={i} text={part.text} /> : <div key={i} className="chat-user-text" dir="auto">{part.text}</div>))
            : item.text && <div className="chat-user-text" dir="auto">{item.text}</div>}
          {item.text && !chatTerminal().remote ? <div className="chat-user-actions">
            <CopyTextButton label="Copy message" read={() => item.text} />
            <RewindOffer item={item} />
          </div> : <RewindOffer item={item} />}
        </div>
      )
    }
    case 'text':
      return <MessageText text={item.text} quotable findCurrent={findCurrent} copy={!chatTerminal().remote && !!item.text} />
    case 'thinking':
      return <ThinkingRow id={item.id} text={item.text} />
    case 'tool':
      return <ToolRow tool={item} />
    case 'notice':
      // Where the conversation was compacted: one grey line, with how much it held before.
      if (item.compaction) {
        const from = item.compaction.fromTokens
        return <p className="chat-compaction">{from ? t('Session compacted · compacted from {tokens} tokens', { tokens: compactNumber(from) }) : t(item.text)}</p>
      }
      return <p className="chat-notice">— {t(item.text, item.from ? { name: item.from } : undefined)} —</p>
    case 'command-output':
      // A report written in Markdown (what /context reports, with tables) is drawn as such.
      if (item.markdown) {
        return (
          <div className="chat-command-output report">
            <MessageText text={item.text} />
          </div>
        )
      }
      // Printed by a command such as /rename, in columns at times, so kept in a fixed-width face.
      return <pre className={`chat-command-output${item.isError ? ' error' : ''}`}>{item.text}</pre>
  }
}

function QuoteIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="currentColor">
      <path d="M2 9.5C2 6.6 3.6 4.6 6.2 4l.5 1.1C5.3 5.6 4.6 6.6 4.5 7.6H6.5V12H2V9.5zm7.5 0c0-2.9 1.6-4.9 4.2-5.5l.5 1.1c-1.4.5-2.1 1.5-2.2 2.5H14V12H9.5V9.5z" />
    </svg>
  )
}

/** Text selected in an agent's reply, and where its offer goes in the chat. */
interface QuotableSelection {
  text: string
  top: number
  left: number
}

/** Height of the offer, and its gap from the selection. */
const OFFER_HEIGHT = 26
const OFFER_GAP = 4

/**
 * The selection, when it lies within one of the agent's replies in the list. Tool calls,
 * the user's own messages and notices are not quoted. A triple click ends its range at the
 * start of the next block, so what lies outside the reply may be blank; the selection is
 * then narrowed to the reply. Null while the selection is scrolled out of view.
 */
function readQuotableSelection(list: HTMLElement, chat: HTMLElement, mayNarrow: boolean): QuotableSelection | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0)
  const replyOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('[data-quotable]') ?? null
  // The reply the selection is in, once what lies outside it (if anything) is only blank.
  // Either end may be the one in a reply: a selection can start at the very end of one
  // reply, or end at the start of the next block.
  const visible = (r: Range) => r.toString().replace(/\s+/g, '')
  const candidates = [replyOf(range.startContainer), replyOf(range.endContainer)].filter((r): r is Element => r !== null && list.contains(r))
  for (const reply of new Set(candidates)) {
    const inside = document.createRange()
    inside.selectNodeContents(reply)
    const startsBefore = range.compareBoundaryPoints(Range.START_TO_START, inside) < 0
    const endsAfter = range.compareBoundaryPoints(Range.END_TO_END, inside) > 0
    if (!startsBefore) inside.setStart(range.startContainer, range.startOffset)
    if (!endsAfter) inside.setEnd(range.endContainer, range.endOffset)
    if (!startsBefore && !endsAfter) return offerFor(selection, range, list, chat)
    if (inside.collapsed || visible(range) !== visible(inside) || !visible(inside)) continue
    // Narrowed (never while the mouse is down or the list scrolls), the selection changes
    // again and is read once more.
    if (mayNarrow) {
      selection.removeAllRanges()
      selection.addRange(inside)
    }
    return null
  }
  return null
}

/** Where the offer goes for a selection inside one reply, or null when it is out of view. */
function offerFor(selection: Selection, range: Range, list: HTMLElement, chat: HTMLElement): QuotableSelection | null {
  const text = selection.toString()
  if (!text.trim()) return null
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects[rects.length - 1] ?? first
  const box = chat.getBoundingClientRect()
  const view = list.getBoundingClientRect()
  // Below the last line when it fits in the list's visible part, else above the first line.
  let top: number
  if (last.bottom >= view.top && last.bottom + OFFER_GAP + OFFER_HEIGHT <= view.bottom) top = last.bottom + OFFER_GAP
  else if (first.top <= view.bottom && first.top - OFFER_GAP - OFFER_HEIGHT >= view.top) top = first.top - OFFER_GAP - OFFER_HEIGHT
  else return null
  const right = top > last.bottom - 1 ? last.right : first.left
  return { text, top: top - box.top, left: Math.max(8, Math.min(right - box.left, box.width - 130)) }
}

/**
 * Follows the selection in the conversation: offered once the mouse is let go (or the
 * selection is made with the keyboard), and gone when it is cleared, leaves a reply or
 * is scrolled out of view.
 */
function useQuotableSelection(listRef: RefObject<HTMLDivElement | null>, chatRef: RefObject<HTMLDivElement | null>, enabled: boolean): QuotableSelection | null {
  const [found, setFound] = useState<QuotableSelection | null>(null)
  useEffect(() => {
    if (!enabled) {
      setFound(null)
      return
    }
    let pressed = false
    let settle: ReturnType<typeof setTimeout> | undefined
    const read = (mayNarrow: boolean) => {
      const list = listRef.current
      const chat = chatRef.current
      setFound(list && chat ? readQuotableSelection(list, chat, mayNarrow) : null)
    }
    const down = () => {
      pressed = true
    }
    const up = () => {
      pressed = false
      // The selection settles after mouseup; read it once it has.
      clearTimeout(settle)
      settle = setTimeout(() => read(true), 0)
    }
    const changed = () => {
      if (pressed) setFound(null)
      else read(true)
    }
    // While scrolling the offer follows its selection; a drag that scrolls the list shows none.
    const scrolled = () => {
      if (pressed) setFound(null)
      else read(false)
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('mouseup', up)
    document.addEventListener('selectionchange', changed)
    const list = listRef.current
    list?.addEventListener('scroll', scrolled)
    return () => {
      clearTimeout(settle)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('mouseup', up)
      document.removeEventListener('selectionchange', changed)
      list?.removeEventListener('scroll', scrolled)
    }
  }, [listRef, chatRef, enabled])
  return found
}

/**
 * "Add to chat" beside text selected in a reply. Its own component, so following the
 * selection while the list scrolls redraws only the offer, not the conversation.
 */
function QuoteOffer(props: { listRef: RefObject<HTMLDivElement | null>; chatRef: RefObject<HTMLDivElement | null>; enabled: boolean; onQuote: (text: string) => void }) {
  const selected = useQuotableSelection(props.listRef, props.chatRef, props.enabled)
  if (!selected) return null
  return (
    <button
      type="button"
      className="quote-selection"
      style={{ top: selected.top, left: selected.left }}
      // Pressing must not clear the selection before the click reads it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => props.onQuote(selected.text)}
    >
      <QuoteIcon />
      {t('Add to chat')}
    </button>
  )
}

const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'background', 'quiet']
/** How long a sent message may stay unshown, the agent no longer busy, before it counts as not delivered. */
const SENT_SETTLE_MS = 8000
/** Each session's messages not shown yet, kept while its chat is not on the page. */
const sentCards = new Map<string, SentMessage[]>()
/** After Ctrl+Enter, time for the message to reach the agent's queue before Esc steers it in. */
const STEER_AFTER_MS = 1500

const transcriptViews = new Map<string, TranscriptView>()
const TRANSCRIPT_VIEW_CHANGED = 'oyakata-transcript-view-changed'

function onTranscriptViewChanged(onChange: () => void): () => void {
  window.addEventListener(TRANSCRIPT_VIEW_CHANGED, onChange)
  return () => window.removeEventListener(TRANSCRIPT_VIEW_CHANGED, onChange)
}

function useTranscriptView(sessionId: string): TranscriptView {
  return useSyncExternalStore(onTranscriptViewChanged, () => transcriptViews.get(sessionId) ?? 'normal')
}

function setTranscriptView(sessionId: string, view: TranscriptView): void {
  if (view === 'normal') transcriptViews.delete(sessionId)
  else transcriptViews.set(sessionId, view)
  window.dispatchEvent(new Event(TRANSCRIPT_VIEW_CHANGED))
}

function availableTranscriptViews(items: readonly ChatItem[]): readonly TranscriptView[] {
  return items.some((item) => item.kind === 'thinking') ? ['normal', 'thinking', 'verbose'] : ['normal', 'verbose']
}

export function cycleTranscriptView(session: Session): void {
  const choices = availableTranscriptViews(conversationFor(session).view.items)
  const current = transcriptViews.get(session.id) ?? 'normal'
  setTranscriptView(session.id, choices[(choices.indexOf(current) + 1) % choices.length]!)
}

export function useTranscriptViewOptions(session: Session) {
  const { items } = useConversation(session)
  const view = useTranscriptView(session.id)
  return { view, choices: availableTranscriptViews(items), select: (choice: TranscriptView) => setTranscriptView(session.id, choice) }
}

export function ChatView(props: {
  session: Session
  workbenchId?: string
  paneId?: string
  status: SessionStatus
  commandPreviews?: ReactNode
  onShowTerminal: () => void
  searchRequest?: number
  onCloseSearch?: () => void
  /** Takes the chat back to before a message (see Rewind); unset where it cannot be. */
  onRewind?: (req: RewindRequest) => Promise<string | null>
  /** Opens the session a message came from, by its name; null when no such session is there. */
  openSessionNamed?: (name: string) => (() => void) | null
}) {
  const { session, status, onRewind, workbenchId, paneId } = props
  const location = useMemo(() => ({
    folder: session.cwd,
    origin: workbenchId && paneId ? { workbenchId, paneId, sessionId: session.id } : undefined,
  }), [session.cwd, session.id, workbenchId, paneId])
  const { items, loaded, before, after, reading: readingFile, outline, landed } = useConversation(session)
  // There is more of the conversation before the items, or after them (a part away from its end).
  const earlier = before > 0
  const later = after !== null
  const compacting = useCompacting(session.id)
  const codexRewind = usesCodexAppServer(session) && !chatTerminal().remote
  const rewindBusy = status === 'working' || status === 'needs-approval' || status === 'background' || (codexRewind && compacting)
  const transcriptView = useTranscriptView(session.id)
  const view = session.vendor === 'claude' ? transcriptView : undefined
  const itemsNow = useRef(items)
  itemsNow.current = items
  const rewind = useMemo(
    () =>
      onRewind && session.chatOnly && session.vendorSessionId && (session.vendor === 'claude' || codexRewind)
        ? { vendor: codexRewind ? 'codex' as const : 'claude' as const, busy: rewindBusy, go: onRewind, filesSince: (messageId: string) => codexRewind ? [] : filesChangedSince(itemsNow.current, messageId) }
        : null,
    [onRewind, session.vendor, session.chatOnly, session.vendorSessionId, codexRewind, rewindBusy],
  )
  const readWholeHere = useCallback((toolIds: readonly string[]) => void readWhole(conversationFor(session), toolIds), [session])
  // A session in Claude Code's stream mode has no terminal to show, and writes its reply here as it goes.
  const chatOnly = runsChatOnly(session)
  const showTerminal = chatOnly || chatTerminal().remote ? undefined : props.onShowTerminal
  const streaming = useStreamingReply(session.id)
  const streamingText = useMemo(() => streamingReplyText(streaming, items), [streaming, items])
  // Interruptions the app caused with Send now are not shown; the messages they brought in
  // are marked as sent now. The user's own Esc still shows as an interruption.
  const steerTimes = useSteerTimes(session.id)
  const steered = useMemo(() => steeredIn(items, steerTimes), [items, steerTimes])
  const shownItems = useMemo(() => (steered.interruptions.size ? items.filter((i) => !steered.interruptions.has(i.id)) : items), [items, steered])
  const listRef = useRef<HTMLDivElement>(null)
  const beforeRef = useRef<HTMLDivElement>(null)
  const afterRef = useRef<HTMLDivElement>(null)
  const chatRef = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState<ChatFindMatch | null>(null)
  const searchMatch = props.searchRequest ? found : null
  // The match the chat was last taken to (its message and which time in it).
  const matchShown = useRef<string | null>(null)
  // Find looks in the rest of a long conversation's file too, through the chat worker.
  const vendorSessionId = session.vendorSessionId
  const findOutside = useMemo<ChatFindOutside | undefined>(() => {
    if (!vendorSessionId || (session.vendor !== 'claude' && session.vendor !== 'codex')) return undefined
    return { before, after, find: (query, ranges) => window.oyakata.findInChat(session.id, session.vendor, vendorSessionId, query, ranges) }
  }, [session.id, session.vendor, vendorSessionId, before, after])
  // Following the end: new messages scroll into view. Scrolled up to read, the view stays where
  // it is (see `reading`), and a button brings it back.
  const remembered = chatViews.get(session.id)
  const stick = useRef(remembered?.atEnd ?? true)
  const [atEnd, setAtEnd] = useState(remembered?.atEnd ?? true)
  // While reading above, the first block on the page. Null follows the window at the end.
  const [from, setFrom] = useState<number | null>(remembered?.atEnd === false ? remembered.from : null)
  // Each row's height, measured once drawn (see chatHeights.ts), and the list's width they are for.
  const [heights] = useState(() => new RowHeights())
  const [listWidth, setListWidth] = useState(0)
  const jump = useRef<{ index: number; inset: number | null } | null>(null)
  // While reading above: the blocks in view and how far down each starts, so the view keeps to
  // them when blocks above change (older ones come in, a turn's steps fold up into one row).
  const reading = useRef<{ el: HTMLElement; top: number }[]>([])
  // Where the view was last put or seen: only a move up from there stops it following the end.
  const lastTop = useRef(0)
  // Scrolled into a part of a long conversation not read (see goToUnread): the turn there, and how
  // far into it the view was, to put the view there once that part is read.
  const landing = useRef<{ at: number; inset: number } | null>(null)
  const goingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (goingTimer.current) clearTimeout(goingTimer.current)
  }, [])
  // Text selected in a reply is offered to the message box as a quote (see QuoteOffer).
  const addQuote = useRef<((quote: string) => void) | null>(null)
  const quote = (text: string) => {
    window.getSelection()?.removeAllRanges()
    addQuote.current?.(formatChatQuote(text))
  }
  const label = vendorById(session.vendor).label

  // Messages sent from the box that the conversation does not show yet.
  const [sent, setSent] = useState<SentMessage[]>(() => {
    const first = waitingFirstMessage(session.id)
    return first ? [{ id: 1, text: first.text, files: first.files, before: [] }] : (sentCards.get(session.id) ?? [])
  })
  useEffect(() => {
    if (sent.length) sentCards.set(session.id, sent)
    else sentCards.delete(session.id)
  }, [session.id, sent])
  const nextSent = useRef(Math.max(0, ...sent.map((m) => m.id)) + 1)
  const followLatest = () => {
    // From a part away from the end (see readPart): the end is read again.
    readLatest(conversationFor(session))
    stick.current = true
    reading.current = []
    jump.current = null
    chatViews.set(session.id, { atEnd: true, from: null, index: -1, top: 0 })
    setAtEnd(true)
    setFrom(null)
    const el = listRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
    }
  }
  const onSent = (text: string, files: number) => {
    const before = items.filter((i) => i.kind === 'user').map((i) => i.id)
    // A message of the person's own brings the view back to the latest, wherever they were reading.
    followLatest()
    // Its place taken now, before any key goes to the agent: before what the agent then says of it.
    const order = nextNoted()
    setSent((list) => [...list, { id: nextSent.current++, text, files, before, order }])
  }
  const waiting = useMemo(() => unshownMessages(sent, items), [sent, items])
  const previousPrompt = () => {
    const pending = waiting.findLast((message) => !message.begun && !message.text.startsWith('[Oyakata:'))
    if (pending) return pending.text
    const last = items.findLast((item) => item.kind === 'user' && !item.text.startsWith('[Oyakata:'))
    return last?.kind === 'user' ? last.text : ''
  }
  useEffect(() => {
    if (waiting.length !== sent.length) setSent(waiting)
  }, [waiting, sent])
  // A /compact that has begun shows as a message of the person's, not as one waiting to be
  // taken: the conversation gets it only once the compaction is done.
  const compactionSince = useCompactionAskedSince(session.id)
  useEffect(() => {
    if (compactionSince !== null) setSent((list) => beginCompaction(list, compactionSince))
  }, [compactionSince, sent])
  const begun = useMemo(() => waiting.filter((m) => m.begun), [waiting])
  // The first message of a session just started waits for its agent to be ready (see
  // sendWhenReady): shown at once, as any message sent from the box is, until the conversation
  // has it.
  const firstWaiting = useSyncExternalStore(onFirstMessage, () => waitingFirstMessage(session.id) !== null)
  // Once the agent has not been busy for a few seconds, a message still not in the conversation
  // is not waiting any more. One that seems not to have arrived stays, said so, to be put back in
  // the box; the others (a command that records nothing) go. Not while the first message still
  // waits for the agent to start.
  const busy = status === 'working' || status === 'needs-approval'
  // Counted from when it was sent or the agent stopped, not from the conversation's latest line:
  // lines that go on coming (background work) would keep it waiting.
  const latestItems = useRef(items)
  latestItems.current = items
  const waitingCount = sent.filter((m) => !m.lost).length
  const queuedByStream = useStreamMessagesQueued(session.id)
  useEffect(() => {
    if (busy || firstWaiting || queuedByStream || !loaded || !waitingCount) return
    const timer = setTimeout(() => setSent((list) => list.flatMap((m) => (m.lost ? [m] : undelivered(m, latestItems.current) ? [{ ...m, lost: true }] : []))), SENT_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [busy, firstWaiting, loaded, queuedByStream, waitingCount])

  // Files and images waiting in the message box, added by dropping them anywhere on the chat
  // or pasting them into the box.
  const { attachments, loading: attachmentsLoading, error: attachmentsError, addFiles, addPaths, remove, discard } = useSessionAttachments(session.id, !chatTerminal().remote)
  const { dropping, handlers: dropHandlers } = useFileDrop(addFiles)
  // A file attached from a file's menu (the file tree, a path a terminal printed).
  useEffect(() => {
    const onAttach = (e: Event) => {
      const { sessionId, paths } = (e as CustomEvent<{ sessionId: string; paths: string[] }>).detail
      if (sessionId !== session.id) return
      addPaths(paths)
      document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(session.id)}"] .composer-box textarea`)?.focus()
    }
    window.addEventListener(ATTACH_EVENT, onAttach)
    return () => window.removeEventListener(ATTACH_EVENT, onAttach)
  }, [session.id, addPaths])

  // A turn seen working here stays open once it ends, folding only when the next one starts:
  // its reply may be being read, and folding it then took the text away mid-sentence. One that
  // ended before the chat was shown is folded as before.
  const [sawWorking, setSawWorking] = useState(busy)
  useEffect(() => {
    if (busy) setSawWorking(true)
  }, [busy])
  // The turns before the last one are worked out once, not on every line added (see shownConversation).
  const shownCache = useRef<ShownCache>({ items: [], shown: [] })
  const blocks = useMemo(() => shownConversation(shownItems, busy, shownCache.current, sawWorking, view), [shownItems, busy, sawWorking, view])
  // Older blocks came in before the first ones (readEarlier): the page moves down with the blocks
  // being read, so they stay on it, and in view (see keepView). Done as it is drawn: drawn first
  // with the page where it was, they would leave it, and the view would land on the older ones.
  const firstKeys = blocks.slice(0, 5).map(blockKey)
  const [drawnFirst, setDrawnFirst] = useState(firstKeys)
  if (firstKeys.join('\n') !== drawnFirst.join('\n')) {
    setDrawnFirst(firstKeys)
    const moved = drawnFirst.map((key, i) => blocks.findIndex((b) => blockKey(b) === key) - i).find((d) => d >= 0) ?? 0
    if (from !== null && moved > 0) setFrom(from + moved)
  }
  const todos = useMemo(() => latestTodos(items), [items])
  const plan = useMemo(() => {
    if (session.vendor !== 'claude') return
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item?.kind === 'tool' && item.plan) return item.plan
    }
  }, [items, session.vendor])
  const lastStart = Math.max(0, blocks.length - CHAT_WINDOW)
  const start = from === null ? lastStart : Math.min(from, lastStart)
  const end = Math.min(start + CHAT_WINDOW, blocks.length)
  const onPage = lastStart ? blocks.slice(start, end) : blocks
  const showEmpty = (items.length === 0 || !loaded) && !streamingText.length && !begun.length
  const showWorking = busy || compacting || streaming.compactingSince !== undefined
  const compactionError = streaming.compactionError
  const windowStart = (index: number) => Math.max(0, Math.min(lastStart, index - CHAT_OVERSCAN))
  const blockElement = (index: number) => listRef.current?.children[index + Number(beforeRef.current !== null)] as HTMLElement | undefined
  // The rows not drawn take the room they would: as measured when they were drawn, else estimated
  // (see chatHeights.ts). Worked out again as the window moves, with the rows measured meanwhile.
  const tops = useMemo(() => heights.tops(blocks, blockKey), [heights, blocks, listWidth, start, end])
  const spaceAbove = tops[start]!
  const spaceBelow = tops[blocks.length]! - tops[end]!
  const spaceHeight = (px: number, unreadPx = 0) => `calc(${px + unreadPx}px - var(--chat-row-gap))`
  // The rows on the page, measured for when they leave it (the gap after each included), and the
  // list's width, should it have changed. Not while the chat is hidden, which lays nothing out.
  const measureRows = (el: HTMLElement) => {
    const width = el.clientWidth
    if (!width) return
    if (heights.setWidth(width)) setListWidth(widthStep(width))
    if (showEmpty) return
    for (let i = 0; i < onPage.length; i++) {
      const row = blockElement(i)
      if (!row) break
      const next = row.nextElementSibling as HTMLElement | null
      heights.note(blockKey(onPage[i]!), next ? next.offsetTop - row.offsetTop : row.offsetHeight + (parseFloat(getComputedStyle(el).rowGap) || 0))
    }
  }

  // The parts of a long conversation not read take about the room they would, turn by turn (see
  // shared/chatOutline.ts): the scrollbar is the whole conversation's. Estimated for the list's width.
  const unread = useMemo(() => {
    if (!outline || !listWidth || !loaded) return null
    const tops = turnTops(outline, listWidth)
    const turns = outline.at.length
    // The turns before the items (the one they start in, too), and those from where they end.
    const first = before > 0 ? turnFrom(outline, before) : 0
    const last = after === null ? turns : turnFrom(outline, after)
    const above = tops[first]!
    const below = tops[turns]! - tops[last]!
    // A conversation too long to lay out whole: its parts not read take less room, alike.
    const scale = Math.min(1, UNREAD_MAX_PX / Math.max(1, above + below))
    return { tops, first, last, above: above * scale, below: below * scale, scale }
  }, [outline, listWidth, loaded, before, after])
  const unreadAbove = unread?.above ?? 0
  const unreadBelow = unread?.below ?? 0
  /**
   * Scrolled into a part not read (`y` px into the room it takes above the items, or below them):
   * the turn there is read, once the scrolling rests, and the view is put where it was in it.
   */
  const goToUnread = (where: 'above' | 'below', y: number) => {
    if (!unread || !outline) return
    const { tops, first, last, scale } = unread
    const estimated = (where === 'above' ? 0 : tops[last]!) + y / scale
    const turn = Math.max(where === 'above' ? 0 : last, Math.min(where === 'above' ? first - 1 : outline.at.length - 1, turnAtHeight(tops, estimated)))
    const at = outline.at[turn]
    if (at === undefined) return
    stick.current = false
    setAtEnd(false)
    reading.current = []
    landing.current = { at, inset: Math.max(0, (estimated - tops[turn]!) * scale) }
    if (goingTimer.current) clearTimeout(goingTimer.current)
    goingTimer.current = setTimeout(() => {
      goingTimer.current = null
      if (landing.current?.at !== at) return
      const c = conversationFor(session)
      void readPart(c, at)
      // Read meanwhile (what came after the items reached it): nothing to go to.
      if (c.partAt !== at) landing.current = null
    }, UNREAD_WAIT_MS)
  }
  /** In a part not read, and none of what is read in view: that part is gone to (see goToUnread). */
  const inUnread = (el: HTMLElement): boolean => {
    if (unreadAbove > 0 && el.scrollTop + el.clientHeight < unreadAbove) {
      goToUnread('above', el.scrollTop)
      return true
    }
    const belowStart = el.scrollHeight - unreadBelow
    if (unreadBelow > 0 && el.scrollTop > belowStart) {
      goToUnread('below', el.scrollTop - belowStart)
      return true
    }
    return false
  }
  // Gone to a part (see goToUnread): the view where it was scrolled to in it, once the turn is drawn.
  useLayoutEffect(() => {
    const want = landing.current
    const el = listRef.current
    if (!want || !el || !loaded || landed?.at !== want.at) return
    const key = landed.key
    const index = key ? blocks.findIndex((b) => blockKey(b) === key || (b.kind === 'turn-steps' && b.blocks.some((x) => blockKey(x) === key))) : -1
    if (index < 0) {
      landing.current = null
      return
    }
    if (index < start || index >= end) {
      setFrom(windowStart(index))
      return
    }
    const block = blockElement(index - start)
    if (!block) return
    landing.current = null
    el.scrollTop = block.offsetTop + Math.min(want.inset, Math.max(0, block.offsetHeight - 1))
    lastTop.current = el.scrollTop
    rememberView(noteReading(el))
  }, [landed, blocks, start, end, loaded])

  // When the conversation changes: the newest in view while following the end; else the block
  // being read where it was.
  const keepView = () => {
    const el = listRef.current
    if (!el) return
    measureRows(el)
    if (stick.current) {
      const top = el.scrollTop
      const bottom = Math.max(0, el.scrollHeight - el.clientHeight)
      if (Math.abs(bottom - top) >= 1) {
        el.scrollTop = bottom
        lastTop.current = el.scrollTop
      } else lastTop.current = top
      return
    }
    // A scrollbar drag can land in empty space. Once that part is drawn, put its estimated
    // first visible block in view using its actual position.
    const target = jump.current
    if (target && target.index >= start && target.index < end) {
      const block = blockElement(target.index - start)
      if (block) {
        jump.current = null
        el.scrollTop = target.inset === null ? 0 : block.offsetTop + Math.min(target.inset, Math.max(0, block.offsetHeight - 1))
        lastTop.current = el.scrollTop
        rememberView(noteReading(el))
        return
      }
    }
    // The first block read that is still on the page: one folded away gives way to the next.
    const at = reading.current.find((r) => r.el.isConnected)
    if (at) {
      const want = at.el.offsetTop - at.top
      if (Math.abs(el.scrollTop - want) > 1) {
        el.scrollTop = want
        lastTop.current = el.scrollTop
      }
    }
  }
  useLayoutEffect(keepView, [session.id, blocks, start, end, spaceAbove, spaceBelow, showEmpty, streamingText, begun, showWorking, compactionError, unreadAbove, unreadBelow])
  // What is read of a long conversation does not fill the view: what came before is read too (and
  // what comes after, in a part away from its end).
  useEffect(() => {
    const el = listRef.current
    // Going to a part not read (see goToUnread): not what is next to the items.
    if (!el || !loaded || readingFile || landing.current) return
    const unfilled = el.scrollHeight - unreadAbove - unreadBelow <= el.clientHeight + EARLIER_AT_PX
    if (earlier && start === 0 && (el.scrollTop < unreadAbove + EARLIER_AT_PX || unfilled)) void readEarlier(conversationFor(session))
    else if (later && end === blocks.length && (el.scrollHeight - unreadBelow - el.scrollTop - el.clientHeight < EARLIER_AT_PX || unfilled)) void readLater(conversationFor(session))
  }, [session, loaded, earlier, later, readingFile, start, end, blocks, unreadAbove, unreadBelow])
  // Shown again: back where it was read, when it was not following the end. Once the whole
  // conversation is in (a long one comes oldest first): looked for in part of it, the block read
  // was not there, and the view stayed days back.
  const restoredFor = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (restoredFor.current === session.id || !loaded || !blocks.length) return
    const el = listRef.current
    const was = chatViews.get(session.id)
    if (!el) return
    if (!was || was.atEnd) {
      restoredFor.current = session.id
      return
    }
    // The block itself (the blocks before it may have changed: a page loaded anew shows the rows
    // of its turns as they were folded then); by its place only for a view kept without one.
    const at = was.key ? blocks.findIndex((b) => blockKey(b) === was.key) : was.index >= 0 ? (was.from ?? start) + was.index : -1
    if (at >= 0 && at < blocks.length && (at < start || at >= end)) {
      setFrom(windowStart(at))
      return
    }
    const block = at >= start && at < end ? blockElement(at - start) : undefined
    restoredFor.current = session.id
    // Gone (or never found): the latest, not some other place far back.
    if (!block) return followLatest()
    el.scrollTop = block.offsetTop - was.top
    lastTop.current = el.scrollTop
    rememberView(noteReading(el))
  }, [session.id, loaded, blocks.length > 0, start, end])
  // A block that grows after it is drawn (a picture, a diagram, a row opened) keeps the view
  // where it was: at the end, or on the block being read. One watcher for the list, following its
  // blocks as they come and go: made anew on every render (each piece of a streamed reply), it
  // measured every block again each time, and the view was laid out once more for it.
  const keepViewNow = useRef(keepView)
  keepViewNow.current = keepView
  const watched = useRef<{ list: HTMLElement; stop: () => void } | null>(null)
  useEffect(() => {
    const el = listRef.current
    if (watched.current?.list === el) return
    watched.current?.stop()
    watched.current = null
    if (!el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => keepViewNow.current())
    const blockOf = (node: Node): node is Element => node instanceof Element && node !== beforeRef.current && node !== afterRef.current
    watch.observe(el, { box: 'border-box' })
    for (const child of el.children) if (blockOf(child)) watch.observe(child, { box: 'border-box' })
    const changes = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.removedNodes) if (node instanceof Element) watch.unobserve(node)
        for (const node of r.addedNodes) if (blockOf(node)) watch.observe(node, { box: 'border-box' })
      }
    })
    changes.observe(el, { childList: true })
    watched.current = {
      list: el,
      stop: () => {
        changes.disconnect()
        watch.disconnect()
      },
    }
  })
  // Let go of when taken off the page; put on it again (as React's strict mode does in development),
  // the effect above makes a new one.
  useEffect(
    () => () => {
      watched.current?.stop()
      watched.current = null
    },
    [],
  )
  // Where it was, for the next time it is shown.
  const rememberView = (index: number) => {
    const key = index >= 0 && onPage[index] ? blockKey(onPage[index]) : undefined
    chatViews.set(session.id, { atEnd: stick.current, from: start, index, top: reading.current[0]?.top ?? 0, ...(key ? { key } : {}) })
  }
  const noteReading = (el: HTMLElement) => {
    const seen: { el: HTMLElement; top: number }[] = []
    const above: { el: HTMLElement; top: number }[] = []
    const top = el.scrollTop
    const height = el.clientHeight
    const beforeCount = beforeRef.current ? 1 : 0
    for (let index = beforeCount; index < beforeCount + onPage.length; index++) {
      const c = el.children[index] as HTMLElement | undefined
      if (!c) break
      const at = { el: c, top: c.offsetTop - top }
      if (at.top + c.offsetHeight <= 0) {
        above.push(at)
        continue
      }
      seen.push(at)
      // Those in view, and a few below them.
      if (at.top > height && seen.length >= 10) break
    }
    // Then those above, nearest first: when all in view fold up into one row (the turn's
    // steps), its question above keeps the view where it was.
    reading.current = [...seen, ...above.slice(-40).reverse()]
    return seen.length ? above.length : above.length - 1
  }

  const readAtScroll = (el: HTMLElement) => {
    const first = blockElement(0)
    const last = blockElement(onPage.length - 1)
    if (!first || !last) return
    const top = el.scrollTop
    const bottom = afterRef.current?.offsetTop ?? last.offsetTop + last.offsetHeight
    const inBefore = start > 0 && top < first.offsetTop
    if (inBefore || (end < blocks.length && top >= bottom)) {
      // Where the view's top is among the rows, by their heights (`tops` counts from the first row).
      const y = inBefore ? tops[start]! - (first.offsetTop - top) : tops[end]! + (top - bottom)
      const index = top === 0 ? 0 : Math.max(0, Math.min(blocks.length - 1, rowAtHeight(tops, y)))
      reading.current = []
      jump.current = { index, inset: top === 0 ? null : Math.max(0, y - tops[index]!) }
      setFrom(windowStart(index))
      return
    }
    const index = noteReading(el)
    rememberView(index)
    const nearStart = start > 0 && index < CHAT_OVERSCAN / 2
    const nearEnd = end < blocks.length && index > CHAT_OVERSCAN && top + el.clientHeight * 2 > bottom
    if (nearStart || nearEnd) setFrom(windowStart(start + index))
    else if (from === null) setFrom(start)
  }

  useLayoutEffect(() => {
    const list = listRef.current
    if (!searchMatch || !list) return
    const { blockIndex } = searchMatch
    const key = `${searchMatch.itemId}\n${searchMatch.occurrence}`
    // In a part of a long conversation not read: that part is read, and the match is then here.
    // Not the one shown last, left there as the chat went back to the end: it is not gone back to.
    if (blockIndex < 0) {
      if (key === matchShown.current || searchMatch.at === undefined) return
      matchShown.current = key
      stick.current = false
      setAtEnd(false)
      void readPart(conversationFor(session), searchMatch.at)
      return
    }
    matchShown.current = key
    stick.current = false
    setAtEnd(false)
    if (blockIndex < start || blockIndex >= end) {
      setFrom(windowStart(blockIndex))
      return
    }
    const block = blockElement(blockIndex - start)
    const message = block?.matches('[data-chat-find-current]') ? block : block?.querySelector<HTMLElement>('[data-chat-find-current]')
    if (!message) return
    const range = rangeOfChatMatch(message, searchMatch)
    if (range && globalThis.CSS?.highlights) CSS.highlights.set('chat-find', new Highlight(range))
    const target = range?.getBoundingClientRect() ?? message.getBoundingClientRect()
    list.scrollTop += target.top - list.getBoundingClientRect().top - 44
    lastTop.current = list.scrollTop
    rememberView(noteReading(list))
    return () => { globalThis.CSS?.highlights?.delete('chat-find') }
  }, [searchMatch, start, end])

  return (
    <ChatLocation.Provider value={location}>
    <ReadWhole.Provider value={readWholeHere}>
    <SentNow.Provider value={steered.messages.size ? steered.messages : NO_STEERED_MESSAGES}>
    <Rewind.Provider value={rewind}>
    <FollowLatest.Provider value={followLatest}>
    <SenderOpener.Provider value={props.openSessionNamed ?? NO_SENDER}>
    <ChatFindTarget.Provider value={searchMatch?.itemId}>
    <div
      ref={chatRef}
      className={`chat${dropping ? ' dropping' : ''}`}
      // Esc here stops this session's agent, and a key that shows this session puts the keyboard in its box.
      data-session-id={session.id}
      {...dropHandlers}
    >
      {props.searchRequest && props.onCloseSearch ? (
        <ChatFind blocks={blocks} focusRequest={props.searchRequest} onMatch={setFound} outside={findOutside} onClose={() => {
          setFound(null)
          matchShown.current = null
          props.onCloseSearch?.()
          chatRef.current?.querySelector<HTMLTextAreaElement>('.composer-box textarea')?.focus()
        }} />
      ) : null}
      {((readingFile === 'earlier' && start === 0) || readingFile === 'part') && (
        <div className="chat-earlier-dock">
          <p className="chat-earlier" role="status">
            {readingFile === 'part' ? t('Loading the conversation…') : t('Loading earlier messages…')}
          </p>
        </div>
      )}
      <div
        className="chat-list"
        ref={listRef}
        role="log"
        aria-label={t('Conversation with {agent}', { agent: label })}
        onScroll={(e) => {
          const el = e.currentTarget
          if (!loaded || el.scrollTop === lastTop.current) return
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 60
          const movedUp = el.scrollTop < lastTop.current - 1
          lastTop.current = el.scrollTop
          // Far into a part not read (the scrollbar dragged there): that part, not the one next to what is read.
          if (inUnread(el)) return
          // Back to what is read before the part scrolled to came: it is not gone to.
          if (landing.current) {
            dropPart(conversationFor(session), landing.current.at)
            landing.current = null
          }
          if (earlier && start === 0 && el.scrollTop < unreadAbove + EARLIER_AT_PX) void readEarlier(conversationFor(session))
          if (later && end === blocks.length && el.scrollHeight - unreadBelow - el.scrollTop - el.clientHeight < EARLIER_AT_PX) void readLater(conversationFor(session))
          // Following the end and not moved up, yet not at it: what is there grew before this
          // scroll was heard of (a long conversation arriving, a picture laid out). On to the end.
          if (stick.current && !near && !movedUp) {
            el.scrollTop = el.scrollHeight
            lastTop.current = el.scrollTop
            return
          }
          // The end of a part away from the conversation's end is not its end: the view stays where
          // it is as what comes after is read below it.
          stick.current = near && !later
          setAtEnd(stick.current)
          if (stick.current) {
            // Back at the end: the older blocks leave the page again.
            reading.current = []
            chatViews.set(session.id, { atEnd: true, from: null, index: -1, top: 0 })
            if (from !== null) setFrom(null)
            return
          }
          readAtScroll(el)
        }}
      >
        {showEmpty ? (
          // The first message on its way: the agent is starting, not waiting to be written to.
          <p className="chat-empty">
            {firstWaiting ? t('Starting {agent}…', { agent: label }) : sent.length ? '' : loaded ? t('No messages yet. Write to {agent} below.', { agent: label }) : t('Loading the conversation…')}
          </p>
        ) : (
          <>
            {(start > 0 || unreadAbove > 0) && <div ref={beforeRef} className="chat-history-space" aria-hidden="true" style={{ height: spaceHeight(spaceAbove, unreadAbove) }} />}
            {onPage.map((block) => <ShownBlock key={blockKey(block)} block={block} language={currentLanguage()} />)}
            {(end < blocks.length || unreadBelow > 0) && <div ref={afterRef} className="chat-history-space" aria-hidden="true" style={{ height: spaceHeight(spaceBelow, unreadBelow) }} />}
          </>
        )}
        {begun.map((m) => (
          <ShownBlock key={`sent:${m.id}`} block={{ kind: 'user', id: `sent:${m.id}`, text: m.text, images: [] }} language={currentLanguage()} />
        ))}
        {streamingText.map((text, i) => (
          <div key={`streaming:${i}`} className="chat-streaming">
            <MessageText text={text} />
          </div>
        ))}
        {compactionError && (
          <p className="chat-empty" role="alert">{t('Could not compact the conversation: {error}', { error: t(compactionError) })}</p>
        )}
        {showWorking && (
          <WorkingRow
            items={items}
            asking={status === 'needs-approval'}
            compacting={compacting}
            compactingSince={streaming.compactingSince}
            compactFromHistory={session.vendor !== 'codex' || !chatOnly}
          />
        )}
      </div>
      {!atEnd && (
        <div className="chat-latest-dock">
          {readingFile === 'later' && (
            <p className="chat-earlier chat-later" role="status">
              {t('Loading later messages…')}
            </p>
          )}
          {/* Never takes the keyboard from the message box. */}
          <button className="chat-latest" aria-label={t('Jump to the latest')} title={t('Jump to the latest')} onMouseDown={(e) => e.preventDefault()} onClick={followLatest}>
            ↓
          </button>
        </div>
      )}
      <QuoteOffer listRef={listRef} chatRef={chatRef} enabled={RUNNING.includes(status)} onQuote={quote} />
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          {t('Drop to attach')}
        </div>
      )}
      {session.vendor === 'claude' && chatOnly && !chatTerminal().remote && <ChatTasks key={session.id} sessionId={session.id} />}
      {props.commandPreviews}
      <Composer
        session={session}
        status={status}
        sent={waiting.filter((m) => !m.begun)}
        previousPrompt={previousPrompt}
        onSent={onSent}
        onDropSent={(id) => setSent((list) => list.filter((m) => m.id !== id))}
        attachments={attachments}
        onAddFiles={addFiles}
        onAddPaths={addPaths}
        todos={todos}
        plan={plan}
        onRemoveAttachment={remove}
        onDiscardAttachments={discard}
        attachmentsLoading={attachmentsLoading}
        attachmentsError={attachmentsError}
        onShowTerminal={showTerminal}
        addQuote={addQuote}
      />
    </div>
    </ChatFindTarget.Provider>
    </SenderOpener.Provider>
    </FollowLatest.Provider>
    </Rewind.Provider>
    </SentNow.Provider>
    </ReadWhole.Provider>
    </ChatLocation.Provider>
  )
}

// Unsent text stays with its session across tabs, views and restarts in this app's local storage.
const DRAFTS_KEY = 'oyakata.chatDrafts'
const draftCarets = new Map<string, number>()
// A reservation can still be in flight when the session's composer is reopened.
const queueingDrafts = new Set<string>()
const queueingListeners = new Set<() => void>()
const subscribeQueueing = (listener: () => void) => {
  queueingListeners.add(listener)
  return () => { queueingListeners.delete(listener) }
}

function setDraftQueueing(sessionId: string, queueing: boolean): void {
  if (queueing) queueingDrafts.add(sessionId)
  else queueingDrafts.delete(sessionId)
  for (const listener of queueingListeners) listener()
}

function readDrafts(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function draftText(sessionId: string): string {
  const text = readDrafts()[sessionId]
  return typeof text === 'string' ? text : ''
}

/** A change to a session's saved draft, reflected in the composer that's showing it. */
const CHAT_DRAFT_EVENT = 'oyakata:chat-draft'
interface ChatDraftUpdate {
  sessionId: string
  caret?: number
  clearAttachments?: boolean
}

/**
 * Adds a message to the end of a session's chat draft, without sending it (a person reads it over
 * and sends it): its box shows it at once, or when it is next shown.
 */
export function addToChatDraft(sessionId: string, text: string): void {
  const now = draftText(sessionId)
  const value = now.trim() ? `${now.replace(/\s+$/, '')}\n\n${text}` : text
  saveDraftText(sessionId, value)
  if (value.trim()) draftCarets.set(sessionId, value.length)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId } }))
}

/** Adds a file and line reference at the draft's last caret, keeping the rest of the draft. */
export function insertChatReference(sessionId: string, reference: string): void {
  const text = draftText(sessionId)
  const at = Math.min(draftCarets.get(sessionId) ?? text.length, text.length)
  const before = text.slice(0, at)
  const after = text.slice(at)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const tail = after && !/^\s/.test(after) ? ' ' : ''
  const inserted = before + lead + reference + tail
  const caret = inserted.length
  saveDraftText(sessionId, inserted + after)
  draftCarets.set(sessionId, caret)
  window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId, caret } }))
}

function saveDraftText(sessionId: string, text: string): void {
  if (!text.trim()) draftCarets.delete(sessionId)
  try {
    const drafts = readDrafts()
    if (text.trim()) drafts[sessionId] = text
    else delete drafts[sessionId]
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts))
  } catch {
    // Storage can be full or unavailable; the draft then lasts only while the box is shown.
  }
}

/** The message box. Enter sends, Shift+Enter starts a new line. */
function Composer(props: {
  session: Session
  status: SessionStatus
  sent: readonly SentMessage[]
  previousPrompt: () => string
  onSent: (text: string, files: number) => void
  /** Takes a message off the list of those not shown yet. */
  onDropSent: (id: number) => void
  attachments: readonly PendingAttachment[]
  onAddFiles: (files: readonly File[]) => void
  onAddPaths: (paths: readonly string[]) => void
  /** The agent's latest checklist and written plan. */
  todos: readonly ChatTodo[] | null
  plan?: string
  onRemoveAttachment: (id: number) => void
  onDiscardAttachments: (files: readonly PendingAttachment[]) => void
  attachmentsError: boolean
  /** Files dropped or pasted that are still being read; sending waits for them. */
  attachmentsLoading: boolean
  /** Unset for a session with no terminal (Claude Code's stream mode). */
  onShowTerminal?: () => void
  /** Set by the box: adds a quote at the end of the draft and puts the cursor there, without sending. */
  addQuote: MutableRefObject<((quote: string) => void) | null>
}) {
  const { session, status } = props
  const [text, setTextState] = useState(() => draftText(session.id))
  const setText = (value: string) => {
    setTextState(value)
    saveDraftText(session.id, value)
  }
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const keepPasteInline = useRef(false)
  const running = RUNNING.includes(status)
  const label = vendorById(session.vendor).label
  const stoppedError = running ? undefined : chatTerminal().exitError(session.id)
  const approval = approvals.useApproval(session.id)
  const plan = approval?.plan === undefined ? props.plan : undefined
  const checklist = props.todos ?? []
  const showChecklist = checklist.length > 0 && (session.vendor === 'codex' || checklist.some((todo) => todo.status !== 'completed'))
  approvals.useChatShown(session.id)
  const codex = usesCodexAppServer(session) && !chatTerminal().remote
  const picker = usePicker(session, text, setText, ref, codex)
  const putInComposer = (value: string) => {
    setText(value)
    // The picker learns where the caret will be now, including in a window whose frames are held.
    picker.caretAt(value.length)
    requestAnimationFrame(() => {
      if (ref.current?.value !== value) return
      ref.current.focus()
      ref.current.setSelectionRange(value.length, value.length)
    })
  }
  const askCodexSideQuestion = chatTerminal().askCodexSideQuestion
  const localSide = session.vendor === 'codex' && !!askCodexSideQuestion
  const codexSideDraft = localSide && /^\/(?:side|btw)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const claudeSideDraft = session.vendor === 'claude' && /^\/btw(?:\s|$)/.test(text.trim())
  const [sideOpen, setSideOpen] = useState(false)
  const [sideText, setSideText] = useState('')
  const [sideReply, setSideReply] = useState<CodexSideReply>()
  const [sideError, setSideError] = useState<string>()
  const [sidePending, setSidePending] = useState(false)
  const sideRequest = useRef<string | null>(null)
  const cancelSide = useCallback(() => {
    if (sideRequest.current) chatTerminal().cancelCodexSideQuestion?.(session.id, sideRequest.current)
    sideRequest.current = null
  }, [session.id])
  useEffect(() => {
    setSideOpen(false)
    setSideText('')
    setSideReply(undefined)
    setSidePending(false)
    return cancelSide
  }, [session.vendorSessionId, cancelSide])

  const askSide = async (question: string) => {
    if (!askCodexSideQuestion || !question.trim() || sideRequest.current) return
    const id = crypto.randomUUID()
    sideRequest.current = id
    setSideReply(undefined)
    setSidePending(true)
    let reply: CodexSideReply
    try {
      reply = await askCodexSideQuestion(session, id, question)
    } catch {
      reply = { ok: false, error: 'failed' }
    }
    if (sideRequest.current !== id) return
    sideRequest.current = null
    setSidePending(false)
    setSideReply(reply)
  }
  const closeSide = () => {
    cancelSide()
    setSideOpen(false)
    setSideText('')
    setSideReply(undefined)
    setSidePending(false)
    ref.current?.focus()
  }
  const followUps = useCodexFollowUps(session.id, codex)
  const [followUpError, setFollowUpError] = useState(false)
  const queueing = useSyncExternalStore(subscribeQueueing, () => queueingDrafts.has(session.id))
  const [planMode, setPlanMode] = useState(false)
  const [planError, setPlanError] = useState<string>()
  const changingMode = useRef(false)
  const pickerCaretAt = picker.caretAt
  const rememberCaret = (box: HTMLTextAreaElement) => {
    if (!box.value.trim()) return
    draftCarets.set(session.id, box.selectionDirection === 'backward' ? box.selectionStart : box.selectionEnd)
  }
  useLayoutEffect(() => {
    const caret = draftCarets.get(session.id)
    if (caret === undefined) return
    ref.current?.setSelectionRange(caret, caret)
    pickerCaretAt(caret)
  }, [session.id, pickerCaretAt])
  useEffect(() => {
    if (!codex) return
    let live = true
    let changed = false
    const off = window.oyakata.onStreamEvent((id, event) => {
      if (id !== session.id || event.kind !== 'codex-plan-mode') return
      changed = true
      setPlanMode(event.enabled)
      setPlanError(event.error)
    })
    const offExit = window.oyakata.onExit((id) => {
      if (id !== session.id) return
      changed = true
      setPlanMode(false)
      setPlanError(undefined)
    })
    void window.oyakata.codexPlanMode(session.id).then(({ enabled }) => {
      if (live && !changed) setPlanMode(enabled)
    }).catch(() => {})
    return () => {
      live = false
      off()
      offExit()
    }
  }, [codex, session.id])
  // A message put in the draft from elsewhere (asking the agent to fix failing checks): shown, not sent.
  useEffect(() => {
    const put = (e: Event) => {
      const update = (e as CustomEvent<ChatDraftUpdate>).detail
      if (update.sessionId !== session.id) return
      const value = draftText(session.id)
      setTextState(value)
      if (update.clearAttachments) return
      const caret = update.caret ?? value.length
      pickerCaretAt(caret)
      requestAnimationFrame(() => {
        const box = ref.current
        if (!box || box.value !== value) return
        box.focus()
        box.setSelectionRange(caret, caret)
        if (update.caret === undefined) box.scrollTop = box.scrollHeight
      })
    }
    window.addEventListener(CHAT_DRAFT_EVENT, put)
    return () => window.removeEventListener(CHAT_DRAFT_EVENT, put)
  }, [session.id, pickerCaretAt])
  // Kept current after each render, so a quote is added to the draft as it is now.
  useEffect(() => {
    props.addQuote.current = (quote: string) => {
      const value = appendChatQuote(text, quote)
      setText(value)
      requestAnimationFrame(() => {
        const box = ref.current
        // Changed since (the frame can come late): what was done in the box is left as it is.
        if (!box || box.value !== value) return
        box.focus()
        box.setSelectionRange(value.length, value.length)
        box.scrollTop = box.scrollHeight
      })
    }
  })

  // A selector the agent opened in its terminal (a command's menu, a dialog) would take in
  // whatever is sent, so nothing is sent until it is answered there.
  const [selector, lookForSelector] = useTerminalSelector(session.id, session.vendor === 'codex', running && !runsChatOnly(session) && !approval && status !== 'needs-approval')
  const choosing = selector !== false

  const attachments = props.attachments
  const hasMessage = Boolean(text.trim()) || attachments.length > 0 || props.attachmentsLoading
  const chooseWorkingFolder = running && session.vendor === 'claude' && !runsChatOnly(session) && !hasMessage
    ? async () => {
      const before = draftText(session.id)
      const folder = await window.oyakata.pickFolder().catch(() => null)
      if (!folder || !ref.current || ref.current.disabled || draftText(session.id) !== before) return
      if (isNetworkPath(folder) || folder !== folder.trimEnd() || /[\x00-\x1f\x7f]/.test(folder)) {
        window.alert(t('Choose a local folder with a path the command can read.'))
        return
      }
      // The command takes the entire remainder of the line as the path, including spaces.
      putInComposer(`/add-dir ${folder}`)
    }
    : undefined
  const canSend = hasMessage && (!choosing || !!codexSideDraft)
  const showStatus = codex && attachments.length === 0 && text.trim() === '/status'
  const canQueue = codex && (status === 'working' || status === 'needs-approval') && canSend && !props.attachmentsLoading &&
    !showStatus && !isCodexPlanCommand(text, attachments.length) && !isCodexCompactCommand(text, attachments.length)
  const editFollowUp = async (edit: CodexFollowUpEdit) => {
    const ok = await window.oyakata.editCodexFollowUp(session.id, edit).catch(() => false)
    setFollowUpError(!ok)
    return ok
  }
  // Sent while a pasted image is still being saved: it goes once the file is in, with it.
  const [sendQueued, setSendQueued] = useState(false)
  const sending = useRef(false)
  const queueFollowUp = async () => {
    if (!canQueue || sending.current || queueingDrafts.has(session.id)) return
    setDraftQueueing(session.id, true)
    setSendQueued(false)
    try {
      const added = await sendWithAttachments(session.id, attachments, (prepared) =>
        editFollowUp({ kind: 'add', text, attachments: prepared }))
      if (!added) {
        setFollowUpError(true)
        return
      }
      const currentText = ref.current?.value ?? draftText(session.id)
      const current = draftFiles(session.id)
      props.onDiscardAttachments(attachments)
      if (currentText !== text || current.loading || current.files !== attachments) return
      // The draft that went into the queue may now be shown in a different composer.
      saveDraftText(session.id, '')
      window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId: session.id, clearAttachments: true } }))
    } catch {
      setFollowUpError(true)
    } finally {
      setDraftQueueing(session.id, false)
    }
  }
  // When the last message went to the agent, so steering can wait for it to arrive.
  const lastSentAt = useRef(0)
  // When steering last started, so a quick second press does not steer twice.
  const steeringSince = useRef(0)
  useEffect(() => {
    if (!sendQueued || props.attachmentsLoading || queueing) return
    setSendQueued(false)
    void send()
  })
  /**
   * Sends the box. True when it went to the agent. `anyway` sends it although a selector
   * seems to be waiting in the terminal, for when the screen was misread.
   */
  const send = async (anyway = false): Promise<boolean> => {
    // Looked at again now: a screen may have opened since the last look.
    if (sending.current || queueingDrafts.has(session.id) || !hasMessage) return false
    setSideError(undefined)
    if ((codexSideDraft || claudeSideDraft) && (attachments.length || props.attachmentsLoading)) {
      setSideError('Send a side question without attachments.')
      return false
    }
    if (codexSideDraft) {
      if (sideRequest.current) return false
      const question = codexSideDraft[1]?.trim() ?? ''
      setSideOpen(true)
      setSideText(question)
      setSideReply(undefined)
      setText('')
      if (question) void askSide(question)
      return false
    }
    if (claudeSideDraft && !props.onShowTerminal) {
      setSideError('Claude Code side questions are available in the terminal.')
      return false
    }
    if (!anyway && lookForSelector()) return false
    if (props.attachmentsLoading) {
      setSendQueued(true)
      return false
    }
    if (showStatus) {
      window.dispatchEvent(new CustomEvent(OPEN_CHIP_EVENT, { detail: { sessionId: session.id, which: 'context' } }))
      setText('')
      setFailed(false)
      return false
    }
    if (codex && isCodexPlanCommand(text, attachments.length)) {
      if (changingMode.current) return false
      changingMode.current = true
      void window.oyakata.codexPlanMode(session.id, true).then(({ enabled, error }) => {
        setPlanMode(enabled)
        setPlanError(error)
        if (!error && draftText(session.id) === text) setText('')
      }, () => setPlanError('Could not change plan mode.')).finally(() => { changingMode.current = false })
      return false
    }
    sending.current = true
    let accepted = false
    try {
      accepted = await sendWithAttachments(session.id, attachments, (prepared) =>
        chatTerminal().sendMessage(session.id, text, session.vendor, prepared))
    } catch {
      // A copy could not be opened or the session ended before the send arrived.
    } finally {
      sending.current = false
    }
    if (accepted) {
      setPlanError(undefined)
      lastSentAt.current = Date.now()
      // Codex's compaction is an operation on the conversation, not a message it will record.
      if (!claudeSideDraft && (session.vendor !== 'codex' || !runsChatOnly(session) || !isCodexCompactCommand(text, attachments.length))) {
        props.onSent(text.trim(), attachments.length)
      }
      // A command that opens the agent's own screen (a picker, a dialog) is answered in the terminal.
      if (picker.opensInTerminal(text)) props.onShowTerminal?.()
      if (draftText(session.id) === text) setText('')
      props.onDiscardAttachments(attachments)
      setFailed(false)
      return !claudeSideDraft
    }
    setFailed(true)
    return false
  }
  // The composer keeps files and long clipboard text with the draft until the user sends it.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (keepPasteInline.current) {
      keepPasteInline.current = false
      return
    }
    const files = Array.from(e.clipboardData.files)
    if (!files.length && !chatTerminal().remote) {
      const pasted = e.clipboardData.getData('text/plain')
      // A UTF-16 code unit encodes to at most three UTF-8 bytes.
      if (pasted.length >= Math.ceil(LARGE_PASTE_BYTES / 3) && pasted.length <= DRAFT_ATTACHMENT_MAX_BYTES) {
        const file = new File([pasted], 'pasted.txt', { type: 'text/plain' })
        if (file.size >= LARGE_PASTE_BYTES && file.size <= DRAFT_ATTACHMENT_MAX_BYTES) files.push(file)
      }
    }
    if (!files.length) return
    e.preventDefault()
    props.onAddFiles(files)
  }
  // Steering: Esc stops the agent's current step, and Claude Code then takes the queued
  // messages at once instead of after the step.
  const working = status === 'working'
  // Not while the conversation is compacted: Esc would stop the compaction.
  const compacting = useCompacting(session.id)
  // A message sent a moment ago may not be in the agent's queue yet: Esc then would stop the
  // step with nothing to take in, and the message would wait for the turn after all. Steering
  // waits until a fresh message has had time to arrive.
  const steer = () => {
    // One press for a quick second click: a second Esc would stop the turn the first brought in.
    if (Date.now() - steeringSince.current < STEER_AFTER_MS) return
    steeringSince.current = Date.now()
    const press = () => {
      // Pressed late (the message had to arrive first): only while the agent still works. If the
      // turn ended meanwhile, the agent takes the message in its next turn, and an Esc would stop that.
      if (chatTerminal().statusOf(session.id) !== 'working' || isCompacting(session.id)) return
      // The time is noted, so the interruption this causes shows as the message sent now.
      recordSteer(session.id)
      chatTerminal().sendEscape(session.id)
    }
    const wait = lastSentAt.current + STEER_AFTER_MS - Date.now()
    if (wait > 0) setTimeout(press, wait)
    else press()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker.onKeyDown(e)) return
    // Leave conversion keys with the input method, including Enter and the arrow keys.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v') keepPasteInline.current = e.shiftKey
    if (e.key === 'ArrowUp' && session.vendor === 'codex' && !chatTerminal().remote &&
        !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey &&
        e.currentTarget.value === '' && !attachments.length && !props.attachmentsLoading) {
      const prompt = props.previousPrompt()
      if (prompt) {
        e.preventDefault()
        setText(prompt)
      }
      return
    }
    if (e.key !== 'Enter') return
    const chord = e.ctrlKey || e.metaKey
    if (chord && e.shiftKey) {
      // Ctrl+Shift+Enter: the queued messages go now, whatever the box holds.
      e.preventDefault()
      if (working && props.sent.some((m) => !m.lost)) steer()
      return
    }
    if (e.shiftKey) return
    e.preventDefault()
    // Codex already steers a running turn on send. Other agents can need an explicit steer.
    void send().then((sent) => { if (sent && chord && working && !codex) steer() })
  }

  // A message that did not arrive goes back into the box, after anything typed since.
  const putBack = (m: SentMessage) => {
    setText(text.trim() ? `${text}\n${m.text}` : m.text)
    props.onDropSent(m.id)
    ref.current?.focus()
  }
  const firstQueued = props.sent.find((m) => !m.lost)

  return (
    <div className="composer">
      {approval?.questions?.length ? (
        <QuestionCard
          key={approval.id}
          sessionId={session.id}
          questions={approval.questions}
          label={label}
          streamApproval={approval.viaStream ? approval : undefined}
          onShowTerminal={props.onShowTerminal}
        />
      ) : approval?.plan !== undefined ? (
        <PlanCard
          key={approval.id}
          sessionId={session.id}
          plan={approval.plan}
          label={label}
          streamApproval={approval.viaStream ? approval : undefined}
          onShowTerminal={props.onShowTerminal}
        />
      ) : approval && !approval.answerInTerminal ? (
        <ApprovalCard key={approval.id} request={approval} label={label} onShowTerminal={props.onShowTerminal} />
      ) : (
        status === 'needs-approval' && (
          <div className="composer-note ask" role="status">
            <span>
              !{' '}
              {chatTerminal().remote
                ? t('{agent} is asking for your approval. Answer it on the computer.', { agent: label })
                : t('{agent} is asking for your approval. Answer it in the terminal.', { agent: label })}
            </span>
            {props.onShowTerminal && (
              <button className="mini" onClick={props.onShowTerminal}>
                {t('Show terminal')}
              </button>
            )}
          </div>
        )
      )}
      {typeof selector === 'object' ? (
        <TerminalModelChoice
          key={`${session.id}:${JSON.stringify(selector)}`}
          menu={selector}
          onPick={(number) => {
            const sent = chatTerminal().chooseCodexModel?.(session.id, selector, number) ?? false
            if (!sent) lookForSelector()
            return sent
          }}
          onShowTerminal={props.onShowTerminal}
        />
      ) : choosing && (
        <div className="composer-note ask" role="status">
          <span>! {t('Waiting for a choice in the terminal. Messages are not sent until you answer there.')}</span>
          {props.onShowTerminal && (
            <button className="mini" onClick={props.onShowTerminal}>
              {t('Show terminal')}
            </button>
          )}
          <button className="mini" disabled={!hasMessage} title={t('Sends the message although the terminal seems to be waiting')} onClick={() => send(true)}>
            {t('Send anyway')}
          </button>
        </div>
      )}
      {!running && chatTerminal().needsFolderTrust?.(session.id) && (
        <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
          <strong>{t('Do you trust the files in this folder?')}</strong>
          <code className="folder-trust-path">{session.cwd}</code>
          <span>{t('{agent} can run commands and tools set up in this folder (hooks and MCP servers). Trust it only if you know where it came from.', { agent: label })}</span>
          <button type="button" className="primary" onClick={() => chatTerminal().trustFolderAndStart?.(session)}>{t('Trust this folder')}</button>
        </div>
      )}
      {!running && status !== 'not-started' && !chatTerminal().needsFolderTrust?.(session.id) && (
        <div className="composer-note composer-stopped" role="status">
          <span>
            <span aria-hidden="true">■ </span>
            {t(status === 'exited' && !chatTerminal().remote
              ? '{agent} is not running. Click Restart above the chat.'
              : '{agent} is not running', { agent: label })}
          </span>
          {stoppedError && <pre className="composer-error">{t(stoppedError)}</pre>}
        </div>
      )}
      {failed && running && <div className="composer-note ask">{t('The message could not be sent. Try again in a moment.')}</div>}
      {(plan || showChecklist) && <TaskPanel plan={plan} todos={showChecklist ? checklist : []} latest={!!plan || session.vendor === 'codex'} />}
      {props.sent.length > 0 && (
        <ul className="chat-sent" aria-label={t('Sent messages')}>
          {props.sent.map((m) => (
            <li key={m.id} className={`chat-sent-card${m.lost ? ' lost' : ''}`}>
              <span className="chat-sent-state">{m.lost ? t('Not delivered?') : status === 'working' || status === 'needs-approval' ? t('Queued') : t('Sending…')}</span>
              <span className="chat-sent-text">{[m.files ? t('{count} attached', { count: m.files }) : '', m.text].filter(Boolean).join(' · ')}</span>
              {m.lost && (
                <>
                  <button type="button" className="mini" title={t('The conversation does not show this message. Puts it back in the box to send again.')} onClick={() => putBack(m)}>
                    {t('Put back in the box')}
                  </button>
                  <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => props.onDropSent(m.id)}>
                    ×
                  </button>
                </>
              )}
              {m === firstQueued && working && !compacting && (
                <button
                  type="button"
                  className="mini chat-sent-now"
                  title={t('Stops the current step, so the agent reads the queued messages now (Ctrl+Shift+Enter)')}
                  onClick={steer}
                >
                  {t('Send now')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {codex && planMode && <div className="composer-note" role="status">{t('Plan mode')}</div>}
      {codex && planError && <div className="composer-note ask" role="alert">{t(planError)}</div>}
      {codex && <CodexFollowUpList entries={followUps} sendDisabled={!running || status === 'needs-approval'} onEdit={editFollowUp} />}
      {codex && followUpError && <div className="composer-note ask" role="alert">{t('Could not update the queued follow-up.')}</div>}
      {props.attachmentsError && <div className="composer-note ask" role="status">{t('Some draft attachments could not be saved or removed.')}</div>}
      {sideError && <div className="composer-note ask" role="alert">{t(sideError)}</div>}
      {sideOpen && (
        <section className="side-question" aria-label={t('Side question')} onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          closeSide()
        }}>
          <header><strong>{t('Side question')}</strong><button type="button" className="mini" aria-label={t('Close side question')} onClick={closeSide}>×</button></header>
          <form onSubmit={(event) => { event.preventDefault(); void askSide(sideText) }}>
            <textarea
              aria-label={t('Ask a side question')}
              autoFocus
              rows={2}
              maxLength={8000}
              value={sideText}
              disabled={sidePending}
              onChange={(event) => setSideText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                void askSide(sideText)
              }}
            />
            <button type="submit" className="primary" disabled={sidePending || !sideText.trim()}>{t('Ask')}</button>
          </form>
          {sidePending && <p role="status">{t('Answering the side question…')}</p>}
          {sideReply?.ok && <MessageText text={sideReply.answer} />}
          {sideReply && !sideReply.ok && (
            <p role="alert">{t(sideReply.error === 'not-ready'
              ? 'Wait for Codex to save the conversation, then ask again.'
              : sideReply.error === 'stopped' ? 'The side question stopped.'
                : 'Could not answer the side question.')}</p>
          )}
        </section>
      )}
      <div className="composer-box">
        <PickerList picker={picker} />
        <AttachmentList attachments={attachments} onRemove={props.onRemoveAttachment} />
        {!chatTerminal().remote && (
        <PlusMenu
          includeFolders={picker.includeFolders}
          disabled={!running}
          onAttach={() => void window.oyakata.pickFiles().then(props.onAddPaths)}
          onAddFolder={chooseWorkingFolder}
          onInsert={(sigil) => {
            const value = text && !/\s$/.test(text) ? `${text} ${sigil}` : `${text}${sigil}`
            putInComposer(value)
          }}
        />
        )}
        <textarea
          ref={ref}
          dir="auto"
          rows={1}
          value={text}
          placeholder={!running ? t('{agent} is not running', { agent: label }) : working ? t('Add a message to the queue…') : t('Message {agent}…', { agent: label })}
          disabled={!running}
          aria-label={t('Message {agent}', { agent: label })}
          onChange={(e) => {
            rememberCaret(e.currentTarget)
            setText(e.target.value)
            setSideError(undefined)
            picker.onCaret()
          }}
          onSelect={(e) => {
            rememberCaret(e.currentTarget)
            picker.onCaret()
          }}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => { if (e.key.toLowerCase() === 'v') keepPasteInline.current = false }}
          onBlur={(e) => {
            keepPasteInline.current = false
            rememberCaret(e.currentTarget)
          }}
          onPaste={onPaste}
        />
        {canQueue && !codexSideDraft && !claudeSideDraft && <button className="mini" disabled={queueing} title={t('Queue for the next turn')} onClick={() => void queueFollowUp()}>{t('Queue')}</button>}
        {/* While the agent works and nothing is typed, the button stops its turn (Esc in the agent). */}
        {working && !hasMessage ? (
          <button className="primary send stop" onClick={() => chatTerminal().sendEscape(session.id)} aria-label={t('Stop')} title={t('Stops the current turn (Esc)')}>
            ■
          </button>
        ) : (
          <button className="primary send" disabled={!running || !canSend || queueing} onClick={() => send()} aria-label={t('Send')}>
            ↑
          </button>
        )}
      </div>
    </div>
  )
}

/** The minimum time between reads while terminal output keeps arriving. */
const SELECTOR_LOOK_MS = 600

/**
 * A terminal selector read off the screen while the agent runs without an approval card.
 * Returns its choices when known, a waiting flag otherwise, and a function that looks now.
 */
function useTerminalSelector(sessionId: string, codex: boolean, watching: boolean): [boolean | CodexModelSwitchMenu, () => boolean] {
  const [selector, setSelector] = useState<boolean | CodexModelSwitchMenu>(false)
  const terminal = chatTerminal()
  const lookNow = useCallback(() => {
    if (!watching || !terminal.onScreenChange) return false
    const lines = terminal.screenLines(sessionId)
    const menu = codex && terminal.chooseCodexModel && codexModelSwitchMenu(lines)
      ? codexModelSwitchMenu(terminal.screenLines(sessionId, 40, { currentScreen: true }))
      : null
    if (menu) {
      const key = JSON.stringify(menu)
      setSelector((previous) => typeof previous === 'object' && JSON.stringify(previous) === key ? previous : menu)
      return true
    }
    const open = selectorOpen(lines)
    setSelector(open)
    return open
  }, [codex, sessionId, terminal, watching])
  useEffect(() => {
    if (!watching || !terminal.onScreenChange) {
      setSelector(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastRead = 0
    const look = () => {
      timer = undefined
      lastRead = performance.now()
      lookNow()
    }
    const off = terminal.onScreenChange(sessionId, () => {
      timer ??= setTimeout(look, Math.max(0, SELECTOR_LOOK_MS - (performance.now() - lastRead)))
    })
    look()
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [lookNow, sessionId, terminal, watching])
  return [watching ? selector : false, lookNow]
}

function TerminalModelChoice(props: { menu: CodexModelSwitchMenu; onPick: (number: number) => boolean; onShowTerminal?: () => void }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const pick = (number: number) => {
    if (picked !== null) return
    if (props.onPick(number)) {
      setFailed(false)
      setPicked(number)
    } else setFailed(true)
  }
  return (
    <div className="question-card" role="group" aria-label={props.menu.title}>
      <span className="question-hint" dir="auto">{props.menu.title}</span>
      <div className="question-head">
        <span className="question-text" dir="auto">{props.menu.question}</span>
      </div>
      <div className="question-options">
        {props.menu.options.map((option) => (
          <button
            key={option.number}
            type="button"
            className={`question-option${picked === option.number ? ' on' : ''}`}
            disabled={picked !== null}
            onClick={() => pick(option.number)}
          >
            <span className="question-badge" aria-hidden>{picked === option.number ? '✓' : option.number}</span>
            <span className="question-option-words">
              <span className="question-option-label" dir="auto">{option.label}</span>
              {option.description && <span className="question-option-detail" dir="auto">{option.description}</span>}
            </span>
          </button>
        ))}
      </div>
      {failed && <div className="composer-note ask" role="status">{t('The answer could not be sent. Answer it in the terminal.')}</div>}
      {props.onShowTerminal && (
        <div className="approval-actions">
          <button className="link approval-terminal" onClick={props.onShowTerminal}>{t('Show terminal')}</button>
        </div>
      )}
    </div>
  )
}

const TODO_MARK: Record<ChatTodo['status'], string> = { completed: '✓', in_progress: '◐', pending: '○' }

/**
 * The latest plan and the agent's task list, above the message box.
 * Both use the same read-only disclosure.
 */
function TaskPanel(props: { plan?: string; todos: readonly ChatTodo[]; latest: boolean }) {
  const { plan, todos, latest } = props
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  return (
    <details className="task-panel">
      <summary>
        <span className="task-panel-title">{t(latest ? 'Latest plan' : 'Tasks')}</span>
        {todos.length > 0 && <span className="task-panel-count">{t('{done} of {all} done', { done, all: todos.length })}</span>}
        {now && <span className="task-panel-now">◐ {now.text}</span>}
      </summary>
      <div className="task-panel-body">
        {plan && <MessageText text={plan} />}
        {todos.length > 0 && (
          <ul className="task-list">
            {todos.map((todo, i) => (
              <li key={i} className={`task ${todo.status}`}>
                <span className="task-mark" aria-hidden>
                  {TODO_MARK[todo.status]}
                </span>
                <span className="task-text">{todo.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

/**
 * The agent's questions, answered from the chat by pressing the keys a person would in
 * the terminal's selector. The selector stays in the terminal; whichever is answered first
 * counts, and the card goes once the agent moves on.
 */
/** How long a picked answer shows as chosen before the card goes on: long enough to see, short enough to read as one motion. */
const PICK_SHOWN_MS = 200

function QuestionCard(props: {
  sessionId: string
  questions: readonly AskQuestion[]
  label: string
  /** The approval, when the stream asked it: answered through it, not by keys in a terminal. */
  streamApproval?: ApprovalRequest
  onShowTerminal?: () => void
}) {
  const { questions } = props
  const [selections, setSelections] = useState<AskSelection[]>(() => questions.map(() => ({ indices: [] })))
  const [sent, setSent] = useState(false)
  const [failed, setFailed] = useState(false)
  const choose = (qi: number, oi: number) =>
    setSelections((now) =>
      now.map((sel, i) => {
        if (i !== qi) return sel
        if (!questions[qi]?.multiSelect) return { ...sel, indices: [oi] }
        return { ...sel, indices: sel.indices.includes(oi) ? sel.indices.filter((x) => x !== oi) : [...sel.indices, oi].sort((a, b) => a - b) }
      }),
    )
  const setOther = (qi: number, other: string) => setSelections((now) => now.map((sel, i) => (i === qi ? { ...sel, other } : sel)))
  const followLatest = useContext(FollowLatest)
  const submit = (chosen: AskSelection[] = selections) => {
    followLatest()
    if (props.streamApproval) {
      setSent(true)
      void approvals.answer(props.streamApproval, { behavior: 'answer', selections: chosen }).then((ok) => {
        if (!ok) {
          setSent(false)
          setFailed(true)
        }
      })
      return
    }
    if (typeStepByStep(props.sessionId, askAnswerKeys(questions, chosen))) setSent(true)
    else setFailed(true)
  }
  // One question at a time, with the way to the others at its top.
  const [index, setIndex] = useState(0)
  const answeredAt = (sel: readonly AskSelection[], i: number) => (sel[i]?.indices.length ?? 0) > 0 || Boolean(sel[i]?.other?.trim())
  /** On from this question: the next one, or the first left unanswered, or the answers sent. */
  const goOn = (sel: AskSelection[]) => {
    if (index < questions.length - 1) return setIndex(index + 1)
    const open = questions.findIndex((_, i) => !answeredAt(sel, i))
    if (open === -1) submit(sel)
    else setIndex(open)
  }
  // An answer to pick, not marks to make: picking it shows it chosen, then goes on, with no button
  // to press after. Picked again meanwhile, it is taken back.
  const goingOn = useRef<{ timer: ReturnType<typeof setTimeout>; qi: number; oi: number } | null>(null)
  const stopGoingOn = () => {
    if (goingOn.current) clearTimeout(goingOn.current.timer)
    goingOn.current = null
  }
  useEffect(() => stopGoingOn, [])
  const pick = (qi: number, oi: number) => {
    if (questions[qi]?.multiSelect) return choose(qi, oi)
    const takenBack = goingOn.current?.qi === qi && goingOn.current.oi === oi
    stopGoingOn()
    const next = selections.map((s, i) => (i === qi ? { ...s, indices: takenBack ? [] : [oi] } : s))
    setSelections(next)
    if (takenBack) return
    const timer = setTimeout(() => {
      goingOn.current = null
      goOn(next)
    }, PICK_SHOWN_MS)
    goingOn.current = { timer, qi, oi }
  }
  // The question set aside, as Esc does in the terminal.
  const dismiss = () => {
    stopGoingOn()
    followLatest()
    setSent(true)
    if (props.streamApproval) void approvals.answer(props.streamApproval, { behavior: 'deny' }).then((ok) => !ok && setSent(false))
    else chatTerminal().sendEscape(props.sessionId)
  }
  const q = questions[index]!
  const qi = index
  const last = index === questions.length - 1
  // Marks to make, or words typed: a button goes on (on the last question, sends).
  const needsButton = q.multiSelect || Boolean(selections[qi]?.other?.trim())
  return (
    <div className="question-card" role="group" aria-label={t('{agent} asks you', { agent: props.label })}>
      <div className="question-head">
        <span className="question-text" dir="auto">{q.question}</span>
        {questions.length > 1 && (
          <span className="question-steps">
            <button className="question-step" aria-label={t('Previous question')} disabled={index === 0} onClick={() => setIndex(index - 1)}>
              ‹
            </button>
            {t('{n} of {all}', { n: index + 1, all: questions.length })}
            <button className="question-step" aria-label={t('Next question')} disabled={last} onClick={() => setIndex(index + 1)}>
              ›
            </button>
          </span>
        )}
        <button className="question-dismiss" aria-label={t('Dismiss')} title={t('Dismiss')} disabled={sent} onClick={dismiss}>
          ×
        </button>
      </div>
      {q.multiSelect && <div className="question-hint">{t('Choose any')}</div>}
      <div className="question-options">
        {q.options.map((o, oi) => {
          const on = selections[qi]?.indices.includes(oi) ?? false
          return (
            <button key={oi} type="button" className={`question-option${on ? ' on' : ''}`} aria-pressed={on} disabled={sent} onClick={() => pick(qi, oi)}>
              <span className="question-badge" aria-hidden>
                {on ? '✓' : oi + 1}
              </span>
              <span className="question-option-words">
                <span className="question-option-label" dir="auto">{o.label}</span>
                {o.description && <span className="question-option-detail" dir="auto">{o.description}</span>}
              </span>
            </button>
          )
        })}
      </div>
      <input
        className="question-other"
        dir="auto"
        placeholder={t('Something else…')}
        value={selections[qi]?.other ?? ''}
        disabled={sent}
        onChange={(e) => setOther(qi, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && answeredAt(selections, qi)) goOn(selections)
        }}
      />
      {failed && <div className="composer-note ask">{props.streamApproval ? t('The answer could not be sent.') : t('The answer could not be sent. Answer it in the terminal.')}</div>}
      <div className="approval-actions">
        {(needsButton || sent) && (
          <button className="primary" disabled={sent || !answeredAt(selections, qi)} onClick={() => goOn(selections)}>
            {sent ? t('Sent') : last ? t('Submit') : t('Next')}
          </button>
        )}
        {props.onShowTerminal && (
          <button className="link approval-terminal" onClick={props.onShowTerminal}>
            {t('Show terminal')}
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * The agent's plan, approved from the chat. The choices are read off the terminal's
 * selector, as their wording follows the user's settings; the one that sends the agent
 * back to planning takes the user's words.
 */
function PlanCard(props: {
  sessionId: string
  plan: string
  label: string
  /** The approval, when the stream asked it: its choices are the app's, answered through it. */
  streamApproval?: ApprovalRequest
  onShowTerminal?: () => void
}) {
  if (props.streamApproval) return <StreamPlanCard {...props} streamApproval={props.streamApproval} />
  return <TerminalPlanCard {...props} />
}

/** A plan asked in the stream mode: the choices Claude Code's own prompt offers, answered from here. */
function StreamPlanCard(props: { plan: string; label: string; streamApproval: ApprovalRequest }) {
  const [feedback, setFeedback] = useState(false)
  const [words, setWords] = useState('')
  const [sent, setSent] = useState(false)
  const followLatest = useContext(FollowLatest)
  const answer = (a: Extract<ApprovalAnswer, { behavior: 'plan' }>) => {
    followLatest()
    setSent(true)
    void approvals.answer(props.streamApproval, a).then((ok) => !ok && setSent(false))
  }
  return (
    <div className="approval plan-card" role="group" aria-label={t('{agent} asks to go ahead with its plan', { agent: props.label })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          ?
        </span>
        <span>{t('{agent} has a plan and asks to go ahead', { agent: props.label })}</span>
      </div>
      <div className="plan-text">
        <MessageText text={props.plan} />
      </div>
      {feedback ? (
        <div className="plan-feedback">
          <textarea value={words} rows={2} placeholder={t('What should change?')} onChange={(e) => setWords(e.target.value)} autoFocus />
          <div className="approval-actions">
            <button className="primary" disabled={sent || !words.trim()} onClick={() => answer({ behavior: 'plan', approve: false, feedback: words })}>
              {t('Send')}
            </button>
            <button className="mini" disabled={sent} onClick={() => setFeedback(false)}>
              {t('Back')}
            </button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          <button className="primary" disabled={sent} onClick={() => answer({ behavior: 'plan', approve: true, mode: 'acceptEdits' })}>
            {t('Yes, and auto-accept edits')}
          </button>
          <button className="mini" disabled={sent} onClick={() => answer({ behavior: 'plan', approve: true, mode: 'default' })}>
            {t('Yes, and manually approve edits')}
          </button>
          <button className="mini" disabled={sent} onClick={() => setFeedback(true)}>
            {t('No, keep planning')}
          </button>
        </div>
      )}
    </div>
  )
}

function TerminalPlanCard(props: { sessionId: string; plan: string; label: string; onShowTerminal?: () => void }) {
  const [choices, setChoices] = useState<{ number: number; label: string }[]>([])
  const [feedback, setFeedback] = useState<number | null>(null)
  const [words, setWords] = useState('')
  const [sent, setSent] = useState(false)
  useEffect(() => {
    // The selector appears a moment after the request; look for it for a few seconds.
    let tries = 0
    const timer = setInterval(() => {
      const found = screenChoices(chatTerminal().screenLines(props.sessionId))
      if (found.length || ++tries > 30) {
        setChoices(found)
        clearInterval(timer)
      }
    }, 200)
    return () => clearInterval(timer)
  }, [props.sessionId])
  const followLatest = useContext(FollowLatest)
  const press = (steps: KeyStep[]) => {
    followLatest()
    if (typeStepByStep(props.sessionId, steps)) setSent(true)
  }
  return (
    <div className="approval plan-card" role="group" aria-label={t('{agent} asks to go ahead with its plan', { agent: props.label })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          ?
        </span>
        <span>{t('{agent} has a plan and asks to go ahead', { agent: props.label })}</span>
      </div>
      <div className="plan-text">
        <MessageText text={props.plan} />
      </div>
      {feedback !== null ? (
        <div className="plan-feedback">
          <textarea value={words} rows={2} placeholder={t('What should change?')} onChange={(e) => setWords(e.target.value)} autoFocus />
          <div className="approval-actions">
            <button className="primary" disabled={sent || !words.trim()} onClick={() => press([{ raw: String(feedback) }, { text: words.trim() }, { raw: '\r' }])}>
              {t('Send')}
            </button>
            <button className="mini" disabled={sent} onClick={() => setFeedback(null)}>
              {t('Back')}
            </button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          {choices.length === 0 && <span className="composer-note">{t('Answer it in the terminal.')}</span>}
          {choices.map((c) => (
            <button
              key={c.number}
              className={c.number === 1 ? 'primary' : 'mini'}
              disabled={sent}
              onClick={() => (isFeedbackChoice(c.label) ? setFeedback(c.number) : press([{ raw: String(c.number) }]))}
            >
              {c.label}
            </button>
          ))}
          {props.onShowTerminal && (
            <button className="link approval-terminal" onClick={props.onShowTerminal}>
              {t('Show terminal')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * A permission prompt, answered from the chat through the agent's hook. Claude Code shows
 * the same prompt in its terminal, and whichever is answered first counts; Codex shows
 * its own only once the chat lets the question go (see main/approvals.ts).
 */
function ApprovalCard(props: { request: ApprovalRequest; label: string; onShowTerminal?: () => void }) {
  const { request, label } = props
  const [busy, setBusy] = useState(false)
  const followLatest = useContext(FollowLatest)
  const reply = (a: Parameters<typeof approvals.answer>[1]) => {
    followLatest()
    setBusy(true)
    void approvals.answer(request, a).finally(() => setBusy(false))
  }
  const oneLine = request.detail === request.summary
  const permissions = request.turnPermissions
  const permissionTitle = t('{agent} requests additional permissions', { agent: label })
  const detail = permissions
    ? [
        [
          ...(permissions.network ? [t('Network access')] : []),
          ...permissions.read.map((path) => t('Read access to {path}', { path })),
          ...permissions.write.map((path) => t('Write access to {path}', { path })),
        ].join('\n'),
        ...(request.detail ? [t('Reason: {reason}', { reason: request.detail })] : []),
      ].join('\n\n')
    : request.detail
  // The bold tool name sits inside the sentence, so the translated sentence is split at it.
  const [wantsBefore, wantsAfter] = t('{agent} wants to use {tool}', { agent: label, tool: '{tool}' }).split('{tool}')
  return (
    <div className="approval" role="alertdialog" aria-label={permissions ? permissionTitle : t('{agent} asks to use {tool}', { agent: label, tool: request.toolName })}>
      <div className="approval-head">
        <span className="approval-mark" aria-hidden>
          !
        </span>
        {permissions ? <b>{permissionTitle}</b> : <span>
          {wantsBefore}
          <b>{request.toolName}</b>
          {wantsAfter}
          {request.summary && !oneLine && <span className="approval-summary"> — {request.summary}</span>}
        </span>}
      </div>
      {detail && <pre className="approval-detail">{detail}</pre>}
      <div className="approval-actions">
        <button className="primary" disabled={busy} onClick={() => reply({ behavior: 'allow' })}>
          {permissions ? t('Allow for this turn') : t('Yes')}
        </button>
        {request.suggestions.map((s, i) => (
          <button key={i} className="mini" disabled={busy} onClick={() => reply({ behavior: 'allow', suggestion: i })}>
            {t(s.label)}
          </button>
        ))}
        <button className="mini" disabled={busy} onClick={() => reply({ behavior: 'deny' })}>
          {t('No')}
        </button>
        {props.onShowTerminal && (
          <button className="link approval-terminal" onClick={props.onShowTerminal}>
            {t('Show terminal')}
          </button>
        )}
      </div>
    </div>
  )
}
