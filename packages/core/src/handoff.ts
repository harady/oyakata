// Handing a conversation to another vendor's agent (requirement 7).
//
// The receiving agent is a fresh session of the other vendor in the same
// folder. Its first message is written here: a short brief, then the
// conversation so far as plain text, with what the person decided in it (read from the source vendor's own
// conversation file through the chat view's parsers), and where that file is
// for anything left out. The project's files carry the work itself; the
// brief carries the context. Nothing is written to either vendor's files or
// to the project. A conversation that was itself handed over opens with such
// a brief: it is taken apart again, so that a third agent reads the words and
// work of each before it in their order.

import { withoutApiKeys } from './apiKeysInText.ts'
import type { ChatAsk, ChatItem, ChatTool } from './chat.ts'
import { refusalOf } from './refusal.ts'
import type { PastTurn } from './history.ts'
import { allVendors, type VendorId } from './index.ts'

/** Longest first message, in characters. Terminals and agent TUIs take a paste this size well. */
export const HANDOFF_LIMIT = 20_000
const USER_LIMIT = 3_000
const ANSWER_LIMIT = 2_500
const PLAN_LIMIT = 4_000
const QUESTION_LIMIT = 500
/** At most this many pictures go with it, the latest: each takes room in the receiving agent's context. */
export const HANDOFF_PICTURES = 5

const KEY_LEFT_OUT = '(API key left out)'

function clip(text: string, limit: number): string {
  const t = withoutApiKeys(text.trim(), KEY_LEFT_OUT)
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

/** What asks for a secret, in the languages people work in. */
const SECRET = 'pass(?:word|code|phrase)|passwor[dt]|\\bpin\\b|secret|credential|\\btoken|api[ _-]?key|private key|contraseña|mot de passe|senha|パスワード|パスコード|パスフレーズ|暗証番号|合言葉|秘密|認証コード|トークン|シークレット|API ?キー|密码|密碼|비밀번호'
const ASKS_SECRET = new RegExp(SECRET, 'i')
const SAID_SECRET = new RegExp(`((?:${SECRET})[^\\s:=：]{0,12}\\s*(?:is\\b|[:=：]|は|が)\\s*)\\S+`, 'gi')

/** What the person typed to a question or a refusal, without what looks like a secret. */
const typed = (text: string): string => indent(clip(text, USER_LIMIT).replace(SAID_SECRET, '$1(left out)'))
const callOf = (tool: ChatTool): string => tool.name + (tool.summary ? `: ${withoutApiKeys(tool.summary, KEY_LEFT_OUT)}` : '')
const quoted = (text: string): string => `"${clip(text.replace(/\s+/g, ' '), QUESTION_LIMIT)}"`

/**
 * A question and what came of it. An answer reads as the person's own words: the receiving agent
 * must not take it for the other agent's idea. One the agent asked for as a secret, or typed to a question
 * about one, stays behind.
 */
function askLine(ask: ChatAsk, from: string): string {
  if (!ask.answer) return `${from}: [asked me, and has no answer] ${indent(clip(ask.question, QUESTION_LIMIT))}${ask.options ? ` (choices: ${ask.options.join(' / ')})` : ''}`
  const offered = ask.options?.includes(ask.answer) || ask.answer.split(', ').every((part) => ask.options?.includes(part))
  if (ask.secret || (!offered && ASKS_SECRET.test(ask.question))) return `User: [answered ${quoted(ask.question)}; the answer may be a secret and is not passed on]`
  return `User: [answering ${quoted(ask.question)}] ${typed(ask.answer)}`
}

/** Claude Code's words for it (2.1.357). */
const ALSO_WROTE = /(?:^|[."] )They also wrote: "?([\s\S]+?)"?(?:\.? Read the answers carefully\b[\s\S]*|\.?)$/

/** What a call has to say beyond that it was made: its questions, its plan, and the person's "no" with their reason. */
function decisionLines(tool: ChatTool, from: string): string[] {
  const no = refusalOf(tool)
  const saidNo = (to: string) => (no && !no.stopped ? [`User: [said no to ${to}]${no.reason ? ` ${typed(no.reason)}` : ''}`] : [])
  if (tool.asks) {
    // Written beside the choices, to all of the questions.
    const also = tool.isError || tool.asks.some((ask) => ask.secret || ASKS_SECRET.test(ask.question)) ? undefined : ALSO_WROTE.exec(tool.result ?? '')?.[1]
    return [...tool.asks.map((ask) => askLine(ask, from)), ...(also ? [`User: [wrote beside that] ${typed(also)}`] : []), ...saidNo('answering that')]
  }
  if (tool.plan) {
    // Handed to another agent to approve, its result is no error either.
    const approved = !tool.isError && /^User has approved\b/.test(tool.result ?? '')
    return [`${from}: [${approved || (no && !no.stopped) ? 'plan' : 'plan, not approved yet'}] ${indent(clip(tool.plan, PLAN_LIMIT))}`, ...(approved ? ['User: [approved that plan]'] : saidNo('that plan'))]
  }
  const call = callOf(tool)
  if (no?.stopped) return [`  (${call} — ${no.stopped === 'either' ? 'refused or ' : ''}stopped by the user: it may have run in part)`]
  return no?.reason ? [`  (${call} — not run)`, ...saidNo(call)] : no ? [`  (${call} — not run: the user said no)`] : []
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
      return `  (${callOf(item)} — ${state})`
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

const OPEN = '--- Conversation ---'
const CLOSE = '--- End of conversation ---'
const NO_MESSAGES = '(No messages were found.)'
const LEFT_OUT = /^ {2}\(… (\d+) earlier lines? left out …\)$/
const leftOut = (n: number): string => `  (… ${n} earlier line${n > 1 ? 's' : ''} left out …)`
/** What pictureNote writes, at the start of a message. */
const PICTURE_NOTE = /^User: \[(?:image ([\d, ]+) attached to this message)?(?:; )?(?:(\d+) (?:more )?images? not passed on)?\]/
const FILE_LINE = /^The (?:full conversation|conversation with (.+) before it) is in (.+) \(JSON Lines, read only\)/gm

/** A message, an answer or a call of a conversation. */
interface Part {
  /** As the brief says it; `numbers`: those of its pictures (see pictureNote). */
  text(numbers: readonly number[]): string
  pictures: readonly string[]
  fromUser: boolean
  /** The number of parts it stands for: those a brief before this one left out. */
  leftOut?: number
}

function partsOf(items: readonly ChatItem[], from: string): Part[] {
  return items.flatMap((item): Part[] => {
    if (item.kind === 'user' && parseHandoff(item.text)) return briefParts(item.text, item.images)
    const decided = item.kind === 'tool' ? decisionLines(item, from) : []
    if (decided.length) return decided.map((line) => ({ text: () => line, pictures: [], fromUser: line.startsWith('User:') }))
    if (itemLine(item, from, picturesOf(item).map(() => 0)) === null) return []
    return [{ text: (numbers) => itemLine(item, from, numbers)!, pictures: picturesOf(item), fromUser: item.kind === 'user' }]
  })
}

/** The parts of a brief as it was sent. `images`: those that were attached to it. */
function briefParts(text: string, images: readonly string[]): Part[] {
  const end = text.lastIndexOf(`\n${CLOSE}`)
  const paths = text.slice(0, text.indexOf('I am handing you')).split('\n').slice(0, -1)
  const lines = text.slice(text.indexOf(`\n${OPEN}\n`) + OPEN.length + 2, end < 0 ? undefined : end).split('\n')
  const parts: string[] = []
  for (const line of lines) {
    // The lines of a part after its first are indented; a call, on one line of its own, is a part.
    if (parts.length && (line === '' || (line.startsWith('  ') && !/^ {2}\(.*\)$/.test(line)))) parts[parts.length - 1] += `\n${line}`
    else parts.push(line)
  }
  return parts
    .filter((part) => part !== NO_MESSAGES)
    .map((part): Part => {
      const left = LEFT_OUT.exec(part)
      if (left) return { text: () => part, pictures: [], fromUser: false, leftOut: Number(left[1]) }
      const note = PICTURE_NOTE.exec(part)
      if (!note) return { text: () => part, pictures: [], fromUser: part.startsWith('User:') }
      const attached = note[1]?.split(', ').map((n) => Number(n) - 1) ?? []
      const pictures = attached.flatMap((n) => images[n] ?? [])
      // One given by its path is named by it.
      const named = images.length ? [] : attached.flatMap((n) => paths[n] ?? [])
      const gone = Array<number>(attached.length - pictures.length - named.length + Number(note[2] ?? 0)).fill(0)
      const rest = named.map((path) => ` [image: ${path}]`).join('') + part.slice(note[0].length)
      return { text: (numbers) => `User:${pictureNote([...numbers, ...gone])}${rest}`, pictures, fromUser: true }
    })
}

/** Where the conversations before this one are, the latest first, as the brief it opens with says. */
function filesBefore(items: readonly ChatItem[]): string[] {
  return items.flatMap((item) => {
    const before = item.kind === 'user' ? parseHandoff(item.text) : null
    return before ? [...before.body.matchAll(FILE_LINE)].map(([, from, path]) => `The conversation with ${from ?? before.from} before it is in ${path} (JSON Lines, read only).`) : []
  })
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
  ].join('\n')
  const files = [
    ...(input.transcriptPath ? [`The full conversation is in ${input.transcriptPath} (JSON Lines, read only). Read it for what is shortened or left out above.`] : []),
    ...filesBefore(input.items),
  ]
  const foot = [CLOSE, ...files].join('\n')
  const parts = partsOf(input.items, input.from)
  if (!parts.length) return { pictures: [], text: () => `${head}\n\n${OPEN}\n${NO_MESSAGES}\n${foot}` }

  // Room is kept for the longest that can be said of its pictures: which of them go is known later.
  const sizes = parts.map((part) => part.text(part.pictures.map((_, n) => (n || part.pictures.length === 1 ? HANDOFF_PICTURES : 0))).length + 1)
  // Room for the line breaks around the parts and the "left out" line.
  const budget = limit - head.length - OPEN.length - foot.length - 60
  const firstUser = parts.findIndex((part) => part.fromUser)
  let used = firstUser >= 0 ? sizes[firstUser]! : 0
  let start = parts.length
  while (start - 1 > firstUser && used + sizes[start - 1]! <= budget) used += sizes[--start]!
  // A brief before this one may have left some out there too.
  while (parts[start]?.leftOut) start++
  // Anything before the first request (rare: a resumed file's tail) is left out with it.
  const skipped = parts.slice(firstUser + 1, start).reduce((n, part) => n + (part.leftOut ?? 1), 0)
  const first = firstUser >= 0 ? [parts[firstUser]!] : []
  const tail = parts.slice(start)
  // One given twice goes once, where it was given last.
  const pictures = [...new Set([...first, ...tail].flatMap((part) => part.pictures).reverse())].slice(0, HANDOFF_PICTURES).reverse()
  return {
    pictures,
    text: (along) => {
      const line = (part: Part) => part.text(part.pictures.map((picture) => along.indexOf(picture) + 1))
      const body = [...first.map(line), ...(skipped > 0 ? [leftOut(skipped)] : []), ...tail.map(line)]
      return `${head}\n\n${OPEN}\n${body.join('\n')}\n${foot}`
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
