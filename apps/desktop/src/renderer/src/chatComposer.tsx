// The chat's message box: what is typed, sent, queued or steered in, with the files attached, the
// command picker and the cards for what the agent asks.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type MutableRefObject } from 'react'
import {
  acpForksChat,
  parsePlace,
  keysForPlatform,
  appendChatQuote,
  codexGoalCommand,
  formatChatQuote,
  replyExcerpt,
  withReply,
  isCodexCompactCommand,
  isCodexPlanCommand,
  isNetworkPath,
  pictureGoesByPath,
  howFolderIsAdded,
  runsChatOnly,
  usableProjectFolder,
  usesClaudeStream,
  CHAT_IMAGE_MAX_BYTES,
  knownCommandIn,
  MOBILE_MAX_PHOTOS,
  sendWhileWorking,
  takesMessagesInTurn,
  saysOpenElsewhere,
  usesAcp,
  usesCodexAppServer,
  vendorById,
  folderToTrust,
  vendorProgram,
  type AgentGoal,
  type ChatAttachment,
  type ChatTodo,
  type CodexGoalChange,
  type SentMessage,
  type Session,
  type SessionStatus,
} from '@oyakata/core'
import { DRAFT_ATTACHMENT_MAX_BYTES, type CodexFollowUpEdit, type CodexSideReply, type RefusedFolder } from '../../shared/api'
import * as approvals from './approvals'
import { ApiKeyNote } from './apiKeyNote'
import { ScheduleHereCard, useScheduleHereAsk } from './scheduleHereCard'
import { SecretCard } from './secretCard'
import { useSecretRequest } from './secrets'
import { BrowserAccessCard } from './browserAccessCard'
import { useBrowserAccess } from './browserAccess'
import { AttachmentList, type PendingAttachment } from './attachments'
import { ChatLocation } from './chatContexts'
import { openFile } from './files'
import { useFilesThere } from './filesThere'
import { ApprovalCard, PlanCard, QuestionCard, TaskPanel, TerminalModelChoice, useTerminalSelector } from './chatCards'
import { CHAT_DRAFT_EVENT, draftCaret, draftReply, draftText, isDraftQueueing, isReplyLocked, saveDraftReply, saveDraftText, setDraftCaret, setDraftQueueing, setDraftSending, subscribeQueueing, type ChatDraftUpdate } from './chatDraft'
import { CopyTextButton, MessageText } from './chatMarkdown'
import { chatTerminal, FORK_CHAT_EVENT, OPEN_CHIP_EVENT, phoneCan } from './chatTerminal'
import { CodexFollowUpList, useCodexFollowUps } from './codexFollowUps'
import { GoalRow, useCodexGoal, type GoalActions } from './chatGoal'
import { isCompacting, useCompacting } from './compacting'
import { reconnectingWords, useReconnecting } from './reconnecting'
import { PhotoButton, PickerList, PlusMenu, usePicker } from './composerPicker'
import { draftFiles, sendWithAttachments } from './draftAttachments'
import { useHalfPane } from './halfPane'
import { FolderTrustPath, FolderTrustQuestion, trustWords } from './folderTrustPath'
import { FolderTrustWait } from './folderTrustWait'
import { t } from './i18n'
import { whyNotStarted } from './ownWords'
import { noteAddedFolder } from './addedFolders'
import { ADD_FOLDER_EVENT, type AddFolderRequest } from './paneLocation'
import { dropPromptSuggestion, usePromptSuggestion } from './promptSuggestions'
import { useAgentInfo } from './agents'
import { McpPanel } from './mcpPanel'
import { SIDE_HISTORY_MAX, SIDE_QUESTION_EVENT, sideQuestionText, sideQuote, sideTextMax, type SideAsked, type SideQuestionRequest } from './sideQuestion'
import { changeHeld, heldOf, keepWhileChanging, releaseByHand, releaseFirstOnly, useQueuePaused, type HeldMessage } from './heldMessages'
import { cancelLimitContinuation } from './usageLimit'
import { QueuedMessageRows } from './queuedMessageRows'
import { WaitingMessageRows } from './waitingMessageRows'
import { recordSteer } from './steers'
import { useFollowUps } from './followUpsChoice'
import { forgetUnsent, onFirstMessage, unsentFirstMessage, waitingFirstMessage } from './firstMessages'
import { useSendWithModifierEnter } from './sendKeyChoice'

export const RUNNING: readonly SessionStatus[] = ['running', 'working', 'needs-approval', 'waiting', 'background', 'quiet']

/** Long clipboard text is kept as a file rather than added to the prompt. */
const LARGE_PASTE_BYTES = 32 * 1024

/**
 * After a message is handed over, time for it to reach the queue of an agent that takes one turn
 * at a time, before Esc steers it in.
 */
const STEER_AFTER_MS = 1500

/**
 * The same words entered again this soon, with nothing typed in the box since, are the message that
 * just went coming back, not a second one: an input method can put the words it committed back in
 * the box as the box is emptied, and the next Enter would send them again. Kept per session, so a
 * box drawn anew meanwhile knows it too. Words typed again (a second "yes") go as usual.
 */
const SAME_WORDS_AGAIN_MS = 2000
const lastWordsSent = new Map<string, { words: string; at: number; typed: boolean }>()
/** Keys pressed with no other: they type nothing. */
const BARE_MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta'])

/**
 * Something typed or pasted in a session's box since its last message went, or words the person
 * put back there (a queued message taken back, one that seems not delivered): those go when sent.
 */
function typedInBox(sessionId: string): void {
  const last = lastWordsSent.get(sessionId)
  if (last) last.typed = true
}

/**
 * Whether the cursor, with nothing selected, is on the first line the box shows. A long line wraps,
 * so the text before the cursor is laid out in a copy of the box to see how many lines it takes.
 */
function onFirstLine(box: HTMLTextAreaElement): boolean {
  if (box.selectionStart !== box.selectionEnd) return false
  const before = box.value.slice(0, box.selectionStart)
  if (before.includes('\n')) return false
  const copy = box.cloneNode() as HTMLTextAreaElement
  Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', overflow: 'hidden', width: `${box.clientWidth}px`, height: '0', minHeight: '0', fieldSizing: 'fixed' })
  box.parentElement?.append(copy)
  copy.value = 'x'
  const oneLine = copy.scrollHeight
  copy.value = before
  const first = copy.scrollHeight <= oneLine
  copy.remove()
  return first
}

/** What a quote's one line shows of it. */
const firstLine = (quote: string) => quote.split('\n').find((line) => line.trim())

/** The message box. Enter sends, Shift+Enter starts a new line. */
export function Composer(props: {
  agentMissing?: boolean
  /** The pane says that the conversation has no record and starts a new one: Restart would not help. */
  conversationGone?: boolean
  /** Goes on in a copy of the conversation, which another program has open. */
  onContinueInCopy?: () => void
  /** Set when the agent of the machine it was moved to gave no answer yet: opens the choice of where the chat works. */
  onMoveBack?: () => void
  session: Session
  status: SessionStatus
  sent: readonly SentMessage[]
  previousPrompt: () => string
  onSent: (text: string, files: number) => void
  /** Takes a message off the list of those not shown yet. */
  onDropSent: (id: number) => void
  /** Messages kept back while the agent works (Claude Code cannot take one back once it has it). */
  held: readonly HeldMessage[]
  onHold: (text: string, attachments: readonly ChatAttachment[]) => void
  onDropHeld: (id: number) => void
  /** Hands the held messages to the agent now: all of them, or the first `count`. */
  onReleaseHeld: (count?: number) => Promise<void>
  attachments: readonly PendingAttachment[]
  onAddFiles: (files: readonly File[]) => void
  onAddPaths: (paths: readonly string[]) => void
  /** The agent's latest checklist and written plan. */
  todos: readonly ChatTodo[] | null
  plan?: string
  /** The goal Claude Code's conversation records (/goal); Codex's comes from its app-server. */
  goal: AgentGoal | null
  onRemoveAttachment: (id: number) => void
  onDiscardAttachments: (files: readonly PendingAttachment[]) => void
  attachmentsError: boolean
  /** A folder was left out, as the session is on another machine. */
  refusedFolder?: RefusedFolder
  /** On a phone: why a photo was left out (see chat.tsx), when one was. */
  photoNote?: string
  /** On a phone: a photo or file could not be sent to the computer. */
  photoLost?: boolean
  /** A pasted file was left out for being too large to attach. */
  attachmentsTooLarge: boolean
  /** Files dropped or pasted that are still being read; sending waits for them. */
  attachmentsLoading: boolean
  /** Unset for a session with no terminal (Claude Code's stream mode). */
  onShowTerminal?: () => void
  /** Set by the box: adds a quote at the end of the draft and puts the cursor there, without sending. */
  addQuote: MutableRefObject<((quote: string) => void) | null>
  /** Set by the box: the next message replies to this sent one. */
  startReply: MutableRefObject<((sent: string) => void) | null>
}) {
  const { session, status } = props
  const [text, setTextState] = useState(() => draftText(session.id))
  const setText = (value: string) => {
    setTextState(value)
    saveDraftText(session.id, value)
  }
  /** The words quoted by the reply being written, or ''. */
  const reply = useSyncExternalStore(subscribeQueueing, () => draftReply(session.id))
  const setReply = (excerpt: string) => saveDraftReply(session.id, excerpt)
  const replyLocked = useSyncExternalStore(subscribeQueueing, () => isReplyLocked(session.id))
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  useHalfPane(ref)
  const keepPasteInline = useRef(false)
  // From a phone there is no Restart to press: a message starts a session that is not running.
  const startsIt = !props.agentMissing && chatTerminal().remote === true && phoneCan('start-stopped') && (status === 'not-started' || status === 'exited')
  const running = RUNNING.includes(status) || startsIt
  const firstUnsent = useSyncExternalStore(onFirstMessage, () => unsentFirstMessage(session.id) !== null)
  const label = vendorById(session.vendor).label
  // An agent that said in its hello that it takes no images (see acpPromptImages).
  const agentInfo = useAgentInfo(session.id)
  const noImages = agentInfo?.images === false
  // A picture over the size the app puts in a message goes by its path: said before it is sent.
  const pictureMb = CHAT_IMAGE_MAX_BYTES / 1024 / 1024
  const goesByPath = (a: PendingAttachment) => !noImages && a.image && a.size !== undefined && pictureGoesByPath(session, a.size)
  const pictureWarning = (a: PendingAttachment) => goesByPath(a) ? t('Over {size} MB: {agent} gets its file path, not the picture', { size: pictureMb, agent: label }) : undefined
  // Why it ended comes after the status saying that it did: drawn again when it comes.
  const [, setEndings] = useState(0)
  useEffect(() => {
    if (chatTerminal().remote) return
    return window.oyakata.onExit((id) => {
      if (id === session.id) setEndings((n) => n + 1)
    })
  }, [session.id])
  const reconnecting = useReconnecting(session.id)
  const stoppedError = running ? undefined : chatTerminal().exitError(session.id)
  const openElsewhere = !!stoppedError && saysOpenElsewhere(session.vendor, stoppedError)
  const approval = approvals.useApproval(session.id, status === 'needs-approval')
  const justAnswered = approvals.useJustAnswered(session.id)
  const secretRequest = useSecretRequest(session.id)
  const scheduleAsk = useScheduleHereAsk(session.id)
  const browserAccess = useBrowserAccess(session.id)
  const plan = approval?.plan === undefined ? props.plan : undefined
  const checklist = props.todos ?? []
  const showChecklist = checklist.length > 0 && (session.vendor === 'codex' || checklist.some((todo) => todo.status !== 'completed'))
  approvals.useChatShown(session.id)
  const codex = usesCodexAppServer(session) && !chatTerminal().remote
  const trustFolder = chatTerminal().waitsForTrustOf?.(session.id)
  const picker = usePicker(session, text, setText, ref, codex)
  const putInComposer = (value: string, caret = value.length) => {
    typedInBox(session.id)
    setText(value)
    // The picker learns where the caret will be now, including in a window whose frames are held.
    picker.caretAt(caret)
    requestAnimationFrame(() => {
      if (ref.current?.value !== value) return
      ref.current.focus()
      ref.current.setSelectionRange(caret, caret)
    })
  }
  // A queued message taken back to be changed: it leaves the queue, and goes in front of anything
  // typed since, with the cursor at its end.
  const takeBackHeld = (m: HeldMessage) => {
    props.onDropHeld(m.id)
    putInComposer(text.trim() ? `${m.text}\n${text}` : m.text, m.text.length)
    // Its files go back into the box with it, from the copies made as it was kept.
    if (m.attachments?.length) props.onAddPaths(m.attachments.map((a) => a.path))
  }
  const askCodexSideQuestion = chatTerminal().askCodexSideQuestion
  // Claude Code answers a side question in a copy of the conversation when it runs as a chat; with a
  // terminal it answers on its own screen.
  const claudeChatSide = session.vendor === 'claude' && runsChatOnly(session) && !!askCodexSideQuestion
  const acpSide = usesAcp(session) && acpForksChat(session.vendor) && !!askCodexSideQuestion && !!session.vendorSessionId
  const hasSide = (session.vendor === 'codex' && !!askCodexSideQuestion) || claudeChatSide || acpSide
  const codexSideDraft = hasSide && (claudeChatSide || acpSide ? /^\/btw(?:\s+([\s\S]*))?$/ : /^\/(?:side|btw)(?:\s+([\s\S]*))?$/).exec(text.trim())
  const claudeSideDraft = session.vendor === 'claude' && !claudeChatSide && /^\/btw(?:\s|$)/.test(text.trim())
  // /mcp in a Claude chat with no terminal shows how its MCP servers stand, over the box; with a terminal
  // the agent opens its own screen.
  const mcpDraft = session.vendor === 'claude' && runsChatOnly(session) && typeof window.oyakata?.streamMcp === 'function' && /^\/mcp\s*$/.test(text.trim())
  const [mcpOpen, setMcpOpen] = useState(false)
  const [sideOpen, setSideOpen] = useState(false)
  const [sideText, setSideText] = useState('')
  /** The part of a reply the question is about, shown in a line over its box. */
  const [quoted, setQuoted] = useState('')
  /** What is being asked now. */
  const [sideAsked, setSideAsked] = useState<SideAsked>()
  const [sideReply, setSideReply] = useState<CodexSideReply>()
  const [sideError, setSideError] = useState<string>()
  /** The command typed that this agent has not got: it was not sent, and the words stay in the box. */
  const [missingCommand, setMissingCommand] = useState<string>()
  useEffect(() => setMissingCommand(undefined), [text])
  const [sidePending, setSidePending] = useState(false)
  const sideRequest = useRef<string | null>(null)
  const cancelSide = useCallback(() => {
    if (sideRequest.current) chatTerminal().cancelCodexSideQuestion?.(session.id, sideRequest.current)
    sideRequest.current = null
  }, [session.id])
  // The answers given so far, to step back through (kept while the chat is shown, and when the frame
  // is closed and opened again), and which of them is shown (none: the latest).
  const [sideHistory, setSideHistory] = useState<(SideAsked & { answer: string })[]>([])
  const [sideBack, setSideBack] = useState<number | null>(null)
  useEffect(() => {
    setSideOpen(false)
    setSideText('')
    setQuoted('')
    setSideReply(undefined)
    setSidePending(false)
    setSideHistory([])
    setSideBack(null)
    return cancelSide
  }, [session.vendorSessionId, cancelSide])
  // The shortcut and the offer beside a selected reply open the frame (see sideQuestion.ts), or say there is none.
  const sideAvailable = useRef(false)
  sideAvailable.current = hasSide
  useEffect(() => {
    const open = (e: Event) => {
      const { sessionId, quote } = (e as CustomEvent<SideQuestionRequest>).detail
      if (sessionId !== session.id) return
      if (!sideAvailable.current) {
        setSideError('Side chat is not available with this agent.')
        setTimeout(() => setSideError((now) => (now === 'Side chat is not available with this agent.' ? undefined : now)), 5000)
        return
      }
      setSideError(undefined)
      setSideOpen(true)
      if (quote) setQuoted(sideQuote(quote))
      setSideBack(null)
      requestAnimationFrame(() => sideBox.current?.focus())
    }
    window.addEventListener(SIDE_QUESTION_EVENT, open)
    return () => window.removeEventListener(SIDE_QUESTION_EVENT, open)
  }, [session.id])
  const sideBox = useRef<HTMLTextAreaElement>(null)
  useHalfPane(sideBox, sideOpen)

  const askSide = async (asked: SideAsked) => {
    if (!askCodexSideQuestion || !asked.text.trim() || sideRequest.current) return
    const id = crypto.randomUUID()
    sideRequest.current = id
    setSideReply(undefined)
    setSideBack(null)
    setSidePending(true)
    setSideAsked(asked)
    let reply: CodexSideReply
    try {
      reply = await askCodexSideQuestion(session, id, sideQuestionText(asked))
    } catch {
      reply = { ok: false, error: 'failed' }
    }
    if (sideRequest.current !== id) return
    sideRequest.current = null
    setSidePending(false)
    setSideReply(reply)
    if (reply.ok) return setSideHistory((now) => [...now, { ...asked, answer: reply.answer }].slice(-SIDE_HISTORY_MAX))
    // Not answered: what was asked goes back in the box, to ask again, unless something else is typed there by now.
    if (sideBox.current?.value) return
    setSideText(asked.text)
    setQuoted((now) => now || asked.quote)
  }
  /** Asks what is typed in the frame's box, which is then empty for the next question. */
  const askTyped = () => {
    if (!sideText.trim() || sideRequest.current) return
    setSideText('')
    setQuoted('')
    void askSide({ quote: quoted, text: sideText })
  }
  const closeSide = () => {
    cancelSide()
    setSideOpen(false)
    setSideText('')
    setQuoted('')
    setSideReply(undefined)
    setSidePending(false)
    setSideBack(null)
    ref.current?.focus()
  }
  // The answer shown: one stepped back to, or the one just given.
  const sideShown = sideBack !== null ? sideHistory[sideBack] : sideReply?.ok ? sideHistory[sideHistory.length - 1] : undefined
  /** The question over it, or over the wait for its answer. */
  const sideHeading = sideShown ?? (sidePending ? sideAsked : undefined)
  const sideShownAt = sideBack ?? (sideReply?.ok ? sideHistory.length - 1 : sideHistory.length)
  const stepSide = (delta: -1 | 1) => {
    const to = sideShownAt + delta
    if (to < 0 || to >= sideHistory.length) return
    setSideBack(to === sideHistory.length - 1 && sideReply?.ok ? null : to)
  }
  const followUps = useCodexFollowUps(session.id, codex)
  const queuePaused = useQueuePaused(session.id)
  const [followUpError, setFollowUpError] = useState(false)
  const codexGoal = useCodexGoal(session.id, codex)
  const goal = codex ? codexGoal : session.vendor === 'claude' ? props.goal : null
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalError, setGoalError] = useState<string>()
  const hasGoal = !!goal
  useEffect(() => {
    if (!hasGoal) setEditingGoal(false)
  }, [hasGoal])
  const changeGoal = async (change: CodexGoalChange): Promise<boolean> => {
    const error = await window.oyakata.changeCodexGoal(session.id, change).catch(() => 'Could not change the goal.')
    setGoalError(error)
    return !error
  }
  // Claude Code takes its /goal as it takes a message, while it works too: it reads it once the turn
  // under way ends, before its goal would have it go on. Not kept back by the app, then.
  const sendGoalCommand = async (command: string): Promise<boolean> => {
    const ok = (await Promise.resolve(chatTerminal().sendMessage(session.id, command, session.vendor, [])).catch(() => false)) !== false
    setGoalError(ok ? undefined : 'Could not change the goal.')
    if (ok) props.onSent(command, 0)
    return ok
  }
  const goalActions: GoalActions = codex
    ? {
        pause: () => void changeGoal({ kind: 'pause' }),
        resume: () => void changeGoal({ kind: 'resume' }),
        save: (objective) => changeGoal({ kind: 'edit', objective }),
        clear: () => void changeGoal({ kind: 'clear' }),
      }
    : { save: (objective) => sendGoalCommand(`/goal ${objective}`), clear: () => void sendGoalCommand('/goal clear') }
  const queueing = useSyncExternalStore(subscribeQueueing, () => isDraftQueueing(session.id))
  const [planMode, setPlanMode] = useState(false)
  const [planError, setPlanError] = useState<string>()
  const changingMode = useRef(false)
  const pickerCaretAt = picker.caretAt
  const rememberCaret = (box: HTMLTextAreaElement) => {
    if (!box.value.trim()) return
    setDraftCaret(session.id, box.selectionDirection === 'backward' ? box.selectionStart : box.selectionEnd)
  }
  useLayoutEffect(() => {
    const caret = draftCaret(session.id)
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
      typedInBox(session.id)
      setTextState(value)
      if (update.sent) setFailed(false)
      if (update.clearAttachments || update.wordsOnly) return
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
    props.startReply.current = (sent: string) => {
      if (isReplyLocked(session.id)) return
      setReply(replyExcerpt(sent))
      ref.current?.focus()
    }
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
  const chatAt = useContext(ChatLocation)
  // What Claude Code predicts is sent next: shown faintly in the empty box, taken with Tab or →.
  const predicted = usePromptSuggestion(session.id)
  const filesGoing = useFilesThere(session.id)
  const suggestion = predicted && !text && running && status !== 'working' && !attachments.length ? predicted : ''
  const hasMessage = Boolean(text.trim()) || attachments.length > 0 || props.attachmentsLoading
  // A chat with no terminal takes the folder as it runs; a terminal is given the command, in an empty box.
  const chatOnly = runsChatOnly(session)
  const claudeTerminal = session.vendor === 'claude' && !chatOnly
  const takesFolder = howFolderIsAdded(
    session.vendor,
    !chatOnly ? 'terminal' : usesClaudeStream(session) ? 'stream' : usesCodexAppServer(session) ? 'codex' : 'acp',
    { acpSays: agentInfo?.takesFolders, hasConversation: !!session.vendorSessionId },
  )
  const [askFolder, setAskFolder] = useState<string>()
  const addFolder = (folder: string) => {
    setAskFolder(undefined)
    if (chatTerminal().addFolder?.(session, folder)) noteAddedFolder(session.id, folder)
  }
  const chooseWorkingFolder = running && (claudeTerminal ? !hasMessage : takesFolder && !chatTerminal().remote)
    ? async () => {
      const before = draftText(session.id)
      const folder = await window.oyakata.pickFolder().catch(() => null)
      if (!folder) return
      if (!claudeTerminal) {
        if (!usableProjectFolder(folder)) window.alert(t('Choose a folder on this computer.'))
        else if (chatTerminal().folderTrusted?.(folder)) addFolder(folder)
        else setAskFolder(folder)
        return
      }
      if (!ref.current || ref.current.disabled || draftText(session.id) !== before) return
      if (isNetworkPath(folder) || folder !== folder.trimEnd() || /[\x00-\x1f\x7f]/.test(folder)) {
        window.alert(t('Choose a local folder with a path the command can read.'))
        return
      }
      // The command takes the entire remainder of the line as the path, including spaces.
      putInComposer(`/add-dir ${folder}`)
    }
    : undefined
  // The folder's menu at the lower left offers the same, when the ＋ menu would.
  const addFolderRef = useRef(chooseWorkingFolder)
  addFolderRef.current = chooseWorkingFolder
  useEffect(() => {
    const onAsk = (e: Event) => {
      const { sessionId, offer } = (e as CustomEvent<AddFolderRequest>).detail
      const run = addFolderRef.current
      if (sessionId === session.id && run) offer(() => void run())
    }
    window.addEventListener(ADD_FOLDER_EVENT, onAsk)
    return () => window.removeEventListener(ADD_FOLDER_EVENT, onAsk)
  }, [session.id])
  // A message sent while the agent works waits for the turn to end, or goes into the running turn,
  // as the settings say; Ctrl+Enter does the other (see core sendWhileWorking).
  const followUpsChosen = useFollowUps()
  // Ctrl+Enter (Cmd+Enter on macOS) sends and Enter adds a new line, when the settings say so.
  const modifierSends = useSendWithModifierEnter()
  const whileWorking = (chord: boolean) => sendWhileWorking({ vendor: session.vendor, status, appServer: codex, followUps: followUpsChosen, chord })
  // An agent takes a message sent mid-turn into its own queue and gives none back, so the app keeps
  // one that waits until the turn ends (Codex's app server keeps its own follow-ups, edited below).
  const hold = (into: boolean) => !codex && !into && (status === 'working' || status === 'needs-approval') &&
    !chatTerminal().remote && !props.attachmentsLoading
  const canSend = hasMessage && (!choosing || !!codexSideDraft || mcpDraft)
  const showStatus = codex && attachments.length === 0 && text.trim() === '/status'
  const canQueue = codex && (status === 'working' || status === 'needs-approval') && canSend && !props.attachmentsLoading &&
    !showStatus && !isCodexPlanCommand(text, attachments.length) && !isCodexCompactCommand(text, attachments.length) && !codexGoalCommand(text, attachments.length)
  const editFollowUp = async (edit: CodexFollowUpEdit) => {
    if (queuePaused && edit.kind === 'send') cancelLimitContinuation(session.id)
    const ok = await window.oyakata.editCodexFollowUp(session.id, edit).catch(() => false)
    setFollowUpError(!ok)
    return ok
  }
  // Sent while a pasted image is still being saved: it goes once the file is in, with it.
  const [sendQueued, setSendQueued] = useState(false)
  const sending = useRef(false)
  const queueFollowUp = async () => {
    if (!canQueue || sending.current || isDraftQueueing(session.id)) return
    setDraftQueueing(session.id, true)
    setSendQueued(false)
    try {
      const added = await sendWithAttachments(session.id, attachments, (prepared) =>
        editFollowUp({ kind: 'add', text: withReply(reply, text), attachments: prepared }))
      if (!added) {
        setFollowUpError(true)
        return
      }
      if (withReply(reply, text) !== text) saveDraftReply(session.id, '')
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
  // On the phone: the box was sent with its computer away, and holds what cannot wait to go later.
  const [cannotWait, setCannotWait] = useState(false)
  // When the last message went to the agent, so steering can wait for it to arrive.
  const lastSentAt = useRef(0)
  // When steering last started, so a quick second press does not steer twice.
  const steeringSince = useRef(0)
  useEffect(() => {
    if (!sendQueued || props.attachmentsLoading || queueing) return
    setSendQueued(false)
    // One of its files is not there after all, as the note over the box says: the person sends it without, or not.
    if (props.attachmentsError || props.attachmentsTooLarge || props.refusedFolder || props.photoLost) return
    void submit(submittedChord.current)
  })
  // Whether the message waiting for its files was sent with Ctrl+Enter.
  const submittedChord = useRef(false)
  /**
   * Enter or the send button; `chord` for Ctrl+Enter, which does the other with a message sent while
   * the agent works (see core sendWhileWorking).
   */
  const submit = async (chord: boolean): Promise<void> => {
    submittedChord.current = chord
    // `now`: the message waits with the others, and they all go now (Esc in the agent, as on Interrupt & send).
    const { into, now } = whileWorking(chord)
    if (canQueue && !codexSideDraft && !into) return void queueFollowUp()
    if ((await send(false, into)) && now) steerNow()
  }
  /**
   * Sends the box. True when it went to the agent. `anyway` sends it although a selector
   * seems to be waiting in the terminal, for when the screen was misread; `into` sends one
   * written while the agent works into its turn, which otherwise waits for the turn to end.
   */
  const send = async (anyway = false, into = false): Promise<boolean> => {
    // Looked at again now: a screen may have opened since the last look.
    if (sending.current || isDraftQueueing(session.id) || !hasMessage) return false
    setSideError(undefined)
    setMissingCommand(undefined)
    if (mcpDraft) {
      setMcpOpen(true)
      setText('')
      return false
    }
    if ((codexSideDraft || claudeSideDraft) && (attachments.length || props.attachmentsLoading)) {
      setSideError('Side chats take text only. Remove attachments, then send it again.')
      return false
    }
    if (codexSideDraft) {
      if (sideRequest.current) return false
      const question = codexSideDraft[1]?.trim() ?? ''
      setSideOpen(true)
      setSideReply(undefined)
      setText('')
      if (question) void askSide({ quote: '', text: question })
      return false
    }
    if (claudeSideDraft && !props.onShowTerminal) {
      setSideError('Claude Code side chat is available in the terminal.')
      return false
    }
    // /fork: Antigravity copies the conversation in a session of its own; the app opens it in a new tab.
    // A phone has no tabs to open it in.
    if (!chatTerminal().remote && !attachments.length && acpForksChat(session.vendor) && usesAcp(session) && session.vendorSessionId && text.trim() === '/fork') {
      window.dispatchEvent(new CustomEvent(FORK_CHAT_EVENT, { detail: { sessionId: session.id } }))
      setText('')
      setFailed(false)
      return false
    }
    // A chat run over ACP sends what the agent does not list as a command to the model as words, which
    // answers that it cannot, and spends its allowance doing so: a command the app knows from another
    // agent that this one has not got is not sent.
    const named = !attachments.length && usesAcp(session) ? knownCommandIn(text) : null
    if (named) {
      sending.current = true
      try {
        // Only a list the agent said counts: before it has, or where the page cannot ask, it is not "none".
        const offered = await window.oyakata.acpCommandNames(session.id).catch(() => null)
        if (offered && !offered.includes(named)) {
          setMissingCommand(named)
          return false
        }
      } finally {
        sending.current = false
      }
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
    // Codex's /goal changes the goal beside the conversation, as its own command does.
    const goalCommand = codex ? codexGoalCommand(text, attachments.length) : null
    if (goalCommand) {
      const typed = text
      if (goalCommand.kind === 'open') {
        setGoalError(goal ? undefined : 'Write the goal after /goal.')
        if (goal) {
          setEditingGoal(true)
          setText('')
        }
        return false
      }
      void changeGoal(goalCommand).then((ok) => {
        if (ok && draftText(session.id) === typed) setText('')
      })
      return false
    }
    // What goes to the agent: the box, under the quote of the message it replies to. A command goes
    // as typed, and the reply waits for the next message.
    const outgoing = withReply(reply, text)
    const replying = outgoing !== text
    if (chatTerminal().waiting?.refuses(session.id, outgoing, attachments.length > 0)) {
      setCannotWait(true)
      return false
    }
    setCannotWait(false)
    const words = attachments.length ? '' : outgoing.trim()
    const last = lastWordsSent.get(session.id)
    if (words && last?.words === words && !last.typed && Date.now() - last.at < SAME_WORDS_AGAIN_MS) {
      setText('')
      setFailed(false)
      return false
    }
    const noteSent = () => {
      if (words) lastWordsSent.set(session.id, { words, at: Date.now(), typed: false })
      else lastWordsSent.delete(session.id)
    }
    // The box is emptied as the message goes, so its words are not there to be sent again while it
    // goes. They come back only if it could not go, before anything typed meanwhile.
    const giveBack = () => {
      const typed = draftText(session.id)
      setText(typed.trim() ? `${text}\n${typed}` : text)
      if (replying) setReply(reply)
      // The chat may have been left and shown again meanwhile: the box there now shows them too.
      window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId: session.id, wordsOnly: true } }))
    }
    // The agent takes a message into its own queue and cannot give one back, so while it works the
    // app keeps the message itself: it can be cancelled, and goes when the turn ends or on Steer (Interrupt & send for an agent that takes one turn at a time).
    // One with files waits in the same line: going at once, it went before those typed first.
    if (hold(into) && !claudeSideDraft) {
      setText('')
      if (replying) setReply('')
      if (!attachments.length) props.onHold(outgoing.trim(), [])
      else {
        // Its files are copied now, as for one sent now, so the box can be cleared and the copies
        // read when it is handed over.
        sending.current = true
        setDraftSending(session.id, true)
        let kept = false
        try {
          kept = await sendWithAttachments(session.id, attachments, (prepared) => {
            props.onHold(outgoing.trim(), prepared)
            return true
          })
        } catch {
          // A copy could not be made.
        } finally {
          sending.current = false
          setDraftSending(session.id, false)
        }
        if (!kept) {
          giveBack()
          setFailed(true)
          return false
        }
        props.onDiscardAttachments(attachments)
      }
      noteSent()
      dropPromptSuggestion(session.id)
      setFailed(false)
      return true
    }
    sending.current = true
    setDraftSending(session.id, true)
    setText('')
    if (replying) setReply('')
    let accepted = false
    let waits = false
    try {
      accepted = await sendWithAttachments(session.id, attachments, async (prepared) => {
        const sent = await chatTerminal().sendMessage(session.id, outgoing, session.vendor, prepared)
        waits = sent === 'waits'
        return sent !== false
      })
    } catch {
      // A copy could not be opened or the session ended before the send arrived.
    } finally {
      sending.current = false
      setDraftSending(session.id, false)
    }
    // On the phone, with its computer away: a card over the box says when it goes.
    if (accepted && waits) {
      setFailed(false)
      return false
    }
    if (accepted) {
      forgetUnsent(session.id)
      noteSent()
      setPlanError(undefined)
      lastSentAt.current = Date.now()
      dropPromptSuggestion(session.id)
      // Codex's compaction is an operation on the conversation, not a message it will record.
      if (!claudeSideDraft && (session.vendor !== 'codex' || !runsChatOnly(session) || !isCodexCompactCommand(text, attachments.length))) {
        props.onSent(outgoing.trim(), attachments.length)
      }
      // A command that opens the agent's own screen (a picker, a dialog) is answered in the terminal.
      if (picker.opensInTerminal(text)) props.onShowTerminal?.()
      props.onDiscardAttachments(attachments)
      setFailed(false)
      return !claudeSideDraft
    }
    giveBack()
    setFailed(true)
    return false
  }
  // The composer keeps files and long clipboard text with the draft until the user sends it.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    typedInBox(session.id)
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
  // Steering, for an agent that takes its prompts one turn at a time: Esc stops its current step,
  // so the queued messages go at once instead of when the turn ends.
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
  // Held messages go to the agent now. Claude Code and Codex take them into the running turn, after
  // the step they are on, so nothing is stopped: Esc would stop the turn that is to answer them, the
  // agent having taken them in meanwhile (Esc or ■ stops it when that is wanted). An agent that takes
  // its prompts one turn at a time is stopped instead: they go when its turn ends.
  const intoTurn = takesMessagesInTurn(session.vendor)
  const immediateLabel = intoTurn ? t('Steer') : t('Interrupt & send')
  const queuedTitle = keysForPlatform(intoTurn
    ? t('Sends the queued messages now, while the agent works (Ctrl+Shift+Enter)')
    : t('Stops the current step, so the agent reads the queued messages now (Ctrl+Shift+Enter)'))
  const actionLabel = (chord: boolean) => {
    const { into, now } = whileWorking(chord)
    if (into || (now && !compacting)) return immediateLabel
    return t('Queue')
  }
  const draftHint = (working || canQueue) && !choosing && !chatTerminal().remote && !text.trimStart().startsWith('/')
    ? keysForPlatform(modifierSends
      ? t('{primary} (Ctrl+Enter) · {alternate} (Ctrl+Alt+Enter)', { primary: actionLabel(false), alternate: actionLabel(true) })
      : t('{primary} (Enter) · {alternate} (Ctrl+Enter)', { primary: actionLabel(false), alternate: actionLabel(true) }))
    : undefined
  const steerNow = () => {
    if (heldOf(session.id).length && intoTurn) {
      void props.onReleaseHeld()
      lastSentAt.current = Date.now()
    }
    if (!intoTurn) {
      if (heldOf(session.id).length) releaseByHand(session.id)
      steer()
    }
  }
  // Ctrl+Enter in an empty box: only the first queued message goes now (Ctrl+Shift+Enter sends them all).
  // Whether there was one to send.
  const sendFirstQueued = (): boolean => {
    if (!working || compacting) return false
    // Codex's follow-ups are kept by its app server: the first goes as its row's button sends it.
    if (codex && followUps.length) {
      if (!running) return false
      void editFollowUp({ kind: 'send', id: followUps[0]!.id })
      return true
    }
    if (heldOf(session.id).length) {
      if (intoTurn) {
        void props.onReleaseHeld(1)
        lastSentAt.current = Date.now()
      } else {
        // The interruption ends the turn, and the messages are handed over then: only the first.
        releaseFirstOnly(session.id)
        steer()
      }
      return true
    }
    // Already handed over: only an agent that takes one turn at a time can still be asked to read it now.
    if (!intoTurn && props.sent.some((m) => !m.lost)) {
      steer()
      return true
    }
    return false
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) && !BARE_MODIFIERS.has(e.key)) typedInBox(session.id)
    if (picker.onKeyDown(e)) return
    const up = (e.key === 'ArrowUp' || e.code === 'ArrowUp') && !e.nativeEvent.isComposing &&
      !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
    // Up on the first line takes the last queued message back, as in Claude Code.
    const queued = heldOf(session.id).at(-1)
    if (up && queued && !chatTerminal().remote && onFirstLine(e.currentTarget)) {
      e.preventDefault()
      takeBackHeld(queued)
      return
    }
    // Up in an empty box brings back the previous prompt. Looked at before the input method's keys
    // are left to it: one that is on may hand Up over as its own key (229) with nothing being
    // composed, and an empty box holds nothing for it to move through.
    if (up && !chatTerminal().remote && e.currentTarget.value === '' && !attachments.length && !props.attachmentsLoading) {
      const prompt = props.previousPrompt()
      if (prompt) {
        e.preventDefault()
        setText(prompt)
      }
      return
    }
    // Leave conversion keys with the input method, including Enter and the arrow keys.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v') keepPasteInline.current = e.shiftKey
    if (suggestion && (e.key === 'Tab' || e.key === 'ArrowRight') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.currentTarget.value === '') {
      e.preventDefault()
      dropPromptSuggestion(session.id)
      setText(suggestion)
      return
    }
    if (e.key !== 'Enter') return
    const chord = e.ctrlKey || e.metaKey
    if (chord && e.shiftKey) {
      // Ctrl+Shift+Enter: the queued messages go now, whatever the box holds.
      e.preventDefault()
      if (working && (heldOf(session.id).length || props.sent.some((m) => !m.lost))) steerNow()
      return
    }
    if (chord && !e.altKey && !e.shiftKey && !hasMessage) {
      // A key held down repeats: one press sends one message, whatever is left in the queue.
      if (e.repeat) {
        e.preventDefault()
        return
      }
      if (sendFirstQueued()) {
        e.preventDefault()
        return
      }
    }
    if (e.shiftKey) return
    if (modifierSends) {
      // Enter alone is a new line. Ctrl+Alt+Enter does what Ctrl+Enter does otherwise.
      if (!chord) return
      e.preventDefault()
      void submit(e.altKey)
      return
    }
    e.preventDefault()
    void submit(chord)
  }

  // A message that did not arrive goes back into the box, after anything typed since.
  const putBack = (m: SentMessage) => {
    typedInBox(session.id)
    setText(text.trim() ? `${text}\n${m.text}` : m.text)
    props.onDropSent(m.id)
    ref.current?.focus()
  }
  const firstQueued = props.sent.find((m) => !m.lost)
  // Answering a card with the keyboard (Enter on Yes) removes the button that had the keyboard, and
  // the keyboard is then nowhere. It goes to the message box, unless it was put somewhere else.
  const keyboardInCard = useRef(false)
  const hasCard = !!approval
  useEffect(() => {
    if (hasCard || !keyboardInCard.current) return
    keyboardInCard.current = false
    const now = document.activeElement
    if (!now || now === document.body) ref.current?.focus()
  }, [hasCard])

  return (
    <div className="composer" onFocusCapture={(e) => { keyboardInCard.current = !!(e.target as HTMLElement).closest('.approval, .question-card') }}>
      {secretRequest && <SecretCard key={secretRequest.id} request={secretRequest} label={label} />}
      {browserAccess && <BrowserAccessCard key={browserAccess.id} request={browserAccess} label={label} />}
      {scheduleAsk && <ScheduleHereCard key={scheduleAsk.id} ask={scheduleAsk} />}
      {approval?.questions?.length ? (
        <QuestionCard
          key={approval.id}
          sessionId={session.id}
          questions={approval.questions}
          subagent={approval.subagent}
          label={label}
          streamApproval={approval.viaStream ? approval : undefined}
          onShowTerminal={props.onShowTerminal}
        />
      ) : approval?.plan !== undefined ? (
        <PlanCard
          key={approval.id}
          sessionId={session.id}
          plan={approval.plan}
          subagent={approval.subagent}
          label={label}
          streamApproval={approval.viaStream ? approval : undefined}
          onShowTerminal={props.onShowTerminal}
        />
      ) : approval && !approval.answerInTerminal ? (
        <ApprovalCard key={approval.id} request={approval} label={label} onShowTerminal={props.onShowTerminal} />
      ) : trustFolder ? (
        <div className="composer-note folder-trust"><FolderTrustWait folder={trustFolder} /></div>
      ) : (
        status === 'needs-approval' && !justAnswered && (
          <div className="composer-note ask" role="status">
            <span>
              !{' '}
              {chatTerminal().remote
                ? t('{agent} is asking for your approval. Answer it on the computer.', { agent: label })
                : runsChatOnly(session)
                ? t('{agent} is waiting for approval in this chat.', { agent: label })
                : t('{agent} is asking for your approval. Answer it in the terminal.', { agent: label })}
            </span>
            {!runsChatOnly(session) && props.onShowTerminal && (
              <button className="mini" onClick={props.onShowTerminal}>
                {t('Show terminal')}
              </button>
            )}
          </div>
        )
      )}
      {props.onMoveBack && !working && (
        <div className="composer-note ask" role="status">
          <span>{t('{agent} there has not answered yet. Choose another model, or move the chat back to this computer.', { agent: label })}</span>
          <button type="button" className="mini" onClick={props.onMoveBack}>{t('Change working location…')}</button>
        </div>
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
      {askFolder && (
        <div className="composer-note folder-trust" role="alertdialog" aria-label={t('Trust this folder?')}>
          <strong>{t('Do you trust the files in this folder?')}</strong>
          <FolderTrustPath folder={askFolder} />
          <span>{t('Agents read the instructions in this folder and can run what is in it. Trust it only if you know where it came from.')}</span>
          <span className="folder-trust-answers">
            <button type="button" onClick={() => setAskFolder(undefined)}>{t('Cancel')}</button>
            <button type="button" className="primary" onClick={() => addFolder(askFolder)}>{t('Trust and add')}</button>
          </span>
        </div>
      )}
      {!running && chatTerminal().needsFolderTrust?.(session.id) && (
        <FolderTrustQuestion folder={folderToTrust(session)} words={trustWords(session.vendor)} onTrust={() => chatTerminal().trustFolderAndStart?.(session)} />
      )}
      {reconnecting && <div className="composer-note composer-stopped" role="status">{reconnectingWords(reconnecting)}</div>}
      {!reconnecting && !props.agentMissing && !props.conversationGone && !running && status !== 'not-started' && !chatTerminal().needsFolderTrust?.(session.id) && (
        <div className="composer-note composer-stopped" role="status">
          <span>
            <span aria-hidden="true">■ </span>
            {t(openElsewhere
              ? 'This conversation is open somewhere else, such as in another app or a terminal. Close it there, then click Restart above the chat, or continue in a copy.'
              : status === 'exited' && !chatTerminal().remote
                ? '{agent} is not running. Click Restart above the chat.'
                : '{agent} is not running', { agent: label })}
          </span>
          {openElsewhere && props.onContinueInCopy && <button type="button" className="primary" onClick={props.onContinueInCopy}>{t('Continue in a copy')}</button>}
          {stoppedError && !openElsewhere && <pre className="composer-error">{whyNotStarted(stoppedError, t)}</pre>}
        </div>
      )}
      {startsIt && !reconnecting && !waitingFirstMessage(session.id) && <div className="composer-note" role="status">{t('{agent} is not running. Your message starts it again.', { agent: label })}</div>}
      {filesGoing.to && <div className="composer-note" role="status">{t('Sending the files to {machine}…', { machine: filesGoing.to })}</div>}
      {((failed && running) || firstUnsent) && <div className="composer-note ask">{filesGoing.refused ?? t('The message could not be sent. Try again in a moment.')}</div>}
      {goal && <GoalRow goal={goal} actions={goalActions} editing={editingGoal} onEditing={setEditingGoal} disabled={!running} />}
      {goalError && <div className="composer-note ask" role="alert">{t(goalError)}</div>}
      {(plan || showChecklist) && <TaskPanel plan={plan} todos={showChecklist ? checklist : []} latest={!!plan || session.vendor === 'codex'} />}
      {queuePaused && (props.held.length > 0 || followUps.length > 0) && (
        <div className="composer-note ask" role="status">
          <span>{t('Queue paused because the last turn failed.')}</span>
          <button type="button" className="mini" disabled={!running || working || compacting || status === 'needs-approval'}
            onClick={() => {
              if (codex && followUps[0]) void editFollowUp({ kind: 'send', id: followUps[0].id })
              else {
                cancelLimitContinuation(session.id)
                void props.onReleaseHeld()
              }
            }}>{t('Resume')}</button>
        </div>
      )}
      {(props.sent.length > 0 || props.held.length > 0) && (
        <ul className="chat-sent" aria-label={t('Sent messages')}>
          <QueuedMessageRows entries={props.held} held onEditing={() => keepWhileChanging(session.id)} onChange={(change) => changeHeld(session.id, change)} actions={(m, index) => (
            <>
              {m.text && <CopyTextButton label="Copy message" read={() => m.text} />}
              <button type="button" className="mini" aria-label={t('Cancel queued message')} title={t('Cancel queued message')} onClick={() => takeBackHeld(m)}>
                ×
              </button>
              {index === 0 && working && !compacting && (
                <button type="button" className="mini chat-sent-now" title={queuedTitle} onClick={steerNow}>
                  {immediateLabel}
                </button>
              )}
            </>
          )} />
          {props.sent.map((m) => (
            <li key={m.id} className={`chat-sent-card${m.lost ? ' lost' : ''}`}>
              <span className="chat-sent-state" title={!m.lost && intoTurn && (status === 'working' || status === 'needs-approval') ? t('Handed to {agent}. It reads this when its current step ends.', { agent: vendorProgram(session.vendor) }) : undefined}>
                {m.lost ? t('Not delivered?') : status === 'working' || status === 'needs-approval' ? t('Waiting to be read') : m.unsure ? t('Not known yet whether it arrived') : t('Sending…')}
              </span>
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
              {!m.lost && !chatTerminal().remote && m.text && <CopyTextButton label="Copy message" read={() => m.text} />}
              {/* An agent that takes it into the running turn already has it: only stopping would be left. */}
              {m === firstQueued && !props.held.length && working && !compacting && !intoTurn && (
                <button
                  type="button"
                  className="mini chat-sent-now"
                  title={queuedTitle}
                  onClick={steer}
                >
                  {immediateLabel}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {chatTerminal().waiting && <WaitingMessageRows sessionId={session.id} cannotWait={cannotWait} text={text} files={attachments.length > 0} />}
      {codex && planMode && <div className="composer-note" role="status">{t('Plan mode')}</div>}
      {codex && planError && <div className="composer-note ask" role="alert">{t(planError)}</div>}
      {codex && <CodexFollowUpList sessionId={session.id} entries={followUps} working={working} sendDisabled={!running || status === 'needs-approval'} onEdit={editFollowUp} />}
      {codex && followUpError && <div className="composer-note ask" role="alert">{t('Could not update the queued follow-up.')}</div>}
      {props.attachmentsTooLarge && <div className="composer-note ask" role="status">{t('A pasted file over {size} MB cannot be attached. Save it as a file and attach that.', { size: DRAFT_ATTACHMENT_MAX_BYTES / 1024 / 1024 })}</div>}
      {props.refusedFolder && <div className="composer-note ask" role="status">{t('{file} is a folder. Only files can be sent to {machine}.', { file: props.refusedFolder.name, machine: props.refusedFolder.machine })}</div>}
      {props.photoNote && <div className="composer-note ask" role="status">{t(props.photoNote)}</div>}
      {props.attachmentsError && <div className="composer-note ask" role="status">{t('Some draft attachments could not be saved or removed.')}</div>}
      {sideError && <div className="composer-note ask" role="alert">{t(sideError)}</div>}
      {missingCommand && <div className="composer-note ask" role="alert">{t('{agent} has no /{name}, so the message was not sent.', { agent: label, name: missingCommand })}</div>}
      {mcpOpen && <McpPanel sessionId={session.id} folder={session.cwd} onClose={() => setMcpOpen(false)} />}
      {sideOpen && (
        <section className="side-question" aria-label={t('Side chat')} onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          closeSide()
        }}>
          <header>
            <strong>{t('Side chat')}</strong>
            {sideHistory.length > 1 && (
              <span className="side-pager">
                <button type="button" className="mini" aria-label={t('Previous answer')} title={t('Previous answer')} disabled={sideShownAt <= 0} onClick={() => stepSide(-1)}>‹</button>
                <span aria-live="polite">{Math.min(sideShownAt + 1, sideHistory.length)} / {sideHistory.length}</span>
                <button type="button" className="mini" aria-label={t('Next answer')} title={t('Next answer')} disabled={sideShownAt >= sideHistory.length - 1} onClick={() => stepSide(1)}>›</button>
              </span>
            )}
            <button type="button" className="mini" aria-label={t('Close side chat')} title={t('Close side chat')} onClick={closeSide}>×</button>
          </header>
          <ApiKeyNote text={sideText} onChange={(value) => { setSideText(value); sideBox.current?.focus() }} />
          <form className="side-box" onSubmit={(event) => { event.preventDefault(); askTyped() }}>
            {quoted && (
              <div className="composer-note composer-reply" role="group" aria-label={t('Quoted text')}>
                <span className="composer-reply-words" title={quoted}>
                  <b>{t('Quoted text')}</b> <span dir="auto">{firstLine(quoted)}</span>
                </span>
                <button type="button" aria-label={t('Remove quote')} title={t('Remove quote')} onClick={() => { setQuoted(''); sideBox.current?.focus() }}>×</button>
              </div>
            )}
            <textarea
              ref={sideBox}
              dir="auto"
              aria-label={t('Ask a side question')}
              placeholder={t('Ask a side question')}
              autoFocus
              rows={1}
              maxLength={sideTextMax(quoted)}
              value={sideText}
              onChange={(event) => setSideText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                if (modifierSends && !(event.ctrlKey || event.metaKey)) return
                event.preventDefault()
                askTyped()
              }}
            />
            <button type="submit" className="primary send" aria-label={t('Ask')} title={t('Ask')} disabled={sidePending || !sideText.trim()}>↑</button>
          </form>
          <div className="side-answer">
            {sideHeading && (
              <div className="side-asked">
                {sideHeading.quote && <p className="side-asked-quote" title={sideHeading.quote} dir="auto">{firstLine(sideHeading.quote)}</p>}
                <p dir="auto">{sideHeading.text}</p>
              </div>
            )}
            {sideShown && (
              <>
                <MessageText text={sideShown.answer} />
                <div className="side-actions">
                  <CopyTextButton label="Copy answer" read={() => sideShown.answer} />
                  <button
                    type="button"
                    className="mini"
                    title={t('Put the question and its answer in the message box, to read over and send')}
                    onClick={() => {
                      props.addQuote.current?.(formatChatQuote(`${sideQuestionText(sideShown)}\n\n${sideShown.answer}`))
                      closeSide()
                    }}
                  >
                    {t('Put in the message box')}
                  </button>
                </div>
              </>
            )}
            {sidePending && <p role="status">{t('Answering in side chat…')}</p>}
            {sideReply && !sideReply.ok && (
            <p role="alert">{t(sideReply.error === 'not-ready'
              ? (session.vendor === 'claude' ? 'Wait for Claude Code to save the conversation, then ask again.' : 'Wait for Codex to save the conversation, then ask again.')
              : sideReply.error === 'untrusted' ? 'This folder is not trusted yet. Start a chat in it and trust it first.'
              : sideReply.error === 'apart' ? 'Not connected to {machine}. Open or restart a session there to connect.'
              : sideReply.error === 'stopped' ? 'The side chat stopped.'
                : 'Could not answer in side chat.', { machine: parsePlace(session.cwd)?.machine?.name ?? '' })}</p>
            )}
          </div>
        </section>
      )}
      <ApiKeyNote text={text} onChange={(value) => { setText(value); ref.current?.focus() }} />
      <div className="composer-box">
        <PickerList picker={picker} />
        {reply && (
          <div className="composer-note composer-reply" role="group" aria-label={t('Replying to your message')}>
            <span className="composer-reply-words" title={reply}>
              <b>{t('Replying to your message')}</b> <span dir="auto">{firstLine(reply)}</span>
            </span>
            <button type="button" disabled={replyLocked} aria-label={t('Cancel reply')} title={t('Cancel reply')} onClick={() => { setReply(''); ref.current?.focus() }}>×</button>
          </div>
        )}
        <AttachmentList attachments={attachments} onRemove={props.onRemoveAttachment} warning={pictureWarning}
          onOpen={chatTerminal().remote ? undefined : (a) => (a.folder ? window.oyakata.openFile(a.path) : openFile(a.path, chatAt.folder, chatAt.origin))} />
        {noImages && attachments.some((a) => a.image) && (
          <div className="composer-note ask" role="status">{t('{agent} does not take images. It gets their file paths instead.', { agent: label })}</div>
        )}
        {(() => {
          const big = attachments.filter(goesByPath)
          const first = big[0]
          if (!first) return null
          return (
            <div className="composer-note ask" role="status">{big.length === 1
              ? t('{name} is over {size} MB, so {agent} gets its file path, not the picture.', { name: first.name, size: pictureMb, agent: label })
              : t('{count} pictures are over {size} MB, so {agent} gets their file paths, not the pictures.', { count: big.length, size: pictureMb, agent: label })}</div>
          )
        })()}
        {chatTerminal().remote && phoneCan('photos') && (session.vendor === 'claude' || session.vendor === 'codex') && (
          // The agents that take a picture (the others are not offered one from a phone).
          <PhotoButton
            disabled={!running || attachments.length >= MOBILE_MAX_PHOTOS}
            files={phoneCan('files')}
            onPick={props.onAddFiles}
          />
        )}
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
          placeholder={suggestion || (!running ? t('{agent} is not running', { agent: label }) : working ? (whileWorking(false).into ? t('Message {agent} while it works…', { agent: label }) : t('Add a message to the queue…')) : t('Message {agent}…', { agent: label }))}
          disabled={!running}
          aria-label={t('Message {agent}', { agent: label })}
          title={draftHint}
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
        {/* Codex's follow-ups: the other of what Enter does, as Ctrl+Enter does. */}
        {canQueue && !codexSideDraft && !claudeSideDraft && (whileWorking(false).into ? (
          <button className="mini" disabled={queueing} title={keysForPlatform(modifierSends ? t('Queue for the next turn (Ctrl+Alt+Enter)') : t('Queue for the next turn (Ctrl+Enter)'))} onClick={() => void queueFollowUp()}>{t('Queue')}</button>
        ) : (
          <button className="mini" disabled={queueing} title={keysForPlatform(modifierSends ? t('Sends it now, while the agent works (Ctrl+Alt+Enter)') : t('Sends it now, while the agent works (Ctrl+Enter)'))} onClick={() => void submit(true)}>{immediateLabel}</button>
        ))}
        {/* While the agent works and nothing is typed, the button stops its turn (Esc in the agent). */}
        {working && !hasMessage ? (
          <button className="primary send stop" onClick={() => chatTerminal().sendEscape(session.id)} aria-label={t('Stop')} title={t('Stops the current turn (Esc)')}>
            ■
          </button>
        ) : (
          <button className="primary send" disabled={!running || !canSend || queueing} onClick={() => void submit(false)} aria-label={t('Send')} title={draftHint ?? t('Send')}>
            ↑
          </button>
        )}
      </div>
    </div>
  )
}
