// The bridge between the renderer and the main process. The preload script
// exposes an object of this shape as `window.oyakata`.

import type { AgentHookEvent, VendorId } from '@oyakata/core'

export interface SpawnRequest {
  sessionId: string
  vendor: VendorId
  cwd: string
  /** Command to start inside the user's shell. Empty starts a plain shell. */
  command: string
  cols: number
  rows: number
  /** Codex: look for the conversation ID this fresh launch creates. */
  findVendorSession?: boolean
  /** Vendor conversation IDs that belong to other sessions. */
  takenVendorSessionIds?: string[]
}

/**
 * Where a session's status comes from: the vendor's hooks, an estimate from
 * terminal activity, or nothing (plain shells).
 */
export type StatusSource = 'hooks' | 'activity' | 'none'

/** A status hook reported by an agent running in a session. */
export interface AgentEvent extends AgentHookEvent {
  /** Empty when the hook names no session; then `vendorSessionId` identifies it. */
  sessionId: string
  /** The vendor's own session ID, when the event carries one. */
  vendorSessionId?: string
}

export interface OyakataApi {
  platform: string
  loadState(): Promise<unknown>
  saveState(state: unknown): Promise<void>
  pickFolder(): Promise<string | null>
  spawn(req: SpawnRequest): Promise<{ ok: true; statusSource: StatusSource } | { ok: false; error: string }>
  write(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onData(listener: (sessionId: string, data: string) => void): () => void
  onExit(listener: (sessionId: string, exitCode: number) => void): () => void
  onAgentEvent(listener: (event: AgentEvent) => void): () => void
  /** The vendor conversation ID of a session was found (Codex). */
  onVendorSession(listener: (sessionId: string, vendorSessionId: string) => void): () => void
}
