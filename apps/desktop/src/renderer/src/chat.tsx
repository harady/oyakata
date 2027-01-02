// The chat view: a session's conversation shown as messages, with a message
// box. It is a second view of the same
// running agent as the terminal: messages are read from the vendor's own
// conversation file, and what is sent goes to the terminal (see core/chat.ts).

import { keysWaitForPress } from './typingToComposer'
import type { HistoryFind } from '../../shared/api'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { parseItemAnswerMessage, parseHandoff, parsePullRequestAsk, parseBotWake,
  beginCompaction,
  usesAcp,
  usesCodexAppServer,
  shownConversation,
  type ShownCache,
  isOverSsh,
  formatChatQuote,
  filesChangedSince,
  filesToRestore,
  latestTodos,
  claudeGoal,
  steeredIn,
  sentBeforeRead,
  undelivered,
  unshownMessages,
  vendorById,
  type SentMessage,
  type Session,
  type SessionStatus,
  streamingReplyText,
  withCutReplies,
  runsChatOnly,
  MOBILE_FILE_BYTES,
  MOBILE_MAX_PHOTOS,
  mobileFileProblem,
  unansweredSinceHandOver,
  isHere,
  type OtherChanges,
} from '@oyakata/core'
import { FilesBeforeNote } from './filesBeforeNote'
import { modelLines, useOwnNotices, withOwnNotices } from './ownNotices'
import { useStreamMessagesQueued, useStreamingReply, useToolProgress } from './streamingReplies'
import { useFadeIn } from './streamingFade'
import { chatTerminal, phoneCan } from './chatTerminal'
import { dropPhotos, keepPhotos, keptPhotos, onPhotosDropped } from './mobile/keptPhotos'
import { isPhotoFile } from './mobile/phonePhoto'
import { onFirstMessage, unsentFirstMessage, waitingFirstMessage } from './firstMessages'
import { useHostSlow, wantsHost } from './hostSlow'
import { currentLanguage, t } from './i18n'
import { useSteerTimes } from './steers'
import { useCiResult } from './ciResults'
import { nextNoted, useCompacting, useCompactionAskedSince } from './compacting'
import { ATTACH_EVENT, useAttachments, useFileDrop, type DraggedChatImage } from './attachments'
import { useSessionAttachments } from './draftAttachments'
import { ChatTasks } from './chatTasks'
import { ChatFind, type ChatFindMatch, type ChatFindOutside } from './chatFind'
import { BackgroundTools, ChatFindTarget, ChatLocation, FollowLatest, LiveOutput, NO_STEERED_MESSAGES, ReadWhole, ReplyTo, Rewind, SentNow, ToolProgress, ToolsStopped, UndoClear, ClearedFor, type RewindRequest } from './chatContexts'
import { sentEdits } from './chatDraft'
import { MessageText } from './chatMarkdown'
import { QuoteOffer } from './chatQuote'
import { askAside, hasSideQuestion } from './sideQuestion'
import { latestTurnPrompt, promptAtRest } from './workingTurnStart'
import { WorkingRow } from './chatWorking'
import { Composer, RUNNING, type SentNote } from './chatComposer'
import { dropHeld, holdMessage, keepFirstMessage, releaseHeld, sendHeld, setReleaser, takesHeld, useHeld, type HeldMessage } from './heldMessages'
import { conversationFor, readWhole, useConversation } from './chatConversation'
import { NO_SENDER, SenderOpener, ClearedLine } from './chatMessage'
import { ChatRail } from './messageRail'
import { RAIL_MIN_WIDTH } from '../../shared/messageRail'
import { ShownBlock } from './chatBlocks'
import { useTranscriptView } from './chatViewState'
import { ChatPeek } from './chatPeek'
import { blockKey, columnLimit, useChatWindow } from './chatWindow'
import { chatOnPage, settleKept, useEndedBefore } from './sentBefore'
import { isGoOnWords } from './goOnWords'
import { keepSentCards, ofConversation, onPhoneSent, restoredSentCards, sentCards } from './sentCards'
import { useCutReplies } from './cutReplies'
import { connectionEnded, markPassed, nextDue, settleDue } from './sentSettling'

// App imports the type from here.
export type { RewindRequest }

/** How long a sent message may stay unshown, the agent no longer busy, before it counts as not delivered. */
const SENT_SETTLE_MS = 8000
/** The same for the first message of a conversation: the agent may need this long just to start (a slow computer, a first run). */
const FIRST_SENT_SETTLE_MS = 30_000

/** A block of the reply still being written, its new words coming in from faint to full ink. */
function StreamingText({ text }: { text: string }) {
  const block = useRef<HTMLDivElement>(null)
  useFadeIn(block, text)
  // The same height as the message it turns into, the copy row too.
  return <div ref={block} className="chat-streaming"><MessageText text={text} copy={!chatTerminal().remote} streaming /></div>
}

/** Gives a message box the keyboard: at once, or, while its agent is starting, as soon as it can be written in, unless something else was pressed or got it by then. */
function focusOnceEnabled(box: HTMLTextAreaElement): void {
  if (!box.disabled) return box.focus()
  const enabled = new MutationObserver(() => {
    if (box.disabled) return
    stop()
    if (document.activeElement === document.body) box.focus()
  })
  const stop = () => {
    enabled.disconnect()
    window.removeEventListener('pointerdown', stop, true)
    window.removeEventListener('focusin', stop, true)
  }
  enabled.observe(box, { attributes: true, attributeFilter: ['disabled'] })
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('focusin', stop, true)
}

/**
 * The room beside each chat's text as last measured, and that of the chat measured last. A chat shown
 * again starts with its own, so that its rows are laid out once, not again when the same is measured.
 */
const sidesOf = new Map<string, { gutter: number; scrollbar: number }>()
let lastSides = { gutter: 0, scrollbar: 0 }

export function ChatView(props: {
  session: Session
  agentMissing?: boolean
  /** On a phone, which is not told the folder: whether the session runs on a machine reached over ssh. */
  overSsh?: boolean
  conversationGone?: boolean
  onContinueInCopy?: () => void
  /** Opens the choice of where the chat works. */
  onChangeLocation?: () => void
  workbenchId?: string
  paneId?: string
  status: SessionStatus
  commandPreviews?: ReactNode
  onShowTerminal: () => void
  searchRequest?: number
  historyFind?: HistoryFind & { request: number }
  onCloseSearch?: () => void
  /** Takes the chat back to before a message (see Rewind); unset where it cannot be. */
  onRewind?: (req: RewindRequest) => Promise<string | null>
  /** Goes back to the conversation just cleared; unset where it cannot be. */
  onUndoClear?: () => void
  /** Opens the conversation this one was cleared out of; unset where it cannot be. */
  onOpenPrevious?: () => void
  /** Leaves the conversation for a new one in this session. */
  onNewConversation?: () => void
  /** Opens the session a message came from, by its name; null when no such session is there. */
  openSessionNamed?: (name: string) => (() => void) | null
}) {
  const { session, status, onRewind, workbenchId, paneId } = props
  const location = useMemo(() => ({
    folder: session.cwd,
    origin: workbenchId && paneId ? { workbenchId, paneId, sessionId: session.id } : undefined,
    // The images a Grok Build reply names are in the conversation's own folder, not the project's.
    grokConversation: session.vendor === 'grok' ? session.vendorSessionId : undefined,
  }), [session.cwd, session.id, workbenchId, paneId, session.vendor, session.vendorSessionId])
  const { items, loaded, before, after, reading: readingFile, outline, landed } = useConversation(session)
  const compacting = useCompacting(session.id)
  const codexRewind = usesCodexAppServer(session) && !chatTerminal().remote
  const rewindBusy = status === 'working' || status === 'needs-approval' || status === 'background' || (codexRewind && compacting)
  const transcriptView = useTranscriptView(session.id)
  const view = session.vendor === 'claude' ? transcriptView : undefined
  const itemsNow = useRef(items)
  itemsNow.current = items
  const edits = useMemo(() => sentEdits(session.id, session.vendorSessionId), [session.id, session.vendorSessionId])
  const rewind = useMemo(
    () =>
      onRewind && session.chatOnly && session.vendorSessionId && (session.vendor === 'claude' || codexRewind)
        ? { vendor: codexRewind ? 'codex' as const : 'claude' as const, edits, busy: rewindBusy, go: onRewind, onNews: conversationFor(session).listeners.subscribe, filesToRestore: async (messageId: string) => {
            const itemsNow = () => conversationFor(session).view.items
            if (codexRewind || !filesChangedSince(itemsNow(), messageId).length) return { files: [], all: true }
            const told = await window.oyakata.streamFilesToRestore(session.id, messageId).catch(() => null)
            const files = filesToRestore(itemsNow(), messageId, told)
            const others = files.length && isHere(session.cwd) ? await window.oyakata.otherChanges(session.vendorSessionId!, messageId, files.map((file) => file.path)).catch(() => ({})) as Record<string, OtherChanges> : {}
            return { files: files.map((file) => (others[file.path] ? { ...file, others: others[file.path] } : file)), all: !!told }
          } }
        : null,
    [onRewind, session.id, session.vendor, session.chatOnly, session.vendorSessionId, session.cwd, codexRewind, rewindBusy, edits],
  )
  const readWholeHere = useCallback((toolIds: readonly string[]) => void readWhole(conversationFor(session), toolIds), [session])
  // A session in Claude Code's stream mode has no terminal to show, and writes its reply here as it goes.
  const chatOnly = runsChatOnly(session)
  const showTerminal = chatOnly || chatTerminal().remote ? undefined : props.onShowTerminal
  const streaming = useStreamingReply(session.id)
  const progress = useToolProgress(session.id, session.vendorSessionId)
  // Kept past the turn's end only for this conversation: one cleared has none of it.
  const streamingText = useMemo(() => (streaming.ended && (!items.length || session.clearedAt) ? [] : streamingReplyText(streaming, items)), [streaming, items, session.clearedAt])
  // Interruptions the app caused with Send now are not shown; the messages they brought in
  // are marked as sent now. The user's own Esc still shows as an interruption.
  const steerTimes = useSteerTimes(session.id)
  const steered = useMemo(() => steeredIn(items, steerTimes), [items, steerTimes])
  const cuts = useCutReplies(session.vendorSessionId)
  const shownItems = useMemo(() => {
    const said = steered.interruptions.size ? items.filter((i) => !steered.interruptions.has(i.id)) : items
    return cuts.length ? withCutReplies(said, cuts) : said
  }, [items, steered, cuts])
  const chatRef = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState<ChatFindMatch | null>(null)
  const searchMatch = props.searchRequest ? found : null
  // Where the keyboard was as the find bar was asked for (before it takes the keyboard).
  const findFrom = useRef<{ request: number | undefined; from: Element | null }>({ request: undefined, from: null })
  if (findFrom.current.request !== props.searchRequest) findFrom.current = { request: props.searchRequest, from: document.activeElement }
  // The match the chat was last taken to (its message and which time in it).
  const matchShown = useRef<string | null>(null)
  // Find looks in the rest of a long conversation's file too, through the chat worker.
  const vendorSessionId = session.vendorSessionId
  const findOutside = useMemo<ChatFindOutside | undefined>(() => {
    if (!vendorSessionId || (session.vendor !== 'claude' && session.vendor !== 'codex')) return undefined
    return { before, after, find: (query, ranges) => window.oyakata.findInChat(session.id, session.vendor, vendorSessionId, query, ranges) }
  }, [session.id, session.vendor, vendorSessionId, before, after])
  // Text selected in a reply is offered to the message box as a quote (see QuoteOffer).
  const addQuote = useRef<((quote: string) => void) | null>(null)
  const startReply = useRef<((sent: string) => void) | null>(null)
  const replyTo = useMemo(() => ({ sessionId: session.id, start: (sent: string) => startReply.current?.(sent) }), [session.id])
  const quote = (text: string) => {
    window.getSelection()?.removeAllRanges()
    addQuote.current?.(formatChatQuote(text))
  }
  const label = vendorById(session.vendor).label

  // Messages sent from the box that the conversation does not show yet.
  const [sent, setSent] = useState<SentMessage[]>(() => {
    const first = waitingFirstMessage(session.id)
    return first ? [{ id: 1, text: first.text, files: first.files, before: [] }] : ofConversation(sentCards.get(session.id) ?? restoredSentCards(session.id), session.vendorSessionId)
  })
  useEffect(() => {
    if (sent.length) sentCards.set(session.id, sent)
    else sentCards.delete(session.id)
    // Kept beyond a restart too: what the agent had not read goes with its process (see sentCards.ts).
    // Of the messages it was sent after, only those of the same words matter: an earlier one of them must not be taken for it. One not loaded yet is kept: the conversation is not read when a page opens.
    keepSentCards(session.id, sent.map((m) => ({ ...m, before: m.before.filter((id) => { const i = itemsNow.current.find((x) => x.id === id && x.kind === 'user'); return !i || (i.kind === 'user' && !undelivered({ ...m, before: [] }, [i])) }) })))
    // What is shown here as not sent is not given back a second time.
    const first = waitingFirstMessage(session.id)
    if (first && sent.some((m) => m.text === first.text)) keepFirstMessage(session.id, null)
  }, [session.id, sent])
  const nextSent = useRef(Math.max(0, ...sent.map((m) => m.id)) + 1)
  useEffect(() => onPhoneSent(session.id, (message) => {
    const id = nextSent.current++
    setSent((list) => [...list, { ...message, id }])
  }), [session.id])
  // One taken just as the chat is left (its tab closed) is kept as the others are.
  const onScreen = useRef(false)
  useEffect(() => {
    onScreen.current = true
    const off = chatOnPage(session.id)
    return () => {
      onScreen.current = false
      off()
    }
  }, [session.id])
  const addSent = (m: SentMessage) => {
    if (onScreen.current) return setSent((list) => [...list, m])
    const list = [...(sentCards.get(session.id) ?? []), m]
    sentCards.set(session.id, list)
    keepSentCards(session.id, list)
  }
  // Those kept from before, of an agent that ended meanwhile, wait for nothing any more, whatever it does since.
  const endedBefore = useEndedBefore(session.id)
  useEffect(() => {
    if (endedBefore && loaded && sent.some((m) => m.kept && !m.lost)) setSent((list) => settleKept(list, items, before > 0, isGoOnWords))
  }, [endedBefore, loaded, sent, items, before])
  // Messages typed while the agent works, kept back by the app (heldMessages.ts) until its turn ends.
  const held = useHeld(session.id)
  const waiting = useMemo(() => unshownMessages(sent, items), [sent, items])
  const sentPrompts = () => {
    // What the app wrote for the person is not theirs to write again.
    const typed = (text: string) => !text.startsWith('[Oyakata:') && !isGoOnWords(text) && !parseItemAnswerMessage(text) && !parseHandoff(text) && !parsePullRequestAsk(text) && !parseBotWake(text)
    const said = items.flatMap((item) => (item.kind === 'user' && typed(item.text) ? [item.text] : []))
    return [...said, ...waiting.flatMap((message) => (!message.begun && typed(message.text) ? [message.text] : []))]
  }
  const overSsh = props.overSsh ?? isOverSsh(session.cwd)
  useEffect(() => {
    if (waiting.length !== sent.length) setSent(overSsh ? markPassed(sent, waiting, items, performance.now()) : waiting)
  }, [waiting, sent, items, overSsh])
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
  // Nothing can be written below then: the message box says why.
  const noHost = useHostSlow(session.cwd) || wantsHost(chatTerminal().exitError(session.id))
  // One that did not go is back in the message box (on a phone), not waiting above it.
  const firstUnsent = useSyncExternalStore(onFirstMessage, () => unsentFirstMessage(session.id))
  useEffect(() => {
    if (firstUnsent !== null) setSent((list) => list.filter((m) => m.text.trim() !== firstUnsent))
  }, [firstUnsent])
  // Once the agent has not been busy for a few seconds, a message still not in the conversation
  // is not waiting any more. One that seems not to have arrived stays, said so, to be put back in
  // the box; the others (a command that records nothing) go. Not while the first message still
  // waits for the agent to start.
  const busy = status === 'working' || status === 'needs-approval'
  // Claude and Codex report when they work: one that does not (after a restart, resumed and quiet), with a call that has no result, left it unfinished.
  const toolsStopped = (session.vendor === 'claude' || session.vendor === 'codex') && !(busy || status === 'background' || status === 'quiet')
  // Counted from when it was sent or the agent stopped, not from the conversation's latest line:
  // lines that go on coming (background work) would keep it waiting.
  const latestItems = useRef(items)
  latestItems.current = items
  const moreBefore = useRef(false)
  moreBefore.current = before > 0
  const waitingCount = sent.filter((m) => !m.lost).length
  // A conversation with nothing in it yet is the agent's first start, which can take a while.
  const settleMs = items.length === 0 ? FIRST_SENT_SETTLE_MS : SENT_SETTLE_MS
  const mayBeOnItsWay = status !== 'exited' && overSsh
  const queuedByStream = useStreamMessagesQueued(session.id)
  useEffect(() => {
    if (busy || firstWaiting || queuedByStream || !loaded || !waitingCount) return
    const settle = (m: SentMessage): SentMessage => (mayBeOnItsWay && !m.gone ? { ...m, unsure: m.unsure ?? performance.now() } : { ...m, lost: true })
    const timer = setTimeout(() => setSent((list) => list.flatMap((m) => (m.lost ? [m] : undelivered(m, latestItems.current) && !sentBeforeRead(m, latestItems.current, moreBefore.current, isGoOnWords) ? [settle(m)] : []))), settleMs)
    return () => clearTimeout(timer)
  }, [busy, firstWaiting, loaded, queuedByStream, waitingCount, settleMs, mayBeOnItsWay])
  // Over ssh, one that may still have been on its way is settled later, by its own clock
  // (sentSettling.ts). The one sent while the session was closed is on its way over the next connection.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && status === 'exited') setSent(connectionEnded)
    wasOpen.current = status !== 'exited'
  }, [status])
  const idle = !busy && !firstWaiting && !queuedByStream
  const due = nextDue(sent, idle)
  useEffect(() => {
    if (!loaded || due === null) return
    const timer = setTimeout(() => setSent((list) => settleDue(list, latestItems.current, idle, Math.max(due, performance.now()))), Math.max(due - performance.now(), settleMs))
    return () => clearTimeout(timer)
  }, [due, idle, loaded, settleMs])

  // Files and images waiting in the message box, added by dropping them anywhere on the chat
  // or pasting them into the box.
  // On a phone, the photos added are kept here (each sent to the computer as it is added, and named by the
  // id it gives); on the computer, with the session's draft (see draftAttachments.ts).
  const remote = chatTerminal().remote
  const onComputer = useSessionAttachments(session.id, !remote)
  const onPhone = useAttachments(remote ? keptPhotos(session.id) : [], (file) => chatTerminal().addPhoto?.(file) ?? Promise.resolve(null))
  // Kept for the chat opened again.
  useEffect(() => {
    if (remote) keepPhotos(session.id, onPhone.attachments)
  }, [remote, session.id, onPhone.attachments])
  useEffect(() => (remote ? onPhotosDropped(session.id, (ids) => ids.forEach(onPhone.remove)) : undefined), [remote, session.id])
  // Only the agents that take a picture are sent one from a phone, at most MOBILE_MAX_PHOTOS in a message,
  // whether added with the button or pasted.
  const [photoLimit, setPhotoLimit] = useState(false)
  // Files that are not pictures go the same way where the computer takes them (see MOBILE_FILE_BYTES); one it
  // would refuse is said so here, before it is sent.
  const [fileNote, setFileNote] = useState('')
  const withFiles = phoneCan('files')
  const addPhotos = (picked: readonly File[]) => {
    if ((session.vendor !== 'claude' && session.vendor !== 'codex') || !phoneCan('photos')) return
    const files = picked.filter((file) => {
      const why = withFiles && !isPhotoFile(file) ? mobileFileProblem(file.name, file.size) : null
      if (why) setFileNote(why === 'big' ? t('{name} is over {size} KB, the most that can be sent from here.', { name: file.name, size: Math.floor(MOBILE_FILE_BYTES / 1024) }) : t('{name} is a kind of file a phone does not send.', { name: file.name }))
      return !why
    })
    if (files.length === picked.length) setFileNote('')
    const room = Math.max(0, MOBILE_MAX_PHOTOS - onPhone.attachments.length - onPhone.reading)
    setPhotoLimit(files.length > room)
    if (room) onPhone.addFiles(files.slice(0, room))
  }
  const photoNote = remote
    ? fileNote || (photoLimit ? (withFiles ? 'Up to 4 photos or files go in one message.' : 'Up to 4 photos go in one message.') : onPhone.failed ? (withFiles ? 'A photo or file could not be sent to the computer. Try again.' : 'A photo could not be sent to the computer. Try again.') : undefined)
    : undefined
  const { attachments, loading: attachmentsLoading, error: attachmentsError, tooLarge: attachmentsTooLarge, refusedFolder, addFiles, addPaths, addNamedImages, addSentPaths, addAttachments, remove, discard } = remote
    ? { ...onComputer, attachments: onPhone.attachments, loading: onPhone.loading, addFiles: addPhotos, remove: onPhone.remove, discard: (files: readonly { id: number }[]) => { dropPhotos(session.id, new Set(files.map((f) => f.id))); setPhotoLimit(false); setFileNote(''); onPhone.clearFailed(); files.forEach((f) => onPhone.remove(f.id)) } }
    : onComputer
  // An image of a conversation (this one's or another's) dropped on the box goes as its path: the
  // picture is in that conversation already, and the agent opens the file only when it needs to.
  const takeChatImage = (dragged: DraggedChatImage) => {
    void window.oyakata.chatImagePath(dragged.image, dragged.source, dragged.readAt).catch(() => null).then((path) => {
      if (path) addNamedImages([path])
    })
  }
  const { dropping, takingImage, handlers: dropHandlers } = useFileDrop(addFiles, true, chatTerminal().remote ? undefined : takeChatImage)
  // A file attached from a file's menu (the file tree, a path a terminal printed).
  useEffect(() => {
    const onAttach = (e: Event) => {
      const { sessionId, paths, files } = (e as CustomEvent<{ sessionId: string; paths?: string[]; files?: File[] }>).detail
      if (sessionId !== session.id) return
      if (paths) addPaths(paths)
      if (files) addFiles(files)
      document.querySelector<HTMLTextAreaElement>(`.chat[data-session-id="${CSS.escape(session.id)}"] .composer-box textarea`)?.focus()
    }
    window.addEventListener(ATTACH_EVENT, onAttach)
    return () => window.removeEventListener(ATTACH_EVENT, onAttach)
  }, [session.id, addPaths, addFiles])

  // A turn seen working here stays open once it ends, folding only when the next one starts:
  // its reply may be being read, and folding it then took the text away mid-sentence. One that
  // ended before the chat was shown is folded as before.
  const [sawWorking, setSawWorking] = useState(busy)
  useEffect(() => {
    if (busy) setSawWorking(true)
  }, [busy])
  // The turns before the last one are worked out once, not on every line added (see shownConversation).
  const shownCache = useRef<ShownCache>({ items: [], shown: [] })
  const ownNotices = useOwnNotices(session.id)
  const blocks = useMemo(
    () => withOwnNotices(shownConversation(shownItems, busy, shownCache.current, sawWorking, view), [...ownNotices, ...modelLines(session.modelNotes)], session.clearedAt, session.vendorSessionId, { before: before > 0, after: after !== null }),
    [shownItems, busy, sawWorking, view, ownNotices, session.modelNotes, session.clearedAt, session.vendorSessionId, before, after],
  )
  const todos = useMemo(() => latestTodos(items), [items])
  const unansweredThere = useMemo(() => session.vendor === 'codex' && !!session.movedFrom && unansweredSinceHandOver(items), [items, session.vendor, session.movedFrom])
  const goal = useMemo(() => (session.vendor === 'claude' ? claudeGoal(items) : null), [items, session.vendor])
  const plan = useMemo(() => {
    if (session.vendor !== 'claude') return
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item?.kind === 'tool' && item.plan) return item.plan
    }
  }, [items, session.vendor])
  const showEmpty = ((items.length === 0 && blocks.length === 0) || !loaded) && !streamingText.length && !begun.length
  // A Codex chat's new conversation records no /clear to put the line at: it heads the conversation.
  const clearedAnew = session.vendor === 'codex' && !!session.clearedBy
  // Only the agent itself has a chat run over ACP: one that ended before giving it has nothing on its way.
  const willLoad = !(status === 'exited' && usesAcp(session))
  const showWorking = busy || compacting || streaming.compactingSince !== undefined
  // The working status can arrive before either the send acknowledgement or the new prompt.
  // Remember which prompt was already there at rest, even when a turn starts outside the composer.
  const previousPromptId = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!showWorking) previousPromptId.current = promptAtRest(items, status, previousPromptId.current)
  }, [showWorking, items, status])
  const compactionError = streaming.compactionError
  // What the CI of this session's pull request has just come to, until the conversation moves on.
  const ciResult = useCiResult(session.id, session.vendorSessionId ?? '', loaded && after === null ? items : undefined)
  const allowed = !!streaming.allowed
  const { listRef, beforeRef, afterRef, peekRef, atEnd, followLatest, onScroll, onMouseDown, onOpenRow, start, end, onPage, spaceAbove, spaceBelow, unreadAbove, unreadBelow, topRow, goToMessage, findStart } = useChatWindow({
    session,
    blocks,
    conversation: { loaded, before, after, reading: readingFile, outline, landed },
    showEmpty,
    below: [streamingText, begun, showWorking, compactionError, allowed, ciResult],
    searchMatch,
    matchShown,
    replying: showWorking || streamingText.length > 0,
  })
  const findStartNow = useRef(findStart)
  findStartNow.current = findStart
  const startFindAt = useCallback((matches: readonly ChatFindMatch[]) => findStartNow.current(matches), [])
  // The width its scrollbar takes now (none while it has nothing to scroll),
  // told to the cards under the conversation so that they stand in the same column as its rows.
  const [firstSides] = useState(() => sidesOf.get(session.id) ?? lastSides)
  const [firstStyle] = useState(() => ({ '--chat-rail-gutter': `${firstSides.gutter}px`, '--chat-scrollbar': `${firstSides.scrollbar}px` }) as CSSProperties)
  const sides = useRef(firstSides)
  // Before anything is drawn: where what was known is not so here, the text does not move in sight.
  useLayoutEffect(() => {
    const list = listRef.current
    const chat = chatRef.current
    if (!list || !chat) return
    // Room for the marks of the person's messages where the text leaves none beside it. By the width
    // alone, so that marks coming with a third message move nothing that is being read. At the full
    // width the text reaches the edge, so it is always made.
    const measure = () => {
      const column = columnLimit() ?? 760
      const narrow = list.clientWidth >= RAIL_MIN_WIDTH && (list.clientWidth - column) / 2 < 30
      const gutter = narrow ? 14 : 0
      const scrollbar = Math.max(0, list.offsetWidth - list.clientWidth) + gutter
      if (gutter !== sides.current.gutter) chat.style.setProperty('--chat-rail-gutter', `${gutter}px`)
      if (scrollbar !== sides.current.scrollbar) chat.style.setProperty('--chat-scrollbar', `${scrollbar}px`)
      sides.current = { gutter, scrollbar }
      // A pane folded away has no width, and says nothing of when it is seen again.
      if (list.clientWidth) sidesOf.set(session.id, (lastSides = sides.current))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    // The Chat width setting changes the column on the page's root (see appearance.ts), not the list's size.
    const setting = new MutationObserver(measure)
    setting.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => {
      observer.disconnect()
      setting.disconnect()
    }
  }, [listRef, session.id])
  useLayoutEffect(() => {
    if (!props.historyFind) return
    matchShown.current = null
    if (!props.historyFind.itemId) followLatest()
  }, [props.historyFind])
  // Kept beyond this chat (its tab closed, say), a message is looked for later: in this conversation, from when it was
  // sent. A phone's clock, or another machine's, tells nothing beside this one's.
  const sentInto = (at?: number) => ({
    ...(session.vendorSessionId && (session.vendor === 'claude' || session.vendor === 'codex') ? { conversation: session.vendorSessionId } : {}),
    ...(at !== undefined && !chatTerminal().remote && isHere(session.cwd) ? { typedAt: at } : {}),
  })
  // Noted before a message goes: what the conversation had then, and its place. Noted once the agent says it took
  // it, the message itself may be in the conversation already, and would be taken for one there before.
  const noteBeforeSend = (): SentNote => ({ before: latestItems.current.filter((i) => i.kind === 'user').map((i) => i.id), order: nextNoted() })
  const onSent = (text: string, files: number, paths?: readonly string[], at?: number, noted?: SentNote) => {
    // A freshly opened chat can accept its first prompt before it reports being at rest.
    if (!showWorking) previousPromptId.current = latestTurnPrompt(items)?.id
    const { before, order } = noted ?? noteBeforeSend()
    // A message of the person's own brings the view back to the latest, wherever they were reading.
    followLatest()
    const id = nextSent.current++
    addSent({ id, text, files, ...sentInto(at), ...(paths?.length ? { paths } : {}), before, order })
  }
  const showReleased = (m: HeldMessage, at: number) => {
    const { before, order } = noteBeforeSend()
    return () => {
      const id = nextSent.current++
      const paths = m.attachments?.map((a) => a.path)
      addSent({ id, text: m.text, files: paths?.length ?? 0, ...sentInto(at), ...(paths?.length ? { paths } : {}), before, order })
    }
  }
  // One that waited on the phone for its computer went: shown as sent, wherever the person is reading.
  useEffect(() => chatTerminal().waiting?.onWent(session.id, (text) => {
    const before = latestItems.current.filter((i) => i.kind === 'user').map((i) => i.id)
    const order = nextNoted()
    const id = nextSent.current++
    setSent((list) => [...list, { id, text, files: 0, before, order }])
  }), [session.id])
  const showReleasedRef = useRef(showReleased)
  showReleasedRef.current = showReleased
  useEffect(() => setReleaser(session.id, (message, at) => showReleasedRef.current(message, at)), [session.id])
  // The turn ended (the app also watches this where no chat is on the page).
  useEffect(() => {
    // This can run a while after the drawing it belongs to: the next turn may have begun since.
    if (held.length && takesHeld(status)) releaseHeld(session.id, chatTerminal().statusOf(session.id))
  })
  const spaceHeight = (px: number, unreadPx = 0) => `calc(${px + unreadPx}px - var(--chat-row-gap))`
  // What the list shows below the conversation's rows.
  const listEnd = (
    <>
      {begun.map((m) => (
        <ShownBlock key={`sent:${m.id}`} block={{ kind: 'user', id: `sent:${m.id}`, text: m.text, images: [] }} language={currentLanguage()} />
      ))}
      {streamingText.map((text, i) => <StreamingText key={`streaming:${i}`} text={text} />)}
      {/* Full access chosen as the turn ran: the app allowed what it asked from then on. */}
      {allowed && <p className="chat-notice">{t('Allowed, as full access was turned on')}</p>}
      {ciResult && (
        // The result of a CI run, in the words of the pull request's checks; its name opens the pull request.
        <p className={`chat-notice chat-ci${ciResult.passed ? '' : ' failed'}`} role="status">
          <button type="button" className="chat-ci-link" title={ciResult.url} onClick={() => window.open(ciResult.url)}>
            {t(ciResult.passed ? 'CI passed on PR #{n}' : 'CI failed on PR #{n}', { n: ciResult.number })}
          </button>
          {ciResult.failed.length > 0 && <span className="chat-ci-failed">{': ' + ciResult.failed.slice(0, 3).join(', ') + (ciResult.failed.length > 3 ? '…' : '')}</span>}
        </p>
      )}
      {compactionError && (
        <p className="chat-empty" role="alert">{t('Could not compact the conversation: {error}', { error: t(compactionError) })}</p>
      )}
      {/* The working line's room is kept when the turn ends, so the chat does not move as it goes. */}
      {!showEmpty && (
        <div className="chat-tail">
          {showWorking && (
            <WorkingRow
              items={items}
              previousPromptId={previousPromptId.current}
              asking={status === 'needs-approval'}
              compacting={compacting}
              compactingSince={streaming.compactingSince}
              compactFromHistory={session.vendor !== 'codex' || !chatOnly}
              resting={streaming.resting}
              retrying={streaming.retrying}
            />
          )}
        </div>
      )}
    </>
  )

  return (
    <ChatLocation.Provider value={location}>
    <ReadWhole.Provider value={readWholeHere}>
    <SentNow.Provider value={steered.messages.size ? steered.messages : NO_STEERED_MESSAGES}>
    <Rewind.Provider value={rewind}>
    <UndoClear.Provider value={session.clearedAt && !rewindBusy && props.onUndoClear ? props.onUndoClear : null}>
    <ClearedFor.Provider value={session.clearedBy && props.onOpenPrevious ? { title: session.clearedBy.title, open: props.onOpenPrevious } : null}>
    <FollowLatest.Provider value={followLatest}>
    <ToolProgress.Provider value={progress}>
    <ToolsStopped.Provider value={toolsStopped}>
    <BackgroundTools.Provider value={session.vendor === 'claude' && chatOnly && !chatTerminal().remote && !toolsStopped ? session.id : null}>
    <LiveOutput.Provider value={(session.vendor === 'claude' || usesCodexAppServer(session)) && chatOnly && !chatTerminal().remote && !toolsStopped ? session.id : null}>
    <SenderOpener.Provider value={props.openSessionNamed ?? NO_SENDER}>
    <ReplyTo.Provider value={replyTo}>
    <ChatFindTarget.Provider value={searchMatch?.itemId}>
    <div
      ref={chatRef}
      className={`chat${dropping ? ' dropping' : ''}${takingImage ? ' taking-image' : ''}`}
      // Esc here stops this session's agent, and a key that shows this session puts the keyboard in its box.
      data-session-id={session.id}
      style={firstStyle}
      {...dropHandlers}
    >
      {props.searchRequest && props.onCloseSearch ? (
        <ChatFind key={props.historyFind?.request} initial={props.historyFind} blocks={blocks} focusRequest={props.searchRequest} onMatch={setFound} outside={findOutside} startAt={startFindAt} onClose={() => {
          setFound(null)
          matchShown.current = null
          props.onCloseSearch?.()
          const box = chatRef.current?.querySelector<HTMLTextAreaElement>('.composer-box textarea')
          // Opened from what has gone since, or while the keys waited for a press, it gives the box nothing either.
          const from = findFrom.current.from
          const fromGone = !!from && from !== document.body && !from.isConnected && !from.closest('.composer-box')
          if (box && !fromGone && !keysWaitForPress()) focusOnceEnabled(box)
        }} />
      ) : null}
      <ChatPeek ref={peekRef} end={listEnd} />
      {(readingFile === 'earlier' || readingFile === 'part') && (
        <div className="chat-earlier-dock">
          <p className="chat-earlier" role="status">
            {readingFile === 'part' ? t('Loading the conversation…') : t('Loading earlier messages…')}
          </p>
        </div>
      )}
      <ChatRail blocks={blocks} outline={outline} before={before} after={after} listRef={listRef} topRow={topRow} atEnd={atEnd} onPick={goToMessage} />
      <div
        className={`chat-list${loaded ? '' : ' opening'}`}
        ref={listRef}
        role="log"
        aria-label={t('Conversation with {agent}', { agent: label })}
        onScroll={onScroll}
        onMouseDown={onMouseDown}
        onClickCapture={onOpenRow}
      >
        {showEmpty ? (
          // The first message on its way: the agent is starting, not waiting to be written to. One sent
          // from elsewhere (the computer, for a phone) is worked on before the conversation has it.
          <p className={`chat-empty${loaded || firstWaiting || !willLoad ? '' : ' loading'}`}>
            {firstWaiting ? t('Starting {agent}…', { agent: label }) : sent.length || props.conversationGone || noHost || (loaded && busy) ? '' : loaded ? t('No messages yet. Write to {agent} below.', { agent: label }) : willLoad ? t('Loading the conversation…') : ''}
          </p>
        ) : (
          <>
            {(start > 0 || unreadAbove > 0) && <div ref={beforeRef} className="chat-history-space" aria-hidden="true" style={{ height: spaceHeight(spaceAbove, unreadAbove) }} />}
            {clearedAnew && start === 0 && unreadAbove === 0 && <ClearedLine />}
            {onPage.map((block) => <ShownBlock key={blockKey(block)} block={block} language={currentLanguage()} />)}
            {(end < blocks.length || unreadBelow > 0) && <div ref={afterRef} className="chat-history-space" aria-hidden="true" style={{ height: spaceHeight(spaceBelow, unreadBelow) }} />}
          </>
        )}
        {listEnd}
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
      <QuoteOffer listRef={listRef} chatRef={chatRef} enabled={RUNNING.includes(status)} onQuote={quote} onAside={hasSideQuestion(session, !!chatTerminal().askCodexSideQuestion) ? (text) => { window.getSelection()?.removeAllRanges(); askAside(session.id, text) } : undefined} />
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          {t('Drop to attach')}
        </div>
      )}
      {(session.vendor === 'claude' || usesCodexAppServer(session)) && chatOnly && !chatTerminal().remote && <ChatTasks key={session.id} sessionId={session.id} />}
      {props.commandPreviews}
      {session.vendor === 'claude' && chatOnly && !chatTerminal().remote && <FilesBeforeNote key={`restored-${session.id}`} owner={session.id} folder={session.cwd} busy={rewindBusy} />}
      <Composer
        agentMissing={props.agentMissing}
        conversationGone={props.conversationGone}
        onContinueInCopy={props.onContinueInCopy}
        onNewConversation={props.onNewConversation}
        onMoveBack={unansweredThere ? props.onChangeLocation : undefined}
        session={session}
        status={status}
        sent={waiting.filter((m) => !m.begun)}
        sentPrompts={sentPrompts}
        onSent={onSent}
        noteBeforeSend={noteBeforeSend}
        onDropSent={(id) => setSent((list) => list.filter((m) => m.id !== id))}
        held={held}
        onHold={(text, files) => holdMessage(session.id, text, session.vendor, files)}
        onDropHeld={(id) => dropHeld(session.id, id)}
        onReleaseHeld={(count) => sendHeld(session.id, count)}
        attachments={attachments}
        onAddFiles={addFiles}
        onAddPaths={addPaths}
        onAddSentPaths={addSentPaths}
        onAddAttachments={addAttachments}
        todos={todos}
        plan={plan}
        goal={goal}
        onRemoveAttachment={remove}
        onDiscardAttachments={discard}
        attachmentsLoading={attachmentsLoading}
        photoNote={photoNote}
        photoLost={remote && onPhone.failed}
        attachmentsError={attachmentsError}
        refusedFolder={refusedFolder}
        attachmentsTooLarge={attachmentsTooLarge}
        onShowTerminal={showTerminal}
        addQuote={addQuote}
        startReply={startReply}
      />
    </div>
    </ChatFindTarget.Provider>
    </ReplyTo.Provider>
    </SenderOpener.Provider>
    </LiveOutput.Provider>
    </BackgroundTools.Provider>
    </ToolsStopped.Provider>
    </ToolProgress.Provider>
    </FollowLatest.Provider>
    </ClearedFor.Provider>
    </UndoClear.Provider>
    </Rewind.Provider>
    </SentNow.Provider>
    </ReadWhole.Provider>
    </ChatLocation.Provider>
  )
}
