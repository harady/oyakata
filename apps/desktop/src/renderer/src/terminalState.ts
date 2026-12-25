// The terminal pool's shared state: its sessions, its hidden element and the sources the app plugs in.
// Moved out of terminalPool.ts as it was; the sources are read through functions so any file can use them.
import type { AppSettings, MailNotNow, Session } from '@oyakata/core'
import type { Entry, FirstMessage, KnownVendorSession, MailHold } from './terminalTypes'
import { loadItem, saveItem } from './storage'

export const entries = new Map<string, Entry>()

let pool: HTMLDivElement | null = null

/** The hidden element that parked views live in, or null while none was made. */
export function currentPool(): HTMLDivElement | null {
  return pool
}

export function poolElement(): HTMLDivElement {
  if (!pool) {
    pool = document.createElement('div')
    pool.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;visibility:hidden'
    document.body.appendChild(pool)
  }
  return pool
}

let settingsSourceFn: () => AppSettings | undefined = () => undefined
let sessionsSourceFn: () => readonly Session[] = () => []
let knownVendorSessionsFn: () => KnownVendorSession[] = () => []

export function settingsSource(): AppSettings | undefined {
  return settingsSourceFn()
}
/** The app's sessions, for what one's start depends on (see planLaunch). */
export function sessionsSource(): readonly Session[] {
  return sessionsSourceFn()
}
export function knownVendorSessions(): KnownVendorSession[] {
  return knownVendorSessionsFn()
}

export function setSessionsSource(source: () => readonly Session[]): void {
  sessionsSourceFn = source
}

/** Tells the pool where the app settings are (the command each vendor starts with). */
export function setSettingsSource(source: () => AppSettings | undefined): void {
  settingsSourceFn = source
}

/** Tells the pool which vendor conversation ID each session has. */
export function setVendorSessionIdSource(source: () => KnownVendorSession[]): void {
  knownVendorSessionsFn = source
}

// ---- Input state: what was typed, pasted and sent into each terminal, and what waits to be.

/** When each session's input is free for the next message: the one before has had its Enter. */
export const inputFreeAt = new Map<string, number>()

/**
 * What was last pasted into each terminal for a message sent (see sendMessage), when Enter was
 * first pressed for it, and when last.
 */
export const entered = new Map<string, { text: string; since: number; at: number; /** Words the app wrote itself (asking to go on), not a person's. */ own: boolean }>()

// When something was last typed or sent into each terminal, so the app does not type
// over someone in the middle of writing there.
export const lastInputAt = new Map<string, number>()

/** Sessions whose terminal has words being put together with an IME. */
export const composing = new Set<string>()

/** What was typed in each terminal since the app last pasted a message there (see takeMailBack). */
export const typedAfterMail = new Map<string, string>()

export const mailHolds = new Map<string, MailHold>()

/** Why the last message from another session was not typed into each session, and when (see typeMail). */
export const mailNotTyped = new Map<string, { why: MailNotNow; at: number }>()

export const firstMessages = new Map<string, FirstMessage>()

/** Chats that did not start because their folder is not trusted yet. */
export const untrusted = new Set<string>()
/** Sessions that end as the session host is restarted, until each starts again: their first message waits for that. */
export const hostRestarting = new Set<string>()

/** The shell each Shell session's terminal was started with (changing the setting does not change a running one). One started before this was kept is not here: its shell is not known. */
const STARTED_SHELL_KEY = 'oyakata:started-shell:'
export const startedShells = new Map<string, string | undefined>()
/** Kept past a restart, one key a session (windows must not overwrite each other's): a terminal the session host kept running is taken over with the shell it has. */
export function rememberStartedShell(sessionId: string, file: string | undefined): void {
  startedShells.set(sessionId, file)
  // When it cannot be kept, the shell is not known after a restart.
  saveItem(STARTED_SHELL_KEY + sessionId, file ?? '')
}
/** The shell a Shell session's terminal was started with: undefined for the default one, null when it is not known. */
export function startedShellOf(sessionId: string): string | undefined | null {
  // What is kept comes first: the same session may be started again from another window.
  // When it cannot be read, what this window started is used.
  const kept = loadItem(STARTED_SHELL_KEY + sessionId)
  if (kept !== null) return kept || undefined
  return startedShells.has(sessionId) ? startedShells.get(sessionId) : null
}

// ---- Where each session stands: its terminal drawn, looked after here, held for its setup.

/** When each terminal last drew what its process printed. */
export const outputAt = new Map<string, number>()

/** Sessions that start once their new worktree's setup is done (see runSetup). */
export const held = new Set<string>()

/** Whether a session waits for its new worktree's setup before it starts. */
export function isHeld(sessionId: string): boolean {
  return held.has(sessionId)
}

/** The sessions whose terminal this window looks after (see onOwnedTerminals). */
let owned = new Set<string>()

/** The sessions this window looks after are now these (see onOwnedTerminals). */
export function setOwnedTerminals(ids: Iterable<string>): void {
  owned = new Set(ids)
}

/**
 * Whether this window does what is done to a session's terminal unasked (typing a name into the
 * agent, starting it again once its folder is back): when several windows draw it, only one does.
 */
export function looksAfter(sessionId: string): boolean {
  return owned.has(sessionId)
}

export function inputWithin(sessionId: string, ms: number): boolean {
  return Date.now() - (lastInputAt.get(sessionId) ?? 0) < ms
}

/** The folder each session was last started in: it may have been moved since its terminal was made. */
export const startedIn = new Map<string, string>()

