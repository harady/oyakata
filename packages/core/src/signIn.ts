// An agent's sign-in that no longer works: told by its hooks or its stream, and renewed with
// the agent's own sign-in, which it runs itself. The app never sees the account's keys.

import type { AgentHookEvent } from './status.ts'
import { offersUpdate } from './cliUpdate.ts'
import type { VendorId } from './index.ts'
import { vendorById } from './vendors.ts'

export type SignInNeed = 'expired' | 'signing-in' | 'signed-in'

/** The sessions whose sign-in there is something to say about, by session ID. */
export type SignInNeeds = Readonly<Record<string, { vendor: VendorId; state: SignInNeed }>>

/**
 * What happened to a session's sign-in: a turn `failed` on it, one `worked`, the person is
 * `signing-in` or has `signed-in`, or the session was written to again (`tried-again`).
 */
export type SignInNews = 'failed' | 'signing-in' | 'signed-in' | 'worked' | 'tried-again'

/** What a hook event says about its session's sign-in; null when it says nothing. */
export function signInNews(event: AgentHookEvent): SignInNews | null {
  // Claude Code names why a turn failed.
  if (event.name === 'StopFailure') return event.error === 'authentication_failed' ? 'failed' : null
  if (event.name === 'Stop') return 'worked'
  if (event.name === 'UserPromptSubmit') return 'tried-again'
  return null
}

/**
 * The states after a session's news. One sign-in serves all of an agent's sessions: once the
 * person has signed in, or one of them works again, the others that failed are told they may go
 * on. The same object when nothing changes.
 */
export function signInAfter(all: SignInNeeds, sessionId: string, vendor: VendorId, news: SignInNews): SignInNeeds {
  const mine = all[sessionId]
  if (news === 'failed' || news === 'signing-in') {
    const state = news === 'failed' ? 'expired' : 'signing-in'
    return mine?.state === state ? all : { ...all, [sessionId]: { vendor, state } }
  }
  const next: Record<string, { vendor: VendorId; state: SignInNeed }> = { ...all }
  let changed = false
  if (news !== 'tried-again') {
    for (const [id, s] of Object.entries(all)) {
      if (s.vendor !== vendor || s.state === 'signed-in') continue
      next[id] = { vendor, state: 'signed-in' }
      changed = true
    }
  }
  // A session that works, or is written to again, has nothing left to be said about it.
  if (news !== 'signed-in' && mine) {
    delete next[sessionId]
    changed = true
  }
  return changed ? next : all
}

/** The agent's own command that signs in, in a terminal; null for an agent not offered one. */
export function signInCommand(vendor: VendorId, command: string): string | null {
  if (vendor === 'goose') return `${command} configure`
  // Its terminal command is `kiro-cli chat --tui`, which signing in does not take.
  if (vendor === 'kiro') return 'kiro-cli login'
  if (vendor === 'claude' || vendor === 'opencode' || vendor === 'auggie' || vendor === 'kilo') return `${command} auth login`
  if (vendor === 'codex' || vendor === 'copilot' || vendor === 'kimi') return `${command} login`
  if (vendor === 'cline') return `${command} auth`
  return null
}

export type SetupStep = 'install' | 'sign-in' | 'update'

/**
 * What to type in a terminal for a step of setting an agent up, or null where there is nothing:
 * the vendor's own installer, or its sign-in started with the command the agent is set to run.
 * An agent with no sign-in command of its own asks for it when it is started.
 */
export function setupLine(vendor: VendorId, step: SetupStep, platform: string, command: string): string | null {
  const { install, signIn } = vendorById(vendor)
  if (step === 'install') return (platform === 'win32' ? install?.windows : install?.others) ?? null
  if (step === 'update') return offersUpdate(vendor) && command && !/[\x00-\x1f\x7f]/.test(command) ? `${command} update` : null
  return signInCommand(vendor, command) ?? (signIn ? command : null)
}

/** How many times a terminal's screen says a sign-in went through. */
export function signedInShown(lines: readonly string[]): number {
  return lines.filter((l) => /\b(?:login successful|successfully logged in)\b/i.test(l)).length
}
