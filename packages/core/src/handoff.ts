// Handing a conversation to another vendor's agent (requirement 7).
//
// The receiving agent is a fresh session of the other vendor in the same
// folder. Its first message is written here: a short brief, then the
// conversation so far as plain text, with what the person decided in it (read
// from the source vendor's own conversation file through the chat view's
// parsers), and where that file is for anything left out. The project's files carry the work itself; the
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
const FAILURE_LIMIT = 300
const REPORT_LIMIT = 1_000
/** How long one is that is kept from further back than the latest that fit. */
const KEPT_LIMIT = 1_000
/** At most this many pictures go with it, the latest: each takes room in the receiving agent's context. */
export const HANDOFF_PICTURES = 5

const KEY_LEFT_OUT = '(API key left out)'

/** The beginning and the end of it: a long answer ends with what came of it, and a message with a log in it with what is asked. */
function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text
  const start = text.slice(0, Math.ceil(limit * 0.6)).replace(/[\uD800-\uDBFF]$/, '')
  const end = text.slice(text.length - Math.floor(limit * 0.4)).replace(/^[\uDC00-\uDFFF]/, '')
  return `${start} … (${text.length - start.length - end.length} characters left out) … ${end}`
}

const clip = (text: string, limit: number): string => shorten(withoutApiKeys(text.trim(), KEY_LEFT_OUT), limit)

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

const withoutSecrets = (text: string): string => withoutApiKeys(text, KEY_LEFT_OUT).replace(SAID_SECRET, '$1(left out)')
/** What the person typed to a question or a refusal, without what looks like a secret. */
const typed = (text: string): string => indent(clip(withoutSecrets(text), USER_LIMIT))
const callOf = (tool: ChatTool): string => tool.name + (tool.summary ? `: ${withoutApiKeys(tool.summary, KEY_LEFT_OUT)}` : '')
const quoted = (text: string): string => `"${clip(text.replace(/\s+/g, ' '), QUESTION_LIMIT)}"`

/**
 * A question and what came of it. An answer reads as the person's own words: the receiving agent
 * must not take it for the other agent's idea. One the agent asked for as a secret, or typed to a question
 * about one, stays behind.
 */
function askLine(ask: ChatAsk, from: string, unread: boolean): string {
  if (!ask.answer) return `${from}: [asked me${unread ? '; what I answered could not be read here' : ', and has no answer'}] ${indent(clip(ask.question, QUESTION_LIMIT))}${ask.options ? ` (choices: ${ask.options.join(' / ')})` : ''}`
  const offered = ask.options?.includes(ask.answer) || ask.answer.split(', ').every((part) => ask.options?.includes(part))
  if (ask.secret || (!offered && ASKS_SECRET.test(ask.question))) return `User: [answered ${quoted(ask.question)}; the answer may be a secret and is not passed on]`
  return `User: [answering ${quoted(ask.question)}] ${typed(ask.answer)}`
}

/** The plan as the person changed it before they approved it, which Claude Code gives at the end of the result. */
const EDITED_PLAN = /\n## Approved Plan \(edited by user\):\n([\s\S]+)$/

/** What a call has to say beyond that it was made: its questions, its plan, and the person's "no" with their reason. */
function decisionLines(tool: ChatTool, from: string): string[] {
  const no = refusalOf(tool)
  const saidNo = (to: string) => (no && !no.stopped ? [`User: [said no to ${to}]${no.reason ? ` ${typed(no.reason)}` : ''}`] : [])
  // A result with an answer to none of them words it in a way not known here.
  const unread = !tool.isError && !!tool.result && !tool.asks?.some((ask) => ask.answer)
  // One that failed before it was shown was not asked.
  if (tool.asks && (!tool.isError || no)) return [...tool.asks.map((ask) => askLine(ask, from, unread)), ...saidNo('answering that')]
  if (tool.plan) {
    // Handed to another agent to approve, its result is no error either.
    const approved = !tool.isError && /^User has approved\b/.test(tool.result ?? '')
    const edited = approved ? EDITED_PLAN.exec(tool.result!)?.[1] : undefined
    return [[`${from}: [${approved || (no && !no.stopped) ? 'plan' : 'plan, not approved yet'}] ${indent(clip(edited ?? tool.plan, PLAN_LIMIT))}`, ...(approved ? [`User: [approved that plan${edited ? ', as I changed it' : ''}]`] : saidNo('that plan'))].join('\n')]
  }
  const call = callOf(tool)
  if (no?.stopped) return [`  (${call} — ${no.stopped === 'either' ? 'refused or ' : ''}stopped by the user: it may have run in part)`]
  return no?.reason ? [`  (${call} — not run)`, ...saidNo(call)] : no ? [`  (${call} — not run: the user said no)`] : []
}

/** One conversation item as plain text, or null when it says nothing worth passing on. `pictures`: the number of each of its pictures (see pictureNote). `limit`: how long a message is at most. */
function itemLine(item: ChatItem, from: string, pictures: readonly number[] = [], limit = USER_LIMIT): string | null {
  switch (item.kind) {
    case 'user': {
      const images = pictureNote(pictures)
      return item.text.trim() || images ? `User:${images} ${indent(clip(item.text, limit))}`.trimEnd() : null
    }
    case 'text':
      return `${from}: ${indent(clip(item.text, ANSWER_LIMIT))}`
    case 'tool': {
      const said = item.result?.trim() ?? ''
      // What a helper found is in its answer only, not in the files.
      if ((item.name === 'Task' || item.name === 'Agent') && said && !item.isError && !said.startsWith('Async agent launched')) return `  (${callOf(item)} — done; it answered:)\n    ${clip(withoutSecrets(said), REPORT_LIMIT).replace(/\n/g, '\n    ')}`
      const why = item.isError && said ? `: "${clip(withoutSecrets(said.replace(/\s+/g, ' ')), FAILURE_LIMIT)}"` : ''
      const state = item.result === undefined ? 'no result' : item.autoMode ? 'not run: stopped by auto mode' : item.isError ? `failed${why}` : 'done'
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
const PICTURE_NOTE = /^User: \[(?=image |\d)(?:image ([\d, ]+) attached to this message)?(?:; )?(?:(\d+) (?:more )?images? not passed on)?\]/
const FILE_LINE = /^The (?:full conversation|conversation with (.+) before it) is in (.+) \(JSON Lines, read only\)/gm

/** A message, an answer or a call of a conversation. */
interface Part {
  /** As the brief says it; `numbers`: those of its pictures (see pictureNote). `short`: at most about KEPT_LIMIT long. */
  text(numbers: readonly number[], short?: boolean): string
  pictures: readonly string[]
  fromUser: boolean
  /** Kept, in short, also where what is around it does not fit: what the person said and decided. */
  keep?: boolean
  /** The number of parts it stands for: those a brief before this one left out. */
  leftOut?: number
}

const PLAN = /^[^\n:]+: \[plan\b/
const TO_DO = /^[^\n:]+: \[to-do list\b/
/** Another session's message comes as the person's does. */
const keeps = (line: string): boolean => (line.startsWith('User:') && !/^User:(?: \[[^\]]*\])? \[Oyakata:/.test(line)) || line.endsWith(' — not run: the user said no)')

/** A part of words alone. */
const words = (line: string): Part => ({ text: (_, short) => (short ? shorten(line, KEPT_LIMIT) : line), pictures: [], fromUser: line.startsWith('User:'), keep: keeps(line) })

function partsOf(items: readonly ChatItem[], from: string): Part[] {
  const lastList = items.findLast((item): item is ChatTool => item.kind === 'tool' && !!item.todos)
  const open = lastList?.todos?.filter((todo) => todo.status !== 'completed') ?? []
  const parts = items.flatMap((item): Part[] => {
    if (item.kind === 'user' && parseHandoff(item.text)) return briefParts(withoutApiKeys(item.text, KEY_LEFT_OUT), item.images)
    if (item === lastList && open.length) {
      const all = lastList.todos!.length
      return [words(`${from}: [to-do list, ${all - open.length} of ${all} done] still open: ${clip(open.map((todo) => todo.text.replace(/\s+/g, ' ')).join('; '), REPORT_LIMIT)}`)]
    }
    const decided = item.kind === 'tool' ? decisionLines(item, from) : []
    if (decided.length) return decided.map(words)
    const plain = itemLine(item, from, picturesOf(item).map(() => 0))
    if (plain === null) return []
    return [{ ...words(plain), text: (numbers, short) => itemLine(item, from, numbers, short ? KEPT_LIMIT : undefined)!, pictures: picturesOf(item) }]
  })
  // The plan and the to-do list that count are the latest; a list that is done has nothing to keep.
  for (const which of lastList && !open.length ? [PLAN] : [PLAN, TO_DO]) {
    const last = parts.findLast((part) => which.test(part.text([])))
    if (last) last.keep = true
  }
  return parts
}

/** The parts of a brief as it was sent. `images`: those that were attached to it. */
function briefParts(text: string, images: readonly string[]): Part[] {
  const end = text.lastIndexOf(`\n${CLOSE}`)
  const paths = text.slice(0, text.indexOf('I am handing you')).split('\n').slice(0, -1)
  const lines = text.slice(text.indexOf(`\n${OPEN}\n`) + OPEN.length + 2, end < 0 ? undefined : end).split('\n')
  const parts: string[] = []
  for (const line of lines) {
    // The lines of a part after its first are indented; a call, on one line of its own, is a part.
    if (parts.length && (line === '' || /^User: \[(?:approved|said no to) that plan\b/.test(line) || (line.startsWith('  ') && !/^ {2}\(.*\)$/.test(line)))) parts[parts.length - 1] += `\n${line}`
    else parts.push(line)
  }
  return parts
    .filter((part) => part !== NO_MESSAGES)
    .map((part): Part => {
      const left = LEFT_OUT.exec(part)
      if (left) return { text: () => part, pictures: [], fromUser: false, leftOut: Number(left[1]) }
      const note = PICTURE_NOTE.exec(part)
      if (!note) return words(part)
      const attached = note[1]?.split(', ').map((n) => Number(n) - 1) ?? []
      const pictures = attached.flatMap((n) => images[n] ?? [])
      // One given by its path is named by it.
      const named = images.length ? [] : attached.flatMap((n) => paths[n] ?? [])
      const gone = Array<number>(attached.length - pictures.length - named.length + Number(note[2] ?? 0)).fill(0)
      const rest = named.map((path) => ` [image: ${path}]`).join('') + part.slice(note[0].length)
      return { text: (numbers, short) => `User:${pictureNote([...numbers, ...gone])}${short ? shorten(rest, KEPT_LIMIT) : rest}`, pictures, fromUser: true, keep: keeps(part) }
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
 * The first message for the receiving agent. The first request is always kept, since it usually says
 * what the task is. Up to half of the room goes to what the person said and decided since, the latest
 * first; the rest to the latest items, as many as fit. All are given oldest first.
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
  const size = (part: Part, short?: boolean) => part.text(part.pictures.map((_, n) => (n || part.pictures.length === 1 ? HANDOFF_PICTURES : 0)), short).length + 1
  const sizes = parts.map((part) => size(part))
  /** Its size in short, with the line that says what is left out before it. */
  const shortSize = (i: number) => size(parts[i]!, true) + 40
  // Room for the line breaks around the parts and the last "left out" line.
  const budget = limit - head.length - OPEN.length - foot.length - 60
  const firstUser = parts.findIndex((part) => part.fromUser)
  let used = firstUser >= 0 ? sizes[firstUser]! : 0
  const kept = new Set<number>()
  const keepUpTo = (room: number, before: number) => {
    for (let i = before - 1; i > firstUser; i--) {
      if (!parts[i]!.keep || kept.has(i) || used + shortSize(i) > room) continue
      kept.add(i)
      used += shortSize(i)
    }
  }
  keepUpTo(budget / 2, parts.length)
  let start = parts.length
  for (let more; start - 1 > firstUser; start--) {
    more = sizes[start - 1]! - (kept.has(start - 1) ? shortSize(start - 1) : 0)
    if (used + more > budget) break
    used += more
  }
  keepUpTo(budget, start)
  /** What goes, in order, and between them the number of those that do not. Anything before the first request (rare: a resumed file's tail) is left out with it. */
  const goes: (Part | number)[] = firstUser >= 0 ? [parts[firstUser]!] : []
  parts.forEach((part, i) => {
    if (i <= firstUser) return
    if (!part.leftOut && i >= start) goes.push(part)
    else if (!part.leftOut && kept.has(i)) goes.push({ ...part, text: (numbers) => part.text(numbers, true) })
    else if (typeof goes.at(-1) === 'number') goes[goes.length - 1] = (goes.at(-1) as number) + (part.leftOut ?? 1)
    else goes.push(part.leftOut ?? 1)
  })
  const going = goes.filter((part) => typeof part !== 'number')
  // One given twice goes once, where it was given last.
  const pictures = [...new Set(going.flatMap((part) => part.pictures).reverse())].slice(0, HANDOFF_PICTURES).reverse()
  return {
    pictures,
    text: (along) => {
      const body = goes.map((part) => (typeof part === 'number' ? leftOut(part) : part.text(part.pictures.map((picture) => along.indexOf(picture) + 1))))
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
