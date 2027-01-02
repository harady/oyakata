// The phone's way in (see mobile.ts in @oyakata/core): a small web server on
// this computer only (127.0.0.1), off until it is turned on in the settings.
// The phone reaches it through Tailscale (`tailscale serve`, the user's own
// tailnet, with HTTPS). Three locks: only Tailscale reaches it; every request
// carries the token a phone got when it was paired; and a request that came
// through Tailscale must be from the person this computer belongs to.
//
// A phone may also ask to be told when an agent needs the person while its page is closed (Web
// Push, see webPush.ts in @oyakata/core): its browser's subscription is kept with the phone, and
// goes when the phone is removed.

import { execFileHidden } from '../shared/hiddenChild.ts'
import type { PhoneChangesAnswer, PhoneCommentResult } from './phoneChanges'
import type { PhoneCommitResult } from './phoneCommit'
import type { PhonePullAnswer } from './phonePull'
import type { PullRequestReviewSent } from '../shared/api'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, extname, join, normalize, relative } from 'node:path'
import { undiciFor } from './netRoute.ts'
import {
  MOBILE_PAIR_MS,
  MOBILE_FILE_BYTES,
  MOBILE_PHOTO_BYTES,
  isImageFile,
  mobileFileName,
  mobileFileProblem,
  isMobileTerminalLine,
  type MobilePullAsk,
  type MobilePullDone,
  type MobileReviewAsk,
  parseMobileReview,
  parseMobileNewPull,
  parseNewPullStamp,
  parseMobilePullAsk,
  parseMobilePullNumber,
  mobileDeviceName,
  parseMobileDevices,
  PUSH_PER_DEVICE,
  type StoredMobileDevice,
  renamedMobileDevice,
  newVapidKeys,
  parseMobileAct,
  parseMobileAnswer,
  parseItemAnswer,
  parseMobileComment,
  parseMobileConversation,
  parseMobileHistoryAsk,
  parseMobileCommit,
  parsePushStamp,
  parseMobileFileAsk,
  parseMobilePathAsk,
  mobileItemsOnlyEnded,
  parseMobileItemAct,
  parseMobileStart,
  parsePushSubscription,
  phoneHostAllowed,
  phoneNotesDone,
  phoneTurns,
  pushRequest,
  pushServiceKnown,
  pushSubscriptionGone,
  tailscaleCallerAllowed,
  type ApprovalAnswer,
  type ApprovalRequest,
  type ChatEntry,
  type HandOffOffer,
  type MobileAct,
  type MobileFile,
  type MobileActivity,
  type MobileComment,
  type MobileFileAsk,
  type HistoryVendor,
  type MobileFolder,
  type MobileHistory,
  type MobileHistoryAsk,
  type MobilePastDetails,
  type MobileResume,
  type MobileNewPullAnswer,
  type MobileNewPullAsk,
  type MobileNewPullDone,
  type MobileNewPullWords,
  type MobilePush,
  type MobilePushArrived,
  type MobilePushResult,
  type MobileSnapshot,
  type MobileItemAct,
  type MobileItemActed,
  type MobileItemDone,
  type MobileStart,
  type MobileStartOptions,
  type PushSubscriptionInfo,
} from '@oyakata/core'
import type { MobileDevice, MobilePairing, MobileStatus, TailscaleState } from '../shared/api'
import { isUnread, readJsonKeepingUnreadable, renameSyncInTime, writeWholeSync } from './fileInPlace.ts'
import { PhoneDoneOnce } from './phoneDoneOnce.ts'
import { isMessageId, PhoneMessagesOnce } from './phoneMessagesOnce.ts'
import { messagesFrom } from './messagesFrom.ts'
import { pastedImageExtension, saveAttachment, saveFileAttachment } from './attachments.ts'

type Device = StoredMobileDevice

let server: Server | null = null
let listening = { port: 0, error: '' }
/** What the app does for a phone (see initMobile): it follows a chat, acts in a terminal, answers an approval. */
export interface MobileHooks {
  /**
   * Follows a session's chat for one reader (`key`), sending what is read; false when the session has
   * no chat to read. `fromEnd`: a long one is given from its end, its calls kept short (see `before`
   * of chatWatch.ts's Send), and the rest when asked for (olderChat, chatDetail).
   */
  watchChat(key: string, sessionId: string, from: number, fromEnd: boolean, send: (entries: ChatEntry[], reset: boolean, at: number, caughtUp: boolean, before?: number) => void): boolean
  /** The part of a session's conversation (by its ID) before `before`, kept short; `from` is where it starts. */
  olderChat(sessionId: string, conversation: string, before: number): Promise<{ entries: ChatEntry[]; from: number }>
  /** Some tool calls of a session's conversation in full, with their results. */
  chatDetail(sessionId: string, conversation: string, toolIds: string[]): Promise<ChatEntry[]>
  unwatchChat(key: string): void
  /** Does in a session's terminal what the phone asked (see MobileAct); whether it was done, or 'unsure'. */
  act(sessionId: string, act: MobileAct, stillPaired: () => boolean): Promise<boolean | 'unsure'>
  /** Whether the session waits for the person (a permission, a question, its folder's trust). */
  asksPerson(sessionId: string): boolean
  /** Takes a finished turn off "Your turn", as Mark as read does on the computer; false when it is not the one the phone saw (`since`). */
  markRead(sessionId: string, since: number): boolean
  /** The person has seen that item n, done for them, is done: the ending done at `at`. */
  itemSeen(n: number, at: number): boolean
  /** Item n, done for the person and not yet seen (and, given `at`, still that ending), how it ended in full; null when it is not. */
  itemDone(n: number, at?: number): MobileItemDone | null
  /** The person's answer to what comes after an item, or to whether its merged pull requests make it done. */
  itemAct(act: MobileItemAct): MobileItemActed
  agentMissing(vendor: MobileStart['vendor']): Promise<boolean>
  /** The agents that can take over a chat its usage limit stopped, with how much of theirs is used; none when it cannot be handed off. */
  handOffOffers(sessionId: string): Promise<HandOffOffer[]>
  /** What a phone may choose for a new session of an agent in one of the folders it is listed; null when it is not such a one. */
  startOptions(vendor: string, folder: string, account?: string): Promise<MobileStartOptions | null>
  /** Past conversations (see phoneHistory.ts): the list or a search of it, what one is about, and going on with it. */
  history(asked: MobileHistoryAsk): Promise<MobileHistory>
  pastDetails(vendor: HistoryVendor, id: string): Promise<MobilePastDetails | null>
  resumePast(vendor: HistoryVendor, id: string, stillPaired: () => boolean): Promise<MobileResume>
  /** Starts a new session as a phone asked (see MobileStart); the id of the session, or why not. */
  /** `machine`: the one `error` speaks of, as {machine}. */
  startSession(start: MobileStart, stillPaired: () => boolean): Promise<{ ok: true; sessionId: string } | { ok: false; error: string; machine?: string }>
  pendingApprovals(): ApprovalRequest[]
  answerApproval(id: string, answer: ApprovalAnswer): boolean
  /**
   * The person's answer to an item's question from a phone: kept on the item, then typed to the
   * session that asked (started if it is not running); whether it got there.
   */
  answerItem(n: number, answer: { choice: number } | { text: string }, askedAt?: number): Promise<{ ok: true; sent: boolean } | { ok: false; error: string }>
  /** The sessions a phone shows as a chat now (an approval that waits for a chat waits for these too). */
  chatsShown(deviceId: string, sessionIds: string[]): void
  /** The answer a session's conversation ends with; empty when there is none to read. */
  lastAnswer(sessionId: string): Promise<string>
  /** Recent visible text for a session without a chat, or null if its terminal cannot be read. */
  terminalScreen(sessionId: string): Promise<string | null>
  sendTerminalLine(sessionId: string, text: string): boolean
  /**
   * What the message box offers for a session: its commands and skills, or the files of its folder.
   * The folder is the session's own, read here: a phone never says one.
   */
  composerList(sessionId: string, kind: 'commands' | 'files' | 'quick-commands'): Promise<unknown[]>
  /** What a session's folder has changed, or the diff of one file of it, to read (see phoneChanges.ts). */
  changes(sessionId: string, file: MobileFileAsk | undefined, phone: string, anew: boolean): Promise<PhoneChangesAnswer>
  /** The description, comments and reviews of the pull request of a session's branch, to read (see phoneChanges.ts). */
  prActivity(sessionId: string): Promise<MobileActivity | null>
  /** Words the person wrote on that pull request, posted to GitHub as the account they were shown. */
  prComment(sessionId: string, asked: MobileComment): Promise<PhoneCommentResult>
  /** That pull request as it stands for merging, and a merge the person was shown (see phonePull.ts). */
  pull(sessionId: string, number: number): Promise<PhonePullAnswer>
  pullAct(sessionId: string, asked: MobilePullAsk): Promise<MobilePullDone>
  pullReview(sessionId: string, asked: MobileReviewAsk): Promise<PullRequestReviewSent>
  /** All that a session's folder has changed, committed as one (see phoneCommit.ts), when it is still what the phone was shown (`stamp`). */
  commit(sessionId: string, message: string, stamp: string): Promise<PhoneCommitResult>
  /** What a session's folder has committed and not pushed, as the person is shown it before they push; null when there is nothing (see phonePush.ts). */
  /** 'none': there is nothing to push. */
  push(sessionId: string): Promise<MobilePush | null | 'none'>
  /** Pushes that, when it is still what the phone was shown (`stamp`). */
  pushCommits(sessionId: string, stamp: string): Promise<MobilePushResult>
  /** Whether a push whose answer was lost arrived. */
  pushArrived(sessionId: string, stamp: string): Promise<MobilePushArrived>
  /** The pull request that could be made of a session's branch (see phoneNewPull.ts). */
  newPull(sessionId: string): Promise<MobileNewPullAnswer>
  /** Makes it, when it is still what the phone was shown. */
  makePull(sessionId: string, asked: MobileNewPullAsk): Promise<MobileNewPullDone>
  /** Its title and description, written by the session's agent for the person to read and change. */
  pullWords(sessionId: string, stamp: string): Promise<MobileNewPullWords>
  /** One folder of a session's folder (`path` from its top), or null when it cannot be read; to read only (see phoneFiles.ts). `apart`: its machine is not connected. `phone`: the ID of the one that asks. */
  readFolder(sessionId: string, path: string, phone: string): Promise<MobileFolder | 'apart' | null>
  /** One file of a session's folder, as text or a picture. */
  readFile(sessionId: string, path: string, phone: string): Promise<MobileFile>
}
/** The most a phone is sent of one list: about 1 MB of paths, a few seconds on a mobile network. */
const COMPOSER_FILES_MOST = 20_000
const COMPOSER_COMMANDS_MOST = 2_000
let hooks: MobileHooks | null = null
/** Numbers the chats followed, so each has a key of its own. */
let chatStreams = 0
/** The chats followed now, to end when their phone is removed or the page is closed. */
const chatReaders = new Set<{ deviceId: string; end: () => void }>()

/** What the phones are shown now, worked out from the app's state when asked (see initMobile). */
let snapshotOf: () => MobileSnapshot = () => ({ sessions: [], language: 'en', start: { folders: [], agents: [] } })
/** What the open streams were sent last, so the same is not sent again. */
let lastSent = ''
let changeTimer: ReturnType<typeof setTimeout> | null = null
/** The phones' open streams, each with its device, to send each change to (and end when it is removed). */
const streams = new Set<{ res: ServerResponse; deviceId: string }>()
let pairing: { codeHash: string; expiresAt: number; tries: number } | null = null
let devicesFile = ''
let devices: Device[] = []
/** The computer's own key for naming itself to push services (made the first time a phone asks). */
let pushKeysFile = ''
/** The sessions the phones were last told of, the latest last (see mobilePush). */
const noted = new Set<string>()
const NOTED_KEPT = 30
/** The items the phones were told of; once one no longer waits (answered, or seen, elsewhere), the next note takes its note away. */
const notedItems = new Set<number>()
function itemNotesDone(snapshot: MobileSnapshot): number[] {
  const stand = new Set([...(snapshot.asks ?? []), ...(snapshot.done ?? []), ...(snapshot.doneRest ?? [])].map((i) => i.n))
  const gone = [...notedItems].filter((n) => !stand.has(n))
  for (const n of gone) notedItems.delete(n)
  return gone
}
let pushKeys: { publicKey: string; privateKey: string } | null = null
/**
 * A test run may give a push service on this computer, over HTTP (OYAKATA_TEST_PUSH). Anywhere
 * else, a subscription is only HTTPS.
 */
const testPush = process.env.OYAKATA_TEST_PUSH === '1'
/** Where the phone's page is (the built renderer). */
let pageDir = ''
/** Where the app keeps its data (a photo from a phone is saved with the pasted images there). */
let dataDir = ''
/** Photos a phone sent, not yet put in a message: the file the app saved, by the id the phone was given. */
const photos = new Map<string, { path: string; at: number; image: boolean }>()
const PHOTOS_KEPT = 32
const PHOTO_KEPT_MS = 60 * 60_000

/** The photos a phone's message names: the files the app saved, or null when one is gone. They stay until the message is sent. */
function findPhotos(ids: readonly string[]): { path: string; image: boolean }[] | null {
  const now = Date.now()
  for (const [id, p] of photos) if (now - p.at > PHOTO_KEPT_MS) photos.delete(id)
  const found: { path: string; image: boolean }[] = []
  for (const id of ids) {
    const p = photos.get(id)
    if (!p) return null
    found.push({ path: p.path, image: p.image })
  }
  return found
}

/** The phones' messages, so that each goes once. */
let messagesOnce = new PhoneMessagesOnce()
/** Their answers to items' questions and the sessions they start, the same. */
let doneOnce = new PhoneDoneOnce()

const hash = (text: string) => createHash('sha256').update(text).digest()
const token = () => randomBytes(32).toString('base64url')

function loadDevices(): void {
  try {
    devices = parseMobileDevices(readJsonKeepingUnreadable(devicesFile), subscriptionOf)
  } catch {
    devices = []
  }
}

/** How soon a phone's removal that could not be saved is tried again. */
const REMOVAL_AGAIN_MS = 5_000
/** Set while a removal is not saved: the settings say so (see mobileStatus), and it is tried until it is. */
let removalUnsaved: ReturnType<typeof setTimeout> | null = null

/** Keeps the paired phones; whether they were. `rename` puts the file in place: the usual one waits a little for a busy file. */
function saveDevices(rename: (from: string, to: string) => void = renameSyncInTime): boolean {
  try {
    mkdirSync(dirname(devicesFile), { recursive: true })
    if (isUnread(devicesFile)) return false
    writeWholeSync(`${devicesFile}.tmp`, JSON.stringify(devices, null, 2))
    rename(`${devicesFile}.tmp`, devicesFile)
  } catch {
    // The phones stay as they are for this run.
    return false
  }
  if (removalUnsaved) {
    clearTimeout(removalUnsaved)
    removalUnsaved = null
    onDevicesChanged()
  }
  return true
}

/** Saves the phones without one removed, again until it is kept. Tried again, it waits for nothing: that would hold up the app each time. */
function saveRemoval(again = false): void {
  if (again ? saveDevices(renameSync) : saveDevices()) return
  if (removalUnsaved) clearTimeout(removalUnsaved)
  removalUnsaved = setTimeout(() => saveRemoval(true), REMOVAL_AGAIN_MS)
  removalUnsaved.unref()
}

/** A browser's subscription as it came, checked (see parsePushSubscription), at a known push service; a test run's local one too. */
function subscriptionOf(raw: unknown): PushSubscriptionInfo | null {
  const endpoint = (raw as { endpoint?: unknown } | null)?.endpoint
  if (testPush && typeof endpoint === 'string' && endpoint.startsWith('http://127.0.0.1:')) {
    const checked = parsePushSubscription({ ...(raw as object), endpoint: `https://${endpoint.slice(7)}` })
    return checked && { ...checked, endpoint }
  }
  const checked = parsePushSubscription(raw)
  return checked && pushServiceKnown(checked.endpoint) ? checked : null
}

function loadPushKeys(): { publicKey: string; privateKey: string } | null {
  try {
    const raw = readJsonKeepingUnreadable(pushKeysFile) as { publicKey?: unknown; privateKey?: unknown } | null
    return typeof raw?.publicKey === 'string' && typeof raw.privateKey === 'string' ? { publicKey: raw.publicKey, privateKey: raw.privateKey } : null
  } catch {
    return null
  }
}

/** The computer's push key: the one kept, or a new one, kept for next time. */
async function pushKeysNow(): Promise<{ publicKey: string; privateKey: string }> {
  pushKeys ??= loadPushKeys()
  if (pushKeys) return pushKeys
  const made = await newVapidKeys()
  pushKeys ??= made
  // One that could not be read is not written over.
  if (isUnread(pushKeysFile)) return pushKeys
  try {
    mkdirSync(dirname(pushKeysFile), { recursive: true })
    writeWholeSync(`${pushKeysFile}.tmp`, JSON.stringify(pushKeys, null, 2), 0o600)
    renameSyncInTime(`${pushKeysFile}.tmp`, pushKeysFile)
  } catch {
    // Kept for this run; the phones subscribe again with the next one.
  }
  return pushKeys
}

/** The device a request's token belongs to, or null. Compared as hashes, in constant time. */
function deviceOf(authorization: string | undefined): Device | null {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(authorization ?? '')
  if (!m) return null
  const given = hash(m[1]!)
  return devices.find((d) => {
    const known = Buffer.from(d.tokenHash, 'base64')
    return known.length === given.length && timingSafeEqual(known, given)
  }) ?? null
}

/** Whether a request's Authorization is a paired phone's. */
export const mobilePaired = (authorization: string | undefined): boolean => deviceOf(authorization) !== null

// --- Tailscale -------------------------------------------------------------------------------

/** Runs the Tailscale command. Never waits long: a Tailscale that does not answer counts as not there. */
function tailscale(args: string[], timeout = 8000): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((done) =>
    execFileHidden('tailscale', args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) =>
      done({ ok: !err, out: String(stdout), err: String(stderr || err?.message || '') }),
    ),
  )
}

/**
 * A test run's Tailscale (see initMobile): what it says it has, and whether it serves the page.
 * The real one is then never asked, nor changed.
 */
let testTailscale: { state: TailscaleState; serving: boolean; serveMs: number } | null = null

/** The person this computer belongs to and its name, as Tailscale has them (looked up again now and then). */
let owner: { login: string | null; host: string | null; at: number } = { login: null, host: null, at: 0 }

async function ownerNow(): Promise<{ login: string | null; host: string | null }> {
  if (Date.now() - owner.at < 60_000) return owner
  const state = await tailscaleState()
  owner = { login: state.ownerLogin ?? null, host: state.host ?? null, at: Date.now() }
  return owner
}

/** What Tailscale has here: whether it runs, this computer's name in the tailnet, and whether it can give HTTPS. */
export async function tailscaleState(): Promise<TailscaleState> {
  if (testTailscale) {
    const { state, serving } = testTailscale
    return { ...state, ...(serving && listening.port && state.host ? { url: `https://${state.host}/` } : {}) }
  }
  const status = await tailscale(['status', '--json'])
  if (!status.ok && /not found|ENOENT|not recognized/i.test(status.err)) return { installed: false }
  let parsed: {
    BackendState?: string
    Self?: { DNSName?: string; UserID?: number }
    User?: Record<string, { LoginName?: string }>
    CertDomains?: string[] | null
  }
  try {
    parsed = JSON.parse(status.out)
  } catch {
    return { installed: true, running: false }
  }
  const running = parsed.BackendState === 'Running'
  const host = (parsed.Self?.DNSName ?? '').replace(/\.$/, '')
  const userId = parsed.Self?.UserID
  const ownerLogin = userId !== undefined ? parsed.User?.[String(userId)]?.LoginName : undefined
  const httpsReady = Boolean(parsed.CertDomains?.length)
  const serving = running && listening.port ? await servedPort() : null
  return {
    installed: true,
    running,
    ...(host ? { host } : {}),
    ...(ownerLogin ? { ownerLogin } : {}),
    httpsReady,
    ...(serving ? { url: `https://${host}${serving === 443 ? '' : `:${serving}`}/` } : {}),
  }
}

/** The HTTPS port Tailscale serves this app's page on (the page at `port`), or null. */
async function servedPort(port = listening.port): Promise<number | null> {
  const r = await tailscale(['serve', 'status', '--json'])
  return r.ok ? servedPortIn(r.out, port) : null
}

/**
 * In what `tailscale serve status --json` says, the HTTPS port that serves the page at `port`, or
 * null: only a serve that goes to this app's page, never one the person set up for something else.
 */
export function servedPortIn(status: string, port: number): number | null {
  try {
    const web = (JSON.parse(status) as { Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> }).Web ?? {}
    for (const [hostPort, config] of Object.entries(web)) {
      if (Object.values(config.Handlers ?? {}).some((h) => h.Proxy === `http://127.0.0.1:${port}`)) return Number(hostPort.split(':').pop())
    }
  } catch {
    // Not one Tailscale wrote: nothing served.
  }
  return null
}

/** The HTTPS ports Tailscale serves something else on, so this app takes none of them. */
async function takenPorts(): Promise<Set<number>> {
  const r = await tailscale(['serve', 'status', '--json'])
  const taken = new Set<number>()
  try {
    const tcp = (JSON.parse(r.out) as { TCP?: Record<string, unknown> }).TCP ?? {}
    for (const port of Object.keys(tcp)) taken.add(Number(port))
  } catch {
    // Nothing served.
  }
  return taken
}

const target = () => `http://127.0.0.1:${listening.port}`

/** Serves the page through Tailscale (in the user's tailnet only, never to the internet), or stops. */
export async function tailscaleServe(on: boolean): Promise<{ ok: boolean; error?: string }> {
  if (!listening.port) return { ok: false, error: 'The phone page is not open.' }
  const act = ++serveActs
  if (!on) lastOff = act
  if (testTailscale) {
    if (!on) {
      keepServing(false)
      testTailscale.serving = false
      return { ok: true }
    }
    if (testTailscale.serveMs) await new Promise((done) => setTimeout(done, testTailscale!.serveMs))
    if (!testTailscale) return { ok: true }
    testTailscale.serving = true
    return servedThen(act, async () => void (testTailscale && (testTailscale.serving = false)))
  }
  const current = await servedPort()
  if (!on) {
    keepServing(false)
    if (current === null) return { ok: true }
    const r = await tailscale(['serve', `--https=${current}`, 'off'], 15_000)
    return r.ok ? { ok: true } : { ok: false, error: r.err.trim() }
  }
  if (current !== null) {
    keepServing(true)
    return { ok: true }
  }
  const taken = await takenPorts()
  const port = [443, 8443, 10443].find((p) => !taken.has(p))
  if (!port) return { ok: false, error: 'Tailscale already serves other things on its HTTPS ports.' }
  const r = await tailscale(['serve', '--bg', `--https=${port}`, target()], 30_000)
  if (!r.ok) return { ok: false, error: r.err.trim() || 'tailscale serve failed.' }
  return servedThen(act, async () => void (await tailscale(['serve', `--https=${port}`, 'off'], UNSERVE_WAIT_MS)))
}

/** Counts what is asked of the serve, so one that ends late knows what was asked meanwhile. */
let serveActs = 0
let lastOff = 0

/**
 * A serve just made: kept, unless the page is closed by now (it closed, or the app began to quit) or the
 * person turned it off meanwhile. Those saw nothing served yet to undo, so it is undone now. A page
 * opened again meanwhile is served on the same port, by this serve or by its own: neither is undone.
 */
async function servedThen(act: number, undo: () => Promise<void>): Promise<{ ok: boolean }> {
  const turnedOff = lastOff > act
  if (turnedOff || !server) await undo().catch(() => {})
  if (!turnedOff) keepServing(true)
  return { ok: true }
}

/**
 * Whether the person had the page served through Tailscale, kept from one run to the next: Tailscale
 * keeps a serve until it is undone, and the app undoes it whenever the page is not open (see
 * unserveMobile), then serves it again as the page opens.
 */
let servedFile = ''
const servingWanted = () => servedFile !== '' && existsSync(servedFile)
function keepServing(on: boolean): void {
  if (!servedFile) return
  try {
    if (on) writeFileSync(servedFile, '{}\n')
    else rmSync(servedFile, { force: true })
  } catch {
    // Then it is not served again by itself.
  }
}

/** The port the page was last asked to open on: what Tailscale serves of it goes there. */
let askedPort = 0
const UNSERVE_WAIT_MS = 6_000

/**
 * Undoes what Tailscale serves of the page at `port`, as the page closes, the app quits or another
 * program holds the port. The serve stays wanted, for the page to be served again once it opens. Null when there is nothing to undo; never longer than a few seconds.
 */
export function unserveMobile(port = askedPort): Promise<void> | null {
  if (!port) return null
  if (testTailscale) {
    testTailscale.serving = false
    return null
  }
  const undo = (async () => {
    const served = await servedPort(port)
    if (served !== null) await tailscale(['serve', `--https=${served}`, 'off'], UNSERVE_WAIT_MS)
  })().catch(() => {})
  return Promise.race([undo, new Promise<void>((done) => setTimeout(done, UNSERVE_WAIT_MS).unref())])
}

/** As the page opens: served again if it was; a serve of it that is there already counts as wanted. */
async function serveAgain(): Promise<void> {
  if (testTailscale) {
    if (servingWanted()) await tailscaleServe(true)
    return
  }
  if ((await servedPort()) !== null) return keepServing(true)
  if (servingWanted()) await tailscaleServe(true)
}

// --- The server ------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
}

/** The page's own files only: never anything outside its folder, nor the app's own page. */
function pageFile(url: string): string | null {
  const path = url === '/' ? 'mobile.html' : url.replace(/^\/+/, '')
  // The page, its own files, what makes it an app on the phone's home screen (its manifest
  // and icons), and its service worker (the notes, see mobile-sw.js); nothing else.
  if (path !== 'mobile.html' && path !== 'mobile.webmanifest' && path !== 'mobile-sw.js' && !path.startsWith('assets/') && !path.startsWith('icons/')) return null
  const full = normalize(join(pageDir, path))
  const inside = relative(pageDir, full)
  return !inside.startsWith('..') && existsSync(full) ? full : null
}

/** The phone each answer goes to: a phone removed while its answer was made gets none of it. */
const answerTo = new WeakMap<ServerResponse, Device>()

function send(res: ServerResponse, status: number, body: unknown): void {
  const phone = answerTo.get(res)
  if (phone && !devices.includes(phone)) {
    status = 401
    body = NOT_PAIRED
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage, limit = 16 * 1024): Promise<unknown> {
  return new Promise((done) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size <= limit) {
        chunks.push(c)
        return
      }
      // Too big: answered as no body (cut off, the request never ends, and would be waited for).
      done(null)
      req.destroy()
    })
    req.on('end', () => {
      try {
        done(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        done(null)
      }
    })
    req.on('error', () => done(null))
  })
}

/** The phone was removed while it was still sending what it asks. */
class PhoneRemoved extends Error {}

/** The page was closed while the request was still on its way; opened again since, it is another's. */
class PageClosed extends Error {}

/** The opening of the page each request came to. */
const cameTo = new WeakMap<IncomingMessage, Server>()

function stillOpen(req: IncomingMessage): void {
  if (!server || cameTo.get(req) !== server) throw new PageClosed()
}

/** What a paired phone sends with its request, once it is all here; nothing of one removed meanwhile is acted on. */
async function bodyFrom(device: Device, req: IncomingMessage, limit?: number): Promise<unknown> {
  const body = await readBody(req, limit)
  stillOpen(req)
  if (!devices.includes(device)) throw new PhoneRemoved()
  return body
}

const NOT_PAIRED = { error: 'Pair this phone from Oyakata on the computer.' }

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Asked for under another site's name: refused (see hostHeader.ts in @oyakata/core).
  const host = req.headers.host
  if (!phoneHostAllowed(host, null) && !phoneHostAllowed(host, (await ownerNow()).host)) {
    return send(res, 403, { error: 'Not an address of this computer' })
  }
  // Through Tailscale: only the person this computer belongs to.
  const caller = req.headers['tailscale-user-login']
  if (!tailscaleCallerAllowed(typeof caller === 'string' ? caller : undefined, caller === undefined ? null : (await ownerNow()).login)) {
    return send(res, 403, { error: 'Not the owner of this computer' })
  }
  stillOpen(req)
  const url = (req.url ?? '/').split('?')[0]!
  if (req.method === 'GET' && !url.startsWith('/api/')) {
    const file = pageFile(url)
    if (!file) return send(res, 404, { error: 'Not found' })
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Only the files under assets/ are named by their contents; the page, its service worker, its manifest
      // and its icons keep their names, so they are looked at again each time.
      'cache-control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      // The page runs only its own scripts, and talks only to this server.
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
    res.end(readFileSync(file))
    return
  }
  if (req.method === 'POST' && url === '/api/pair') {
    const body = (await readBody(req)) as { code?: unknown; name?: unknown } | null
    stillOpen(req)
    const code = typeof body?.code === 'string' ? body.code : ''
    const p = pairing
    if (!p || Date.now() > p.expiresAt || !code) return send(res, 403, { error: 'The pairing code has expired. Show a new one on the computer.' })
    const given = hash(code)
    const known = Buffer.from(p.codeHash, 'base64')
    if (!(known.length === given.length && timingSafeEqual(known, given))) {
      // A few wrong tries end the code: a new one has to be shown.
      if (++p.tries >= 5) pairing = null
      return send(res, 403, { error: 'Wrong pairing code.' })
    }
    // Used once.
    pairing = null
    const t = token()
    const device: Device = { id: randomBytes(8).toString('hex'), name: mobileDeviceName(body?.name), tokenHash: hash(t).toString('base64'), createdAt: Date.now() }
    devices.push(device)
    saveDevices()
    onDevicesChanged()
    return send(res, 200, { token: t, device: device.id })
  }
  const device = deviceOf(req.headers.authorization)
  if (!device) return send(res, 401, NOT_PAIRED)
  answerTo.set(res, device)
  // Asked again just before what it asked is done, after any wait: a phone removed meanwhile does nothing.
  const stillPaired = () => devices.includes(device)
  if (!device.lastSeenAt || Date.now() - device.lastSeenAt > 60_000) {
    device.lastSeenAt = Date.now()
    saveDevices()
  }
  if (req.method === 'GET' && url === '/api/sessions') return send(res, 200, snapshotOf())
  // A phone may ask about a listed agent, never an arbitrary executable or path.
  if (req.method === 'GET' && url === '/api/agent' && hooks) {
    const id = new URL(req.url ?? '/', 'http://phone').searchParams.get('vendor')
    const shown = snapshotOf()
    const vendor = shown.start.agents.find((a) => a.id === id)?.id ?? shown.sessions.find((s) => s.vendor === id)?.vendor
    if (!vendor) return send(res, 400, { error: 'That agent or folder is not available.' })
    return send(res, 200, { missing: await hooks.agentMissing(vendor) })
  }
  if (req.method === 'GET' && url === '/api/start-options' && hooks) {
    const asked = new URL(req.url ?? '/', 'http://phone').searchParams
    const options = await hooks.startOptions(asked.get('vendor') ?? '', asked.get('folder') ?? '', asked.get('account') || undefined)
    return options ? send(res, 200, options) : send(res, 400, { error: 'That agent or folder is not available.' })
  }
  if (req.method === 'GET' && url === '/api/hand-off' && hooks) {
    const sessionId = new URL(req.url ?? '/', 'http://phone').searchParams.get('session') ?? ''
    return send(res, 200, { offers: /^[A-Za-z0-9_-]{1,80}$/.test(sessionId) ? await hooks.handOffOffers(sessionId) : [] })
  }
  if (req.method === 'GET' && url === '/api/last' && hooks) {
    const sessionId = new URL(req.url ?? '/', 'http://phone').searchParams.get('session') ?? ''
    // Only its end is shown (see turnAnswer.tsx), so only its end is sent.
    return send(res, 200, { text: /^[A-Za-z0-9_-]{1,80}$/.test(sessionId) ? (await hooks.lastAnswer(sessionId)).slice(-4000) : '' })
  }
  if ((req.method === 'GET' || req.method === 'POST') && url === '/api/terminal' && hooks) {
    const id = new URL(req.url ?? '/', 'http://phone').searchParams.get('session') ?? ''
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return send(res, 400, { error: 'Invalid session.' })
    if (req.method === 'POST') {
      const body = (await bodyFrom(device, req, 32 * 1024)) as { text?: unknown } | null
      if (!isMobileTerminalLine(body?.text)) return send(res, 400, { error: 'Expected one line of terminal text.' })
      return send(res, 200, { ok: hooks.sendTerminalLine(id, body.text) })
    }
    return send(res, 200, { text: await hooks.terminalScreen(id) })
  }
  // What a "/" or an "@" in a message box offers (the page filters it as the person types).
  if (req.method === 'GET' && url === '/api/composer' && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const kind = query.get('kind')
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || (kind !== 'commands' && kind !== 'files' && kind !== 'quick-commands')) return send(res, 400, { error: 'Not a list.' })
    return send(res, 200, { items: (await hooks.composerList(sessionId, kind)).slice(0, kind === 'files' ? COMPOSER_FILES_MOST : COMPOSER_COMMANDS_MOST) })
  }
  if (req.method === 'GET' && (url === '/api/read-folder' || url === '/api/read-file') && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const asksFile = url === '/api/read-file'
    const path = parseMobilePathAsk(query, asksFile)
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || path === null) return send(res, 400, { error: 'Not something a phone can ask.' })
    if (asksFile) return send(res, 200, { file: await hooks.readFile(sessionId, path, device.id) })
    const folder = await hooks.readFolder(sessionId, path, device.id)
    return send(res, 200, folder === 'apart' ? { folder: null, apart: true } : { folder })
  }
  if (req.method === 'POST' && url === '/api/commit' && hooks) {
    const body = (await bodyFrom(device, req, 64 * 1024)) as { session?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const asked = parseMobileCommit(body)
    if (!sessionId || !asked) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.commit(sessionId, asked.message, asked.stamp))
  }
  if ((req.method === 'GET' || req.method === 'POST') && url === '/api/git-push' && hooks) {
    const body = req.method === 'POST' ? ((await bodyFrom(device, req)) as { session?: unknown; stamp?: unknown } | null) : null
    const asked = body ? body.session : new URL(req.url ?? '/', 'http://phone').searchParams.get('session')
    const stamp = parsePushStamp(body?.stamp)
    if (typeof asked !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(asked) || (req.method === 'POST' && !stamp)) return send(res, 400, { error: 'Not something a phone can ask.' })
    if (stamp) return send(res, 200, await hooks.pushCommits(asked, stamp))
    const push = await hooks.push(asked)
    return send(res, 200, push === 'none' ? { push: null, none: true } : { push })
  }
  if (req.method === 'GET' && url === '/api/new-pull' && hooks) {
    const sessionId = new URL(req.url ?? '/', 'http://phone').searchParams.get('session') ?? ''
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId)) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.newPull(sessionId))
  }
  if (req.method === 'POST' && (url === '/api/new-pull' || url === '/api/new-pull-words') && hooks) {
    const body = (await bodyFrom(device, req, 256 * 1024)) as { session?: unknown; stamp?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const words = url === '/api/new-pull-words' ? parseNewPullStamp(body?.stamp) : null
    const asked = url === '/api/new-pull' ? parseMobileNewPull(body) : null
    if (!sessionId || (!words && !asked)) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, asked ? await hooks.makePull(sessionId, asked) : await hooks.pullWords(sessionId, words!))
  }
  if (req.method === 'GET' && url === '/api/git-push-arrived' && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const stamp = parsePushStamp(query.get('stamp'))
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || !stamp) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { arrived: await hooks.pushArrived(sessionId, stamp) })
  }
  if (req.method === 'GET' && url === '/api/changes' && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const file = parseMobileFileAsk(query)
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || file === null) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.changes(sessionId, file, device.id, query.get('pull') === 'anew'))
  }
  if (req.method === 'GET' && url === '/api/pr-activity' && hooks) {
    const sessionId = new URL(req.url ?? '/', 'http://phone').searchParams.get('session') ?? ''
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId)) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { activity: await hooks.prActivity(sessionId) })
  }
  if (req.method === 'GET' && url === '/api/pull' && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const number = parseMobilePullNumber(query.get('number'))
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || number === null) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.pull(sessionId, number))
  }
  if (req.method === 'POST' && url === '/api/pull' && hooks) {
    const body = (await bodyFrom(device, req)) as { session?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const asked = parseMobilePullAsk(body)
    if (!sessionId || !asked) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.pullAct(sessionId, asked))
  }
  if (req.method === 'POST' && url === '/api/pull-review' && hooks) {
    const body = (await bodyFrom(device, req, 64 * 1024)) as { session?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const asked = parseMobileReview(body)
    if (!sessionId || !asked) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.pullReview(sessionId, asked))
  }
  if (req.method === 'POST' && url === '/api/pr-comment' && hooks) {
    const body = (await bodyFrom(device, req, 64 * 1024)) as { session?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const asked = parseMobileComment(body)
    if (!sessionId || !asked) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.prComment(sessionId, asked))
  }
  // What this phone is called: said by the page each time it opens, and typed by the person in its settings.
  if (req.method === 'POST' && url === '/api/device') {
    const body = (await bodyFrom(device, req)) as { own?: unknown; given?: unknown } | null
    rename(device, body ?? {})
    return send(res, 200, { name: device.name })
  }
  // The phone leaves of its own: as removed from the computer.
  if (req.method === 'POST' && url === '/api/unpair') {
    send(res, 200, { ok: true })
    return removeMobileDevice(device.id)
  }
  // The key the page subscribes with, so only this computer can send to it.
  if (req.method === 'GET' && url === '/api/push') return send(res, 200, { key: (await pushKeysNow()).publicKey })
  if (req.method === 'POST' && url === '/api/push') {
    const body = (await bodyFrom(device, req)) as { subscription?: unknown; off?: unknown } | null
    if (body?.off === true) {
      // This address's subscription ends (the page turned it off); the others stay.
      const endpoint = (body.subscription as { endpoint?: unknown } | null)?.endpoint
      device.push = (device.push ?? []).filter((p) => p.endpoint !== endpoint)
    } else {
      const subscription = subscriptionOf(body?.subscription)
      if (!subscription) return send(res, 400, { error: 'Not a subscription.' })
      device.push = [...(device.push ?? []).filter((p) => p.endpoint !== subscription.endpoint), subscription].slice(-PUSH_PER_DEVICE)
    }
    if (!device.push.length) delete device.push
    saveDevices()
    return send(res, 200, { ok: true })
  }
  if (req.method === 'GET' && url === '/api/chat' && hooks) {
    // A session's chat: what it has so far (or since `from`), then each line as it comes, one JSON object a line.
    // `end=1`: only the end of a long one (`before`: where it starts). A page from before that asks
    // without it, and knows no way to the rest: it is given the whole, as it always was.
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const from = Number(query.get('from') ?? 0)
    const key = `phone:${device.id}:${++chatStreams}\n${sessionId}`
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    const ok = /^[A-Za-z0-9_-]{1,80}$/.test(sessionId) && hooks.watchChat(key, sessionId, Number.isSafeInteger(from) && from > 0 ? from : 0, query.get('end') === '1', (entries, reset, at, caughtUp, before) => {
      res.write(`${JSON.stringify({ kind: 'entries', entries, reset, at, caughtUp, before })}\n`)
    })
    if (!ok) {
      res.end(`${JSON.stringify({ kind: 'none' })}\n`)
      return
    }
    const alive = setInterval(() => res.write(`${JSON.stringify({ kind: 'alive' })}\n`), 25_000)
    const reader = {
      deviceId: device.id,
      // Once; the chat is let go before the answer ends, so nothing is written after it.
      end: () => {
        if (!chatReaders.delete(reader)) return
        clearInterval(alive)
        hooks?.unwatchChat(key)
        res.end()
      },
    }
    chatReaders.add(reader)
    req.on('close', reader.end)
    return
  }
  if (req.method === 'GET' && url === '/api/chat-older' && hooks) {
    const query = new URL(req.url ?? '/', 'http://phone').searchParams
    const sessionId = query.get('session') ?? ''
    const before = Number(query.get('before') ?? Number.NaN)
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || !Number.isSafeInteger(before) || before <= 0) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.olderChat(sessionId, query.get('conversation') ?? '', before))
  }
  if (req.method === 'POST' && url === '/api/chat-detail' && hooks) {
    const body = (await bodyFrom(device, req, 256 * 1024)) as { session?: unknown; conversation?: unknown; tools?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    if (!sessionId || typeof body?.conversation !== 'string' || !Array.isArray(body.tools)) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { entries: await hooks.chatDetail(sessionId, body.conversation, body.tools.filter((id): id is string => typeof id === 'string')) })
  }
  if (req.method === 'POST' && url === '/api/photo') {
    // A picture the phone has shrunk (see MOBILE_PHOTO_BYTES), saved as the chat saves a pasted image; the
    // phone is given an id to name it by in a message, never a path.
    const body = (await bodyFrom(device, req, 1024 * 1024)) as { mime?: unknown; data?: unknown } | null
    const data = typeof body?.data === 'string' ? Buffer.from(body.data, 'base64') : null
    if (!data || !pastedImageExtension(body?.mime)) return send(res, 400, { error: 'Not a picture the app takes.' })
    if (data.byteLength > MOBILE_PHOTO_BYTES) return send(res, 413, { error: 'The picture is too big.' })
    const path = dataDir ? saveAttachment(dataDir, new Uint8Array(data), body?.mime) : null
    if (!path) return send(res, 400, { error: 'Not a picture the app takes.' })
    const id = randomBytes(12).toString('base64url')
    photos.set(id, { path, at: Date.now(), image: true })
    // The oldest go first when there are too many.
    for (const old of [...photos.keys()].slice(0, Math.max(0, photos.size - PHOTOS_KEPT))) photos.delete(old)
    return send(res, 200, { ok: true, id })
  }
  if (req.method === 'POST' && url === '/api/file') {
    // A file the phone sends (see MOBILE_FILE_BYTES), kept beside the pasted images under a name made safe and
    // never run or opened; named in a message by an id like a photo, and never by a path.
    const body = (await bodyFrom(device, req, 1024 * 1024)) as { name?: unknown; data?: unknown } | null
    const data = typeof body?.data === 'string' ? Buffer.from(body.data, 'base64') : null
    if (!data || typeof body?.name !== 'string' || mobileFileProblem(body.name, data.byteLength) === 'type') return send(res, 400, { error: 'Not a file the app takes.' })
    if (data.byteLength > MOBILE_FILE_BYTES) return send(res, 413, { error: 'The file is too big.' })
    const name = mobileFileName(body.name)
    const path = dataDir ? saveFileAttachment(dataDir, new Uint8Array(data), name, MOBILE_FILE_BYTES) : null
    if (!path) return send(res, 400, { error: 'Not a file the app takes.' })
    const id = randomBytes(12).toString('base64url')
    photos.set(id, { path, at: Date.now(), image: isImageFile(name) })
    for (const old of [...photos.keys()].slice(0, Math.max(0, photos.size - PHOTOS_KEPT))) photos.delete(old)
    return send(res, 200, { ok: true, id })
  }
  if (req.method === 'POST' && url === '/api/act' && hooks) {
    const body = (await bodyFrom(device, req, 256 * 1024)) as { session?: unknown; act?: unknown; id?: unknown } | null
    const sessionId = typeof body?.session === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.session) ? body.session : ''
    const asked = parseMobileAct(body?.act)
    const id = body?.id
    if (!sessionId || !asked || (id !== undefined && (!isMessageId(id) || (asked.kind !== 'message' && asked.kind !== 'keys')))) return send(res, 400, { error: 'Not something a phone can ask.' })
    const { act: doAct } = hooks
    let photoGone = false
    const doIt = async (): Promise<boolean | 'unsure'> => {
      let act: MobileAct = asked
      if (asked.kind === 'message' && asked.photos?.length) {
        // The photos it names are the files the app saved; one that is gone (kept an hour) is not sent without it.
        const attachments = findPhotos(asked.photos)
        if (!attachments) {
          photoGone = true
          return false
        }
        act = { kind: 'message', text: asked.text, attachments }
      }
      if (act.kind === 'message') messagesFrom.fromPhone(sessionId, device.id)
      const done = await doAct(sessionId, act, stillPaired)
      // Sent: the photos are the message's now. Not sent, they are kept, so sending again is the same message.
      if (done === true && asked.kind === 'message') for (const photo of asked.photos ?? []) photos.delete(photo)
      return done
    }
    // A page from before messages had an ID sends none: done as it comes. A step of keys that answers a
    // card has one too (see keys-once), so one sent again after its answer was lost is not typed twice.
    const done = id === undefined ? await doIt() : await messagesOnce.send(device.id, id, sessionId, doIt)
    if (photoGone) return send(res, 200, { ok: false, error: 'A photo is no longer on the computer. Remove it and add it again.' })
    return send(res, 200, { ok: done === true || done === 'sent', ...(done === 'unsure' ? { unsure: true } : {}) })
  }
  // What became of a message whose answer did not reach the phone; one that has not come is not taken any more.
  if (req.method === 'POST' && url === '/api/message-settle' && hooks) {
    const body = (await bodyFrom(device, req)) as { session?: unknown; id?: unknown; ago?: unknown } | null
    if (typeof body?.session !== 'string' || !isMessageId(body.id) || typeof body.ago !== 'number' || !(body.ago >= 0)) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { outcome: await messagesOnce.settle(device.id, body.id, body.session, body.ago, device.createdAt) })
  }
  // Whether a message the phone kept while it was away may go by itself now, or why the person is to look first.
  if (req.method === 'POST' && url === '/api/message-waited' && hooks) {
    const body = (await bodyFrom(device, req)) as { session?: unknown; ago?: unknown; seen?: unknown } | null
    if (typeof body?.session !== 'string' || typeof body.ago !== 'number' || !(body.ago >= 0) || typeof body.seen !== 'number' || !(body.seen >= 0)) return send(res, 400, { error: 'Not something a phone can ask.' })
    const why = messagesFrom.mayGo(body.session, device.id, body.ago, body.seen, hooks.asksPerson(body.session))
    return send(res, 200, why ? { go: false, why } : { go: true })
  }
  if (req.method === 'POST' && url === '/api/read' && hooks) {
    const body = (await bodyFrom(device, req)) as { session?: unknown; since?: unknown } | null
    if (typeof body?.session !== 'string' || typeof body.since !== 'number') return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { ok: hooks.markRead(body.session, body.since) })
  }
  if (req.method === 'POST' && url === '/api/item-seen' && hooks) {
    const body = (await bodyFrom(device, req)) as { n?: unknown; at?: unknown } | null
    if (typeof body?.n !== 'number' || !Number.isInteger(body.n) || typeof body.at !== 'number') return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, { ok: hooks.itemSeen(body.n, body.at) })
  }
  if (req.method === 'POST' && url === '/api/item-done' && hooks) {
    const body = (await bodyFrom(device, req)) as { n?: unknown; at?: unknown } | null
    if (typeof body?.n !== 'number' || !Number.isInteger(body.n)) return send(res, 400, { error: 'Not something a phone can ask.' })
    const item = hooks.itemDone(body.n, typeof body.at === 'number' ? body.at : undefined)
    return send(res, 200, item ? { ok: true, item } : { ok: false })
  }
  if (req.method === 'POST' && url === '/api/item-act' && hooks) {
    const act = parseMobileItemAct(await bodyFrom(device, req, 256 * 1024))
    if (!act) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, hooks.itemAct(act))
  }
  if (req.method === 'POST' && url === '/api/new' && hooks) {
    const body = await bodyFrom(device, req, 256 * 1024)
    const start = parseMobileStart(body)
    // The ID of this start, from a page that asks again when the answer is lost.
    const { once } = (body ?? {}) as { once?: unknown }
    if (!start || (once !== undefined && !isMessageId(once))) return send(res, 400, { error: 'Not something a phone can start.' })
    const { startSession } = hooks
    const begin = () => startSession(start, stillPaired)
    return send(res, 200, await (once === undefined ? begin() : doneOnce.do(device.id, `start ${once}`, begin)))
  }
  // By POST, for the word looked for to be in no address.
  if (req.method === 'POST' && url === '/api/history' && hooks) {
    const asked = parseMobileHistoryAsk(await bodyFrom(device, req))
    if (!asked) return send(res, 400, { error: 'Not something a phone can ask.' })
    return send(res, 200, await hooks.history(asked))
  }
  if (req.method === 'POST' && (url === '/api/history-details' || url === '/api/history-resume') && hooks) {
    const one = parseMobileConversation(await bodyFrom(device, req))
    if (!one) return send(res, 400, { error: 'Not something a phone can ask.' })
    if (url === '/api/history-resume') return send(res, 200, await hooks.resumePast(one.vendor, one.id, stillPaired))
    return send(res, 200, { details: await hooks.pastDetails(one.vendor, one.id) })
  }
  if (req.method === 'POST' && url === '/api/answer' && hooks) {
    const body = (await bodyFrom(device, req, 64 * 1024)) as { id?: unknown; answer?: unknown } | null
    const answer = parseMobileAnswer(body?.answer)
    if (typeof body?.id !== 'string' || !answer) return send(res, 400, { error: 'Not an answer.' })
    return send(res, 200, { ok: hooks.answerApproval(body.id, answer) })
  }
  if (req.method === 'POST' && url === '/api/item-answer' && hooks) {
    const body = (await bodyFrom(device, req, 64 * 1024)) as { n?: unknown; answer?: unknown; at?: unknown } | null
    const answer = parseItemAnswer(body?.answer)
    if (typeof body?.n !== 'number' || !Number.isInteger(body.n) || !answer) return send(res, 400, { error: 'Not an answer.' })
    // The question's time names which of the item's questions it answers.
    const { n, at } = body
    if (typeof at !== 'number') return send(res, 200, await hooks.answerItem(n, answer))
    const { answerItem } = hooks
    return send(res, 200, await doneOnce.do(device.id, `item ${JSON.stringify([n, at, answer])}`, () => answerItem(n, answer, at)))
  }
  if (req.method === 'POST' && url === '/api/shown' && hooks) {
    const body = (await bodyFrom(device, req)) as { sessions?: unknown } | null
    const ids = Array.isArray(body?.sessions) ? body.sessions.filter((s): s is string => typeof s === 'string').slice(0, 64) : []
    hooks.chatsShown(device.id, ids)
    return send(res, 200, { ok: true })
  }
  if (req.method === 'GET' && url === '/api/events') {
    // One JSON object per line, each change as it happens.
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    const stream = { res, deviceId: device.id }
    streams.add(stream)
    lastSent = ''
    // The approvals open now; each new one, and each answered, comes as it happens.
    if (hooks) res.write(`${JSON.stringify({ kind: 'approvals', approvals: hooks.pendingApprovals() })}\n`)
    res.write(`${JSON.stringify({ kind: 'snapshot', snapshot: snapshotOf() })}\n`)
    const alive = setInterval(() => res.write(`${JSON.stringify({ kind: 'alive' })}\n`), 25_000)
    req.on('close', () => {
      clearInterval(alive)
      streams.delete(stream)
      // A phone gone shows no chat.
      if (![...streams].some((s) => s.deviceId === device.id)) hooks?.chatsShown(device.id, [])
    })
    return
  }
  return send(res, 404, { error: 'Not found' })
}

let onDevicesChanged: () => void = () => {}

/**
 * Where the paired phones are kept and the page is, read at the start (the phones are listed even
 * while it is closed), and what the phones are shown, worked out when it is needed.
 */
export function initMobile(options: {
  userData: string
  pageDir: string
  onDevices: () => void
  snapshot: () => MobileSnapshot
  hooks?: MobileHooks
  /** A test run: the Tailscale it has, in place of the real one. */
  testTailscale?: TailscaleState
  /** With testTailscale: how long its serve takes. */
  testServeMs?: number
}): void {
  testTailscale = options.testTailscale ? { state: options.testTailscale, serving: false, serveMs: options.testServeMs ?? 0 } : null
  devicesFile = join(options.userData, 'mobile-devices.json')
  servedFile = join(options.userData, 'mobile-served.json')
  messagesOnce = new PhoneMessagesOnce()
  doneOnce = new PhoneDoneOnce()
  pushKeysFile = join(options.userData, 'mobile-push.json')
  pushKeys = null
  pageDir = options.pageDir
  dataDir = options.userData
  photos.clear()
  onDevicesChanged = options.onDevices
  snapshotOf = options.snapshot
  if (removalUnsaved) clearTimeout(removalUnsaved)
  removalUnsaved = null
  hooks = options.hooks ?? null
  loadDevices()
}

/** Opens the phone's page on this computer (127.0.0.1) at `port` (0: any free one, for tests). */
export function startMobile(port: number): Promise<MobileStatus> {
  if (server) return Promise.resolve(mobileStatus())
  const options = { port }
  if (port) askedPort = port
  return new Promise((done) => {
    const s = createServer((req, res) => {
      cameTo.set(req, s)
      handle(req, res).catch((err) => {
        if (err instanceof PageClosed) res.destroy()
        else if (err instanceof PhoneRemoved) send(res, 401, NOT_PAIRED)
        else if (!res.headersSent) send(res, 500, { error: 'Something went wrong' })
        else res.end()
      })
    })
    s.on('error', (err: NodeJS.ErrnoException) => {
      server = null
      listening = { port: 0, error: err.code === 'EADDRINUSE' ? `Port ${options.port} is in use (another Oyakata?)` : err.message }
      // What holds the port is not this app.
      void unserveMobile(options.port)
      done(mobileStatus())
    })
    s.listen(options.port, '127.0.0.1', () => {
      server = s
      const address = s.address()
      listening = { port: typeof address === 'object' && address ? address.port : options.port, error: '' }
      void serveAgain()
      done(mobileStatus())
    })
  })
}

/** Closes the phone's page: open streams and connections end, and pairing codes go. */
export function stopMobile(): void {
  for (const { res } of streams) res.end()
  streams.clear()
  for (const reader of [...chatReaders]) reader.end()
  pairing = null
  server?.close()
  // With the connections there are, whatever they are in the middle of.
  server?.closeAllConnections()
  server = null
  listening = { port: 0, error: listening.error }
}

export function mobileStatus(): MobileStatus {
  return { open: server !== null, port: listening.port, ...(listening.error ? { error: listening.error } : {}), ...(removalUnsaved ? { removalUnsaved: true as const } : {}) }
}

/** An approval opened or answered: told to every phone following. */
export function mobileApproval(event: { kind: 'approval'; request: ApprovalRequest } | { kind: 'approval-cleared'; id: string; sessionId: string }): void {
  if (!streams.size) return
  const line = `${JSON.stringify(event)}\n`
  for (const { res } of streams) res.write(line)
}

/**
 * Something the phones are shown may have changed (the sessions, their status, what is unread):
 * while a phone follows, it is worked out a moment later (a burst of changes once) and sent when
 * it differs. With no phone following, nothing is done.
 */
export function mobileChanged(): void {
  if (!streams.size || changeTimer) return
  changeTimer = setTimeout(() => {
    changeTimer = null
    if (!streams.size) return
    const line = `${JSON.stringify({ kind: 'snapshot', snapshot: snapshotOf() })}\n`
    if (line === lastSent) return
    lastSent = line
    for (const { res } of streams) res.write(line)
  }, 300)
}

/** Who sends the phones' notifications, for the push services (a way to reach whoever runs the sender). */
const PUSH_SUBJECT = 'https://github.com/harady/oyakata'

/** The phone's "Your turn" total, including questions that have no session notification. */
function badgeCount(snapshot: MobileSnapshot): number {
  return phoneTurns(snapshot.sessions).length + (snapshot.asks?.length ?? 0) + (snapshot.done?.length ?? 0) + (snapshot.doneRest?.length ?? 0) + mobileItemsOnlyEnded(snapshot).length + (snapshot.merged?.length ?? 0)
}

/**
 * Tells each phone that asked to be told (see /api/push) that a session needs the person. A newer
 * note on the same session takes the place of one not yet delivered. A subscription its push
 * service says is gone is forgotten. Nothing is waited for, and a phone that cannot be reached is
 * left alone.
 */
export function mobilePush(note: { sessionId: string; title: string; body: string }): void {
  const to = devices.flatMap((d) => (d.push ?? []).map((subscription) => ({ device: d, subscription })))
  if (!to.length) return
  // With it, the sessions told of before that someone has looked at or answered since: their notes go.
  // Not told by themselves: a push that shows nothing has a price (an iPhone ends the subscription
  // after three, and Chrome shows words of its own).
  const snapshot = snapshotOf()
  const clear = phoneNotesDone(noted, snapshot.sessions, note.sessionId)
  noted.delete(note.sessionId)
  noted.add(note.sessionId)
  for (const id of [...noted].slice(0, Math.max(0, noted.size - NOTED_KEPT))) noted.delete(id)
  const clearItems = itemNotesDone(snapshot)
  const message = JSON.stringify({ session: note.sessionId, title: note.title, body: note.body, at: Date.now(), badge: badgeCount(snapshot), ...(clear.length ? { clear } : {}), ...(clearItems.length ? { clearItems } : {}) })
  pushToPhones(to, message, createHash('sha256').update(note.sessionId).digest('base64url').slice(0, 32))
}

/**
 * Tells each phone that asked to be told that an item asks the person something. Tapped, it opens
 * the page, where Your turn has the question (it names no session to open).
 */
export function mobilePushItem(note: { n: number; title: string; body: string }): void {
  const to = devices.flatMap((d) => (d.push ?? []).map((subscription) => ({ device: d, subscription })))
  if (!to.length) return
  const snapshot = snapshotOf()
  const clearItems = itemNotesDone(snapshot).filter((n) => n !== note.n)
  notedItems.add(note.n)
  const message = JSON.stringify({ item: note.n, title: note.title, body: note.body, at: Date.now(), badge: badgeCount(snapshot), ...(clearItems.length ? { clearItems } : {}) })
  pushToPhones(to, message, createHash('sha256').update(`item:${note.n}`).digest('base64url').slice(0, 32))
}

function pushToPhones(to: { device: Device; subscription: PushSubscriptionInfo }[], message: string, topic: string): void {
  void (async () => {
    const keys = await pushKeysNow()
    let gone = false
    await Promise.all(
      to.map(async ({ device, subscription }) => {
        try {
          const { headers, body } = await pushRequest(subscription, message, keys, { subject: PUSH_SUBJECT, topic })
          // The way the rest of the app goes out (see netRoute.ts).
          const { undici, dispatcher } = await undiciFor(subscription.endpoint)
          const res = await undici.fetch(subscription.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(15_000), dispatcher })
          if (!pushSubscriptionGone(res.status)) return
          device.push = (device.push ?? []).filter((p) => p.endpoint !== subscription.endpoint)
          if (!device.push.length) delete device.push
          gone = true
        } catch {
          // Not reached now; told again with the next note.
        }
      }),
    )
    if (gone) saveDevices()
  })()
}

/** A new pairing code (any older one stops working), for a QR code the phone reads. */
export function newPairing(): MobilePairing | null {
  if (!server) return null
  const code = randomBytes(16).toString('base64url')
  pairing = { codeHash: hash(code).toString('base64'), expiresAt: Date.now() + MOBILE_PAIR_MS, tries: 0 }
  return { code, expiresAt: pairing.expiresAt }
}

export function mobileDevices(): MobileDevice[] {
  const open = new Set([...streams].map((s) => s.deviceId))
  return devices.map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt, ...(d.lastSeenAt ? { lastSeenAt: d.lastSeenAt } : {}), ...(open.has(d.id) ? { connected: true as const } : {}) }))
}

function rename(device: Device, said: { own?: unknown; given?: unknown }): void {
  const next = renamedMobileDevice(device, said)
  if (!next) return
  device.name = next.name
  if (next.named) device.named = true
  else delete device.named
  saveDevices()
  onDevicesChanged()
}

/** The name typed on the computer for a paired phone. */
export function renameMobileDevice(id: string, name: string): void {
  const device = devices.find((d) => d.id === id)
  if (device && name.trim()) rename(device, { given: name })
}

/** Unpairs a phone: its token stops working at once, and its open stream ends. */
export function removeMobileDevice(id: string): void {
  devices = devices.filter((d) => d.id !== id)
  messagesOnce.removed(id)
  doneOnce.removed(id)
  saveRemoval()
  for (const stream of [...streams]) {
    if (stream.deviceId !== id) continue
    stream.res.end()
    streams.delete(stream)
  }
  for (const reader of [...chatReaders]) if (reader.deviceId === id) reader.end()
  onDevicesChanged()
}
