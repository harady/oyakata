// An agent's sign-in that no longer works: told by its hooks or its stream, and renewed with
// the agent's own sign-in, which it runs itself. The app never sees the account's keys.

import type { AgentHookEvent } from './status.ts'
import { offersUpdate } from './cliUpdate.ts'
import type { Session, VendorId } from './index.ts'
import { sameAccountFolder } from './accounts.ts'
import { machineKey } from './place.ts'
import { vendorById } from './vendors.ts'

export type SignInNeed = 'expired' | 'signing-in' | 'signed-in'

interface Notice {
  vendor: VendorId
  machine: string | null
  folder?: string
  state: SignInNeed
}

/** The sessions whose sign-in there is something to say about, by session ID. */
export type SignInNeeds = Readonly<Record<string, Notice>>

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
 * The states after a session's news. One sign-in serves the same account on the same machine: once the
 * person has signed in, or one of them works again, the others that failed are told they may go
 * on. The same object when nothing changes.
 */
export function signInAfter(all: SignInNeeds, session: Pick<Session, 'id' | 'vendor' | 'cwd' | 'account'>, news: SignInNews): SignInNeeds {
  const { id: sessionId, vendor } = session
  const mine = all[sessionId]
  if (!mine && news === 'tried-again') return all
  const machine = machineKey(session.cwd)?.toLowerCase() ?? null
  const folder = session.account?.folder
  const shares = (s: Notice) => s.vendor === vendor && s.machine === machine && sameAccountFolder(s.folder, folder)
  if (news === 'failed' || news === 'signing-in') {
    const state = news === 'failed' ? 'expired' : 'signing-in'
    return mine?.state === state && shares(mine) ? all : { ...all, [sessionId]: { vendor, machine, folder, state } }
  }
  const next: Record<string, Notice> = { ...all }
  let changed = false
  if (news !== 'tried-again') {
    for (const [id, s] of Object.entries(all)) {
      if (s.state === 'signed-in' || !shares(s)) continue
      next[id] = { ...s, state: 'signed-in' }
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
  if (vendor === 'claude') return `${command} auth login`
  if (vendor === 'codex') return `${command} login`
  return vendorById(vendor).chat?.signIn?.(command) ?? null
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

/**
 * Whether a shell's screen shows `command` run at its prompt and nothing since: the same prompt,
 * bare, at the end. False where that cannot be told (something still runs, something else was typed
 * or run, the screen was cleared, or the prompt changes).
 */
export function onlyRan(lines: readonly string[], command: string): boolean {
  const shown = lines.map((l) => l.trim()).filter(Boolean)
  const typed = shown.find((l) => l.endsWith(command) && l.length > command.length)
  const prompt = typed?.slice(0, -command.length).trim()
  if (!prompt) return false
  return shown.at(-1) === prompt && shown.filter((l) => l.startsWith(prompt)).length === 2
}
