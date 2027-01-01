// A conversation over the Agent Client Protocol, as the chat shows it.
//
// An agent run over ACP keeps its conversations in its own store, in a form it does not document,
// so the chat is not read from a file as Claude Code's and Codex's are (chat.ts, codexChat.ts):
// it is built from what the protocol says as it goes (acp.ts). Loading a session replays its
// history the same way, so a session continued after a restart shows what came before.
//
// The items are the chat's own (ChatItem): the user's words, the agent's replies, its tool calls
// with their results, its plan as a task list, and notices.

import { withoutAcpNote, type AcpUpdate } from './acp.ts'
import { acpEdit, type FileEdit } from './fileChanges.ts'
import { compactionNotice, isCompactCommand, isContextCommand, todoSummary, type ChatEntry, type ChatItem, type ChatTodo, type ChatTool } from './chat.ts'

export interface AcpChat {
  items: ChatItem[]
  /** The item being written in chunks (a reply, or the user's words being replayed), if any. */
  open: string | null
  /** The agent's own ID of that message, when it gave one: a chunk with another is another message. */
  openMessage?: string
  /** For the items' IDs. */
  n: number
}

export const NEW_ACP_CHAT: AcpChat = { items: [], open: null, n: 0 }

/** An agent's tool kinds, named as the chat names tools. */
const TOOL_NAMES: Record<string, string> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  search: 'Search',
  execute: 'Shell',
  fetch: 'Fetch',
  think: 'Think',
}

/** The longest text kept of a tool's result; the agent keeps the rest. */
const RESULT_LIMIT = 4000
const clip = (text: string) => (text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n… (${text.length - RESULT_LIMIT} more characters)` : text)

// The note sent with a first message is not the person's words: a replayed message drops it.
const withoutNote = withoutAcpNote

/** Follows one change to the session. */
export function reduceAcpChat(chat: AcpChat, update: AcpUpdate): AcpChat {
  switch (update.type) {
    case 'chunk': {
      if (update.role === 'thought') return chat
      const kind = update.role === 'user' ? 'user' : 'text'
      const last = chat.items[chat.items.length - 1]
      const another = !!update.messageId && !!chat.openMessage && update.messageId !== chat.openMessage
      if (last && last.id === chat.open && last.kind === kind && !another) {
        const next = last.kind === 'user' ? { ...last, text: withoutNote(last.text + (update.text ?? '')), images: update.image ? [...last.images, update.image] : last.images } : { ...last, text: (last.kind === 'text' ? last.text : '') + (update.text ?? ''), ...(update.image && last.kind === 'text' ? { images: [...(last.images ?? []), update.image] } : {}) }
        return { ...chat, items: [...chat.items.slice(0, -1), next as ChatItem], openMessage: update.messageId ?? chat.openMessage }
      }
      const id = update.messageId ?? `acp-${kind}-${chat.n + 1}`
      const item: ChatItem = kind === 'user' ? { kind: 'user', id, text: withoutNote(update.text ?? ''), images: update.image ? [update.image] : [] } : { kind: 'text', id, text: update.text ?? '', ...(update.image ? { images: [update.image] } : {}) }
      return { items: [...chat.items, item], open: id, openMessage: update.messageId, n: chat.n + 1 }
    }
    case 'tool-call': {
      const at = chat.items.findIndex((i) => i.kind === 'tool' && i.id === update.toolCallId)
      const was = at >= 0 ? (chat.items[at] as ChatTool) : null
      const name = update.kind ? (TOOL_NAMES[update.kind] ?? 'Tool') : (was?.name ?? 'Tool')
      const summary = update.title ?? update.paths?.[0] ?? was?.summary ?? ''
      // Output and status can arrive separately. A result would mark a running tool as done.
      const tool: ChatTool & { pendingText?: string; pendingEdits?: FileEdit[]; imagesMade?: true } = { ...was, kind: 'tool', id: update.toolCallId, name, summary }
      if (update.text !== undefined) {
        if (tool.result === undefined) tool.pendingText = clip(update.text)
        else tool.result = clip(update.text)
      }
      if (update.status === 'completed' || update.status === 'failed') {
        tool.result ??= tool.pendingText ?? ''
        delete tool.pendingText
        // It ended after all. Anything less said of a stopped call (a new title) leaves it stopped.
        delete tool.stopped
        if (update.status === 'failed') tool.isError = true
      }
      // By now the app has given each image as an address (see acpSessions.ts in the app). They can
      // come apart from the status. Content given without one takes away those it held before, but
      // not the files an image-making tool saved.
      if (update.images?.length) {
        tool.images = update.images
        tool.imagesMade = update.imagesMade
      } else if (update.text !== undefined && !tool.imagesMade) {
        delete tool.images
      }
      // Content replaces the previous preview. A status-only update keeps it, but only a
      // successful call can say that the files changed.
      if (update.diffs || update.text !== undefined) {
        delete tool.edits
        delete tool.pendingEdits
        if (update.diffs?.length) tool.pendingEdits = update.diffs.map(acpEdit)
      }
      if (tool.result !== undefined) {
        if (tool.isError) delete tool.edits
        else if (tool.pendingEdits) tool.edits = tool.pendingEdits
        delete tool.pendingEdits
      }
      if (was) return { ...chat, items: chat.items.map((i, n) => (n === at ? tool : i)) }
      return { items: [...chat.items, tool], open: null, n: chat.n }
    }
    case 'plan': {
      const todos: ChatTodo[] = update.entries.map((e) => ({ text: e.content, status: e.status }))
      const plan: ChatTool = { kind: 'tool', id: 'acp-plan', name: 'Plan', summary: todoSummary(todos), todos, result: '' }
      const at = chat.items.findIndex((i) => i.id === 'acp-plan')
      // One plan, kept up to date where it was first given.
      if (at >= 0) return { ...chat, items: chat.items.map((i, n) => (n === at ? plan : i)) }
      return { items: [...chat.items, plan], open: null, n: chat.n }
    }
    default:
      return chat
  }
}

/** A message the user sent from the chat: the agent does not echo it back as it runs. */
export function acpChatUserMessage(chat: AcpChat, text: string, images: readonly string[], at: number): AcpChat {
  // With its time: counted afresh after a restart, it could have the ID an earlier one had, and be
  // taken for that one (see SentMessage's `before`).
  const id = `acp-sent-${at}-${chat.n + 1}`
  return { items: [...chat.items, { kind: 'user', id, text, images: [...images], at }], open: null, n: chat.n + 1 }
}

/**
 * What changed since the items were last sent (`sent`, as they were then): the items added, and
 * those written again (a reply that grew, a tool call that ended) as revisions. Null when the
 * items cannot be followed from what was sent (some went), and all must be sent afresh.
 * Items are never changed in place, so one that changed is a different object.
 */
export function acpChatChanges(sent: readonly ChatItem[], items: readonly ChatItem[]): ChatEntry[] | null {
  if (items.length < sent.length) return null
  const changes: ChatEntry[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    if (i >= sent.length) changes.push(item)
    else if (item !== sent[i]) {
      if (item.id !== sent[i]!.id || item.kind !== sent[i]!.kind) return null
      changes.push({ kind: 'revision', item })
    }
  }
  return changes
}

/** What a chat says of a turn the agent ended at a limit, by ACP's stop reason: what came before may break off anywhere. */
const CUT_OFF: Readonly<Record<string, string>> = {
  max_tokens: 'The reply reached its length limit and was cut off. Ask the agent to continue for the rest.',
  max_turn_requests: 'The agent reached its limit of steps for one turn and stopped. Ask it to continue.',
}

/** The chat after a turn that a limit cut off, saying so; null when it ended any other way (`result` answers its prompt). */
export function acpChatCutOff(chat: AcpChat, result: unknown): AcpChat | null {
  const reason = typeof result === 'object' && result !== null && 'stopReason' in result ? result.stopReason : undefined
  const text = typeof reason === 'string' && Object.hasOwn(CUT_OFF, reason) ? CUT_OFF[reason] : undefined
  if (!text) return null
  const n = chat.n + 1
  return { items: [...chat.items, { kind: 'notice', id: `acp-cut-off-${n}`, text }], open: null, n }
}

/**
 * What the turn asked and the context then used (see the usage update), for a turn that ended
 * well: /compact says it compacted, and /context says how much is used, as these agents answer in
 * no words of their own.
 */
export interface AcpTurnAsk {
  text: string
  /** Whether the agent listed the command (its own list, said): one it does not have went to the model as words. */
  listed: boolean
  context?: { used: number; size: number; percent: number }
}

/**
 * No turn is under way: the calls with no result were stopped. The protocol leaves this to the app
 * when it cancels a turn, and an agent that ended says nothing more.
 */
export function acpChatStopped(chat: AcpChat): AcpChat {
  if (!chat.items.some((i) => i.kind === 'tool' && i.result === undefined && !i.stopped)) return chat
  return { ...chat, items: chat.items.map((i) => (i.kind === 'tool' && i.result === undefined ? { ...i, stopped: true as const } : i)) }
}

/** The turn ended: a stopped one says so, a failed one says why; what they left unfinished was stopped. */
export function acpChatTurnEnded(chat: AcpChat, end: 'Stop' | 'Interrupt' | 'StopFailure', error?: string, asked?: AcpTurnAsk): AcpChat {
  const n = chat.n + 1
  // After the user's last message: did the agent answer in words of its own?
  const lastUser = chat.items.map((i) => i.kind).lastIndexOf('user')
  const spoke = chat.items.slice(lastUser + 1).some((i) => i.kind === 'text')
  if (end === 'Stop' && asked?.listed && !spoke && isCompactCommand(asked.text)) return { items: [...chat.items, compactionNotice(`acp-compact-${n}`)], open: null, n }
  if (end === 'Stop' && asked?.listed && !spoke && asked.context && isContextCommand(asked.text)) {
    return { items: [...chat.items, { kind: 'notice', id: `acp-context-${n}`, text: 'Context used', contextUsed: asked.context }], open: null, n }
  }
  const { items } = end === 'Stop' ? chat : acpChatStopped(chat)
  if (end === 'Interrupt') return { items: [...items, { kind: 'notice', id: `acp-notice-${n}`, text: 'Interrupted', at: Date.now() }], open: null, n }
  if (end === 'StopFailure') return { items: [...items, { kind: 'command-output', id: `acp-error-${n}`, text: error ?? 'The turn failed', isError: true }], open: null, n }
  return { ...chat, open: null }
}
