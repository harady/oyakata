// The past conversations as a phone finds, reads and resumes them: those of the History tab, in its
// order. A phone is given rows and never a file's place, and asks by agent and ID.

import {
  folderName, HISTORY_VENDORS, isFarConversation, nestPastConversations, parsePlace, pastConversationMatches, pastHasRecord, resumePastConversation,
  sessionOfConversation, takeOutOfArchive, vendorCommand, vendorEnv, accountOfFolder, withFarConversations, withSessionNames, sessionNames, botSessionTest, isHere, HISTORY_TEXT_FROM,
  type AppState, type HistoryVendor, type MobileHistory, type MobileHistoryAsk, type MobilePastConversation, type MobilePastDetails, type MobileResume, type PastConversation, type VendorId,
} from '@oyakata/core'
import { HISTORY_MAX } from '../shared/api'
import { askAgentConversations } from './acpHistory'
import { listBots } from './bots'
import { claudeOpenElsewhere } from './claudeOpenElsewhere'
import { conversationGone } from './conversationGone'
import { folderTrusted } from './folderTrust'
import { listPastConversations, pastConversationDetails, searchPastConversations } from './history'
import { missingFolders, worktreeOf } from './worktrees'

const NOT_ON_PHONE = 'This conversation cannot be opened on the phone. Open it from History on your computer.'
const FOLDER_GONE = 'Its folder is not there.'
const NOT_THERE = 'This conversation is not there any more.'

/** The agents whose chat a phone can read (see phoneChatOf): one of another would open on nothing. */
const phoneReads = (vendor: VendorId): boolean => vendor === 'claude' || vendor === 'codex'

const held = (state: AppState, c: Pick<PastConversation, 'vendor' | 'id'>) => sessionOfConversation(state, c.vendor, c.id)

function rowOf(state: AppState, c: PastConversation, depth: number, snippet?: string): MobilePastConversation {
  const session = held(state, c)
  const machine = isFarConversation(c) ? parsePlace(c.cwd)?.machine?.name : undefined
  return {
    vendor: c.vendor,
    id: c.id,
    title: c.title,
    folder: folderName(c.cwd),
    at: c.updatedAt,
    ...(c.branch ? { branch: c.branch } : {}),
    ...(machine ? { machine } : {}),
    ...(c.scheduledTask ? { task: c.scheduledTask } : {}),
    ...(depth ? { depth } : {}),
    ...(session && !session.archived ? { open: true as const } : {}),
    ...(snippet ? { snippet } : {}),
  }
}

/** The latest conversations, or those a word finds; as the History tab lists them. */
export async function phoneHistory(asked: MobileHistoryAsk, stateNow: () => AppState | null): Promise<MobileHistory> {
  const { word, limit } = asked
  if (asked.agents) await askAgentConversations(HISTORY_VENDORS, false).catch(() => false)
  // A word is looked for in all there are: one half a year old is found as the newest are.
  const list = await listPastConversations(word ? HISTORY_MAX : limit, false, HISTORY_VENDORS, word ? 'phone' : undefined)
  const text = word.length >= HISTORY_TEXT_FROM && asked.text ? await searchPastConversations(word, HISTORY_VENDORS, 'phone') : null
  const snippets = new Map(text?.matches.map((m) => [m.file, m.snippet]))
  const state = stateNow()
  if (!state) return { rows: [], more: false }
  const all = withSessionNames(withFarConversations(list.conversations, state.farConversations), sessionNames(state.sessions, botSessionTest(listBots(), process.platform))).filter((c) => pastConversationMatches(c, word) || snippets.has(c.file))
  const shown = word ? all.slice(0, limit) : all
  const row = (c: PastConversation, depth = 0) => rowOf(state, c, depth, pastConversationMatches(c, word) ? undefined : snippets.get(c.file))
  // Runs of scheduled tasks are a group of their own, unless a word is looking for them.
  const [runs, people] = word ? [[], shown] : [shown.filter((c) => c.scheduledTask), shown.filter((c) => !c.scheduledTask)]
  return {
    rows: [...nestPastConversations(people).map(({ c, depth }) => row(c, depth)), ...runs.map((c) => row(c))],
    more: word ? all.length > limit : list.more,
    ...(text && !text.complete ? { stopped: { why: text.stopped ?? ('other' as const), found: snippets.size } } : {}),
  }
}

/** A conversation the phone names, as the list has it now; null when it is in it no more. */
async function find(state: AppState, vendor: HistoryVendor, id: string): Promise<PastConversation | null> {
  const same = (c: PastConversation) => c.vendor === vendor && c.id === id
  const { conversations } = await listPastConversations(HISTORY_MAX, false, HISTORY_VENDORS)
  const found = withFarConversations(conversations, state.farConversations).find(same)
  return found ? withSessionNames([found], sessionNames(state.sessions, botSessionTest(listBots(), process.platform)))[0]! : null
}

/** What a phone shows of a conversation opened in the list; null when it is in the list no more. */
export async function phonePastDetails(state: AppState, vendor: HistoryVendor, id: string): Promise<MobilePastDetails | null> {
  const c = await find(state, vendor, id)
  if (!c) return null
  const recorded = pastHasRecord(c)
  const details = recorded ? await pastConversationDetails(c.file, c.vendor) : null
  const session = held(state, c)
  const not = session && !session.archived ? undefined : !phoneReads(vendor) ? NOT_ON_PHONE : details?.folderThere === false ? FOLDER_GONE : undefined
  return {
    folder: parsePlace(c.cwd)?.path ?? c.cwd,
    kept: recorded ? 'here' : isFarConversation(c) ? 'machine' : 'agent',
    ...(details ? { read: { firstPrompt: details.firstPrompt, turns: details.turns, ...(details.model ? { model: details.model } : {}), ...(details.messageCount === undefined ? {} : { messageCount: details.messageCount }) } } : {}),
    ...(not ? { not } : {}),
  }
}

export interface PhoneResumeParts {
  state: () => AppState | null
  /** Whether the phone lists this session: one it does not cannot be opened there. */
  listed: (sessionId: string) => boolean
  /** Reaches the machine of a folder: why nothing can be started there, or null. */
  there: (state: AppState, cwd: string, vendor: VendorId) => Promise<string | null>
  /** Keeps what `change` makes of the state as it is by then, and tells the windows. */
  change: (change: (state: AppState) => AppState) => void
  stillPaired: () => boolean
}

/**
 * Goes on with a conversation: the session that holds it, or a new one whose agent starts with the
 * person's next message. What would stop it on the computer, or ask the person something there, is
 * looked at first; with nobody at the computer to ask, it is said instead and nothing is changed.
 */
export async function phoneResume(vendor: HistoryVendor, id: string, parts: PhoneResumeParts): Promise<MobileResume> {
  const refused = (error: string, cwd?: string): MobileResume => {
    const machine = cwd && parsePlace(cwd)?.machine?.name
    return { ok: false, error, ...(machine ? { machine } : {}) }
  }
  const open = (state: AppState | null): MobileResume | null => {
    const session = state && sessionOfConversation(state, vendor, id)
    if (!session || session.archived) return null
    return parts.listed(session.id) ? { ok: true, sessionId: session.id } : refused(NOT_ON_PHONE)
  }
  const before = parts.state()
  if (!before) return refused(NOT_THERE)
  const shown = open(before)
  if (shown) return shown
  if (!phoneReads(vendor)) return refused(NOT_ON_PHONE)
  const put = sessionOfConversation(before, vendor, id)
  const found = await find(before, vendor, id)
  // One put away is gone on with where its session works, as on the computer.
  const cwd = put?.cwd ?? found?.cwd
  if (!cwd) return refused(NOT_THERE)
  const command = vendorCommand(before.settings, vendor)
  if (isHere(cwd)) {
    if ((await missingFolders([cwd])).length) return refused(FOLDER_GONE)
    const account = put ? put.account : accountOfFolder(before.settings, vendor, found?.accountFolder)
    if (!(await folderTrusted(before.settings, vendor, cwd, vendorEnv(before.settings, vendor, account)))) return refused('Its folder is not trusted yet. Resume this conversation on your computer first.')
    if (await conversationGone(vendor, id, command)) return refused(NOT_THERE)
    if (vendor === 'claude' && (await claudeOpenElsewhere(id).catch(() => false))) return refused('Another app or a terminal has this conversation open. Close it there first.')
  } else {
    const why = await parts.there(before, cwd, vendor)
    if (why) return refused(why, cwd)
  }
  const worktree = put ? null : await worktreeOf(cwd).catch(() => null)
  if (!parts.stillPaired()) return refused('This phone is not paired any more.')
  // Nothing is waited for from here on: pressed twice, the second finds the session of the first.
  const now = parts.state()
  const meanwhile = open(now)
  if (meanwhile) return meanwhile
  // The one put away was removed meanwhile: its folder was looked at, and the record may be of another.
  if (put && now && !sessionOfConversation(now, vendor, id)) return phoneResume(vendor, id, parts)
  let sessionId = ''
  parts.change((state) => {
    const again = sessionOfConversation(state, vendor, id)
    if (again) {
      sessionId = again.id
      return takeOutOfArchive(state, [again.id])
    }
    const made = found && resumePastConversation(state, { ...found, ...(worktree ? { worktree } : {}) })
    if (!made) return state
    sessionId = made.session.id
    return made.state
  })
  return sessionId ? { ok: true, sessionId } : refused(NOT_THERE)
}
