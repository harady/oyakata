// `oyakata schedule add --here`: a chat asks to go on at set times (see ScheduledChat in core). The
// person is asked with a card in that chat, whatever its permission mode, and the task is made only
// when they say so. The command waits a little for the answer; the card stays after it.

import { randomBytes } from 'node:crypto'
import { chatPromptRefusal, isHere, newId, SCHEDULED_CHAT_DAYS, sessionPermissionLevel, type CliReply, type ScheduleHereAsk, type ScheduleHereRequest } from '@oyakata/core'
import { defaultPermission } from './agentCheck'
import { sessionById } from './appState'
import { saveScheduledTask, scheduledTasks } from './scheduledTasks'

/** How long the command waits for the person: agents give up on a command of their own after a while. */
const ANSWER_WAIT_MS = 60_000
const DAY_MS = 24 * 60 * 60_000

interface Open {
  ask: ScheduleHereAsk
  /** Answers the command, while it waits. */
  reply: (reply: CliReply) => void
}
const open = new Map<string, Open>()
/** `waits`: whether the command waits on the card, and with it the agent's turn. */
let tell: { asked: (ask: ScheduleHereAsk) => void; waits: (sessionId: string, waits: boolean) => void; cleared: (id: string, sessionId: string) => void } | null = null

export function setupScheduleHere(told: NonNullable<typeof tell>): void {
  tell = told
}

/** The sessions whose command waits on a card now: one no longer waited for stays open, but is not the person's turn. */
const waitingSessions = new Set<string>()
export const scheduleHereWaits = (sessionId: string): boolean => waitingSessions.has(sessionId)

export const openScheduleAsks = (): ScheduleHereAsk[] => [...open.values()].map((o) => o.ask)

const nameTaken = (name: string): boolean => scheduledTasks().tasks.some((t) => t.name.toLowerCase() === name.toLowerCase())
const refusedName = (name: string): string => `oyakata: a scheduled task is named "${name}" already; remove it first or pick another name`

export function askScheduleHere(sessionId: string, request: ScheduleHereRequest, prompt: string): Promise<CliReply> {
  const no = (message: string): Promise<CliReply> => Promise.resolve({ ok: false, message })
  const session = sessionById(sessionId)
  if (!session || !tell) return no('oyakata: this session is no longer in the app')
  if (session.vendor === 'shell') return no('oyakata: only an agent\'s chat goes on at set times')
  if (!isHere(session.cwd)) return no('oyakata: a chat on another machine cannot go on at set times yet')
  const refusal = chatPromptRefusal(prompt)
  if (refusal) return no(refusal)
  if (nameTaken(request.name)) return no(refusedName(request.name))
  if ([...open.values()].some((o) => o.ask.sessionId === sessionId)) return no('oyakata: a card for this is open in this chat already; the person has not answered it yet')
  const now = Date.now()
  const ask: ScheduleHereAsk = { id: randomBytes(8).toString('hex'), sessionId, name: request.name, schedule: request.schedule, prompt, until: now + SCHEDULED_CHAT_DAYS * DAY_MS }
  return new Promise((resolve) => {
    let waiting = true
    const reply = (said: CliReply) => {
      if (!waiting) return
      waiting = false
      clearTimeout(timer)
      waitingSessions.delete(sessionId)
      tell?.waits(sessionId, false)
      resolve(said)
    }
    const timer = setTimeout(() => reply({ ok: true, message: 'Not added yet: the card is open in this chat, and the person can confirm it at any time. Say so and end your turn; do not ask again.' }), ANSWER_WAIT_MS)
    open.set(ask.id, { ask, reply })
    waitingSessions.add(sessionId)
    tell!.asked(ask)
    tell!.waits(sessionId, true)
  })
}

function close(id: string, reply: CliReply): void {
  const o = open.get(id)
  if (!o) return
  open.delete(id)
  o.reply(reply)
  tell?.cleared(id, o.ask.sessionId)
}

/** The person's answer. Null when it was taken; else why the task could not be made (the card stays). */
export async function answerScheduleHere(id: unknown, yes: unknown): Promise<string | null> {
  const o = typeof id === 'string' ? open.get(id) : undefined
  if (!o) return null
  const { ask } = o
  if (yes !== true) {
    close(ask.id, { ok: false, message: 'The person did not want it. Do not ask again for the same thing.' })
    return null
  }
  const before = sessionById(ask.sessionId)
  const defaults = before && (await defaultPermission(before.vendor, before.cwd, before.account?.folder))
  // Taken after the wait, as it is now.
  const session = sessionById(ask.sessionId)
  if (!open.has(ask.id)) return null
  if (!session || session.archived) {
    releaseScheduleHere(ask.sessionId)
    return null
  }
  if (nameTaken(ask.name)) return 'name'
  const task = saveScheduledTask({
    id: newId('t'),
    name: ask.name,
    enabled: true,
    schedule: ask.schedule,
    vendor: session.vendor,
    cwd: session.cwd,
    prompt: ask.prompt,
    chat: { sessionId: session.id, until: ask.until, level: sessionPermissionLevel(session, defaults) },
    createdAt: Date.now(),
  })
  if (!task) return 'save'
  close(ask.id, { ok: true, message: `The person confirmed it: added the scheduled task "${task.name}" (${task.id}), which goes on in this chat` })
  return null
}

/** The session ended or was removed: its card goes. */
export function releaseScheduleHere(sessionId: string): void {
  for (const { ask } of [...open.values()]) if (ask.sessionId === sessionId) close(ask.id, { ok: false, message: 'oyakata: not added: the session was closed' })
}
