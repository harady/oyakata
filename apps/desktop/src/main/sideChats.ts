// The side chats open now: for each session, the copy of its conversation that answers beside it. A copy
// stays open between questions, so the next one is asked of it with all said before, and reads nothing
// of the conversation anew. Each copy is a process of an agent: one not asked for a while is ended, and
// the next question goes to a new copy, told what was asked and answered before.

import type { CodexSideReply, SideExchange } from '../shared/api'
import { sideQuestionFits } from '../shared/sideQuestionLength.ts'

/** A copy is ended this long after its last answer: about when what the agent read of the conversation is no longer kept ready for it. */
const IDLE_MS = 10 * 60_000
const ANSWER_MS = 120_000
const MAX_ANSWER = 64 * 1024
/** The most of the earlier questions and answers a new copy is told, in letters: the latest ones that fit. */
const MAX_BEFORE = 24_000

/** A copy of a conversation that takes one question at a time. */
export interface SideCopy {
  ask(question: string): Promise<CodexSideReply>
  /** Ends its process; a question not answered yet is told as stopped. */
  close(): void
  /** It takes no more questions. */
  readonly over: boolean
}

export interface SideCopyEvents {
  answered(text: string): void
  /** It cannot answer, or its process ended: the copy is over. */
  failed(): void
}

/** A copy from what one agent does to `ask` and to `close` (see claudeSideQuestion.ts and those beside it). */
export function sideCopy(begin: (on: SideCopyEvents) => { ask(question: string): void; close(): void }): SideCopy {
  let over = false
  let settle: ((reply: CodexSideReply) => void) | undefined
  let agent: ReturnType<typeof begin> | undefined
  const reply = (r: CodexSideReply): void => {
    const to = settle
    settle = undefined
    to?.(r)
  }
  const end = (): void => {
    if (over) return
    over = true
    agent?.close()
  }
  const failed = (): void => {
    end()
    reply({ ok: false, error: 'failed' })
  }
  agent = begin({
    answered: (text) => {
      const answer = text.trim()
      if (!answer || answer.length > MAX_ANSWER) failed()
      else reply({ ok: true, answer })
    },
    failed,
  })
  // It may have failed as it began, before there was anything to close.
  if (over) agent.close()
  return {
    ask: (question) => new Promise((done) => {
      settle = done
      if (over) return failed()
      try {
        agent.ask(question)
      } catch {
        failed()
      }
    }),
    close: () => {
      end()
      reply({ ok: false, error: 'stopped' })
    },
    get over() {
      return over
    },
  }
}

/** What a new copy is asked: the question, after what was said in the side chat before. */
export function askedAnew(question: string, before: readonly SideExchange[]): string {
  const told: string[] = []
  let room = MAX_BEFORE
  for (const { question, answer } of [...before].reverse()) {
    const one = `Question: ${question}\nAnswer: ${answer}`
    if (one.length > room) {
      // The latest alone is too long: how it begins, rather than nothing. Not half of a letter at the cut.
      if (!told.length) told.push(`${one.slice(0, room).replace(/[\uD800-\uDBFF]$/, '')}\n[The rest of this answer is left out.]`)
      break
    }
    room -= one.length
    told.unshift(one)
  }
  return told.length ? `Said in this side chat before:\n\n${told.join('\n\n')}\n\nThe side question now:\n\n${question}` : question
}

interface Open {
  copy: SideCopy
  /** What it is a copy of (the conversation, and the model): another needs a copy of its own. */
  of: string
  /** The question it answered last. */
  last?: string
  /** The question it answers now. */
  asking: string | null
  idle?: NodeJS.Timeout
}
const chats = new Map<string, Open>()

/** Ends the side chat of a session: with `id`, only while it answers that question. */
export function closeSideChat(sessionId: string, id?: string): void {
  const chat = chats.get(sessionId)
  if (!chat || (id !== undefined && chat.asking !== id)) return
  chats.delete(sessionId)
  clearTimeout(chat.idle)
  chat.copy.close()
}

export const sideChatsAsking = (): boolean => [...chats.values()].some((chat) => chat.asking !== null)
/** Whether the side chat of this session is answering. */
export const sideChatAsking = (sessionId: string): boolean => (chats.get(sessionId)?.asking ?? null) !== null

export function closeSideChats(): void {
  for (const sessionId of [...chats.keys()]) closeSideChat(sessionId)
}

/**
 * Asks in a session's side chat: of the copy open for it, or of a new one from `open`. `before` is what
 * the person sees said in it so far: with nothing there, the side chat is a new one, of the conversation
 * as it is now. When the copy last answered another question than is seen there (asked in another
 * window), it knows nothing of what is seen, and a new one is told.
 */
export async function askInSideChat(
  req: { id: string; sessionId: string; of: string; question: string; before: readonly SideExchange[] },
  open: () => SideCopy,
  { idleMs = IDLE_MS, answerMs = ANSWER_MS } = {},
): Promise<CodexSideReply> {
  const question = req.question.trim()
  if (!question || !sideQuestionFits(question)) return { ok: false, error: 'not-ready' }
  let chat = chats.get(req.sessionId)
  if (chat?.asking) return { ok: false, error: 'busy' }
  if (chat && (chat.copy.over || chat.of !== req.of || chat.last !== req.before.at(-1)?.question)) {
    closeSideChat(req.sessionId)
    chat = undefined
  }
  const anew = !chat
  if (!chat) {
    try {
      chat = { copy: open(), of: req.of, asking: null }
    } catch {
      return { ok: false, error: 'failed' }
    }
    chats.set(req.sessionId, chat)
  }
  clearTimeout(chat.idle)
  chat.asking = req.id
  const timeout = setTimeout(() => closeSideChat(req.sessionId, req.id), answerMs)
  const reply = await chat.copy.ask(anew ? askedAnew(question, req.before) : question)
  clearTimeout(timeout)
  chat.asking = null
  chat.last = req.question
  // Closed, and maybe followed by another, while it answered.
  if (chats.get(req.sessionId) !== chat) return reply
  if (chat.copy.over) chats.delete(req.sessionId)
  else {
    chat.idle = setTimeout(closeSideChat, idleMs, req.sessionId)
    chat.idle.unref()
  }
  return reply
}
