// Conversations had on another machine by sessions since removed. Their records stay on that
// machine, where the history does not look: listing them would mean connecting to it. So what the
// History tab needs to list and resume one is kept here, with the state, and nothing is asked of
// the machine until one is resumed. While a machine is connected, its own list of the conversations
// agents had there comes beside these (see pastConversationOn).

import type { PastConversation } from './history.ts'
import { isHistoryVendor } from './history.ts'
import type { AppState, Session, VendorId } from './index.ts'
import { isHere, parsePlace, placeText, type Machine } from './place.ts'
import { isCarriedRecord, isSessionConversationId, isValidVendorSessionId } from './resume.ts'

export interface FarConversation {
  /** Which one it is in the list: `far:<agent>:<conversation>`. Never the name of a file. */
  id: string
  vendor: PastConversation['vendor']
  /** The agent's own ID for it. */
  conversation: string
  /** The folder it was had in, with its machine (see place.ts). */
  cwd: string
  title: string
  createdAt: number
  updatedAt: number
  /** The file it is in there, when it was carried there (see Session.carried): read from it once resumed. */
  carried?: string
}

/** How many are kept: the newest. */
export const FAR_CONVERSATIONS_MAX = 200
const TITLE_MAX = 200
const PLACE_MAX = 4096

const idOf = (vendor: VendorId, conversation: string): string => `far:${vendor}:${conversation}`

/** Whether removing this session leaves a conversation on another machine that the history can resume. */
export function leavesFarConversation(session: Pick<Session, 'vendor' | 'cwd' | 'vendorSessionId' | 'clearedAt' | 'draft' | 'lastActiveAt'>): boolean {
  // Claude Code's ID is given before anything is said: one never at work has nothing to resume.
  return !session.draft && session.lastActiveAt !== undefined && !isHere(session.cwd) && isHistoryVendor(session.vendor) && isSessionConversationId(session.vendor, session.vendorSessionId) && !session.clearedAt
}

/** With the list as given: the newest of it, and no list when there are none. */
function withList(state: AppState, list: readonly FarConversation[]): AppState {
  const { farConversations: _was, ...rest } = state
  const kept = [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, FAR_CONVERSATIONS_MAX)
  return kept.length ? { ...rest, farConversations: kept } : rest
}

/** The state with the conversation of a session being removed kept for the history, when it is on another machine. */
export function keepFarConversation(state: AppState, session: Session): AppState {
  if (!leavesFarConversation(session) || !isHistoryVendor(session.vendor) || !session.vendorSessionId) return state
  const id = idOf(session.vendor, session.vendorSessionId)
  const kept: FarConversation = {
    id,
    vendor: session.vendor,
    conversation: session.vendorSessionId,
    cwd: session.cwd,
    title: session.title.slice(0, TITLE_MAX),
    createdAt: session.createdAt,
    updatedAt: session.lastActiveAt ?? session.createdAt,
    ...(session.carried ? { carried: session.carried } : {}),
  }
  return withList(state, [...(state.farConversations ?? []).filter((c) => c.id !== id), kept])
}

/** Takes one off the list. Its record on that machine is left as it is. */
export function forgetFarConversation(state: AppState, id: string): AppState {
  const list = state.farConversations ?? []
  return list.some((c) => c.id === id) ? withList(state, list.filter((c) => c.id !== id)) : state
}

/** Off the list once a session holds it again: the session is listed itself, and keeps it when it is removed. */
export function farConversationHeld(state: AppState, session: Pick<Session, 'vendor' | 'cwd' | 'vendorSessionId'>): AppState {
  return session.vendorSessionId && !isHere(session.cwd) ? forgetFarConversation(state, idOf(session.vendor, session.vendorSessionId)) : state
}

/** One as the history lists it. It has no file on this computer: its `file` only tells it apart (see pastHasRecord). */
const listed = (c: FarConversation): PastConversation => ({
  vendor: c.vendor,
  id: c.conversation,
  file: c.id,
  cwd: c.cwd,
  title: c.title,
  firstPrompt: '',
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  ...(c.carried ? { carried: c.carried } : {}),
})

/**
 * Past conversations with those kept of other machines, newest first. One its machine lists as well is
 * there once: under the name its session had, and with the file it was carried to.
 */
export function withFarConversations(list: readonly PastConversation[], far: readonly FarConversation[] | undefined): PastConversation[] {
  if (!far?.length) return [...list]
  const kept = new Map(far.map((c) => [c.id, c]))
  const both = list.map((c) => {
    const had = kept.get(c.file)
    if (!had) return c
    kept.delete(c.file)
    return { ...c, title: had.title, ...(had.carried ? { carried: had.carried } : {}) }
  })
  return [...both, ...[...kept.values()].map(listed)].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** A conversation as a machine lists it, for the history here; null for what no session could have. */
export function pastConversationOn(machine: Machine, raw: unknown): PastConversation | null {
  if (!raw || typeof raw !== 'object') return null
  const { vendor, id, cwd, branch, title, createdAt, updatedAt, scheduledTask, parent } = raw as Partial<Record<keyof PastConversation, unknown>>
  if (typeof cwd !== 'string' || !cwd) return null
  const [c] = parseFarConversations([{ vendor, conversation: id, cwd: placeText(machine, cwd), title, createdAt, updatedAt }])
  if (!c) return null
  const short = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= TITLE_MAX
  return { ...listed(c), ...(short(branch) ? { branch } : {}), ...(short(scheduledTask) ? { scheduledTask } : {}), ...(isValidVendorSessionId(parent) ? { parent } : {}) }
}

/** Whether a listed conversation is one kept of another machine. */
export const isFarConversation = (c: Pick<PastConversation, 'file'>): boolean => c.file.startsWith('far:')

/** Those saved, but for what is damaged. None in a state saved before they were kept. */
export function parseFarConversations(raw: unknown): FarConversation[] {
  if (!Array.isArray(raw)) return []
  const byId = new Map<string, FarConversation>()
  const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  for (const x of raw as unknown[]) {
    if (!x || typeof x !== 'object') continue
    const { vendor, conversation, cwd, title, createdAt, updatedAt, carried } = x as Partial<Record<keyof FarConversation, unknown>>
    // The ID ends up in a command, and the machine's name too: only what a session could have.
    if (typeof vendor !== 'string' || !isHistoryVendor(vendor as VendorId) || !isSessionConversationId(vendor as VendorId, conversation)) continue
    if (typeof cwd !== 'string' || cwd.length > PLACE_MAX || !parsePlace(cwd)?.machine || typeof title !== 'string' || !time(createdAt)) continue
    const id = idOf(vendor as VendorId, conversation)
    byId.set(id, { id, vendor: vendor as FarConversation['vendor'], conversation, cwd, title: title.slice(0, TITLE_MAX), createdAt, updatedAt: time(updatedAt) ? updatedAt : createdAt, ...(vendor === 'claude' && isCarriedRecord(carried) ? { carried } : {}) })
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, FAR_CONVERSATIONS_MAX)
}
