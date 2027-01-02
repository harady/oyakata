// Messages kept by the app while an agent works. They can be edited, moved or cancelled
// until the turn ends, when they are handed over
// (or at once, on Send now). Kept outside the chat view, which is not on the page while another tab
// of the pane or the terminal is shown, and with the main process too (see main/queuedMessages.ts),
// so they outlive this page.

import { useSyncExternalStore } from 'react'
import type { SessionStatus } from '@oyakata/core'
import type { LeftQueue, QueuedMessage, QueuePause } from '../../shared/api'
import { chatTerminal } from './chatTerminal.ts'
import { createListeners } from './listeners.ts'
import type { OpenEdit, QueuedMessageChange } from './queuedMessageRows'
import { QUEUED_EDITS_KEY, gonePages, gonePagesOnceEditsLeft, keptChanges, sessionsKept, takeQueuedEdit } from './queuedEdits.ts'

export interface HeldMessage extends QueuedMessage {
  id: number
}

const NONE: readonly HeldMessage[] = []
const all = new Map<string, readonly HeldMessage[]>()
const listeners = createListeners()
// A status change and the result that explains it can arrive separately. Remember the
// outcome outside the chat as well: an inactive tab releases from a status listener.
type Pause = 'files' | 'refused' | QueuePause
const paused = new Map<string, 'pending' | Pause>()
/** The files attached to a session's messages that are there no more ('files' above). */
const missing = new Map<string, readonly string[]>()
const NO_FILES: readonly string[] = []
const lacksFile = (sessionId: string, m: QueuedMessage) => !!m.attachments?.some((a) => missing.get(sessionId)?.includes(a.path))

export function noteQueueState(sessionId: string, state: 'pending' | 'failed' | undefined): boolean {
  if (paused.get(sessionId) === state) return false
  // Whatever its turns come to, only the person can say what to do without the file.
  if (paused.get(sessionId) === 'files' && heldOf(sessionId).length) return false
  // What is still heard of the turn it was stopped in changes nothing.
  if (paused.get(sessionId) === 'stopped' && state && heldOf(sessionId).length) return false
  if (state) paused.set(sessionId, state)
  else paused.delete(sessionId)
  if (state === 'failed') forgetHandingOver(sessionId)
  if (heldOf(sessionId).length) keepBeside(sessionId)
  listeners.tell()
  return true
}

/** What was to go at the end of its turn, and how, goes no more. */
function forgetHandingOver(sessionId: string): void {
  firstOnlyUntil.delete(sessionId)
  byHandUntil.delete(sessionId)
  afterFirst.delete(sessionId)
}

/** The session is stopped (archived, say): brought back, it is not sent what was written for the turn that ended with it. */
export function pauseStopped(sessionId: string): void {
  if (!heldOf(sessionId).length) return void noteQueueState(sessionId, undefined)
  if (paused.get(sessionId) === 'files') return
  paused.set(sessionId, 'stopped')
  forgetHandingOver(sessionId)
  keepBeside(sessionId)
  listeners.tell()
}

/** Why the messages kept for a session are not handed over by themselves; null when they are. */
export function queuePause(sessionId: string): Pause | null {
  const why = paused.get(sessionId)
  return why && why !== 'pending' ? why : null
}

/** The files a queue paused for them lacks. */
export function queueMissing(sessionId: string): readonly string[] {
  return missing.get(sessionId) ?? NO_FILES
}

export function useQueuePaused(sessionId: string): Pause | null {
  return useSyncExternalStore(listeners.subscribe, () => queuePause(sessionId))
}

let nextId = 1

export function heldOf(sessionId: string): readonly HeldMessage[] {
  return all.get(sessionId) ?? NONE
}

function setHeld(sessionId: string, list: readonly HeldMessage[]): void {
  if (list.length) all.set(sessionId, list)
  else all.delete(sessionId)
  if (!list.length && paused.get(sessionId) === 'refused') paused.delete(sessionId)
  if (paused.get(sessionId) === 'files' && !list.some((m) => lacksFile(sessionId, m))) {
    missing.delete(sessionId)
    if (list.length) paused.set(sessionId, 'closed')
    else paused.delete(sessionId)
  }
  keepBeside(sessionId)
  listeners.tell()
}

// ---- What outlives this page -------------------------------------------------------------------

/** Where the messages are kept beside this page, and what a page before it left there is taken from. */
export interface QueueKeeper {
  keep: (sessionId: string, messages: readonly QueuedMessage[], pause?: QueuePause) => void
  take: (sessionIds: string[], anew: boolean) => Promise<Record<string, LeftQueue>>
}
let keeper: QueueKeeper = { keep: () => {}, take: async () => ({}) }
let tookBefore = false
/** Sessions that ran on while the app was closed: what was kept for them goes as their turn ends. */
const ranOn = new Set<string>()
/** The first messages this page waits to send (see sendWhenReady), kept with the queues. */
const firsts = new Map<string, QueuedMessage>()

/** Messages being handed over, one after another, whose own turn to go has not come: kept beside the page still. */
const handing = new Map<string, readonly HeldMessage[]>()
/** How many batches are being handed over now. */
let handingOver = 0

function handed(sessionId: string, gone: (m: HeldMessage) => boolean): void {
  const left = (handing.get(sessionId) ?? NONE).filter((m) => !gone(m))
  if (left.length === (handing.get(sessionId) ?? NONE).length) return
  if (left.length) handing.set(sessionId, left)
  else handing.delete(sessionId)
  keepBeside(sessionId)
}

function keepBeside(sessionId: string): void {
  // Which files are there is looked at again by the next page.
  const pause = queuePause(sessionId)
  const first = firsts.get(sessionId)
  // A first message laid aside waits for the person too: a page after this one is told so.
  const why = pause === 'files' ? 'closed' : pause === 'refused' ? 'failed' : pause ?? (first && aside.has(sessionId) ? 'stopped' : undefined)
  keeper.keep(sessionId, [...(first ? [first] : []), ...[...(handing.get(sessionId) ?? NONE), ...heldOf(sessionId)].map(({ id: _id, ...message }) => message)], why)
}

/** Those of them whose session was put away (its workbench sleeps, say) before they went. */
const aside = new Set<string>()

/** A session's first message waits for its agent; null once it goes, or is shown to the person as not sent. */
export function keepFirstMessage(sessionId: string, message: Omit<QueuedMessage, 'first'> | null): void {
  aside.delete(sessionId)
  if (message) firsts.set(sessionId, { ...message, first: true })
  else if (!firsts.delete(sessionId)) return
  keepBeside(sessionId)
}

/**
 * What a first message that a page now gone kept is given to. `anew`: it is not sent unasked, as its
 * agent was started again since ('closed'), its session was put away meanwhile ('away'), or a file
 * that goes with it is gone ('file').
 */
type FirstTaker = (sessionId: string, message: QueuedMessage, anew: 'closed' | 'away' | 'file' | false) => void
let firstTaker: FirstTaker = () => {}
export function setFirstTaker(taker: FirstTaker): void {
  firstTaker = taker
}
/** A session was put away with its first message still waiting: what is kept stays for when it is taken up again. */
export function layFirstAside(sessionId: string): void {
  if (!firsts.has(sessionId) || aside.has(sessionId)) return
  aside.add(sessionId)
  keepBeside(sessionId)
}

/** A session is taken up, its agent to be started again: what was laid aside for it is the person's to send. */
export function giveFirstBack(sessionId: string): void {
  if (!aside.has(sessionId)) return
  // Not while its pane is being drawn.
  setTimeout(() => {
    const message = firsts.get(sessionId)
    if (aside.delete(sessionId) && message) firstTaker(sessionId, message, 'away')
  })
}

/** How long after a session is taken up it is known whether it ran on (queueRanOn), at the latest. */
const RAN_ON_KNOWN_MS = 1000

function takeFirst(sessionId: string, message: QueuedMessage, pause: QueuePause | undefined, lacksFile: boolean): void {
  // Stopped, its session does not run on: it is the person's to send.
  const closed = !!pause && pause !== 'stopped'
  firsts.set(sessionId, message)
  const give = () => {
    // Sent, or another written, meanwhile.
    if (firsts.get(sessionId) === message) firstTaker(sessionId, message, lacksFile ? 'file' : pause === 'stopped' ? 'away' : closed && !ranOn.has(sessionId) && 'closed')
  }
  if (closed) setTimeout(give, RAN_ON_KNOWN_MS)
  else give()
}

/** What a message changed but not saved, as the page that had it went, is given to: the words as they were left. */
type EditTaker = (sessionId: string, text: string, message: QueuedMessage) => void
let editTaker: EditTaker = () => {}
export function setEditTaker(taker: EditTaker): void {
  editTaker = taker
}

export function setQueueKeeper(to: QueueKeeper): void {
  keeper = to
  tookBefore = false
}

/** The looks at what is left that are under way, and the sessions one of them found nothing for. */
let looking = 0
const unfound = new Set<string>()

/** A change left to a queue no look found is let go, not kept for a later message of the same words. */
async function forgetUnfound(): Promise<void> {
  if (looking || !unfound.size) return
  // Asked again: a page opened while the looks were under way keeps its own.
  const gone = await gonePages()
  if (looking) return
  for (const id of unfound) takeQueuedEdit(id, [], gone)
  unfound.clear()
}

/**
 * This window looks after these sessions now: what pages now gone kept for them is kept here. After
 * the app was closed it waits for the person, unless the session ran on or works again: an agent that
 * was only started again would else be sent, unasked, words written for a turn long over.
 */
export async function takeLeftQueues(sessionIds: readonly string[]): Promise<void> {
  const anew = !tookBefore
  tookBefore = true
  owned = new Set(sessionIds)
  if (!sessionIds.length && !anew) return
  // Counted: while another look is under way, a queue one did not find may yet come with it, when its files are
  // slow to be found.
  looking++
  try {
    await lookAtLeft(sessionIds, anew)
  } finally {
    looking--
  }
  await forgetUnfound()
}

/** The sessions this window looks after, and those of them whose queues were left as another window changed one. */
let owned = new Set<string>()
let listening = false
/** For each of those, the changes kept as it was last looked at; null: not looked at yet. */
const leftWhileChanged = new Map<string, string | null>()

/**
 * Another window's change is over (saved, canceled, put in its message box): a session left for it is looked at
 * again, as nothing else asks this window to; one still changed is left till its change is over. One whose window goes instead is asked again as that window goes.
 */
function lookAgainOnceChanged(e: StorageEvent): void {
  if (e.key === QUEUED_EDITS_KEY) void lookAgainWhereOver()
}

/** A session whose change is kept by a page still there is not looked at again. */
async function lookAgainWhereOver(): Promise<void> {
  // Only where other changes are kept than before: one typed on is still under way.
  const differs = [...leftWhileChanged].filter(([id, seen]) => keptChanges(id) !== seen).map(([id]) => id)
  if (!differs.length) return
  for (const id of differs) leftWhileChanged.set(id, keptChanges(id))
  // One a window now gone left does not hold the session back: it is there to be taken up.
  const still = sessionsKept(differs.some((id) => keptChanges(id)) ? await gonePages() : new Set())
  // Removed as it is picked: another look under way may have taken it.
  const ids = differs.filter((id) => !still.has(id) && leftWhileChanged.delete(id) && owned.has(id))
  if (!ids.length) return
  looking++
  void lookAtLeft(ids, false).finally(() => {
    looking--
    void forgetUnfound()
  })
}

async function lookAtLeft(sessionIds: readonly string[], anew: boolean): Promise<void> {
  let took = true
  // Asked before the queues are taken: nothing is waited for between taking them and holding them. A window
  // going that was changing one of their messages is waited for, not to take the message as it was; one that
  // is there still keeps the queue of that session, as the change is its own, for the next time this is asked.
  const { gone: gonePageIds, editing } = await gonePagesOnceEditsLeft(sessionIds)
  const ids = sessionIds.filter((id) => !editing.has(id))
  for (const id of editing) leftWhileChanged.set(id, null)
  if (editing.size && !listening) {
    listening = true
    globalThis.addEventListener?.('storage', lookAgainOnceChanged)
  }
  // A change over just as the wait for it ran out: looked at again as if told.
  if (editing.size) void lookAgainWhereOver()
  if (!ids.length && !anew) return
  const left = await keeper.take(ids, anew).catch(() => {
    took = false
    return {} as Record<string, LeftQueue>
  })
  if (took) for (const id of ids) if (!left[id]) unfound.add(id)
  for (const [id, { messages: all, pause, missing: gone = [] }] of Object.entries(left)) {
    const lacking = (m: QueuedMessage) => (m.attachments ?? []).map((a) => a.path).filter((p) => gone.includes(p))
    const first = all.find((m) => m.first)
    if (first && !firsts.has(id)) takeFirst(id, first, pause, lacking(first).length > 0)
    const messages = all.filter((m) => !m.first)
    // One changed but not saved does not go as it was: it leaves the queue for the message box, as when its tab is left.
    let edited = false
    for (let one; (one = takeQueuedEdit(id, messages, gonePageIds, false, looking > 1)); ) {
      edited = true
      messages.splice(messages.indexOf(one.message), 1)
      editTaker(id, one.text, one.message)
    }
    if (looking > 1) unfound.add(id)
    if (!messages.length) {
      // What the app keeps beside this page still has it.
      if (edited) keepBeside(id)
      continue
    }
    // What this window already waits for without its files still waits so, together with what the taken ones lack.
    const lackedBefore = paused.get(id) === 'files' && heldOf(id).length ? missing.get(id) ?? [] : []
    const lacks = [...new Set([...lackedBefore, ...messages.flatMap(lacking)])]
    const status = chatTerminal().statusOf(id)
    if (lacks.length) {
      missing.set(id, lacks)
      paused.set(id, 'files')
    } else if (pause && status !== 'working' && !(pause === 'closed' && ranOn.has(id))) paused.set(id, pause)
    setHeld(id, [...messages.map((m) => ({ ...m, id: nextId++ })), ...heldOf(id)])
    releaseEnded(id, status)
  }
}

/** The session was found running as this window took it up: nothing kept for it waits for the person. */
export function queueRanOn(sessionId: string): void {
  ranOn.add(sessionId)
  if (paused.get(sessionId) !== 'closed') return
  noteQueueState(sessionId, undefined)
  releaseEnded(sessionId, chatTerminal().statusOf(sessionId))
}

/** Hands over what is kept when the turn is known to have ended meanwhile. One only said to run may be in it still. */
function releaseEnded(sessionId: string, status: SessionStatus): void {
  if (status !== 'running') releaseHeld(sessionId, status)
}

/** Whether messages kept here go by themselves as a turn ends, or are going now, which takes this page. */
export function anyQueueGoing(): boolean {
  return handingOver > 0 || [...all.keys()].some((id) => !queuePause(id))
}

/** Keeps a message back, after those already kept. */
export function holdMessage(sessionId: string, text: string, vendor: string, attachments: QueuedMessage['attachments'] = []): void {
  setHeld(sessionId, [...heldOf(sessionId), { id: nextId++, text, vendor, ...(attachments.length ? { attachments } : {}) }])
}

/** Cancels one: it is never handed to the agent. */
export function dropHeld(sessionId: string, id: number): void {
  setHeld(sessionId, heldOf(sessionId).filter((m) => m.id !== id))
}

export function changeHeld(sessionId: string, change: QueuedMessageChange): boolean {
  const list = [...heldOf(sessionId)]
  const at = list.findIndex((m) => m.id === change.id)
  const message = list[at]
  if (!message) return false
  if (change.kind === 'edit') {
    // Its files are a message too: the words can go.
    if (!change.text.trim() && !message.attachments?.length) return false
    list[at] = { ...message, text: change.text }
  } else {
    const to = at + change.by
    if (to < 0 || to >= list.length) return false
    list[at] = list[to]!
    list[to] = message
  }
  setHeld(sessionId, list)
  return true
}

/** The messages kept back for a session, kept up to date. */
export function useHeld(sessionId: string): readonly HeldMessage[] {
  return useSyncExternalStore(listeners.subscribe, () => heldOf(sessionId))
}

/**
 * The chat on the page shows only the messages the terminal accepted; `at`: when it was handed over. Told before
 * it goes, the chat notes what the conversation had then (the message may be in it before the agent says it took
 * it), and gives what shows it, for once it is taken.
 */
type Releaser = (message: HeldMessage, at: number) => () => void
const releasers = new Map<string, Releaser>()

/** Watches a session's messages as they go. The returned function stops watching. */
export function setReleaser(sessionId: string, releaser: Releaser): () => void {
  releasers.set(sessionId, releaser)
  return () => {
    if (releasers.get(sessionId) === releaser) releasers.delete(sessionId)
  }
}

/** Sessions whose next handing over (the turn's end) is of the first kept message only, and until when. */
const firstOnlyUntil = new Map<string, number>()
const FIRST_ONLY_MS = 15_000
/** Sessions whose turn was stopped by hand for the kept messages to go, and until when: they go although one is being changed. */
const byHandUntil = new Map<string, number>()

/** The person stops the turn for the kept messages to go: its end hands them over whatever is being changed. */
export function releaseByHand(sessionId: string): void {
  byHandUntil.set(sessionId, Date.now() + FIRST_ONLY_MS)
}

/** The same, but the next time they are handed over only the first goes. */
export function releaseFirstOnly(sessionId: string): void {
  releaseByHand(sessionId)
  firstOnlyUntil.set(sessionId, Date.now() + FIRST_ONLY_MS)
}

/**
 * Sessions whose first message went alone: the rest wait for the turn it starts, until that turn
 * has been seen to begin and to end, or until `until`, should it never start one.
 */
const afterFirst = new Map<string, { until: number; sawWorking: boolean; ended: boolean }>()
const AFTER_FIRST_MS = 30_000

/** Tells that a session works or not, so that what waits for its turn knows the turn began and ended. */
export function noteWorking(sessionId: string, working: boolean): void {
  // A failure belongs to one turn. The next can end with Esc alone, without a Stop hook.
  // Keep a pending stream result until it distinguishes failure from interruption.
  // So does having been closed: the messages go as the turn that began since ends.
  if (working && queuePause(sessionId)) noteQueueState(sessionId, undefined)
  const wait = afterFirst.get(sessionId)
  if (!wait) return
  if (working) wait.sawWorking = true
  // Not working before it began is what the last turn left, not the end of this one.
  else if (wait.sawWorking) wait.ended = true
}

/** Whether a session in this status takes what waited for its turn to end. */
export const takesHeld = (status: SessionStatus): boolean => status === 'waiting' || status === 'background' || status === 'quiet' || status === 'running'

/** Both the chat and the window watching a hidden tab may see the turn end. */
export function releaseHeld(sessionId: string, status: SessionStatus): void {
  if (paused.has(sessionId) || !heldOf(sessionId).length) return
  if (changing.has(sessionId) && (byHandUntil.get(sessionId) ?? 0) <= Date.now()) return
  if (takesHeld(status)) void sendHeld(sessionId)
}

/** Sessions one of whose kept messages is being changed: the turn's end hands none over until that is done. */
const changing = new Map<string, () => OpenEdit | null>()

/** What waits for that, by session: at most one thing each. */
const afterChange = new Map<string, () => void>()

/** Does this once none of a session's kept messages is being changed: at once when none is. */
export function onceNotChanging(sessionId: string, then: () => void): void {
  if (changing.has(sessionId)) afterChange.set(sessionId, then)
  else then()
}

/** The words being written into this one, taken with it: nothing is then left of the change to give back. */
export function takeOpenEdit(sessionId: string, id: number): string | undefined {
  const open = changing.get(sessionId)?.()
  if (open?.id !== id || !open.text.trim()) return undefined
  open.went = true
  return open.text
}

/** Keeps a session's messages back while one is changed, which `open` reads; the returned function ends that. */
export function keepWhileChanging(sessionId: string, open: () => OpenEdit | null = () => null): () => void {
  changing.set(sessionId, open)
  return () => {
    changing.delete(sessionId)
    const then = afterChange.get(sessionId)
    afterChange.delete(sessionId)
    then?.()
    releaseHeld(sessionId, chatTerminal().statusOf(sessionId))
    // A window is not told of its own storage: a session left for a change is looked at again as this one's is over.
    if (leftWhileChanged.has(sessionId)) setTimeout(() => void lookAgainWhereOver(), 0)
  }
}

/** Sessions on their way to another folder: they take no message meanwhile, so none is handed over. */
const moving = new Set<string>()

/** Keeps a session's messages back while it moves; the returned function ends that. */
export function keepWhileMoving(sessionId: string): () => void {
  moving.add(sessionId)
  return () => void moving.delete(sessionId)
}

/** The person sends them all the same: without the files that are gone, and one that was nothing else not at all. */
function withoutMissing(sessionId: string): void {
  if (paused.get(sessionId) !== 'files') return
  setHeld(sessionId, heldOf(sessionId).flatMap((m) => {
    if (!lacksFile(sessionId, m)) return [m]
    const { attachments = [], ...rest } = m
    const there = attachments.filter((a) => !missing.get(sessionId)?.includes(a.path))
    return m.text.trim() || there.length ? [{ ...rest, ...(there.length ? { attachments: there } : {}) }] : []
  }))
}

/** An explicit send also works while paused. Take the batch first, so each message goes once. */
export async function sendHeld(sessionId: string, count?: number): Promise<void> {
  if (moving.has(sessionId)) return
  withoutMissing(sessionId)
  const kept = heldOf(sessionId)
  const waiting = afterFirst.get(sessionId)
  if (count === undefined && waiting) {
    // Asked again by every look at a session that is not busy yet: the turn of the first one is still to begin.
    // (A look just as the turn begins still takes the session for idle: that is not its end.)
    if (!waiting.ended && waiting.until > Date.now()) return
    afterFirst.delete(sessionId)
  }
  const only = firstOnlyUntil.get(sessionId)
  firstOnlyUntil.delete(sessionId)
  byHandUntil.delete(sessionId)
  const limit = count ?? (only !== undefined && only > Date.now() ? 1 : undefined)
  const batch = withOpenEdit(sessionId, limit === undefined ? kept : kept.slice(0, limit))
  if (!batch.length) return
  handing.set(sessionId, [...(handing.get(sessionId) ?? NONE), ...batch])
  handingOver++
  try {
    await handOver(sessionId, kept, batch, limit !== undefined && count === undefined)
  } finally {
    handingOver--
    handed(sessionId, (m) => batch.includes(m))
  }
}

/** Sent by hand while one of them is being changed, it goes with the words the person sees there. */
function withOpenEdit(sessionId: string, batch: readonly HeldMessage[]): readonly HeldMessage[] {
  const open = changing.get(sessionId)?.()
  if (!open?.text.trim() || !batch.some((m) => m.id === open.id)) return batch
  open.went = true
  return batch.map((m) => (m.id === open.id ? { ...m, text: open.text } : m))
}

async function handOver(sessionId: string, kept: readonly HeldMessage[], batch: readonly HeldMessage[], firstOnly: boolean): Promise<void> {
  // Before it goes: whatever happens then, it is not sent twice.
  const goes = (m: HeldMessage) => handed(sessionId, (one) => one === m)
  setHeld(sessionId, kept.slice(batch.length))
  if (firstOnly && kept.length > batch.length) afterFirst.set(sessionId, { until: Date.now() + AFTER_FIRST_MS, sawWorking: false, ended: false })
  for (const [i, m] of batch.entries()) {
    let taken = false
    const at = Date.now()
    goes(m)
    const show = releasers.get(sessionId)?.(m, at)
    try {
      taken = (await chatTerminal().sendMessage(sessionId, m.text, m.vendor, m.attachments ?? [])) !== false
    } catch {
      // The session ended before the message arrived.
    }
    if (taken) {
      show?.()
      continue
    }
    // Not taken (it moves, or has ended): kept, with those after it, for the next time it can be.
    afterFirst.delete(sessionId)
    // A visible chat checks the queue on every render. Restoring the batch would retry it in a loop.
    if (releasers.has(sessionId) && !queuePause(sessionId)) paused.set(sessionId, 'refused')
    handing.set(sessionId, (handing.get(sessionId) ?? NONE).filter((one) => !batch.includes(one)))
    return setHeld(sessionId, [...batch.slice(i), ...heldOf(sessionId)])
  }
}
