// Sessions run over the Agent Client Protocol (see acp.ts in core), as the app's main process sees
// them: the ACP counterpart of claudeStreamSessions.ts and codexAppServerSessions.ts.
//
// Such a session's process is a pipe in the session host (the agent's own ACP command, such as
// `agy acp`). The app says hello, opens the session (or loads the session's own, which replays its
// history), sends each message as a prompt, and cancels a turn when asked. As the agent keeps its
// conversations in a form it does not document, the chat is built here from what it says
// (acpChat.ts) and sent to the page as a conversation file's entries would be. Besides:
//
//   - a permission request becomes one of the chat's approvals, answered with the option that
//     matches; any other request is declined at once;
//   - the status comes from here (a prompt sent, its answer, a permission asked), told to the
//     host as a hook's would be;
//   - the context used goes to the chips.

import { randomBytes } from 'node:crypto'
import {
  JsonLineSplitter,
  NEW_ACP_CHAT,
  acpApproval,
  acpApprovalAnswerLine,
  acpCancelLine,
  acpChatChanges,
  acpChatStopped,
  acpChatTurnEnded,
  acpForkSessionLine,
  acpChatUserMessage,
  acpChatCutOff,
  acpDeclineLine,
  acpInitializeLine,
  acpLoadSessionLine,
  acpNewSessionLine,
  acpOwnDefaults,
  acpPromptImages,
  acpPromptLine,
  CODEX_GUIDE_POINTER,
  acpSelectOptions,
  acpSetConfigLine,
  acpSetModeLine,
  acpSetupWords,
  acpSignInWords,
  acpTakesFolders,
  isCustomAgentId,
  isSessionConversationId,
  acpAnnouncesOptions,
  acpTurnEndStatus,
  chatInput,
  parseAcpLine,
  reduceAcpChat,
  type AcpChat,
  type AcpUpdate,
  type AcpSelectOption,
  type AcpConfigChange,
  type AcpLiveChange,
  type AgentInfo,
  type ChatAttachment,
  type ChatEntry,
  type ChatItem,
  type CommandItem,
  type VendorId,
  asksThePerson,
} from '@oyakata/core'
import { holdStreamApproval, releaseSession } from './approvals.ts'
import { pictureData } from './attachedPicture.ts'
import { acpImageAddresses } from './chatImages.ts'
import { rememberAgentDefaults } from './agentOwnDefaults.ts'
import type { OnceOpen } from './sentOnceOpen.ts'
import type { Terminal } from './sessionHost.ts'

interface AcpSession {
  /**
   * Its conversation was asked to be loaded, but a new one was opened instead (an agent added in
   * the settings that does not load one): nothing of a turn cut short is there to go on with.
   */
  fresh?: true
  /** Told it runs inside Oyakata (with its first message). */
  guided?: true
  p: Terminal
  lines: JsonLineSplitter
  nextId: number
  answers: Map<number | string, (result: unknown, error?: string) => void>
  planPending?: () => void
  onPlan?: () => void
  /** The agent's session, once opened. */
  acpSessionId: string | null
  /** Prompts waiting for the session to open. */
  /** What waits to be sent; one to go on with a turn cut short is let go of if the conversation turns out new (see fresh). */
  queued: { text: string; images: string[]; again?: () => { text: string; images: string[] }; restart?: true; onceOpen?: OnceOpen }[]
  /** A prompt is being answered (a turn is under way). */
  turn: boolean
  /** The request ID of the prompt being answered. */
  promptId?: number
  /** Options still to be set, one at a time (see setInOrder). */
  toSet: { line: (id: number) => string; then: (result: unknown, error?: string) => void }[]
  /** One is being set: gives up on its answer. */
  setting?: ReturnType<typeof setTimeout>
  /** Sends the next message that waits, if none is being answered; whether there was one. */
  sendNext: () => boolean
  /** Gives up on an agent that does not open its session. */
  openTimer?: ReturnType<typeof setTimeout>
  chat: AcpChat
  /** Whether `chat` is the conversation: not while a session to go on with is still loading it, which may fail halfway. */
  loaded: boolean
  /** The chat its agent left when it ended before, shown until this one has loaded. */
  before: readonly ChatItem[] | null
  /** It runs on another machine. */
  far?: true
  /** The context the agent last said it had used. */
  context?: { used: number; size: number; percent: number }
  /** The pages following its chat (one per window showing it), each with what it was last sent. */
  /** Whether the agent said it takes images in a prompt; unset when it said nothing of the kind. */
  images?: boolean
  watchers: Map<string, Watcher>
  /** The slash commands the agent said it takes (see acpCommands); until it says, none. */
  commands: CommandItem[]
  /** Whether the agent has said its commands yet: an empty list before is not "none". */
  commandsSaid?: true
  onQueued?: (pending: boolean) => void
  options?: AcpSelectOption[]
  reportOptions?: (options: AcpSelectOption[]) => void
  flush: ReturnType<typeof setTimeout> | null
  /** A command of the app's own is being answered (see acpAskAside): its answer so far, and how to give up on it. */
  aside: { said: string; giveUp: () => void } | null
  askAside: (text: string) => Promise<string | null>
}

const sessions = new Map<string, AcpSession>()
/** The page's chats that came before their session started: they follow it once it has. */
type ChatSend = (entries: ChatEntry[], reset: boolean, at: number) => void
/** A page following a chat, and the items as it was last sent them (to send it only what changed since); null when it must be sent all. */
interface Watcher {
  send: ChatSend
  sent: ChatItem[] | null
}
/** Pages that follow a session's chat while it is not running, by session: they go on with it once it starts. */
const waitingWatchers = new Map<string, Map<string, ChatSend>>()
/** The chats of agents that ended, the latest few, for the pages that show them until they are started again: no file has them. */
const ENDED_CHATS = 20
const endedChats = new Map<string, readonly ChatItem[]>()

/** How long a command of the app's own may take, which holds back what the person sends meanwhile; then it is cancelled. */
const ASIDE_MS = 5_000
/** And how long the agent has to say it cancelled it. */
const ASIDE_CANCEL_MS = 2_000
/** How long an agent has to answer a stop before the chat ends the turn itself. */
const CANCEL_UNANSWERED_MS = 8_000
/** How long an agent has to open its session (hello, then a new or loaded session) before the chat gives up on it. */
const OPEN_MS = Number(process.env.OYAKATA_ACP_OPEN_MS) > 0 ? Number(process.env.OYAKATA_ACP_OPEN_MS) : 120_000

/** How long an agent has to answer an option set before the next is set, or a message sent, all the same. */
const SET_MS = 5_000

/** Chunks come many a second; the page's chat is told at most this often. */
const CHAT_FLUSH_MS = 150

/**
 * A tool's images as addresses of the app (see chatImages.ts), so the chat never holds their data:
 * the files an image-making tool saved them to, or else the data an image file read returned.
 */
function withImageAddresses(update: AcpUpdate, far?: true): AcpUpdate {
  // A picture that is part of a reply, kept as one a tool gave is.
  if (update.type === 'chunk' && update.role === 'agent' && update.image) {
    const { image, ...rest } = update
    const [address] = acpImageAddresses(undefined, [image])
    return address ? { ...rest, image: address } : rest
  }
  if (update.type !== 'tool-call' || (!update.images && !update.imageFiles)) return update
  const { images, imageFiles, ...rest } = update
  const addresses = acpImageAddresses(far ? undefined : imageFiles, images)
  return addresses.length ? { ...rest, images: addresses, ...(imageFiles && !far ? { imagesMade: true as const } : {}) } : rest
}

/** Whether an agent's hello (`initialize`) says it loads a session it had (`session/load`). */
/** Why a chat stops when its agent names its session in a way the app cannot keep. */
const UNKEPT_ID = 'The agent named its session in a way Oyakata cannot keep, so its chat cannot follow it.'

/**
 * Whether the app can keep a session ID an agent gave, for an agent added in the settings, which
 * names them as it likes; the agents the app knows name theirs as it expects.
 */
const keepsId = (vendor: VendorId, id: string): boolean => !isCustomAgentId(vendor) || isSessionConversationId(vendor, id)

const acpLoadsSessions = (hello: unknown): boolean =>
  (hello as { agentCapabilities?: { loadSession?: unknown } } | null)?.agentCapabilities?.loadSession === true

export function isAcpSession(sessionId: string): boolean {
  return sessions.has(sessionId)
}

/** The agent cannot load the previous conversation, so a restart prompt can never apply. */
export function acpStartsFresh(sessionId: string): boolean {
  return sessions.get(sessionId)?.fresh === true
}

/** An open conversation with no prompt, side request or option change still to handle. */
export function acpAtRest(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s?.acpSessionId && !s.turn && !s.aside && s.setting === undefined && !s.toSet.length && !s.queued.length
}

/** Whether a picture can go in a message to this session now: it is open, and its agent did not say that it takes none. */
export function acpTakesPictures(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s?.acpSessionId && s.images !== false
}

/** The names of the commands an ACP session said it takes; null until it has said (or when it is not running). */
export function acpCommandNames(sessionId: string): string[] | null {
  const s = sessions.get(sessionId)
  return s?.commandsSaid ? s.commands.map((c) => c.name) : null
}

/** Whether the agent said it takes the command a message starts with (its list, said): see acpChatTurnEnded. */
function listedByAgent(sessionId: string, text: string): boolean {
  const name = /^\/([^\s/]+)/.exec(text.trim())?.[1]
  return !!name && !!acpCommandNames(sessionId)?.includes(name)
}

/** The slash commands a running ACP session said it takes, for the chat box's list. */
export function acpCommands(sessionId: string): CommandItem[] {
  return sessions.get(sessionId)?.commands ?? []
}

export interface AcpStart {
  vendor: VendorId
  cwd: string
  /** The session's own, to load; unset opens a new one. */
  resume?: string
  /** The session's own to copy into a new one, which this chat then is (`session/fork`); unset opens or loads. */
  fork?: string
  /** Set with `session/set_mode` once the session is open, before any prompt. */
  mode?: string
  /** The mode only undoes one the agent remembered: an agent that refuses it still opens the chat. */
  modeOptional?: boolean
  /** Set with `session/set_config_option` once the session is open, before any prompt: the model and effort. */
  config?: AcpConfigChange[]
  /** The other folders of its project, for an agent that says it takes them. */
  folders?: readonly string[]
  /**
   * It runs on another machine: it cannot use the `oyakata` command it would be told of, what it
   * runs by default is not what the one here does, and a file it names is not one of this computer.
   */
  far?: true
  version: string
}

export interface AcpCallbacks {
  /** The agent's session ID, once it is open. */
  onSession: (acpSessionId: string) => void
  /** A status event, as a hook's (see acpTurnEndStatus). */
  onStatus: (event: { name: string; notificationType?: string }) => void
  onInfo: (info: AgentInfo) => void
  /** It was to be given more folders, and says it takes none. */
  onFoldersRefused?: () => void
  /** The agent said which slash commands it takes (the whole list). */
  onCommands: (commands: CommandItem[]) => void
  /** Whether any messages wait in the main-process queue (keeps the composer card from timing out). */
  onQueued?: (pending: boolean) => void
  /** A request to go on that waited goes to the agent now (true), or is left out: the conversation is a new one. */
  onGoOn?: (goes: boolean) => void
  /** It asked for something no card shows, and was told so. */
  onUnanswered?: (what: string) => void
  onFailed: (message: string) => void
}

/** What a running session's chat shows; null while it loads one that nothing is left of. */
function itemsOf(s: AcpSession): readonly ChatItem[] | null {
  return s.loaded ? s.chat.items : s.before
}

/**
 * Sends the page's chat what changed: the items added, and those written again (a reply that grew)
 * as revisions; everything afresh only when the items cannot be followed (see acpChatChanges).
 */
function tell(s: AcpSession): void {
  s.flush ??= setTimeout(() => tellNow(s), CHAT_FLUSH_MS)
}

function tellNow(s: AcpSession): void {
  if (s.flush) clearTimeout(s.flush)
  s.flush = null
  if (!s.loaded) return
  for (const w of s.watchers.values()) {
    // Nothing yet, and it may never open: what the page shows stays.
    if (!w.sent && !s.chat.items.length && !s.acpSessionId) continue
    const changes = w.sent && acpChatChanges(w.sent, s.chat.items)
    if (changes === null) w.send(s.chat.items, true, s.chat.items.length)
    else if (changes.length) w.send(changes, false, s.chat.items.length)
    w.sent = s.chat.items
  }
}

/**
 * Sets an option once those before it are answered. An agent may work on its requests side by side:
 * Antigravity, told a model and an effort at once, now and then kept only one of the two, or ran the
 * message sent with them before either. So messages wait too.
 */
function setInOrder(s: AcpSession, line: (id: number) => string, then: (result: unknown, error?: string) => void): void {
  s.toSet.push({ line, then })
  if (s.setting === undefined) setNext(s)
}

function setNext(s: AcpSession): void {
  const next = s.toSet.shift()
  if (!next) return void s.sendNext()
  const id = s.nextId++
  const answered = (result?: unknown, error?: string) => {
    s.answers.delete(id)
    clearTimeout(s.setting)
    s.setting = undefined
    next.then(result, error)
    // Unless what it was for has begun to set another.
    if (s.setting === undefined) setNext(s)
  }
  s.answers.set(id, answered)
  s.setting = setTimeout(() => answered(undefined, 'No answer'), SET_MS)
  s.p.write(next.line(id) + '\n')
}

/** A session's ACP agent started: returns what to do with what it prints. */
export function acpStarted(sessionId: string, p: Terminal, start: AcpStart, on: AcpCallbacks): (data: string) => void {
  // Started again before the end of the one before was heard: ended here, so that the pages showing
  // the chat follow this one.
  const overtaken = sessions.get(sessionId)
  if (overtaken) acpEnded(sessionId, overtaken.p)
  const s: AcpSession = { p, ...(start.far ? { far: true } : {}), lines: new JsonLineSplitter(), nextId: 1, answers: new Map(), acpSessionId: null, queued: [], turn: false, toSet: [], sendNext: () => false, chat: NEW_ACP_CHAT, loaded: !start.resume && !start.fork, before: (start.resume && endedChats.get(sessionId)) || null, watchers: new Map(), commands: [], onQueued: on.onQueued, flush: null, aside: null, askAside: () => Promise.resolve(null) }
  for (const [key, send] of waitingWatchers.get(sessionId) ?? []) s.watchers.set(key, { send, sent: null })
  waitingWatchers.delete(sessionId)
  endedChats.delete(sessionId)
  sessions.set(sessionId, s)
  s.onPlan = () => on.onInfo({ permission: 'plan' })
  const write = (line: string) => p.write(line + '\n')
  const request = (line: (id: number) => string, then: (result: unknown, error?: string) => void) => {
    const id = s.nextId++
    s.answers.set(id, then)
    write(line(id))
  }
  const drainQueue = (): boolean => {
    if (occupied(s)) return false
    if (!s.queued.length) return false
    let next = s.queued.shift()
    for (; next; next = s.queued.shift()) {
      if (next.restart && s.fresh) on.onGoOn?.(false)
      else if (next.onceOpen?.goes() !== false) break
    }
    if (!s.queued.length) s.onQueued?.(false)
    if (!next) return false
    const m = next.again ? next.again() : next
    prompt(sessionId, m.text, m.images)
    if (next.restart) on.onGoOn?.(true)
    return true
  }
  s.sendNext = drainQueue
  if (acpAnnouncesOptions(start.vendor)) {
    s.reportOptions = (options) => {
      s.options = options
      on.onInfo({ acpOptions: options })
    }
  }
  const opened = (acpSessionId: string, result: unknown) => {
    // A call its history left unfinished is not going on: nothing runs yet.
    s.chat = acpChatStopped(s.chat)
    s.loaded = true
    s.before = null
    tell(s)
    const listed = acpSelectOptions((result as { configOptions?: unknown } | null)?.configOptions)
    s.reportOptions?.(listed)
    // What the agent runs when told nothing (Antigravity's own default, which moves on its side):
    // from a new session only, as a resumed or copied one runs what its conversation had.
    if (!start.resume && !start.fork && !start.far) rememberAgentDefaults(start.vendor, acpOwnDefaults(start.vendor, listed, start.config))
    const go = () => {
      clearTimeout(s.openTimer)
      s.acpSessionId = acpSessionId
      tell(s)
      on.onSession(acpSessionId)
      // The model and effort, set before any prompt. An answer that refuses one is let be: the
      // session goes on with what the agent has.
      for (const c of start.config ?? []) setInOrder(s, (id) => acpSetConfigLine(id, acpSessionId, c.configId, c.value), () => {})
      drainQueue()
    }
    // Until the mode is set, prompts stay queued: the first message must not run in the
    // agent's own default (Antigravity's chat starts by asking).
    const mode = start.mode
    if (!mode) return go()
    request(
      (id) => acpSetModeLine(id, acpSessionId, mode),
      (_res, err) => (err && !start.modeOptional ? on.onFailed(err) : go()),
    )
  }
  s.openTimer = setTimeout(() => {
    if (!s.acpSessionId) on.onFailed(`The agent did not open a conversation within ${Math.round(OPEN_MS / 1000)} seconds. Check that its command runs in a terminal, then start it again.`)
  }, OPEN_MS)
  request(
    (id) => acpInitializeLine(id, start.version),
    (hello, error) => {
      if (error) return on.onFailed(error)
      // This release can leave new, load and option changes unanswered. Check the running CLI
      // so a restored chat gets the same guidance as a new one, even with a custom command.
      if (start.vendor === 'opencode' && (hello as { agentInfo?: { version?: unknown } } | null)?.agentInfo?.version === '1.19.6') {
        return on.onFailed('OpenCode 1.19.6 can stop responding in chat. Update to OpenCode 2.6.1 or later, or start a session in the terminal.')
      }
      s.images = acpPromptImages(hello)
      // Told to the page, which says so when an image is attached for an agent that does not take them.
      if (s.images !== undefined) on.onInfo({ images: s.images })
      const folders = acpTakesFolders(hello) ? start.folders : undefined
      const reloads = (!isCustomAgentId(start.vendor) && start.vendor !== 'kiro') || acpLoadsSessions(hello)
      on.onInfo({ takesFolders: acpTakesFolders(hello) && reloads })
      if (start.folders?.length && !folders) on.onFoldersRefused?.()
      if (start.fork) {
        const source = start.fork
        // The copy has an ID of its own; loading it brings its history back into the chat.
        request(
          (id) => acpForkSessionLine(id, source, start.cwd),
          (result, err) => {
            const copy = (result as { sessionId?: unknown } | undefined)?.sessionId
            if (typeof copy !== 'string') return on.onFailed(err ?? 'The agent did not copy the conversation')
            if (!keepsId(start.vendor, copy)) return on.onFailed(UNKEPT_ID)
            request(
              (id) => acpLoadSessionLine(id, copy, start.cwd, folders),
              (loaded, loadErr) => (loadErr ? on.onFailed(loadErr) : opened(copy, loaded)),
            )
          },
        )
      } else if (start.resume && ((!isCustomAgentId(start.vendor) && start.vendor !== 'kiro') || acpLoadsSessions(hello))) {
        // An agent added in the settings, and Kiro (whose older releases cannot), is asked to load
        // its conversation only when it says it can; else its chat starts a new one.
        const resume = start.resume
        // Loading replays the history as updates, which fill the chat; then the answer comes.
        request(
          (id) => acpLoadSessionLine(id, resume, start.cwd, folders),
          (result, err) => (err ? on.onFailed(err) : opened(resume, result)),
        )
      } else {
        if (start.resume) s.fresh = true
        request(
          (id) => acpNewSessionLine(id, start.cwd, folders),
          (result, err) => {
            const id = (result as { sessionId?: unknown } | undefined)?.sessionId
            // An ID the app cannot keep would leave the chat not following what the agent says:
            // said at once, before anything is sent.
            if (typeof id === 'string' && !keepsId(start.vendor, id)) on.onFailed(UNKEPT_ID)
            else if (typeof id === 'string') opened(id, result)
            else on.onFailed(err ?? 'The agent did not open a session')
          },
        )
      }
    },
  )
  promptOf.set(sessionId, (text, images) => {
    // ACP runs one session/prompt turn at a time: queue mid-turn or pre-open sends so the live chat
    // and the agent's own history keep the same turn order. One sent while a command of the app's own
    // is answered waits that moment too, so what comes after belongs to it; and one sent while an
    // option is being set, so it runs with that.
    if (!s.acpSessionId || occupied(s)) {
      s.queued.push({ text, images })
      if (s.queued.length === 1) s.onQueued?.(true)
      return
    }
    s.chat = acpChatUserMessage(s.chat, text, images, Date.now())
    tell(s)
    s.turn = true
    // A new conversation is told once, with its first message, that it runs inside Oyakata (the
    // other agents are given it when they start). Not with a slash command, and not when resumed.
    const note = text && !start.far && !s.guided && !start.resume && !start.fork && !text.trimStart().startsWith('/') ? CODEX_GUIDE_POINTER : ''
    if (note) s.guided = true
    on.onStatus({ name: 'UserPromptSubmit' })
    const acpSessionId = s.acpSessionId
    s.promptId = s.nextId
    request(
      (id) => acpPromptLine(id, acpSessionId, text, images, note),
      (result, error) => {
        s.turn = false
        const end = acpTurnEndStatus(result, error)
        // Cut off by a limit, a command such as /compact did not do what it was asked.
        s.chat = acpChatCutOff(s.chat, result) ?? acpChatTurnEnded(s.chat, end.name, error, { text, listed: listedByAgent(sessionId, text), ...(s.context ? { context: s.context } : {}) })
        tell(s)
        // What the turn asked and was not answered goes with it.
        releaseSession(sessionId)
        if (!drainQueue()) on.onStatus(end)
      },
    )
  })
  s.askAside = (text) =>
    new Promise((resolve) => {
      const acpSessionId = s.acpSessionId!
      const end = (answer: string | null) => {
        if (s.aside !== aside) return
        clearTimeout(late)
        s.aside = null
        resolve(answer)
        drainQueue()
      }
      const aside = { said: '', giveUp: () => end(null) }
      let late = setTimeout(() => {
        write(acpCancelLine(acpSessionId))
        late = setTimeout(aside.giveUp, ASIDE_CANCEL_MS)
      }, ASIDE_MS)
      s.aside = aside
      request(
        (id) => acpPromptLine(id, acpSessionId, text),
        (result, error) => end(acpTurnEndStatus(result, error).name === 'Stop' ? aside.said : null),
      )
    })
  return (data) => {
    if (sessions.get(sessionId) !== s) return
    for (const line of s.lines.push(data)) {
      for (const event of parseAcpLine(line)) {
        switch (event.kind) {
          case 'response': {
            const then = s.answers.get(event.id)
            s.answers.delete(event.id)
            then?.(event.result, (event.authRequired && acpSignInWords(start.vendor)) || (event.error ? acpSetupWords(start.vendor, event.error) : undefined) || event.error)
            break
          }
          case 'update':
            if (event.update.type === 'config') {
              s.reportOptions?.(event.update.options)
            } else if (event.update.type === 'usage') {
              const { used, size } = event.update
              const context = { used, size, percent: Math.max(0, Math.min(100, Math.round((used / size) * 100))) }
              s.context = context
              on.onInfo({ context })
            } else if (event.update.type === 'title') {
              on.onInfo({ title: event.update.title })
            } else if (event.update.type === 'commands') {
              s.commandsSaid = true
              s.commands = event.update.commands.map((c) => ({ name: c.name, description: c.description, kind: 'command' as const }))
              on.onCommands(s.commands)
            } else if (s.aside && event.update.type === 'chunk') {
              // The answer to the app's own command: not the conversation's.
              if (event.update.role === 'agent') s.aside.said += event.update.text ?? ''
            } else {
              s.chat = reduceAcpChat(s.chat, withImageAddresses(event.update, start.far))
              tell(s)
            }
            break
          case 'permission': {
            const ask = event
            const approval = acpApproval(`acp-${randomBytes(8).toString('hex')}`, sessionId, ask)
            on.onStatus({ name: 'Notification', notificationType: 'permission_prompt' })
            holdStreamApproval(approval, (answer) => {
              if (sessions.get(sessionId) === s) write(acpApprovalAnswerLine(ask, answer))
            })
            break
          }
          case 'unsupported-request':
            write(acpDeclineLine(event.rpcId, event.method))
            if (asksThePerson(event.method)) on.onUnanswered?.(event.method)
            break
        }
      }
    }
  }
}

const promptOf = new Map<string, (text: string, images: string[]) => void>()

function prompt(sessionId: string, text: string, images: string[]): void {
  promptOf.get(sessionId)?.(text, images)
}

/** Its process ended. What it asked is let go of; its chat stays for the pages, up to its last words, as a file's would. */
export function acpEnded(sessionId: string, p: Terminal): void {
  const s = sessions.get(sessionId)
  if (s?.p !== p) return
  clearTimeout(s.openTimer)
  clearTimeout(s.setting)
  s.toSet = []
  s.chat = acpChatStopped(s.chat)
  s.planPending?.()
  tellNow(s)
  const left = itemsOf(s)
  if (left?.length) {
    endedChats.delete(sessionId)
    endedChats.set(sessionId, left)
    if (endedChats.size > ENDED_CHATS) endedChats.delete(endedChats.keys().next().value!)
  }
  // Not with what each was sent: that would keep every chat that ended for as long as its page is open.
  if (s.watchers.size) waitingWatchers.set(sessionId, new Map([...s.watchers].map(([key, w]) => [key, w.send])))
  const hadQueued = s.queued.length > 0
  for (const kept of s.queued.splice(0)) kept.onceOpen?.lost()
  sessions.delete(sessionId)
  promptOf.delete(sessionId)
  releaseSession(sessionId)
  s.aside?.giveUp()
  if (hadQueued) s.onQueued?.(false)
}

/**
 * Asks a running chat one of its agent's own commands, such as `usage`, for the app: the answer's
 * words, with nothing of it in the chat or in its status. Only a chat at rest whose agent said it
 * takes the command is asked (the first that `among` takes), and none on another machine, where the
 * account may be another. Null when there is none, or no answer.
 */
export async function acpAskAside(command: string, among: (sessionId: string) => boolean): Promise<string | null> {
  for (const [sessionId, s] of sessions) {
    if (s.far || !s.acpSessionId || s.turn || s.aside || s.setting !== undefined || s.queued.length || !s.commands.some((c) => c.name === command) || !among(sessionId)) continue
    return s.askAside(`/${command}`)
  }
  return null
}

/** What a message from the chat is sent as: other files, and images an agent will not take, are named at its top. */
function promptFrom(s: AcpSession, text: string, attachments: readonly ChatAttachment[]): { text: string; images: string[] } {
  const pictures = attachments.map((a) => (a.image && s.images !== false ? pictureData(a.path) : null))
  const named = attachments.filter((_, i) => pictures[i] === null).map((a) => a.path)
  return { text: chatInput([...named, text].filter((x) => x.trim()).join('\n')) ?? '', images: pictures.filter((x): x is string => x !== null) }
}

/** Whether a message sent now waits: the conversation is not open yet, or something else is under way in it. */
function occupied(s: AcpSession): boolean {
  return !s.acpSessionId || s.turn || !!s.aside || s.setting !== undefined
}

/** Whether the request to go on is among the messages that wait for the session: it goes later, or is lost with them. */
export function acpGoOnWaits(sessionId: string): boolean {
  return !!sessions.get(sessionId)?.queued.some((m) => m.restart)
}

/** Whether the session's agent runs and has not opened its conversation yet: a message waits until then, and goes with it if that fails. */
export function acpOpening(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  return !!s && !s.acpSessionId
}

/**
 * Sends a message from the chat, with its images; other files are named at its top. False when it does
 * not run. `onceOpen` hears what became of one that waits for the conversation to open (see acpOpening).
 */
export function acpSend(sessionId: string, text: string, attachments: readonly ChatAttachment[], source?: unknown, onceOpen?: OnceOpen): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  // Asked to go on with a turn cut short, in a conversation that is not the one it was cut in.
  if (source === 'restart' && s.fresh) return false
  // Before the session opens it is not known whether the conversation is the one it was cut in. It waits, marked:
  // it counts as asked once it goes (see onGoOn), and is made again when the agent ends before that.
  if (source === 'restart' && occupied(s)) {
    s.queued.push({ text, images: [], again: () => promptFrom(s, text, attachments), restart: true })
    if (s.queued.length === 1) s.onQueued?.(true)
    return true
  }
  // Before the session opens the agent has not yet said whether it takes images: the message waits, and is built when it is sent.
  if (!s.acpSessionId && (onceOpen || attachments.some((a) => a.image))) {
    if (!text.trim() && !attachments.length) return false
    s.queued.push({ text, images: [], again: () => promptFrom(s, text, attachments), ...(onceOpen ? { onceOpen } : {}) })
    if (s.queued.length === 1) s.onQueued?.(true)
    return true
  }
  const m = promptFrom(s, text, attachments)
  if (!m.text && !m.images.length) return false
  prompt(sessionId, m.text, m.images)
  return true
}

/**
 * Tells the running chat a new model, effort or permission mode (see acpLiveChange), so it is not
 * started again: one under way goes on. False when it is not running or its session is not open
 * yet, for the page to start it again instead.
 */
export function acpSetOptions(sessionId: string, change: AcpLiveChange): boolean {
  const s = sessions.get(sessionId)
  if (!s || !s.acpSessionId) return false
  const acpSessionId = s.acpSessionId
  if (s.reportOptions && change.config.some((c) => !s.options?.some((option) =>
    option.id === c.configId && option.choices.some((choice) => choice.value === c.value)))) return false
  const ask = (line: (id: number) => string) =>
    // An answer that refuses one is let be, as when it opens: the session goes on with what it has.
    setInOrder(s, line, (result) => {
      const options = (result as { configOptions?: unknown } | null)?.configOptions
      if (Array.isArray(options)) s.reportOptions?.(acpSelectOptions(options))
    })
  for (const c of change.config) ask((id) => acpSetConfigLine(id, acpSessionId, c.configId, c.value))
  const mode = change.mode
  if (mode) ask((id) => acpSetModeLine(id, acpSessionId, mode))
  return true
}

/** Wait for the agent to accept planning before giving it the request. */
export function acpEnterPlan(sessionId: string): Promise<boolean | 'busy'> {
  const s = sessions.get(sessionId)
  const session = s?.acpSessionId
  if (!s || !session || s.planPending) return Promise.resolve(false)
  if (s.turn || s.queued.length || s.aside) return Promise.resolve('busy')
  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      s.planPending = undefined
      if (ok) s.onPlan?.()
      resolve(ok)
    }
    s.planPending = () => finish(false)
    setInOrder(s, (id) => acpSetModeLine(id, session, 'plan'), (_, error) => finish(!error && sessions.get(sessionId) === s))
  })
}

/** Stops the turn under way. */
export function acpCancel(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s || !s.acpSessionId || !s.turn) return false
  s.p.write(acpCancelLine(s.acpSessionId) + '\n')
  // What it asked is answered as cancelled, as the protocol wants: the turn may not end before.
  releaseSession(sessionId)
  // An agent that never answers the prompt would leave the chat working for good: after a while the
  // turn ends here as stopped, and a late answer to it is let be.
  const promptId = s.promptId
  setTimeout(() => {
    if (sessions.get(sessionId) !== s || !s.turn || s.promptId !== promptId || promptId === undefined) return
    const then = s.answers.get(promptId)
    s.answers.delete(promptId)
    then?.({ stopReason: 'cancelled' })
  }, CANCEL_UNANSWERED_MS)
  return true
}

/**
 * A page's chat follows a session's: everything so far now, then as it changes. Each window's page
 * follows on its own (`key`). One that comes before the session has started (a chat shown as the
 * app starts again) follows it once it has.
 */
export function acpWatch(sessionId: string, key: string, send: ChatSend): boolean {
  const s = sessions.get(sessionId)
  if (!s) {
    const waiting = waitingWatchers.get(sessionId) ?? new Map<string, ChatSend>()
    const left = endedChats.get(sessionId)
    if (left) send([...left], true, left.length)
    waiting.set(key, send)
    waitingWatchers.set(sessionId, waiting)
    return true
  }
  const items = itemsOf(s)
  if (items) send([...items], true, items.length)
  s.watchers.set(key, { send, sent: s.loaded ? s.chat.items : null })
  return true
}

/** The conversation of a chat run over ACP, as built while it ran (and replayed when it was loaded); null when it has not run. */
export function acpChatItems(sessionId: string): readonly ChatItem[] | null {
  const s = sessions.get(sessionId)
  return s ? itemsOf(s) : (endedChats.get(sessionId) ?? null)
}

/** A window closed or loaded its page anew, which says nothing of the chats it followed. */
export function acpUnwatchPage(key: string): void {
  for (const sessionId of [...sessions.keys(), ...waitingWatchers.keys()]) acpUnwatch(sessionId, key)
}

export function acpUnwatch(sessionId: string, key: string): void {
  const waiting = waitingWatchers.get(sessionId)
  waiting?.delete(key)
  if (waiting && !waiting.size) waitingWatchers.delete(sessionId)
  sessions.get(sessionId)?.watchers.delete(key)
}
