// Codex's sandbox on Windows, and the chats that wait for it. Codex keeps a workspace to reading until
// its sandbox is set up on the computer. The line above the message box of such a chat offers the
// set-up; Codex itself does it and keeps it in its own settings (`windowsSandbox/setupStart` of its
// app-server, checked with 0.180.0), only once a person presses for it. A Codex that runs already
// does not see it: each chat that waited is opened again once it is free (codexReopenForSandbox).
//
// Codex keeps its settings by its folder (CODEX_HOME), so an account of its own has a set-up of its own.

import type { CodexSandboxMode, CodexSandboxNeed } from '../shared/api'

/** Past it, a set-up that said nothing counts as one that failed: it can be tried again. */
export const SETUP_WAIT_MS = 10 * 60_000

interface Waiting { home: string; onlyAdmin: boolean }
interface Setup { phase: 'working' | 'failed' | 'done'; mode?: CodexSandboxMode; serial: number; by: string; at: number; timer?: ReturnType<typeof setTimeout> }

const waiting = new Map<string, Waiting>()
/** The last set-up asked for here, by Codex's folder. */
const setups = new Map<string, Setup>()
let serials = 0
let changed: () => void = () => {}

export function onCodexSandboxChange(listener: () => void): void {
  changed = listener
}

/** The chats that read only for want of the sandbox, each with how far its set-up is. */
export function codexSandboxNeeds(): Record<string, CodexSandboxNeed> {
  return Object.fromEntries([...waiting].map(([id, { home, onlyAdmin }]) => {
    const setup = setups.get(home)
    return [id, { ...(setup ? { phase: setup.phase, ...(setup.mode ? { mode: setup.mode } : {}), serial: setup.serial } : { phase: 'asks', serial: 0 }), ...(onlyAdmin ? { onlyAdmin: true } : {}) }]
  }))
}

/** `opened`: when the Codex that says so started, 0 for one taken up. One started after the set-up still lacks it: it is offered anew. */
export function codexSandboxNeeded(sessionId: string, home: string, opened: number, onlyAdmin: boolean): void {
  const setup = setups.get(home)
  if (setup?.phase === 'done' && opened > setup.at) setups.delete(home)
  waiting.set(sessionId, { home, onlyAdmin })
  changed()
}

export function codexSandboxNotNeeded(sessionId: string): void {
  if (waiting.delete(sessionId)) changed()
}

/** Whether the chat's sandbox was set up since its Codex started. */
export function codexSandboxDone(sessionId: string): boolean {
  const chat = waiting.get(sessionId)
  return !!chat && setups.get(chat.home)?.phase === 'done'
}

/** A person asked for the set-up, from this chat. False when it is not to begin: under way, done, or not needed. */
export function codexSandboxBegins(sessionId: string, mode: CodexSandboxMode, now = Date.now()): boolean {
  const chat = waiting.get(sessionId)
  if (!chat || (mode === 'unelevated' && chat.onlyAdmin)) return false
  const last = setups.get(chat.home)
  if (last && last.phase !== 'failed') return false
  const timer = setTimeout(() => ended(sessionId, false, 'no answer'), SETUP_WAIT_MS)
  timer.unref?.()
  setups.set(chat.home, { phase: 'working', mode, serial: ++serials, by: sessionId, at: now, timer })
  changed()
  return true
}

/**
 * Codex said how the set-up went; an answer that comes after it was given up counts too. False when none
 * was asked for from this chat here: it was before the app started again.
 */
export function codexSandboxEnded(sessionId: string, ok: boolean, error?: string, now = Date.now()): boolean {
  return ended(sessionId, ok, error, now)
}

/** The sandbox is set up, though nothing here saw it: before the app started again, or by another program. */
export function codexSandboxSetUp(home: string, now = Date.now()): void {
  const last = setups.get(home)
  if (last?.phase === 'done') return
  clearTimeout(last?.timer)
  setups.set(home, { phase: 'done', serial: last?.serial ?? ++serials, by: '', at: now })
  changed()
}

function ended(by: string, ok: boolean, error?: string, now = Date.now()): boolean {
  let asked = false
  for (const setup of setups.values()) {
    if (setup.by !== by) continue
    asked = true
    if (setup.phase === 'done' || (setup.phase === 'failed' && !ok)) continue
    clearTimeout(setup.timer)
    setup.phase = ok ? 'done' : 'failed'
    setup.at = now
    if (!ok) console.warn(`${by}: Codex did not set up its sandbox (${setup.mode}): ${(error ?? 'no reason given').slice(0, 300)}`)
    changed()
  }
  return asked
}

/** The chat's Codex ended or starts again: what it was setting up is not heard of any more. */
export function codexSandboxGone(sessionId: string): void {
  ended(sessionId, false, 'its Codex ended')
  codexSandboxNotNeeded(sessionId)
}
