// The phone's page has no bridge to the app: what the chat view asks of \`window.oyakata\` and of
// a session's terminal (see chatTerminal.ts) goes to the app over HTTP, with the phone's token.
// Only what the chat needs is here; anything else does nothing and gives nothing.

import { MOBILE_PHOTO_BYTES, type ApprovalAnswer, type CommandItem, type ApprovalRequest, type ChatEntry, type MobileAct, type MobileComment, type MobileCommitWhy, type HistoryVendor, type MobileHistory, type MobileHistoryAsk, type MobilePastDetails, type MobileResume, type MobileItemAct, type MobileItemActed, type MobileItemDone, type MobileNewPullAnswer, type MobileNewPullAsk, type MobileNewPullDone, mobileNewPullPath, type MobileNewPullWords, type MobilePullAsk, type MobilePullDone, type MobilePush, type MobilePushArrived, mobilePushArrivedPath, mobilePushPath, type MobilePushResult, type MobileQuickCommand, type MobileSnapshot, type MobileStart, phoneFeatures, type PhoneFeature, type ReviewVerdict, type SessionStatus, USAGE_LIMIT_CONTINUE } from '@oyakata/core'
import { reportOpenChats } from '../approvals'
import { setChatTerminal, type KeysSent } from '../chatTerminal'
import { setReconnecting } from '../reconnecting'
import type { ItemAnswerDone, ItemAnswerGiven } from '../itemAnswer'
import { takeSentAnswer } from '../answerDrafts'
import { addBeforeChatDraft, addToChatDraft, takeSentFromDraft } from '../chatDraft'
import { firstMessageDone, firstMessageNotSent, firstMessageWaiting, forgetUnsent } from '../firstMessages'
import { isPhotoFile, phoneFile, phonePhoto } from './phonePhoto'
import { askAgain } from './askAgain'
import { ANSWER_NOW_MS, LinkWatch, pause, tryNow } from './linkWatch'
import { MessagesOnce, newId, type Delivery, type MessageAnswer } from './messagesOnce'
import { takeLeftWaiting, WaitingMessages, type StoppedWhy } from './waitingMessages'
import { loadJson, saveItem, saveJson } from '../storage'
import { shrinkPhoto, toBase64 } from './photo'
import { RelayUnreached, type RelayLink } from './relayLink'

let token = ''

/** The relay to go through, when the page came from one (see relayLink.ts); none: straight to the computer. */
let relay: RelayLink | null = null

export function setPhoneRelay(next: RelayLink | null): void {
  relay = next
}

/** Straight to the computer, every request ends when the connection is found gone; then a new one of these. */
let direct = new AbortController()

function sendDirect(path: string, init: RequestInit): Promise<Response> {
  // A browser too old to join two signals keeps the caller's own.
  const signal = !init.signal ? direct.signal : typeof AbortSignal.any === 'function' ? AbortSignal.any([init.signal, direct.signal]) : init.signal
  return fetch(path, { ...init, signal })
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await (relay ? relay.fetch(path, init) : sendDirect(path, init))
  // Both the local proxy and the computer's relay client can answer for an unavailable app.
  if (res.status >= 502 && res.status <= 504) throw new RelayUnreached('app')
  return res
}

/** Whether the computer is still there (see linkWatch.ts). It is asked with no token: "not paired" is an answer too. */
export const phoneLink = new LinkWatch({
  probe: () => send('/api/alive', { cache: 'no-store' }),
  unsentBytes: () => relay?.unsentBytes() ?? 0,
  lose: () => {
    if (relay) return relay.lose()
    const gone = direct
    direct = new AbortController()
    gone.abort()
  },
})

/** A request with no answer after this long: the computer is asked whether it is there. */
const SLOW_MS = 4_000

/** The page's one way to the computer: through the relay when there is one, or straight to it. */
export async function phoneFetch(path: string, init?: RequestInit): Promise<Response> {
  const slow = setTimeout(() => void phoneLink.check(), SLOW_MS)
  try {
    const res = await send(path, init)
    phoneLink.heard()
    return res
  } finally {
    clearTimeout(slow)
  }
}

/** Looks after the connection while the page is open: at once when it is shown again or the network changes, else when quiet. */
export function watchPhoneLink(): void {
  const now = () => {
    if (document.visibilityState !== 'visible') return
    tryNow()
    void phoneLink.check(ANSWER_NOW_MS)
  }
  document.addEventListener('visibilitychange', now)
  window.addEventListener('pageshow', now)
  window.addEventListener('online', now)
  window.addEventListener('offline', now)
  ;(navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener('change', now)
  setInterval(() => {
    if (document.visibilityState === 'visible') phoneLink.tick()
  }, 3_000)
}

/** The phone's token, sent with every request. */
export function setPhoneToken(next: string): void {
  if (next !== token) openStarts.clear()
  token = next
}

const headers = (json = false): Record<string, string> => ({ authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) })

async function post(path: string, body: unknown): Promise<{ ok?: boolean } | null> {
  try {
    const res = await phoneFetch(path, { method: 'POST', headers: headers(true), body: JSON.stringify(body) })
    return res.ok ? ((await res.json()) as { ok?: boolean }) : null
  } catch {
    return null
  }
}

/**
 * The person's answer to an item's question: kept on the item by the computer, and typed to the session
 * that asked, which may have to start first. The connection lost meanwhile, the same is asked again: the
 * computer gives it once, and tells what became of it (see the main process's phoneDoneOnce.ts).
 */
export async function answerPhoneItem(n: number, askedAt: number, given: ItemAnswerGiven): Promise<ItemAnswerDone> {
  const r = await askAgain(async (): Promise<{ ok?: boolean; sent?: boolean; error?: unknown } | null | 'lost'> => {
    try {
      const res = await phoneFetch('/api/item-answer', { method: 'POST', headers: headers(true), body: JSON.stringify({ n, answer: given, at: askedAt }) })
      return res.ok ? await res.json() : null
    } catch {
      return 'lost'
    }
  }, pause)
  if (!r || r === 'lost') return { ok: false, error: 'The answer could not be sent. Try again.' }
  return r.ok === true ? { ok: true, sent: r.sent === true } : { ok: false, error: typeof r.error === 'string' ? r.error : 'The answer could not be sent. Try again.' }
}

/** The person's answer to what comes after an item, or to whether its merged pull requests make it done. */
export async function actOnPhoneItem(act: MobileItemAct): Promise<MobileItemActed> {
  const r = (await post('/api/item-act', act)) as { ok?: boolean; error?: unknown; busy?: unknown } | null
  if (!r) return { ok: false, error: 'The answer could not be sent. Try again.' }
  if (r.ok === true) return { ok: true }
  return { ok: false, error: typeof r.error === 'string' ? r.error : 'The answer could not be sent. Try again.', ...(r.busy === true ? { busy: true as const } : {}) }
}

/** Asks the computer about a message: what its answer says, `refused` when it takes no such question, or `lost` when none came. */
async function askOfMessage(path: string, body: unknown, read: (answer: { ok?: unknown; unsure?: unknown; outcome?: unknown; error?: unknown }) => MessageAnswer, refused: MessageAnswer): Promise<MessageAnswer> {
  try {
    const res = await phoneFetch(path, { method: 'POST', headers: headers(true), body: JSON.stringify(body) })
    if (res.ok) return read(await res.json())
    return res.status < 500 ? refused : 'lost'
  } catch {
    return 'lost'
  }
}

/** Whether what went with a session's last message were all pictures. */
const onlyPictures = new Map<string, boolean>()
/** The sessions whose last message did not go because the computer no longer had what was attached. */
const attachedGone = new Set<string>()

const OPEN_MESSAGES_KEY = 'oyakata-phone-open-messages'
const messages = new MessagesOnce({
  can: () => phoneHas('message-once'),
  send: (session, text, photos, id, read) =>
    askOfMessage('/api/act', { session, act: { kind: 'message', text, ...(photos.length ? { photos } : {}), ...(read !== undefined ? { read } : {}) }, ...(id ? { id } : {}) }, (a) => {
      // The one thing the computer says of why a message did not go (see main/mobile.ts, older apps in other words).
      if (a.ok !== true && typeof a.error === 'string' && photos.length) attachedGone.add(session)
      return a.ok === true ? 'sent' : a.unsure === true ? 'unsure' : 'not'
    }, 'not'),
  settle: (m, ago) =>
    askOfMessage('/api/message-settle', { session: m.sessionId, id: m.id, ago }, (a) => (a.outcome === 'sent' || a.outcome === 'not' ? a.outcome : 'unsure'), 'unsure'),
  load: () => loadJson(OPEN_MESSAGES_KEY),
  save: (open) => saveJson(OPEN_MESSAGES_KEY, open),
  settled: (m, answer) => waitingMessages.settled(m.id, answer),
  // One with photos stays in the box with them: sent again from there, it is found to have gone.
  arrived: (m) => {
    if (m.photos.length) return
    takeSentFromDraft(m.sessionId, m.text)
    takeSentAnswer(m.sessionId, m.text)
  },
})

/** The computer is reached: what became of the messages whose answers were lost is asked for. */
export const settlePhoneMessages = (): void => void messages.reached()

let connected = false
let computerName: string | undefined
/** While away: when what the page shows was last true (0: it shows nothing yet). */
let seenAt = 0
/** As the page opens: when what it shows until the computer answers is from. */
export function setPhoneSeenAt(at: number): void {
  seenAt = at
}
/** Whether the page has the computer now; reached again, the messages that waited for it go. */
export function setPhoneConnected(now: boolean): void {
  if (connected && !now) seenAt = phoneLink.lastHeard()
  // The computer forgets what this phone shows when its events stream closes.
  if (!connected && now) reportOpenChats()
  connected = now
  waitingMessages.tell()
  if (now) waitingMessages.runAll()
}

const WAITING_MESSAGES_KEY = 'oyakata-phone-waiting-messages'
const waitingKept = {
  load: () => loadJson(WAITING_MESSAGES_KEY),
  save: (all: unknown[] | null) => (all ? saveJson(WAITING_MESSAGES_KEY, all) : saveItem(WAITING_MESSAGES_KEY, null)),
}
/** Told of a message that waited and went, to show it in its chat as sent. */
const wentListeners = new Set<(sessionId: string, text: string) => void>()

const STOPPED: readonly unknown[] = ['late', 'other', 'asking', 'unknown'] satisfies StoppedWhy[]

/** The messages written while the computer is away. */
export const waitingMessages: WaitingMessages = new WaitingMessages({
  ...waitingKept,
  connected: () => connected,
  heardAt: () => (connected ? phoneLink.lastHeard() : seenAt),
  can: () => phoneHas('message-waits'),
  check: async (session, ago, seen) => {
    const said = (await post('/api/message-waited', { session, ago, seen })) as { go?: unknown; why?: unknown } | null
    if (!said) return null
    return said.go === true ? { go: true } : { go: false, why: STOPPED.includes(said.why) ? (said.why as StoppedWhy) : 'unknown' }
  },
  send: (sessionId, text) => deliver(sessionId, text, []),
  went: (m) => {
    for (const listener of wentListeners) listener(m.sessionId, m.text)
  },
  wentElsewhere: (m) => takeSentFromDraft(m.sessionId, m.text),
})

/** As the page opens: what waited in one closed before goes back to the message box, the first written first. */
export function giveBackLeftWaiting(): void {
  for (const [sessionId, texts] of takeLeftWaiting(waitingKept)) addBeforeChatDraft(sessionId, texts)
}

/** The phone leaves the computer, or is paired with another: the messages of the one before are let go. */
export function forgetPhoneMessages(): void {
  messages.forget()
  waitingMessages.forget()
}

/** Answers from "Your turn" a session that waits since `since`: it is read then. Whether the computer could send it. */
export const sendPhoneMessage = (sessionId: string, text: string, since: number): Promise<boolean> => messages.send(sessionId, text, [], since)

export async function sendTerminalLine(sessionId: string, text: string): Promise<boolean> {
  return phoneHas('terminal-message') && (await post(`/api/terminal?session=${encodeURIComponent(sessionId)}`, { text }))?.ok === true
}

/** Takes a finished turn off "Your turn"; false when the computer could not be told, or the session has answered anew since. */
export async function markTurnRead(session: { id: string; since: number }): Promise<boolean> {
  return (await post('/api/read', { session: session.id, since: session.since }))?.ok === true
}

/** Item n, done for the person and not yet seen, with how it ended in full; given `at`, only while that is still its ending. Null when it is not (or the computer did not say). */
export async function readItemDone(n: number, at?: number): Promise<MobileItemDone | null> {
  const r = (await post('/api/item-done', { n, ...(at !== undefined ? { at } : {}) })) as { ok?: boolean; item?: MobileItemDone } | null
  const item = r?.ok === true ? r.item : undefined
  return item && item.n === n && typeof item.title === 'string' && typeof item.at === 'number' && (at === undefined || item.at === at) ? item : null
}

/** Marks as read an item done for the person: the ending shown, done `at`. Whether the computer took it. */
export async function markItemSeen(n: number, at: number): Promise<boolean> {
  return (await post('/api/item-seen', { n, at }))?.ok === true
}

/**
 * Sends a photo to the computer, shrunk to fit (see photo.ts): the id the app gives it, to name it by in
 * a message (it never has a path), and the small picture to show it by. Null when it could not be read
 * (a type the phone cannot draw) or sent.
 */
export async function sendPhoto(data: Uint8Array, mime: string): Promise<{ id: string; preview: string } | null> {
  const fit = await shrinkPhoto(data, mime, MOBILE_PHOTO_BYTES)
  if (!fit) return null
  try {
    const base64 = toBase64(fit.data)
    const res = await phoneFetch('/api/photo', { method: 'POST', headers: headers(true), body: JSON.stringify({ mime: fit.mime, data: base64 }) })
    const body = res.ok ? ((await res.json()) as { ok?: boolean; id?: string }) : null
    return body?.ok && typeof body.id === 'string' ? { id: body.id, preview: `data:${fit.mime};base64,${base64}` } : null
  } catch {
    return null
  }
}

/** Sends a file that is not a picture, as it is (see MOBILE_FILE_BYTES): the id the app gives it, or null when it was refused. */
export async function sendFile(data: Uint8Array, name: string): Promise<string | null> {
  try {
    const res = await phoneFetch('/api/file', { method: 'POST', headers: headers(true), body: JSON.stringify({ name, data: toBase64(data) }) })
    const body = res.ok ? ((await res.json()) as { ok?: boolean; id?: string }) : null
    return body?.ok && typeof body.id === 'string' ? body.id : null
  } catch {
    return null
  }
}

// The computer may already have a start when the form changes. Remember recent unconfirmed
// starts by their full request so pressing Start again can ask for the same one.
const openStarts = new Map<string, { once: string; confirmed?: number }>()

/**
 * Asks the app to start a session (see MobileStart): its id, or why it could not. A worktree takes a
 * while to make: the connection lost meanwhile, the same is asked again, and starts no second one.
 * `unsure`: no answer came, and it may have started.
 */
export async function startPhoneSession(start: MobileStart, signal: AbortSignal): Promise<{ ok: true; sessionId: string } | { ok: false; error: string; machine?: string; unsure?: true }> {
  type Answer = { ok?: boolean; sessionId?: string; error?: string; machine?: string } | null
  const asked = JSON.stringify(start)
  // After a late success, allow a quick retry but let the same words start a new session later.
  const previous = openStarts.get(asked)
  const recent = previous?.confirmed === undefined || Date.now() - previous.confirmed < 5 * 60_000
  const request = phoneHas('start-once') ? { once: (recent && previous?.once) || newId() } : undefined
  const once = request?.once
  if (request) {
    openStarts.set(asked, request)
    if (openStarts.size > 50) openStarts.delete(openStarts.keys().next().value!)
  }
  const ask = async (): Promise<Answer | 'lost'> => {
    try {
      const res = await phoneFetch('/api/new', { method: 'POST', headers: headers(true), body: JSON.stringify({ ...start, ...(once ? { once } : {}) }) })
      const body = (await res.json().catch(() => (res.ok ? 'lost' : null))) as Answer | 'lost'
      return body === 'lost' || res.ok ? body : { ...body, ok: false }
    } catch {
      return 'lost'
    }
  }
  const body = await (once ? askAgain(ask, pause, signal) : ask())
  if (request && body !== 'lost' && openStarts.get(asked) === request) {
    if (signal.aborted && body?.ok && body.sessionId) openStarts.set(asked, { once: request.once, confirmed: Date.now() })
    else openStarts.delete(asked)
  }
  if (signal.aborted) return { ok: false, error: '' }
  if (body === 'lost') return { ok: false, error: '', unsure: true }
  if (!body?.ok || !body.sessionId) return { ok: false, error: body?.error || '', machine: body?.machine }
  startingFor(body.sessionId, start.prompt)
  return { ok: true, sessionId: body.sessionId }
}

/** What the computer answers to a request that only reads; undefined when it did not answer. */
export async function readFromComputer(path: string, signal?: AbortSignal): Promise<unknown> {
  try {
    const res = await phoneFetch(path, { headers: headers(), signal })
    return res.ok ? await res.json() : undefined
  } catch {
    return undefined
  }
}

/** The same for what is asked in a body: a word looked for is in no address. */
async function askComputer(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  try {
    const res = await phoneFetch(path, { method: 'POST', headers: headers(true), body: JSON.stringify(body), signal })
    return res.ok ? await res.json() : undefined
  } catch {
    return undefined
  }
}

/** Past conversations (see phoneHistory.tsx); undefined when the computer did not answer. */
export const pastConversationsOf = (asked: MobileHistoryAsk, signal: AbortSignal): Promise<MobileHistory | undefined> => askComputer('/api/history', asked, signal) as Promise<MobileHistory | undefined>

/** What one is about: null when it is there no more, undefined when the computer did not answer. */
export async function pastDetailsOf(vendor: HistoryVendor, id: string, signal: AbortSignal): Promise<MobilePastDetails | null | undefined> {
  return ((await askComputer('/api/history-details', { vendor, id }, signal)) as { details?: MobilePastDetails | null } | undefined)?.details
}

/** Goes on with one, in the session that holds it or a new one; no words of why when the computer did not answer. */
export async function resumePast(vendor: HistoryVendor, id: string): Promise<MobileResume> {
  return ((await askComputer('/api/history-resume', { vendor, id })) as MobileResume | undefined) ?? { ok: false, error: '' }
}

/** What the app on the computer does for this page (see PHONE_FEATURES). */
let features: ReadonlySet<PhoneFeature> = new Set()
export const phoneHas = (feature: PhoneFeature): boolean => features.has(feature)

/** What an app too old to say answered when asked for each (see phoneFeatures). */
let asked = { changes: false, composer: false }

/**
 * Takes what the app says it can do. One too old to say is asked, with the first snapshot of a
 * connection (`first`); resolves to true when the answer changed what there is to offer.
 */
export async function setPhoneFeatures(snapshot: MobileSnapshot, first: boolean): Promise<boolean> {
  features = phoneFeatures(snapshot, asked)
  computerName = snapshot.computer?.name
  if (snapshot.can || snapshot.computer || !first) return false
  // It refuses a question without a session, or does not know of such a thing at all.
  const status = (path: string) => phoneFetch(path, { headers: headers() }).then((res) => res.status, () => 0)
  const [changes, composer] = await Promise.all([status('/api/changes'), status('/api/composer')])
  if (!changes || !composer) return false
  const now = { changes: changes === 400, composer: composer === 400 }
  if (now.changes === asked.changes && now.composer === asked.composer) return false
  asked = now
  features = phoneFeatures(snapshot, asked)
  return true
}

/** Reads a stream of JSON lines, one object at a time, until it ends or is let go; `heard`: something came, if not a whole line. */
export async function readLines(res: Response, take: (message: Record<string, unknown>) => void, heard?: () => void): Promise<void> {
  if (!res.body) return
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    phoneLink.heard()
    heard?.()
    buffer += value
    let at: number
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (line.trim()) take(JSON.parse(line) as Record<string, unknown>)
    }
  }
}

// --- What the sessions are doing, from the app's stream (see main.tsx) -------------------------------

const statuses = new Map<string, SessionStatus>()
/** The folders sessions wait for the person to trust (see MobileSession.trustFolder). */
const trustFolders = new Map<string, string>()

/** When a message each session was started with last did not go, as the computer says (see MobileSession). */
const unsentAt = new Map<string, number>()

export function setPhoneStatuses(list: readonly { id: string; status: SessionStatus; trustFolder?: string; unsentAt?: number; machine?: string; reconnecting?: true }[]): void {
  setReconnecting(Object.fromEntries(list.flatMap((s) => (s.reconnecting ? [[s.id, { machine: s.machine ?? '' }]] : []))))
  statuses.clear()
  trustFolders.clear()
  for (const s of list) {
    statuses.set(s.id, s.status)
    if (s.trustFolder) trustFolders.set(s.id, s.trustFolder)
    if (s.unsentAt) unsentAt.set(s.id, s.unsentAt)
  }
  for (const id of [...starting.keys()]) giveBackUnsent(id)
  for (const id of starting.keys()) if (['working', 'needs-approval'].includes(statuses.get(id) ?? '')) started(id)
}

/** Sessions started for a message, until they are seen at work on it or their conversation has it: their chat shows it waiting, as on the computer. */
const starting = new Map<string, { text: string; timer: ReturnType<typeof setTimeout>; unsentBefore?: number }>()
/** The computer gives up after 90 s and says so (see sendForPhone); past that, one from before it said so is not waited for. */
const START_MOST_MS = 120_000

/** `unsentBefore`: what the computer said of an earlier message (unsentAt), which is not about this one. */
function startingFor(sessionId: string, text: string, files = 0, unsentBefore?: number): void {
  clearTimeout(starting.get(sessionId)?.timer)
  starting.set(sessionId, { text: text.trim(), timer: setTimeout(() => started(sessionId), START_MOST_MS), unsentBefore })
  firstMessageWaiting(sessionId, { text, files })
  giveBackUnsent(sessionId)
}

/** The computer says that the message a session was started for did not go: back in the message box, with a word that it was not sent. */
function giveBackUnsent(sessionId: string): void {
  const s = starting.get(sessionId)
  if (!s || unsentAt.get(sessionId) === s.unsentBefore) return
  clearTimeout(s.timer)
  starting.delete(sessionId)
  if (s.text) addToChatDraft(sessionId, s.text)
  firstMessageNotSent(sessionId, s.text)
}

function started(sessionId: string): void {
  clearTimeout(starting.get(sessionId)?.timer)
  starting.delete(sessionId)
  firstMessageDone(sessionId)
}

// --- Approvals, from the app's stream -----------------------------------------------------------------

const approvals = new Map<string, ApprovalRequest>()
const requestListeners = new Set<(request: ApprovalRequest) => void>()
const clearedListeners = new Set<(id: string, sessionId: string) => void>()

/** What the app's stream says of approvals: those open now, one opened, or one answered. */
export function takeApprovalEvent(message: Record<string, unknown>): void {
  if (message.kind === 'approvals' && Array.isArray(message.approvals)) {
    // The whole list, as when the stream is back: one still open is not cleared, nor what is being written for it.
    const open = message.approvals as ApprovalRequest[]
    const gone = [...approvals.values()].filter((r) => !open.some((o) => o.id === r.id))
    approvals.clear()
    for (const r of gone) for (const l of clearedListeners) l(r.id, r.sessionId)
    for (const r of open) {
      approvals.set(r.id, r)
      for (const l of requestListeners) l(r)
    }
  } else if (message.kind === 'approval' && message.request) {
    const r = message.request as ApprovalRequest
    approvals.set(r.id, r)
    for (const l of requestListeners) l(r)
  } else if (message.kind === 'approval-cleared' && typeof message.id === 'string' && typeof message.sessionId === 'string') {
    approvals.delete(message.id)
    for (const l of clearedListeners) l(message.id, message.sessionId)
  }
}

// --- Chats: each followed on a stream of its own ------------------------------------------------------

/** The longest wait before trying the computer again: each try is small, and someone is looking at the page. */
export const RETRY_MOST_MS = 5_000
/** The first wait, after a connection that worked. */
export const RETRY_FIRST_MS = 250

type ChatListener = (sessionId: string, entries: ChatEntry[], reset: boolean, at: number, caughtUp?: boolean, before?: number) => void
const chatListeners = new Set<ChatListener>()
const chatStreams = new Map<string, AbortController>()
/** The session of each conversation followed, to ask for more of it by (readOlderChat, readToolDetail). */
const chatSessions = new Map<string, string>()

/**
 * An Oyakata on the computer from before it gave a phone only the end of a conversation sends all of
 * it, in pieces, and does not say which is the last: it is when nothing has come for this long.
 */
const QUIET_MS = 500

function followChat(sessionId: string, from: number): void {
  chatStreams.get(sessionId)?.abort()
  const abort = new AbortController()
  chatStreams.set(sessionId, abort)
  let at = from
  const tell = (entries: ChatEntry[], reset: boolean, caughtUp: boolean, before?: number) => {
    for (const l of chatListeners) l(sessionId, entries, reset, at, caughtUp, before)
  }
  let quiet: ReturnType<typeof setTimeout> | undefined
  const waitForQuiet = () => {
    clearTimeout(quiet)
    quiet = setTimeout(() => {
      quiet = undefined
      if (!abort.signal.aborted) tell([], false, true)
    }, QUIET_MS)
  }
  void (async () => {
    // Followed again after a break, from where it got to.
    for (let wait = RETRY_FIRST_MS; !abort.signal.aborted; wait = Math.min(wait * 2, RETRY_MOST_MS)) {
      try {
        const res = await phoneFetch(`/api/chat?session=${encodeURIComponent(sessionId)}&from=${at}&end=1`, { headers: headers(), signal: abort.signal })
        if (res.ok) {
          wait = RETRY_FIRST_MS
          await readLines(res, (m) => {
            if (m.kind !== 'entries') return
            at = typeof m.at === 'number' ? m.at : at
            const entries = (m.entries as ChatEntry[]) ?? []
            tell(entries, m.reset === true, m.caughtUp === true, typeof m.before === 'number' ? m.before : undefined)
            if (typeof m.caughtUp !== 'boolean') waitForQuiet()
            const sent = starting.get(sessionId)?.text
            if (sent !== undefined && entries.some((e) => e.kind === 'user' && e.text.trim() === sent)) started(sessionId)
          }, () => quiet !== undefined && waitForQuiet())
        }
      } catch {
        // Gone for a moment (the phone asleep, the app restarting): followed again below.
      }
      // Cut off, not at its end.
      clearTimeout(quiet)
      quiet = undefined
      if (abort.signal.aborted) return
      await pause(wait)
    }
  })()
}

/**
 * Asks the computer for more of a conversation whose chat is shown, again after a break until it
 * answers. Null: it has no answer to give (an Oyakata from before it could, say); undefined: the chat was left first.
 */
async function moreOfChat(conversation: string, ask: (sessionId: string) => Promise<Response>): Promise<Record<string, unknown> | null | undefined> {
  const sessionId = chatSessions.get(conversation)
  if (!sessionId) return null
  for (let wait = RETRY_FIRST_MS; chatStreams.has(sessionId); wait = Math.min(wait * 2, RETRY_MOST_MS)) {
    try {
      const res = await ask(sessionId)
      if (res.ok) return (await res.json()) as Record<string, unknown>
      if (res.status < 500) return null
    } catch {
      // Gone for a moment, as a chat's stream can be (see followChat).
    }
    await pause(wait)
  }
  return undefined
}

// --- What a session's terminal is asked, done by the app -------------------------------------------------

async function composerList(sessionId: string, kind: 'commands' | 'files' | 'quick-commands'): Promise<unknown[]> {
  try {
    const res = await phoneFetch(`/api/composer?session=${encodeURIComponent(sessionId)}&kind=${kind}`, { headers: headers() })
    if (res.ok) return ((await res.json()) as { items?: unknown[] }).items ?? []
  } catch {
    // Not reached: said below, as a refusal is.
  }
  // A list that did not come is not an empty one: the box asks again.
  throw new Error('The list did not come from the computer.')
}

async function act(sessionId: string, what: MobileAct, id?: string): Promise<KeysSent> {
  const r = (await post('/api/act', { session: sessionId, act: what, ...(id ? { id } : {}) })) as { ok?: boolean; unsure?: boolean } | null
  return !r ? 'unreached' : r.ok === true ? 'sent' : r.unsure === true ? 'unsure' : 'not'
}

/** A command is of the moment: it is not kept to go later. */
const isCommand = (text: string): boolean => text.trimStart().startsWith('/')

/** Sends a message to a session's agent, started for it when it is not running. */
async function deliver(sessionId: string, text: string, photos: string[]): Promise<Delivery> {
  const status = statuses.get(sessionId) ?? 'not-started'
  const starts = phoneHas('start-stopped') && !starting.has(sessionId) && (status === 'not-started' || status === 'exited')
  if (starts) startingFor(sessionId, text, photos.length, unsentAt.get(sessionId))
  const done = await messages.deliver(sessionId, text, photos)
  const taken = done.answer === 'sent'
  if (starts && !taken) started(sessionId)
  if (!starts && taken) forgetUnsent(sessionId)
  return done
}

setChatTerminal({
  remote: true,
  can: phoneHas,
  quickCommands: (id) => composerList(id, 'quick-commands') as Promise<MobileQuickCommand[]>,
  addPhoto: (file) => (isPhotoFile(file) ? phonePhoto(file, sendPhoto) : phoneFile(file, sendFile)),
  // A photo's or file's "path" here is the id sendPhoto or sendFile gave it.
  sendMessage: async (sessionId, text, _vendor, attachments = []) => {
    const photos = attachments.map((a) => a.path)
    if (!text.trim() && !photos.length) return false
    attachedGone.delete(sessionId)
    onlyPictures.set(sessionId, attachments.every((a) => a.image))
    const waits = !photos.length && !isCommand(text)
    if (waits && waitingMessages.waits(sessionId)) {
      waitingMessages.add(sessionId, text)
      return 'waits'
    }
    const { answer, open } = await deliver(sessionId, text, photos)
    // The computer went away as it was sent: it waits, with what became of it to be asked first. When the
    // computer cannot tell whether it went, the person looks before it is sent again.
    if (waits && (answer === 'unsure' || (answer === 'lost' && phoneHas('message-once')))) {
      waitingMessages.add(sessionId, text, { sentAs: open, unsure: answer === 'unsure' })
      return 'waits'
    }
    // Any other that did not reach the computer is given back to the message box, with a word that it was
    // not sent (and its photos stay in it).
    return answer === 'sent'
  },
  whyNotSent: (sessionId) => !attachedGone.has(sessionId)
    ? undefined
    : onlyPictures.get(sessionId)
      ? 'A photo is no longer on the computer. Remove it and add it again.'
      : 'A photo or file is no longer on the computer. Remove it and add it again.',
  waiting: {
    refuses: (sessionId, text, files) => ((files || isCommand(text)) && waitingMessages.waits(sessionId) ? (connected ? 'behind' : 'away') : null),
    subscribe: waitingMessages.subscribe,
    connected: () => connected,
    computer: () => computerName,
    messages: waitingMessages,
    onWent: (sessionId, listener) => {
      const heard = (id: string, text: string) => id === sessionId && listener(text)
      wentListeners.add(heard)
      return () => void wentListeners.delete(heard)
    },
  },
  statusOf: (sessionId) => statuses.get(sessionId) ?? 'not-started',
  waitsForTrustOf: (sessionId) => trustFolders.get(sessionId),
  sendEscape: (sessionId) => act(sessionId, { kind: 'escape' }),
  typeKeys: (sessionId, steps, id) => act(sessionId, { kind: 'keys', steps: [...steps] }, id && phoneHas('keys-once') ? id : undefined),
  settleKeys: async (sessionId, id, ago) => {
    const answer = await askOfMessage('/api/message-settle', { session: sessionId, id, ago }, (a) => (a.outcome === 'sent' || a.outcome === 'not' ? a.outcome : 'unsure'), 'unsure')
    return answer === 'lost' ? 'unreached' : answer
  },
  // The screen is drawn on the computer, not here.
  screenLines: () => [],
  approvalAnswered: () => {},
  exitError: () => undefined,
})

// --- window.oyakata, as far as the chat goes -------------------------------------------------------------

const known: Record<string, unknown> = {
  platform: 'web',
  languageOverride: '',
  watchChat: async (sessionId: string, _vendor: string, vendorSessionId: string, from?: number) => {
    chatSessions.set(vendorSessionId, sessionId)
    followChat(sessionId, typeof from === 'number' ? from : 0)
    return true
  },
  unwatchChat: (sessionId: string) => {
    chatStreams.get(sessionId)?.abort()
    chatStreams.delete(sessionId)
  },
  onChatEntries: (listener: ChatListener) => {
    chatListeners.add(listener)
    return () => chatListeners.delete(listener)
  },
  readOlderChat: async (_vendor: string, conversation: string, before: number) => {
    const more = await moreOfChat(conversation, (sessionId) =>
      phoneFetch(`/api/chat-older?session=${encodeURIComponent(sessionId)}&conversation=${encodeURIComponent(conversation)}&before=${before}`, { headers: headers() }))
    // Left before it came: it is asked for again when the chat is scrolled there again.
    if (more === undefined) return { entries: [], from: before }
    return Array.isArray(more?.entries) && typeof more.from === 'number' ? more : { entries: [], from: 0 }
  },
  readToolDetail: async (_vendor: string, conversation: string, toolIds: string[]) => {
    const more = await moreOfChat(conversation, (sessionId) =>
      phoneFetch('/api/chat-detail', { method: 'POST', headers: headers(true), body: JSON.stringify({ session: sessionId, conversation, tools: toolIds }) }))
    return Array.isArray(more?.entries) ? more.entries : []
  },
  pendingApprovals: async () => [...approvals.values()],
  lastAnswer: async (sessionId: string) => {
    const res = await phoneFetch(`/api/last?session=${encodeURIComponent(sessionId)}`, { headers: headers() })
    return res.ok ? ((await res.json()) as { text: string }).text : ''
  },
  onApprovalRequest: (listener: (request: ApprovalRequest) => void) => {
    requestListeners.add(listener)
    return () => requestListeners.delete(listener)
  },
  onApprovalCleared: (listener: (id: string, sessionId: string) => void) => {
    clearedListeners.add(listener)
    return () => clearedListeners.delete(listener)
  },
  answerApproval: async (id: string, answer: ApprovalAnswer) => {
    const r = await post('/api/answer', { id, answer })
    return r ? r.ok === true : 'unreached'
  },
  setChatsShown: (sessionIds: string[]) => void post('/api/shown', { sessions: sessionIds }),
  copyText: (text: string) => void navigator.clipboard?.writeText(text).catch(() => {}),
  // These are answered on the computer, whatever is open there.
  pendingSecrets: async () => [],
  pendingBrowserAccess: async () => [],
  scheduleHereAsks: async () => [],
  // Nothing on this phone is attached, opened or looked up on the computer.
  pickFiles: async () => [],
  pathForFile: () => '',
  saveAttachment: async () => null,
  draftAttachments: async () => [],
  addDraftAttachment: async () => null,
  removeDraftAttachments: async () => false,
  prepareDraftAttachment: async () => null,
  finishDraftSend: async () => {},
  onDraftAttachmentsChanged: () => () => {},
  imageFile: async () => null,
  chatEditorPath: async () => null,
  imagePreview: async () => null,
  openFile: async () => '',
  fileExists: async () => false,
  isFolder: async () => false,
  // The phone has no player for a file on the computer (a video in a reply shows its description there; see ChatVideo).
  openMedia: undefined,
  sentImage: undefined,
  editors: async () => [],
  // Asked of the computer (it knows the session's folder) when the box first needs the list.
  composerCommands: async (_vendor: string, _cwd: string, sessionId?: string) => (sessionId && phoneHas('composer') ? ((await composerList(sessionId, 'commands')) as CommandItem[]) : []),
  acpCommandNames: async () => null,
  composerFiles: async (_cwd: string, sessionId?: string) => (sessionId && phoneHas('composer') ? ((await composerList(sessionId, 'files')) as string[]) : []),
  findFileContents: async () => ({ matches: [], partial: false }),
  watchFolder: async () => undefined,
  unwatchFolder: () => undefined,
}

/** Installs what stands in for the app's bridge on the phone's page. */
export function installPhoneBridge(): void {
  ;(window as unknown as { oyakata: unknown }).oyakata = new Proxy(known, {
    get(target, prop) {
      if (typeof prop !== 'string') return undefined
      if (prop in target) return target[prop]
      // Anything else: a listener that hears nothing, or a call that gives nothing.
      if (/^on[A-Z]/.test(prop)) return () => () => {}
      return () => Promise.resolve(null)
    },
  })
}

/** Puts a session away (as Archive does on the computer), or brings it back; whether the computer did. */
export async function archivePhoneSession(sessionId: string, back = false): Promise<boolean> {
  return phoneHas('archive') && (await post('/api/act', { session: sessionId, act: { kind: back ? 'unarchive' : 'archive' } }))?.ok === true
}

/** Asks for one of the two ways on of a chat at its usage limit: done, not done, or no answer in time (it may be done yet). */
export async function askOfLimit(sessionId: string, what: Extract<MobileAct, { kind: 'limit-wait' | 'hand-off' }>): Promise<'done' | 'no' | 'unknown'> {
  const r = (await post('/api/act', { session: sessionId, act: what })) as { ok?: boolean; unsure?: boolean } | null
  return r?.ok === true ? 'done' : !r || r.unsure ? 'unknown' : 'no'
}

/** Has a chat whose limit is past go on now; whether that was sent. */
export const continueAfterLimit = async (sessionId: string): Promise<boolean> => (await act(sessionId, { kind: 'message', text: USAGE_LIMIT_CONTINUE })) === 'sent'

/** Posts what the person wrote on the pull request of a session's branch. With no answer it may have gone all the same: the computer looks for it when it is sent again. */
export async function sendPhoneComment(sessionId: string, comment: MobileComment): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = (await post('/api/pr-comment', { session: sessionId, ...comment })) as { ok?: boolean; error?: string } | null
  if (r?.ok === true) return { ok: true }
  return { ok: false, error: r?.error ?? 'The computer did not answer, so it is not known whether the comment was sent. Trying again looks for it first.' }
}

/** Asks for a merge, or for auto-merge, of the pull request as the person was shown it. With no answer it may be done all the same. */
export async function askOfPull(sessionId: string, asked: MobilePullAsk): Promise<MobilePullDone | { ok: false; why: 'unanswered'; error: '' }> {
  const r = (await post('/api/pull', { session: sessionId, ...asked })) as MobilePullDone | null
  return r ?? { ok: false, why: 'unanswered', error: '' }
}

/** Sends the person's review of the pull request of a session's branch. `unanswered`: it may have gone. */
export async function sendPhoneReview(sessionId: string, review: { number: number; login: string; verdict: ReviewVerdict; body: string; head: string; again?: true }): Promise<{ ok: true } | { ok: false; error: string; said?: string; moved?: boolean; unanswered?: true }> {
  const r = (await post('/api/pull-review', { session: sessionId, ...review })) as { ok?: boolean; error?: string; said?: string; moved?: boolean } | null
  if (r?.ok === true) return { ok: true }
  if (!r?.error) return { ok: false, unanswered: true, error: 'The computer did not answer, so it is not known whether the review was sent. Trying again looks for it first.' }
  return { ok: false, error: r.error, said: r.said, moved: r.moved }
}

/** The pull request that could be made of a session's branch; undefined when the computer did not answer. */
export const newPullOf = (sessionId: string): Promise<MobileNewPullAnswer | undefined> => readFromComputer(mobileNewPullPath(sessionId)) as Promise<MobileNewPullAnswer | undefined>

/** Has it made as the person was shown it. With no answer it may be made all the same. */
export async function makePhonePull(sessionId: string, asked: MobileNewPullAsk): Promise<MobileNewPullDone | { ok: false; why: 'unanswered' }> {
  return ((await post('/api/new-pull', { session: sessionId, ...asked })) as MobileNewPullDone | null) ?? { ok: false, why: 'unanswered' }
}

/** Has the session's agent write its title and description. */
export async function writePullWords(sessionId: string, stamp: string): Promise<MobileNewPullWords> {
  return ((await post('/api/new-pull-words', { session: sessionId, stamp })) as MobileNewPullWords | null) ?? { ok: false, error: 'A draft could not be written.' }
}

/** What a session would push, 'none' when there is nothing, null when it cannot be told; undefined when the computer did not answer. */
export async function phonePushOf(sessionId: string): Promise<MobilePush | null | 'none' | undefined> {
  const read = (await readFromComputer(mobilePushPath(sessionId))) as { push?: MobilePush | null; none?: true } | undefined
  return read?.none ? 'none' : read?.push
}

/** Pushes what the person was shown (`stamp`). With no answer it may have gone all the same. */
export async function pushPhoneCommits(sessionId: string, stamp: string): Promise<MobilePushResult> {
  return ((await post('/api/git-push', { session: sessionId, stamp })) as MobilePushResult | null) ?? { ok: false, why: 'unsure' }
}

/** Whether such a push is on origin, as the computer reads it there. */
export async function phonePushArrived(sessionId: string, stamp: string): Promise<MobilePushArrived> {
  return ((await readFromComputer(mobilePushArrivedPath(sessionId, stamp))) as { arrived?: MobilePushArrived } | undefined)?.arrived ?? 'unknown'
}

/** Commits all of a session's changes as one, with the words the person wrote and the stamp of the list they were shown (`changes.stamp`). */
export async function commitPhoneChanges(sessionId: string, message: string, stamp: string): Promise<{ ok: true } | { ok: false; why: MobileCommitWhy | 'unanswered'; error?: string }> {
  const r = (await post('/api/commit', { session: sessionId, message, stamp })) as { ok?: boolean; why?: MobileCommitWhy; error?: string } | null
  if (r?.ok === true) return { ok: true }
  // No answer (the connection broke, say): the commit may have been made all the same.
  if (!r) return { ok: false, why: 'unanswered' }
  return { ok: false, why: r?.why ?? 'git', ...(typeof r?.error === 'string' ? { error: r.error } : {}) }
}
