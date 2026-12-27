import type { AppState } from './index.ts'

/** A flagged request: `from` is the model that flagged it, `to` the one the conversation goes on with. */
export interface ModelNote {
  at: number
  /** The conversation it happened in. */
  conversation: string
  from: string
  to?: string
}

const KEPT = 20

const isModel = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200

export function cleanModelNotes(raw: unknown): ModelNote[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const notes = raw.flatMap((n: Partial<ModelNote> | null): ModelNote[] => {
    if (!n || typeof n.at !== 'number' || !Number.isFinite(n.at) || !isModel(n.conversation) || !isModel(n.from)) return []
    return [{ at: n.at, conversation: n.conversation, from: n.from, ...(isModel(n.to) ? { to: n.to } : {}) }]
  }).slice(-KEPT)
  return notes.length ? notes : undefined
}

/**
 * Keeps the note with its session, and has the session go on with the model it was moved to, as
 * the agent does: its chip names it and a restart starts with it. Other sessions keep theirs.
 */
export function noteModelFlagged(state: AppState, sessionId: string, from: string, to: string | undefined, at: number): AppState {
  return { ...state, sessions: state.sessions.map((s) => {
    if (s.id !== sessionId || !s.vendorSessionId) return s
    const note: ModelNote = { at, conversation: s.vendorSessionId, from, ...(to ? { to } : {}) }
    return { ...s, modelNotes: [...(s.modelNotes ?? []), note].slice(-KEPT), ...(to ? { launch: { ...s.launch, model: to } } : {}) }
  }) }
}
