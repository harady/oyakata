// Handing a conversation to another vendor's agent (requirement 7).
//
// The receiving agent is a fresh session of the other vendor in the same
// folder. Its first message is written here: a short brief, then the
// conversation so far as plain text (read from the source vendor's own
// conversation file through the chat view's parsers), and where that file is
// for anything left out. The project's files carry the work itself; the
// brief carries the context. Nothing is written to either vendor's files or
// to the project.

import type { ChatItem } from './chat.ts'
import type { PastTurn } from './history.ts'
import { allVendors, type VendorId } from './index.ts'

/** Longest first message, in characters. Terminals and agent TUIs take a paste this size well. */
export const HANDOFF_LIMIT = 20_000
const USER_LIMIT = 3_000
const ANSWER_LIMIT = 2_500
/** At most this many pictures go with it, the latest: each takes room in the receiving agent's context. */
export const HANDOFF_PICTURES = 5

function clip(text: string, limit: number): string {
  const t = text.trim()
  return t.length > limit ? `${t.slice(0, limit)} … (${t.length - limit} more characters)` : t
}

function indent(text: string): string {
  return text.replace(/\n/g, '\n  ')
}

/** What a message says of its pictures: which of those of the brief each is (counted from 1), or that it does not go along (0). */
function pictureNote(numbers: readonly number[]): string {
  if (!numbers.length) return ''
  const along = numbers.filter((n) => n)
  const left = numbers.length - along.length
  return ` [${[
    ...(along.length ? [`image ${along.join(', ')} attached to this message`] : []),
    ...(left ? [`${left} ${along.length ? 'more ' : ''}image${left > 1 ? 's' : ''} not passed on`] : []),
  ].join('; ')}]`
}

/** One conversation item as plain text, or null when it says nothing worth passing on. `pictures`: the number of each of its pictures (see pictureNote). */
function itemLine(item: ChatItem, from: string, pictures: readonly number[] = []): string | null {
  switch (item.kind) {
    case 'user': {
      const images = pictureNote(pictures)
      return item.text.trim() || images ? `User:${images} ${indent(clip(item.text, USER_LIMIT))}`.trimEnd() : null
    }
    case 'text':
      return `${from}: ${indent(clip(item.text, ANSWER_LIMIT))}`
    case 'tool': {
      const state = item.result === undefined ? 'no result' : item.autoMode ? 'not run: stopped by auto mode' : item.isError ? 'failed' : 'done'
      return `  (${item.name}${item.summary ? `: ${item.summary}` : ''} — ${state})`
    }
    case 'notice':
      return `  (${item.text})`
    case 'command-output':
      // What a command such as /rename printed is for the user, not for the next agent.
      return null
    case 'thinking':
      // The agent's own thoughts on the way: its answers and calls say what came of them.
      return null
  }
}

/**
 * Turns read from a conversation file that keeps what was said but not how (Grok Build's,
 * Antigravity's: see latestTurnsOf), as the items a brief is written from.
 */
export function pastTurnItems(turns: readonly PastTurn[]): ChatItem[] {
  return turns.map((turn, i): ChatItem => (turn.who === 'user' ? { kind: 'user', id: `turn-${i}`, text: turn.text, images: [] } : { kind: 'text', id: `turn-${i}`, text: turn.text }))
}

export interface HandoffInput {
  /** The label of the vendor the conversation comes from, for example "Claude". */
  from: string
  items: readonly ChatItem[]
  /** The source conversation file, which the receiving agent may read for more. */
  transcriptPath?: string | null
  /** The session's folder. */
  cwd: string
}

/** A brief, and the pictures the person gave in the messages it holds. */
export interface HandoffBrief {
  /** The latest of them, oldest first, as the conversation holds them (see ChatUser's `images`). */
  pictures: string[]
  /** The first message for the receiving agent; `along`: which of the pictures are attached to it, in their order. */
  text(along: readonly string[]): string
}

/**
 * The first message for the receiving agent. The first request is always
 * kept, since it usually says what the task is; then as many of the latest
 * items as fit, oldest first.
 */
export function handoffBrief(input: HandoffInput, limit = HANDOFF_LIMIT): HandoffBrief {
  const head = [
    handoffLead(input.from, input.cwd),
    'Continue from where it stopped: look at the current state of the files first (earlier steps may already be done), then carry on with the latest request. Do not redo finished work. If something is unclear, ask me.',
    input.transcriptPath ? `The full conversation is in ${input.transcriptPath} (JSON Lines, read only) if you need more detail.` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const said = input.items.filter((i) => itemLine(i, input.from, picturesOf(i).map(() => 0)) !== null)
  // Room is kept for the longest that can be said of its pictures: which of them go is known later.
  const lines = said.map((i) => itemLine(i, input.from, picturesOf(i).map((_, n) => (n ? HANDOFF_PICTURES : picturesOf(i).length > 1 ? 0 : HANDOFF_PICTURES)))!)
  const open = '--- Conversation ---'
  const close = '--- End of conversation ---'
  if (!lines.length) return { pictures: [], text: () => `${head}\n\n${open}\n(No messages were found.)\n${close}` }

  const firstUser = lines.findIndex((l) => l.startsWith('User:'))
  // Room for the line breaks around the parts and the "left out" line.
  const budget = limit - head.length - open.length - close.length - 60
  const keptFirst = firstUser >= 0 ? lines[firstUser]! : null
  let used = keptFirst ? keptFirst.length + 1 : 0
  let kept = 0
  for (let i = lines.length - 1; i > (firstUser >= 0 ? firstUser : -1); i--) {
    const l = lines[i]!
    if (used + l.length + 1 > budget) break
    kept++
    used += l.length + 1
  }
  const fromIndex = lines.length - kept
  const skipped = fromIndex - (firstUser >= 0 ? firstUser + 1 : 0)
  // Anything before the first request (rare: a resumed file's tail) is left out with it.
  const first = firstUser >= 0 ? [said[firstUser]!] : []
  const tail = said.slice(fromIndex)
  // One given twice goes once, where it was given last.
  const pictures = [...new Set([...first, ...tail].flatMap(picturesOf).reverse())].slice(0, HANDOFF_PICTURES).reverse()
  return {
    pictures,
    text: (along) => {
      const line = (item: ChatItem) => itemLine(item, input.from, picturesOf(item).map((picture) => along.indexOf(picture) + 1))!
      const body = [
        ...first.map(line),
        ...(skipped > 0 ? [`  (… ${skipped} earlier line${skipped > 1 ? 's' : ''} left out …)`] : []),
        ...tail.map(line),
      ]
      return `${head}\n\n${open}\n${body.join('\n')}\n${close}`
    },
  }
}

const picturesOf = (item: ChatItem): readonly string[] => (item.kind === 'user' ? item.images : [])

/** The brief with no picture attached. */
export const handoffPrompt = (input: HandoffInput, limit = HANDOFF_LIMIT): string => handoffBrief(input, limit).text([])

/** The first sentence of a handoff: who the task was started with and where. */
const handoffLead = (from: string, cwd: string): string =>
  `I am handing you a task that was started with ${from} in this folder (${cwd}). Below is that conversation so far, oldest first, with each tool call on one line.`

/** A handoff as the receiving session's chat shows it: where it came from, and the words themselves. */
export interface HandoffParts {
  /** The agent the task was started with, by its label (such as "Claude"). */
  from: string
  /** That agent as a vendor id, when its label is one the app knows (for its icon). */
  vendor?: VendorId
  /** The session's folder. */
  cwd: string
  /** The whole message, as it was sent. */
  body: string
}

/** The paths of its pictures come first, each on a line, for an agent that gets them so (see chatPastes). */
const HANDOFF_LEAD = /^(?:(?:\/|[a-zA-Z]:[\\/]|\\\\)[^\n]*\.(?:png|jpe?g|gif|webp)\n)*I am handing you a task that was started with (.+?) in this folder \(([\s\S]*?)\)\. Below is that conversation so far, oldest first, with each tool call on one line\.\n/

/**
 * The reverse of {@link handoffPrompt}: what a first message says, when it is a handoff. Null for
 * anything else, so a person's own words are never taken for one. The wording has not changed since
 * the first handoffs, so a conversation written before the chat folded them is read the same way.
 */
export function parseHandoff(text: string): HandoffParts | null {
  const match = HANDOFF_LEAD.exec(text)
  if (!match || !text.includes('\n--- Conversation ---\n')) return null
  const from = match[1]!
  const vendor = allVendors().find((v) => v.label === from)?.id
  return { from, ...(vendor ? { vendor } : {}), cwd: match[2]!, body: text }
}
