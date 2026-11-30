// Oyakata on a phone: a small page the app serves, opened in the phone's
// browser and kept on its home screen. It shows the sessions, and (next) a
// session's chat to read and answer. The app serves it on this computer only
// (127.0.0.1); the phone reaches it through Tailscale (`tailscale serve`),
// which gives it HTTPS and keeps it inside the user's own tailnet. A phone is
// paired once, with a code shown as a QR code, and then holds a token of its own.
//
// This is what the page is sent, and the rules the app holds it to.

import { folderName, hasChatView, vendorById, type AppState, type VendorId } from './index.ts'
import type { SessionStatus } from './status.ts'

/** The port the app serves the phone's page on, on this computer only (a build in development uses the next one). */
export const MOBILE_PORT = 7832

/** How long a pairing code works, once shown. */
export const MOBILE_PAIR_MS = 10 * 60_000

/** A session as the phone lists it. */
export interface MobileSession {
  id: string
  title: string
  vendor: VendorId
  /** The agent's name, as the app shows it. */
  agent: string
  folder: string
  status: SessionStatus
  unread: boolean
  /** Whether it has a chat the phone can show (the others are only listed). */
  hasChat: boolean
}

/** What the phone is sent: the sessions to list, and the language to speak. */
export interface MobileSnapshot {
  sessions: MobileSession[]
  language: 'en' | 'ja'
}

/** The sessions a phone lists: those not put away, last active first. */
export function mobileSnapshot(state: AppState, statusOf: (sessionId: string) => SessionStatus, language: 'en' | 'ja'): MobileSnapshot {
  const sessions = state.sessions
    .filter((s) => !s.draft && !s.archived)
    .sort((a, b) => (b.lastActiveAt ?? b.createdAt) - (a.lastActiveAt ?? a.createdAt))
    .map(
      (s): MobileSession => ({
        id: s.id,
        title: s.title,
        vendor: s.vendor,
        agent: vendorById(s.vendor).label,
        folder: folderName(s.cwd),
        status: statusOf(s.id),
        unread: Boolean(s.unread),
        hasChat: hasChatView(s.vendor),
      }),
    )
  return { sessions, language }
}

/** A paired phone's name, from what it says it is: short, one line. */
export function mobileDeviceName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return text.slice(0, 60) || 'Phone'
}

/**
 * Whether a request that came through Tailscale may be taken: only from the person this
 * computer belongs to, as Tailscale names them (`Tailscale-User-Login`), so others in the same
 * tailnet are not let in. A request with no such name came from this computer itself.
 */
export function tailscaleCallerAllowed(callerLogin: string | undefined, ownerLogin: string | null): boolean {
  if (callerLogin === undefined) return true
  return ownerLogin !== null && callerLogin.toLowerCase() === ownerLogin.toLowerCase()
}
