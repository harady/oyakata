// Past conversations on a phone: what it asks the computer for and what comes back. The phone names a
// conversation by its agent and ID; where its record is stays on the computer.

import { HISTORY_VENDORS, type HistoryVendor, type PastTurn } from './history.ts'
import { isSessionConversationId } from './resume.ts'

/** How many rows a phone asks for at first, and how many more each time. */
export const PHONE_HISTORY_FIRST = 32
export const PHONE_HISTORY_STEP = 100
/** The most rows a phone is sent. */
export const PHONE_HISTORY_MAX = 1000
/** The longest search a phone may ask for. */
export const HISTORY_WORD_MAX = 200
/** From how many letters the text of the conversations is searched too, as on the computer. */
export const HISTORY_TEXT_FROM = 2

export interface MobileHistoryAsk {
  /** What was typed: titles, folders and prompts are looked in; empty lists the latest. */
  word: string
  limit: number
  /** Look in the text of the conversations too: it takes seconds. */
  text?: true
  /** Ask the agents that keep their own list for it first: it takes a moment. */
  agents?: true
}

export interface MobilePastConversation {
  vendor: HistoryVendor
  id: string
  title: string
  /** The folder's name. */
  folder: string
  branch?: string
  /** The other machine it was had on. */
  machine?: string
  at: number
  /** The scheduled task whose run it is. */
  task?: string
  /** How deep it is under the conversation that started it. */
  depth?: number
  /** A session holds it: its chat is opened, never a second one of it. */
  open?: true
  /** Where its text has what was looked for, when nothing else of it has. */
  snippet?: string
}

export interface MobileHistory {
  rows: MobilePastConversation[]
  /** There are more to ask for. */
  more: boolean
  /** How the search of the text ended, when it did not reach the last conversation: `found` conversations have it by then. */
  stopped?: { why: 'matches' | 'time' | 'other'; found: number }
}

export interface MobilePastDetails {
  /** The whole folder. */
  folder: string
  /** Who can read it: this computer, or only the machine or the agent that keeps it. */
  kept: 'here' | 'machine' | 'agent'
  /** What of it could be read; absent when it could not, or is not kept here. */
  read?: { firstPrompt: string; turns: PastTurn[]; model?: string; messageCount?: number }
  /** Why it cannot be resumed from the phone, as said to the person. */
  not?: string
}

export type MobileResume = { ok: true; sessionId: string } | { ok: false; error: string; machine?: string }

export function parseMobileHistoryAsk(raw: unknown): MobileHistoryAsk | null {
  const { word, limit, text, agents } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (typeof word !== 'string' || word.length > HISTORY_WORD_MAX || typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) return null
  return { word: word.trim(), limit: Math.min(limit, PHONE_HISTORY_MAX), ...(text === true ? { text: true as const } : {}), ...(agents === true ? { agents: true as const } : {}) }
}

/** The conversation a phone names, or null when it names none. */
export function parseMobileConversation(raw: unknown): { vendor: HistoryVendor; id: string } | null {
  const { vendor, id } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const known = HISTORY_VENDORS.find((v) => v === vendor)
  return known && typeof id === 'string' && isSessionConversationId(known, id) ? { vendor: known, id } : null
}
