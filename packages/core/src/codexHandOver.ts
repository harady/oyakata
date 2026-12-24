// What a Codex conversation goes on from on another machine, taken from its record.
//
// Codex keeps no conversation in a form that another machine can open: its record names files of its
// own, and holds parts only the account and the model that made them can read. So a new conversation
// is made there and given (`thread/inject_items`) what was said and done in this one: the messages,
// and the commands and tools with what came back. What Codex adds by itself (its instructions, the
// folder and its AGENTS.md) is left out, as it adds that there anew, and so is all that is sealed.

import type { ChatItem } from './chat.ts'
import { isCodexInjected } from './codexChat.ts'

type Obj = Record<string, unknown>

/** One entry of a conversation, as `thread/inject_items` takes it. */
export type CodexItem = Obj & { type: string }

/**
 * How many characters of the messages from before the last compaction go along, the newest first. Of
 * these the agent had only a summary, which is mostly sealed.
 */
const BEFORE_COMPACTION = 160_000

export interface CodexHandOver {
  items: CodexItem[]
  /** It was compacted: from before that only messages go along, and with `cut` not all of them. */
  compacted: boolean
  cut: boolean
}

const obj = (value: unknown): Obj => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const CALLS = new Set(['function_call', 'custom_tool_call'])
const OUTPUTS = new Set(['function_call_output', 'custom_tool_call_output'])

/** Whether a part of it is one only the account and the model it came from can read. */
const sealed = (value: unknown): boolean =>
  !!value && typeof value === 'object' && Object.entries(value).some(([key, v]) => (key === 'encrypted_content' ? !!v : sealed(v)))

/** Written around a pasted image, which stays (see isCodexInjected). */
const IMAGE_TAG = /^\s*<\/?image\b[^>]*>\s*$/

/** The parts of a person's message that the person gave; none when Codex wrote it all. */
function given(content: unknown): unknown[] {
  const isTag = (part: Obj): boolean => part.type === 'input_text' && IMAGE_TAG.test(String(part.text))
  const own = list(content).map(obj).filter((part) => part.type !== 'input_text' || isTag(part) || !isCodexInjected(String(part.text)))
  return own.every(isTag) ? [] : own
}

/** When a message was written, in seconds: as it is kept with one that was handed over before, else when it was recorded. */
export function codexMessageTime(payload: Obj, timestamp: unknown): number | undefined {
  const said = obj(payload.internal_chat_message_metadata_passthrough).create_time
  if (typeof said === 'number' && Number.isFinite(said) && said > 0) return said
  const recorded = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN
  return Number.isNaN(recorded) ? undefined : recorded / 1000
}

/** A line's entry as it is given to another conversation, or null when it stays. */
function itemOf(payload: Obj, timestamp: unknown): CodexItem | null {
  const { id: _id, internal_chat_message_metadata_passthrough: _about, encrypted_content: _sealed, ...item } = payload
  const { type } = item
  if (typeof type !== 'string' || sealed(item)) return null
  if (type === 'message') {
    if (item.role === 'assistant') return list(item.content).length ? { ...item, type } : null
    if (item.role !== 'user') return null
    const content = given(item.content)
    const time = codexMessageTime(payload, timestamp)
    return content.length ? { ...item, type, content, ...(time === undefined ? {} : { internal_chat_message_metadata_passthrough: { create_time: time } }) } : null
  }
  return (CALLS.has(type) || OUTPUTS.has(type)) && typeof item.call_id === 'string' ? { ...item, type } : null
}

/** Only calls with what came back, and the other way round: a model refuses one without the other. */
function paired(items: CodexItem[]): CodexItem[] {
  const calls = new Set(items.flatMap((item) => (CALLS.has(item.type) ? [item.call_id] : [])))
  const outputs = new Set(items.flatMap((item) => (OUTPUTS.has(item.type) ? [item.call_id] : [])))
  return items.filter((item) => item.type === 'message' || (calls.has(item.call_id) && outputs.has(item.call_id)))
}

const lengthOf = (item: CodexItem): number => list(item.content).reduce<number>((sum, part) => sum + String(obj(part).text ?? '').length, 0)

/** Picks what goes along out of a record given a line at a time, from its start; `item`: of what was handed over before, given an entry at a time. */
export function codexHandOver(): { line(text: string): void; item(payload: unknown): void; end(): CodexHandOver } {
  /** The messages from before the last compaction, and everything since. */
  let before: CodexItem[] = []
  let since: CodexItem[] = []
  let compacted = false
  const take = (payload: Obj, timestamp?: unknown): void => {
    const item = itemOf(payload, timestamp)
    if (item) since.push(item)
  }
  return {
    item: (payload) => take(obj(payload)),
    line(text) {
      let entry: Obj
      try {
        entry = obj(JSON.parse(text))
      } catch {
        return
      }
      const payload = obj(entry.payload)
      if (entry.type === 'compacted') {
        compacted = true
        before = [...before, ...since.filter((item) => item.type === 'message')]
        since = []
      } else if (entry.type === 'event_msg' && payload.type === 'thread_rolled_back') {
        // Taken back by the person: that many of their messages, with all that came after them.
        for (let n = Number(payload.num_turns) || 0; n > 0; n--) {
          const last = since.findLastIndex((item) => item.role === 'user')
          if (last >= 0) {
            since = since.slice(0, last)
            continue
          }
          // The turn began before the compaction: what came since is of it too.
          since = []
          const earlier = before.findLastIndex((item) => item.role === 'user')
          if (earlier < 0) break
          before = before.slice(0, earlier)
        }
      } else if (entry.type === 'response_item') {
        take(payload, entry.timestamp)
      }
    },
    end() {
      let room = BEFORE_COMPACTION
      let from = before.length
      while (from > 0 && (room -= lengthOf(before[from - 1]!)) >= 0) from--
      return { items: paired([...before.slice(from), ...since]), compacted, cut: from > 0 }
    },
  }
}

/**
 * Whether a conversation that was handed over got no answer where it is now: it was sent something
 * there, and only errors came back. The model there may refuse what it is asked for. What was handed
 * over is of no turn there (see ChatUser.codexTurnId).
 */
export function unansweredSinceHandOver(items: readonly ChatItem[]): boolean {
  const first = items.findIndex((item) => item.kind === 'user' && !!item.codexTurnId)
  const last = items.at(-1)
  return first >= 0 && last?.kind === 'command-output' && last.isError && !items.slice(first).some((item) => item.kind === 'text' || item.kind === 'tool')
}
