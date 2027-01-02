// The chat's message box: what is typed, sent, queued or steered in, with the files attached, the
// command picker and the cards for what the agent asks.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type MutableRefObject } from 'react'
import {
  acpForksChat,
  acpLiveModes,
  parsePlace,
  keysForPlatform,
  appendChatQuote,
  codexGoalCommand,
  formatChatQuote,
  replyExcerpt,
  withReply,
  CODEX_INIT_REQUEST,
  isCodexCompactCommand,
  isCodexInitCommand,
  isCodexNewCommand,
  isCodexPlanCommand,
  planRequest,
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
import { DRAFT_ATTACHMENT_MAX_BYTES, type CodexFollowUpEdit, type RefusedFolder } from '../../shared/api'
import * as approvals from './approvals'
import { ApiKeyNote } from './apiKeyNote'
import { ScheduleHereCard, useScheduleHereAsk } from './scheduleHereCard'
import { giveKeysBack, keysWaitForPress } from './typingToComposer'
import { SecretCard } from './secretCard'
import { useSecretRequest } from './secrets'
import { BrowserAccessCard } from './browserAccessCard'
import { useBrowserAccess } from './browserAccess'
import { AttachmentList, type PendingAttachment } from './attachments'
import { ChatLocation } from './chatContexts'
import { openFile } from './files'
import { useFilesThere } from './filesThere'
import { ApprovalCard, PlanCard, QuestionCard, TaskPanel, TerminalModelChoice, useTerminalSelector } from './chatCards'
import { McpAskCard } from './mcpAskCard'
import { addBeforeChatDraft, CHAT_DRAFT_EVENT, draftCaret, draftReply, draftText, isDraftQueueing, isItemReply, isReplyLocked, saveDraftReply, saveDraftText, sentEdits, setDraftCaret, setDraftQueueing, setDraftSending, subscribeQueueing, type ChatDraftUpdate } from './chatDraft'
import { quoteShown } from '../../shared/chatFindText'
import { usePictureLines } from './sentPictures'
import { walkPrompts, type PromptWalk } from './promptHistory'
import { keepQueuedEdit, keepsCodexEdit, gonePagesOnceEditsLeft, takeQueuedEdit, eachToItsOwn } from './queuedEdits'
import { CopyTextButton } from './chatMarkdown'
import { chatTerminal, FORK_CHAT_EVENT, OPEN_CHIP_EVENT, phoneCan } from './chatTerminal'
import { ClaudeSettingsNote } from './claudeSettingsNote'
import { CodexFollowUpList, useCodexFollowUps } from './codexFollowUps'
import { CodexHooksNote } from './codexHooksNote'
import { CodexSandboxNote } from './codexSandboxNote'
import { useStreamMessagesStuck } from './streamingReplies'
import { GOAL_EDIT, GoalRow, useCodexGoal, type GoalActions } from './chatGoal'
import { isCompacting, useCompacting } from './compacting'
import { hostSlowWords, useHostSlow, wantsHost } from './hostSlow'
import { reconnectingWords, useReconnecting } from './reconnecting'
import { PhotoButton, PickerList, PlusMenu, usePicker } from './composerPicker'
import { draftFiles, sendWithAttachments } from './draftAttachments'
import { useHalfPane } from './halfPane'
import { FolderTrustPath, FolderTrustQuestion, trustWords } from './folderTrustPath'
import { FolderTrustWait } from './folderTrustWait'
import { t } from './i18n'
import { whyNotStarted } from './ownWords'
import { noteAddedFolder } from './ownNotices'
import { ADD_FOLDER_EVENT, type AddFolderRequest } from './paneLocation'
import { dropPromptSuggestion, usePromptSuggestion } from './promptSuggestions'
import { useAgentInfo } from './agents'
import { McpPanel } from './mcpPanel'
import { SideChat } from './sideChat'
import { askSideChat, leaveSideChat, openSideChat } from './sideChats'
import { firstLine, MESSAGE_BOX_EVENT, SIDE_QUESTION_EVENT, type MessageBoxRequest, type SideQuestionRequest } from './sideQuestion'
import { holdUntilConnected, useConnecting } from './heldUntilConnected'
import { changeHeld, heldOf, keepWhileChanging, queueMissing, takeOpenEdit, releaseByHand, releaseFirstOnly, useQueuePaused, type HeldMessage } from './heldMessages'
import { cancelLimitContinuation } from './usageLimit'
import { QueuedMessageRows, type OpenEdit } from './queuedMessageRows'
import { WaitingMessageRows } from './waitingMessageRows'
import { recordSteer } from './steers'
import { useFollowUps } from './followUpsChoice'
import { forgetUnsent, onFirstMessage, unsentFirstMessage, unsentWords, waitingFirstMessage } from './firstMessages'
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

/** Whether the caret is on the last row shown of the box, where Down has nowhere to move it. */
function onLastLine(box: HTMLTextAreaElement): boolean {
  if (box.selectionStart !== box.selectionEnd || box.value.slice(box.selectionStart).includes('\n')) return false
  const copy = box.cloneNode() as HTMLTextAreaElement
  Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', overflow: 'hidden', width: `${box.clientWidth}px`, height: '0', minHeight: '0', fieldSizing: 'fixed' })
  box.parentElement?.append(copy)
  copy.value = box.value.slice(0, box.selectionStart)
  const toCaret = copy.scrollHeight
  copy.value = box.value
  const last = copy.scrollHeight <= toCaret
  copy.remove()
  return last
}

/** What the conversation had as a message went, and its place among what the app notes (see SentMessage). */
export type SentNote = { before: readonly string[]; order: number }

/** The message box. Enter sends, Shift+Enter starts a new line. */
export function Composer(props: {
  agentMissing?: boolean
  /** The pane says that the conversation has no record and starts a new one: Restart would not help. */
  conversationGone?: boolean
  /** Goes on in a copy of the conversation, which another program has open. */
  onContinueInCopy?: () => void
  /** Leaves the conversation for a new one in this session. */
  onNewConversation?: () => void
  /** Set when the agent of the machine it was moved to gave no answer yet: opens the choice of where the chat works. */
  onMoveBack?: () => void
  session: Session
  status: SessionStatus
  sent: readonly SentMessage[]
  /** What the person sent before, oldest first. */
  sentPrompts: () => string[]
  onSent: (text: string, files: number, paths?: readonly string[], at?: number, noted?: SentNote) => void
  /** What the conversation has as a message goes, noted before it goes (see chat.tsx). */
  noteBeforeSend: () => SentNote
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
  /** The files of a message that did not arrive, put back. */
  onAddSentPaths: (paths: readonly string[]) => void
  /** The files of a queued message taken back into the box. */
  onAddAttachments: (files: readonly ChatAttachment[]) => void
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
    // What the box had: the words of another window it showed are told to be written on, or emptied, here.
    saveDraftText(session.id, value, text)
  }
  /** The words quoted by the reply being written, or ''. */
  const reply = useSyncExternalStore(subscribeQueueing, () => draftReply(session.id))
  const setReply = (excerpt: string) => saveDraftReply(session.id, excerpt, text)
  const itemReply = isItemReply(session.id, reply)
  // The chip leaves out the paths of pictures; the agent is given the quote as it is.
  const replyShown = quoteShown(reply, usePictureLines())
  const replyHead = itemReply ? t('Replying to a question') : t('Replying to your message')
  const replyLocked = useSyncExternalStore(subscribeQueueing, () => isReplyLocked(session.id))
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // Where the caret goes once the box shows words put in it (a message taken back, a quote, a draft
  // from elsewhere): in that render, not on a later frame. A frame can be held back for long, and the
  // caret moved then would undo what was done in the box meanwhile (all of it chosen, to type over).
  type CaretTo = { value: string; caret: number; scroll?: boolean }
  const caretAfterRender = useRef<CaretTo | null>(null)
  const placeCaret = (box: HTMLTextAreaElement, { caret, scroll }: CaretTo) => {
    box.focus()
    box.setSelectionRange(caret, caret)
    if (scroll) box.scrollTop = box.scrollHeight
  }
  /** Once the box shows `want.value`; at once when it already does, as no render comes then. */
  const caretWhenShown = (want: CaretTo) => {
    const box = ref.current
    if (box?.value === want.value) {
      caretAfterRender.current = null
      placeCaret(box, want)
    } else caretAfterRender.current = want
  }
  useLayoutEffect(() => {
    const want = caretAfterRender.current
    const box = ref.current
    if (!want || !box || text !== want.value) return
    caretAfterRender.current = null
    if (box.value === want.value) placeCaret(box, want)
  })
  useHalfPane(ref)
  const keepPasteInline = useRef(false)
  // From a phone there is no Restart to press: a message starts a session that is not running.
  const startsIt = !props.agentMissing && chatTerminal().remote === true && phoneCan('start-stopped') && (status === 'not-started' || status === 'exited')
  const running = RUNNING.includes(status) || startsIt
  /** Its agent, on another machine, is not there yet after the app was opened again: what is sent waits for it. */
  const connecting = useConnecting(session.id)
  const takesWords = running || connecting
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
  const hostSlow = useHostSlow(session.cwd)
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
  const offersExport = !chatTerminal().remote && (session.vendor === 'claude' || session.vendor === 'codex')
  const exportDraft = offersExport && text.trim() === '/export'
  const picker = usePicker(session, text, setText, ref, codex, offersExport ? () => void saveConversation() : undefined)
  const putInComposer = (value: string, caret = value.length) => {
    typedInBox(session.id)
    setText(value)
    // The picker learns where the caret will be now, including in a window whose frames are held.
    picker.caretAt(caret)
    caretWhenShown({ value, caret })
  }
  // A queued message taken back to be changed: it leaves the queue, and goes in front of anything
  // typed since, with the cursor at its end.
  const takeBackHeld = (m: HeldMessage) => {
    // Being changed, it comes back with the words written there.
    const words = takeOpenEdit(session.id, m.id) ?? m.text
    props.onDropHeld(m.id)
    putInComposer(text.trim() ? `${words}\n${text}` : words, words.length)
    // Its files go back into the box with it, from the copies made as it was kept.
    if (m.attachments?.length) props.onAddAttachments(m.attachments)
  }
  // One being changed as the chat went from the page, say: what was written goes back into the box, not the
  // words it was queued with to the agent.
  const leftHeld = (edit: OpenEdit) => {
    const m = heldOf(session.id).find((one) => one.id === edit.id)
    if (m) props.onDropHeld(m.id)
    addBeforeChatDraft(session.id, [edit.text])
    if (m?.attachments?.length) props.onAddAttachments(m.attachments)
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
  /** The side chat is over the message box, as the window has no room beside the panes (see sideChat.tsx). */
  const [sideFrame, setSideFrame] = useState(false)
  const [sideError, setSideError] = useState<string>()
  /** The command typed that this agent has not got: it was not sent, and the words stay in the box. */
  const [missingCommand, setMissingCommand] = useState<string>()
  useEffect(() => setMissingCommand(undefined), [text])
  useEffect(() => setSideFrame(false), [session.id, session.vendorSessionId])
  // The shortcut and the offer beside a selected reply open the side chat (see sideQuestion.ts), or say there is none.
  const sideAvailable = useRef(false)
  sideAvailable.current = hasSide
  const showSide = useRef((_quote?: string): void => {})
  showSide.current = (quote) => setSideFrame(!openSideChat(session, quote))
  const { addQuote } = props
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
      showSide.current(quote)
    }
    const back = (e: Event) => {
      const { sessionId, quote } = (e as CustomEvent<MessageBoxRequest>).detail
      if (sessionId !== session.id) return
      if (quote) addQuote.current?.(quote)
      else ref.current?.focus()
    }
    window.addEventListener(MESSAGE_BOX_EVENT, back)
    window.addEventListener(SIDE_QUESTION_EVENT, open)
    return () => {
      window.removeEventListener(SIDE_QUESTION_EVENT, open)
      window.removeEventListener(MESSAGE_BOX_EVENT, back)
    }
  }, [session.id, addQuote])
  const { entries: followUps, read: followUpsRead } = useCodexFollowUps(session.id, codex)
  const heldPaused = useQueuePaused(session.id)
  /** The files Codex's queue lacks; the page's own queue knows its own. */
  const goneFiles = followUps.flatMap((f) => f.gone ?? [])
  const queuePaused = goneFiles.length ? 'files' : followUps.some((f) => f.closed) ? 'closed' : heldPaused
  const [followUpError, setFollowUpError] = useState(false)
  const codexGoal = useCodexGoal(session.id, codex)
  const goal = codex ? codexGoal : session.vendor === 'claude' ? props.goal : null
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalError, setGoalError] = useState<string>()
  const hasGoal = !!goal
  const goalEdits = sentEdits(session.id, session.vendorSessionId)
  useEffect(() => {
    // Words for the goal not yet saved open its editor again, as the chat comes back.
    setEditingGoal(!!goal && goalEdits.get(GOAL_EDIT, goal.objective) !== undefined)
  }, [hasGoal, session.id])
  const changeGoal = async (change: CodexGoalChange): Promise<boolean> => {
    const error = await window.oyakata.changeCodexGoal(session.id, change).catch(() => 'Could not change the goal.')
    setGoalError(error)
    return !error
  }
  // Claude Code takes its /goal as it takes a message, while it works too: it reads it once the turn
  // under way ends, before its goal would have it go on. Not kept back by the app, then.
  const sendGoalCommand = async (command: string): Promise<boolean> => {
    const noted = props.noteBeforeSend()
    const ok = (await Promise.resolve(chatTerminal().sendMessage(session.id, command, session.vendor, [])).catch(() => false)) !== false
    setGoalError(ok ? undefined : 'Could not change the goal.')
    if (ok) props.onSent(command, 0, undefined, undefined, noted)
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
  const planWait = useRef<object | null>(null)
  const stopPlanningRequest = () => {
    planWait.current = null
    setDraftQueueing(session.id, false)
  }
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
      caretWhenShown({ value, caret, scroll: update.caret === undefined })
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
      caretWhenShown({ value, caret: value.length, scroll: true })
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
  const canSend = hasMessage && (!choosing || !!codexSideDraft || mcpDraft || exportDraft)
  const showStatus = codex && attachments.length === 0 && text.trim() === '/status'
  const planning = !chatTerminal().remote && runsChatOnly(session) &&
    (codex || session.vendor === 'claude' || (usesAcp(session) && acpLiveModes(session.vendor).includes('plan')))
    ? planRequest(text) : undefined
  // What Codex's own terminal would do for these: a chat without one does it here.
  const startsNew = usesCodexAppServer(session) && isCodexNewCommand(text, attachments.length)
  const written = usesCodexAppServer(session) && isCodexInitCommand(text, attachments.length) ? CODEX_INIT_REQUEST : text
  const canQueue = codex && !startsNew && (status === 'working' || status === 'needs-approval') && canSend && !props.attachmentsLoading &&
    !exportDraft && !showStatus && !planning && !isCodexPlanCommand(text, attachments.length) && !isCodexCompactCommand(text, attachments.length) && !codexGoalCommand(text, attachments.length)
  const editFollowUp = async (edit: CodexFollowUpEdit) => {
    if (queuePaused && edit.kind === 'send') cancelLimitContinuation(session.id)
    const ok = await window.oyakata.editCodexFollowUp(session.id, edit).catch(() => false)
    setFollowUpError(!ok)
    return ok
  }
  const leftFollowUp = async (edit: OpenEdit) => {
    const m = followUps.find((one) => one.id === edit.id)
    if (m) {
      // Kept until it is out of the queue: as the app closes it is not, and the next page takes the change up.
      keepQueuedEdit(session.id, { text: edit.text, was: m.text, files: m.attachments.map((a) => a.path), id: m.id }, true, m.id)
      if (!(await editFollowUp({ kind: 'delete', id: m.id }))) return
      keepQueuedEdit(session.id, null, true, m.id)
    }
    addBeforeChatDraft(session.id, [edit.text])
    if (m?.attachments.length) props.onAddAttachments(m.attachments)
  }
  // One being changed to a Codex follow-up as the app closed, say: the app keeps its queue, and hands this page it.
  useEffect(() => {
    // Used, or let go, with the first word of what the queue holds.
    if (!followUpsRead) return
    // A window going that was changing one is waited for (see gonePagesOnceEditsLeft): the queue stays held meanwhile.
    void gonePagesOnceEditsLeft([session.id]).then(async ({ gone }) => {
      // All are taken at once: after the first delete the list is another one. Two windows may have changed the same
      // follow-up: it leaves the queue once, with the words of both.
      const lefts = new Map<(typeof followUps)[number], string[]>()
      const pick = eachToItsOwn<(typeof followUps)[number]>()
      for (let left; (left = takeQueuedEdit(session.id, followUps, gone, true, false, pick)); ) lefts.set(left.message, [...(lefts.get(left.message) ?? []), left.text])
      const edits = [...lefts].map(([m, texts]) => ({ id: m.id, text: [...new Set(texts)].join('\n\n'), was: m.text, files: m.attachments.map((a) => a.path) }))
      for (const edit of edits) keepQueuedEdit(session.id, edit, true, edit.id)
      for (const edit of edits) await leftFollowUp(edit)
      // A window gone while one was edited left the queue held: let go once no words are waiting to be taken up.
      if (!chatTerminal().remote && !keepsCodexEdit(session.id)) void window.oyakata.editCodexFollowUp(session.id, { kind: 'release-left' }).catch(() => {})
    })
  }, [followUps, followUpsRead])
  // Sent while a pasted image is still being saved: it goes once the file is in, with it.
  const [sendQueued, setSendQueued] = useState(false)
  const sending = useRef(false)
  const [exportNote, setExportNote] = useState<string>()
  useEffect(() => {
    if (exportNote !== 'Conversation saved.') return
    const timer = setTimeout(() => setExportNote(undefined), 4000)
    return () => clearTimeout(timer)
  }, [exportNote])
  async function saveConversation() {
    if (sending.current || isDraftQueueing(session.id)) return
    setSideError(undefined)
    setExportNote(undefined)
    if (status === 'working' || status === 'needs-approval') return setSideError('Wait for the current turn to finish, then try again.')
    if (session.clearedAt || !session.vendorSessionId) return setSideError('The conversation could not be read.')
    sending.current = true
    setExportNote('Reading the conversation…')
    try {
      const result = await window.oyakata.exportChat(session.id, session.vendorSessionId)
      if (result === 'saved') {
        if (draftText(session.id) === text) setText('')
        setExportNote('Conversation saved.')
        return
      }
      setExportNote(undefined)
      if (result === 'busy') setSideError('Wait for the current turn to finish, then try again.')
      if (result === 'unreadable') setSideError('The conversation could not be read.')
      if (result === 'failed') setSideError('It could not be saved.')
    } catch {
      setExportNote(undefined)
      setSideError('It could not be saved.')
    } finally {
      sending.current = false
    }
  }
  const queueFollowUp = async () => {
    if (!canQueue || sending.current || isDraftQueueing(session.id)) return
    setDraftQueueing(session.id, true)
    setSendQueued(false)
    try {
      const added = await sendWithAttachments(session.id, attachments, (prepared) =>
        editFollowUp({ kind: 'add', text: withReply(reply, written), attachments: prepared }))
      if (!added) {
        setFollowUpError(true)
        return
      }
      if (withReply(reply, text) !== text) saveDraftReply(session.id, '')
      const currentText = ref.current?.value ?? draftText(session.id)
      const current = draftFiles(session.id)
      props.onDiscardAttachments(attachments)
      // Typed on after it while it was being queued: only that stays in the box.
      if (currentText !== text && currentText.startsWith(text) && !current.loading && current.files === attachments) {
        const rest = currentText.slice(text.length)
        saveDraftText(session.id, rest, currentText)
        window.dispatchEvent(new CustomEvent<ChatDraftUpdate>(CHAT_DRAFT_EVENT, { detail: { sessionId: session.id, clearAttachments: true } }))
        return
      }
      if (currentText !== text || current.loading || current.files !== attachments) return
      // The draft that went into the queue may now be shown in a different composer.
      saveDraftText(session.id, '', currentText)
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
    // Typed on after it while its files were read: it goes as it was, and what was typed since waits in the box.
    const was = wordsWaiting.current
    if (was !== null && text !== was && text.startsWith(was)) {
      const typed = text.slice(was.length)
      // A key that came before the box showed the words as they were has what was set aside still in it.
      typedSince.current += setAside.current && typed.startsWith(typedSince.current) ? typed.slice(typedSince.current.length) : typed
      setAside.current = true
      setText(was)
      return
    }
    setAside.current = false
    wordsWaiting.current = null
    setSendQueued(false)
    const since = typedSince.current
    typedSince.current = ''
    if (was !== null && since) typedBack.current = { was, since }
    // One of its files is not there after all, as the note over the box says: the person sends it without, or not.
    if (props.attachmentsError || props.attachmentsTooLarge || props.refusedFolder || props.photoLost) return putTypedBack()
    void submit(submittedChord.current).finally(putTypedBack)
  })
  /** The words in the box as the last Enter sent a message that waits for its files, and what was typed after them since. */
  const wordsWaiting = useRef<string | null>(null)
  const typedSince = useRef('')
  /** What was typed since is set aside, and the box may not show the words without it yet. */
  const setAside = useRef(false)
  /** What was typed after a message that went as it was, kept aside while it goes: back in the box as the message leaves it. */
  const typedBack = useRef<{ was: string; since: string } | null>(null)
  const putTypedBack = () => {
    const back = typedBack.current
    if (!back) return
    typedBack.current = null
    const now = ref.current?.value ?? draftText(session.id)
    // Still in the box (it could not go): the words typed follow it. Typed on meanwhile: after them.
    setText(now.startsWith(back.was) ? `${back.was}${back.since}${now.slice(back.was.length)}` : `${back.since}${now}`)
  }
  useEffect(() => {
    const back = typedBack.current
    if (back && text !== back.was) putTypedBack()
  }, [text])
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
    // Only words wait for an agent that is not there yet (see below): a command stays in the box, to send in a moment.
    if (connecting && !running && /^\s*[/!]/.test(text)) {
      setFailed(true)
      return false
    }
    setFailed(false)
    if (exportDraft) {
      await saveConversation()
      return false
    }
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
      const question = codexSideDraft[1]?.trim() ?? ''
      showSide.current()
      // Still answering another: the words stay in the box.
      if (question && !askSideChat(session, { quote: '', text: question })) return false
      setText('')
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
    const named = !planning && !attachments.length && usesAcp(session) ? knownCommandIn(text) : null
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
      // Pressed again, it is these words that go.
      wordsWaiting.current = text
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
    if (startsNew) {
      if (!props.onNewConversation) setSideError('Start a new conversation on the computer.')
      else if (status === 'working' || status === 'needs-approval' || isCompacting(session.id)) setSideError('Wait for the current turn to finish, then try again.')
      // They were written for this conversation, and would go to the new one.
      else if (followUps.length) setSideError('Send or delete the waiting messages first.')
      else {
        setText('')
        setFailed(false)
        props.onNewConversation()
      }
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
    let request = planning
    if (request) {
      if (changingMode.current) return false
      const waiting = {}
      planWait.current = waiting
      setDraftQueueing(session.id, true)
      try {
        const result = await window.oyakata.enterPlan(session.id).catch(() => ({ error: 'Could not change plan mode.' }))
        if (planWait.current !== waiting || !ref.current) return false
        setPlanError(result.error)
        const current = draftFiles(session.id)
        if (result.error || draftText(session.id) !== text || draftReply(session.id) !== reply || current.loading || current.files !== attachments) return false
        if ('command' in result && result.command) request = undefined
      } finally {
        if (planWait.current === waiting) stopPlanningRequest()
      }
    }
    const message = request ?? written
    const outgoing = withReply(reply, message)
    const replying = outgoing !== message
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
    if (!request && hold(into) && !claudeSideDraft) {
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
    // One with files, or a command, does not wait for its agent to be there: it is told, as before, that it could not go.
    if (!request && !attachments.length && !claudeSideDraft && !/^\s*[/!]/.test(outgoing) && holdUntilConnected(session.id, outgoing.trim(), session.vendor)) {
      setText('')
      if (replying) setReply('')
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
    let paths: string[] = []
    const at = Date.now()
    let noted: SentNote | undefined
    try {
      accepted = await sendWithAttachments(session.id, attachments, async (prepared) => {
        paths = prepared.map((a) => a.path)
        noted = props.noteBeforeSend()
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
        props.onSent(outgoing.trim(), attachments.length, chatTerminal().remote ? undefined : paths, at, noted)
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
  const walk = useRef<PromptWalk | null>(null)
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (planWait.current && e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      stopPlanningRequest()
      return
    }
    if ((e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) && !BARE_MODIFIERS.has(e.key)) typedInBox(session.id)
    const bare = !e.nativeEvent.isComposing && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
    const up = (e.key === 'ArrowUp' || e.code === 'ArrowUp') && bare
    const down = (e.key === 'ArrowDown' || e.code === 'ArrowDown') && bare
    // A prompt brought back may open a list (a /command, an @name): the arrows stay with the walk
    // while the box holds it as it was brought.
    const walked = walk.current?.sessionId === session.id && e.currentTarget.value === walk.current.list[walk.current.at]
    if (!walked && picker.onKeyDown(e)) return
    // Up on the first line takes the last queued message back, as in Claude Code.
    const queued = heldOf(session.id).at(-1)
    if (up && queued && !chatTerminal().remote && onFirstLine(e.currentTarget)) {
      e.preventDefault()
      takeBackHeld(queued)
      return
    }
    // Up in an empty box brings back the previous prompt, and on Up and Down walk through them from
    // the first and last rows of what was brought back. Looked at before the input method's keys
    // are left to it: one that is on may hand Up over as its own key (229) with nothing being
    // composed, and an empty box holds nothing for it to move through.
    const empty = e.currentTarget.value === '' && !attachments.length && !props.attachmentsLoading
    if (!chatTerminal().remote && ((up && (empty || (walked && onFirstLine(e.currentTarget)))) || (down && walked && onLastLine(e.currentTarget)))) {
      const got = walkPrompts(walk.current, props.sentPrompts, session.id, e.currentTarget.value, up ? -1 : 1)
      walk.current = got?.walk ?? null
      if (got) {
        e.preventDefault()
        setText(got.text)
      }
      return
    }
    // Any other key with a list open is the list's.
    if (walked && !up && !down && picker.onKeyDown(e)) return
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
    if (m.text) setText(text.trim() ? `${text}\n${m.text}` : m.text)
    if (m.paths?.length) props.onAddSentPaths(m.paths)
    props.onDropSent(m.id)
    ref.current?.focus()
  }
  const stuck = useStreamMessagesStuck(session.id)
  // They leave the queue first, so that none goes as well once Codex answers.
  const takeBackWaiting = async () => {
    const back = await window.oyakata.codexTakeBackWaiting(session.id).catch(() => [])
    if (!back.length) return
    typedInBox(session.id)
    const words = back.map((m) => m.text).filter((words) => words.trim())
    const now = ref.current?.value ?? ''
    if (words.length) setText([...(now.trim() ? [now] : []), ...words].join('\n'))
    const files = back.flatMap((m) => m.attachments)
    if (files.length) props.onAddAttachments(files)
    const cards = props.sent.filter((m) => !m.lost)
    for (const m of back) {
      const at = cards.findIndex((card) => card.text === m.text.trim())
      if (at >= 0) props.onDropSent(cards.splice(at, 1)[0]!.id)
    }
    ref.current?.focus()
  }
  const firstQueued = props.sent.find((m) => !m.lost)
  // Answering a card with the keyboard (Enter on Yes) removes the button that had the keyboard, and
  // the keyboard is then nowhere. It goes to the message box, unless it was put somewhere else, or the
  // card went by itself (answered elsewhere, or no longer asked): then the box waits to be pressed.
  const keyboardInCard = useRef(false)
  const hasCard = !!approval
  useEffect(() => {
    if (hasCard || !keyboardInCard.current) return
    keyboardInCard.current = false
    const now = document.activeElement
    if ((!now || now === document.body) && !keysWaitForPress()) ref.current?.focus()
  }, [hasCard])

  // A card that comes while the box was only given the keyboard by a click elsewhere takes it back.
  const asking = !!(approval || secretRequest || browserAccess || scheduleAsk)
  useEffect(() => {
    if (asking) giveKeysBack(ref.current)
  }, [asking])

  return (
    <div className="composer" onFocusCapture={(e) => { keyboardInCard.current = !!(e.target as HTMLElement).closest('.approval, .question-card') }}>
      {secretRequest && <SecretCard key={secretRequest.id} request={secretRequest} label={label} />}
      {browserAccess && <BrowserAccessCard key={browserAccess.id} request={browserAccess} label={label} />}
      {scheduleAsk && <ScheduleHereCard key={scheduleAsk.id} ask={scheduleAsk} />}
      {approval?.mcpAsk ? (
        <McpAskCard key={approval.id} request={approval} ask={approval.mcpAsk} />
      ) : approval?.questions?.length ? (
        <QuestionCard
          key={approval.id}
          promptId={approval.id}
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
          promptId={approval.id}
          sessionId={session.id}
          plan={approval.plan}
          subagent={approval.subagent}
          label={label}
          streamApproval={approval.viaStream ? approval : undefined}
          onShowTerminal={props.onShowTerminal}
        />
      ) : approval && !approval.answerInTerminal ? (
        <ApprovalCard key={approval.id} request={approval} label={label} onShowTerminal={props.onShowTerminal}
          box={chatTerminal().remote ? undefined : { empty: !text && !attachments.length && !props.attachmentsLoading && !reply && !queueing && !planWait.current, enterIsNewLine: modifierSends }} />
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
      {hostSlow && !running && !props.agentMissing && !chatTerminal().needsFolderTrust?.(session.id) && <div className="composer-note" role="status">{hostSlowWords()}</div>}
      {!hostSlow && !reconnecting && !props.agentMissing && !props.conversationGone && !running && status !== 'not-started' && !chatTerminal().needsFolderTrust?.(session.id) && (
        <div className="composer-note composer-stopped" role="status">
          <span>
            <span aria-hidden="true">■ </span>
            {t(wantsHost(stoppedError) ? stoppedError : openElsewhere
              ? 'This conversation is open somewhere else, such as in another app or a terminal. Close it there, then click Restart above the chat, or continue in a copy.'
              : status === 'exited' && !chatTerminal().remote
                ? '{agent} is not running. Click Restart above the chat.'
                : '{agent} is not running', { agent: label })}
          </span>
          {openElsewhere && props.onContinueInCopy && <button type="button" className="primary" onClick={props.onContinueInCopy}>{t('Continue in a copy')}</button>}
          {stoppedError && !openElsewhere && !wantsHost(stoppedError) && <pre className="composer-error">{whyNotStarted(stoppedError, t)}</pre>}
        </div>
      )}
      {startsIt && !reconnecting && !waitingFirstMessage(session.id) && <div className="composer-note" role="status">{t('{agent} is not running. Your message starts it again.', { agent: label })}</div>}
      {filesGoing.to && <div className="composer-note" role="status">{t('Sending the files to {machine}…', { machine: filesGoing.to })}</div>}
      {((failed && takesWords) || firstUnsent) && <div className="composer-note ask">{filesGoing.refused ?? t((firstUnsent && unsentWords(session.id)) || chatTerminal().whyNotSent?.(session.id) || 'The message could not be sent. Try again in a moment.')}</div>}
      {session.vendor === 'claude' && <ClaudeSettingsNote sessionId={session.id} cwd={session.cwd} />}
      {codex && !chatTerminal().remote && <CodexSandboxNote sessionId={session.id} />}
      {codex && <CodexHooksNote sessionId={session.id} />}
      {goal && <GoalRow key={session.id} goal={goal} actions={goalActions} edits={goalEdits} editing={editingGoal} onEditing={setEditingGoal} disabled={!running} />}
      {goalError && <div className="composer-note ask" role="alert">{t(goalError)}</div>}
      {(plan || showChecklist) && <TaskPanel plan={plan} todos={showChecklist ? checklist : []} latest={!!plan || session.vendor === 'codex'} />}
      {queuePaused && (props.held.length > 0 || followUps.length > 0) && (
        <div className="composer-note ask" role="status">
          <span>{queuePaused === 'files' ? t('Queue paused because attached files are gone: {files}. Resume sends the messages without them.', { files: [...new Set([...goneFiles, ...queueMissing(session.id)])].map((p) => p.split(/[\\/]/).pop()).join(', ') }) : queuePaused === 'closed' ? t('Queue paused because Oyakata was closed.') : queuePaused === 'stopped' ? t('Queue paused because the session was stopped.') : queuePaused === 'refused' ? filesGoing.refused ?? t('The message could not be sent. Try again in a moment.') : t('Queue paused because the last turn failed.')}</span>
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
      {stuck && (
        <div className="composer-note ask" role="alert">
          <span>{t('Not sent yet: Codex is not answering in this conversation. Your message goes once it does.')}</span>
          <button type="button" className="mini" onClick={() => window.oyakata.codexOpenAgain(session.id)}>{t('Try again')}</button>
          <button type="button" className="mini" onClick={() => void takeBackWaiting()}>{t('Put back in the box')}</button>
        </div>
      )}
      {(props.sent.length > 0 || props.held.length > 0) && (
        <ul className="chat-sent" aria-label={t('Sent messages')}>
          <QueuedMessageRows entries={props.held} held onEditing={(open) => keepWhileChanging(session.id, open)} onTyped={(edit) => keepQueuedEdit(session.id, edit)} onLeft={leftHeld} onChange={(change) => changeHeld(session.id, change)} actions={(m, index) => (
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
                {m.lost ? t('Not delivered?') : stuck ? t('Not sent yet') : status === 'working' || status === 'needs-approval' ? t('Waiting to be read') : m.unsure ? t('Not known yet whether it arrived') : t('Sending…')}
              </span>
              <span className="chat-sent-text">{[m.files ? t('{count} attached', { count: m.files }) : '', m.text].filter(Boolean).join(' · ')}</span>
              {m.lost && (
                <>
                  {/* Files sent from a phone are not kept here: with no words either, there is nothing to put back. */}
                  {(m.text || !!m.paths?.length) && (
                    <button type="button" className="mini" title={t('The conversation does not show this message. Puts it back in the box to send again.')} onClick={() => putBack(m)}>
                      {t('Put back in the box')}
                    </button>
                  )}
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
      {planError && <div className="composer-note ask" role="alert">{t(planError)}</div>}
      {codex && <CodexFollowUpList sessionId={session.id} entries={followUps} working={working} sendDisabled={!running || status === 'needs-approval'} onEdit={editFollowUp} onLeft={leftFollowUp} />}
      {codex && followUpError && <div className="composer-note ask" role="alert">{t('Could not update the queued follow-up.')}</div>}
      {props.attachmentsTooLarge && <div className="composer-note ask" role="status">{t('A pasted file over {size} MB cannot be attached. Save it as a file and attach that.', { size: DRAFT_ATTACHMENT_MAX_BYTES / 1024 / 1024 })}</div>}
      {props.refusedFolder && <div className="composer-note ask" role="status">{t('{file} is a folder. Only files can be sent to {machine}.', { file: props.refusedFolder.name, machine: props.refusedFolder.machine })}</div>}
      {props.photoNote && <div className="composer-note ask" role="status">{t(props.photoNote)}</div>}
      {props.attachmentsError && <div className="composer-note ask" role="status">{t('Some draft attachments could not be saved or removed.')}</div>}
      {exportNote && <div className="composer-note" role="status">{t(exportNote)}</div>}
      {sideError && <div className="composer-note ask" role="alert">{t(sideError)}</div>}
      {missingCommand && <div className="composer-note ask" role="alert">{t('{agent} has no /{name}, so the message was not sent.', { agent: label, name: missingCommand })}</div>}
      {mcpOpen && <McpPanel sessionId={session.id} folder={session.cwd} account={session.account?.folder} onClose={() => setMcpOpen(false)} />}
      {sideFrame && <SideChat session={session} frame onClose={() => {
        setSideFrame(false)
        leaveSideChat(session.id)
        ref.current?.focus()
      }} />}
      <ApiKeyNote text={text} onChange={(value) => { setText(value); ref.current?.focus() }} />
      <div className="composer-box">
        <PickerList picker={picker} />
        {reply && (
          <div className="composer-note composer-reply" role="group" aria-label={replyHead}>
            <span className="composer-reply-words" title={replyShown}>
              <b>{replyHead}</b> <span dir="auto">{itemReply ? reply.split('\n').join(' · ') : firstLine(replyShown)}</span>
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
          placeholder={suggestion || (!takesWords ? t('{agent} is not running', { agent: label }) : working ? (whileWorking(false).into ? t('Message {agent} while it works…', { agent: label }) : t('Add a message to the queue…')) : t('Message {agent}…', { agent: label }))}
          disabled={!takesWords}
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
        {/* While the agent works and nothing is typed, the button stops its turn (Esc in the agent). */}
        {planWait.current || (working && !hasMessage) ? (
          <button className="primary send stop" onClick={() => planWait.current ? stopPlanningRequest() : chatTerminal().sendEscape(session.id)} aria-label={t('Stop')} title={t('Stops the current turn (Esc)')}>
            ■
          </button>
        ) : (
          <button className="primary send" disabled={!takesWords || !canSend || queueing} onClick={() => void submit(false)} aria-label={t('Send')} title={draftHint ?? t('Send')}>
            ↑
          </button>
        )}
      </div>
    </div>
  )
}
