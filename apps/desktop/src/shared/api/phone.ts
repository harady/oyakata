// The part of the bridge (see ../api.ts) that is about the phone's page, its pairing and the ways to reach it.

import type { MailNotNow, MobileAct, SessionCommandAct, SessionLimit, SessionMailAct } from '@oyakata/core'

/** The phone's page: open or not, and on which port of this computer (see main/mobile.ts). */
export interface MobileStatus {
  open: boolean
  port: number
  error?: string
  /** A phone's removal could not be saved yet; it is tried again until it is. */
  removalUnsaved?: true
}

/** What Tailscale has on this computer, for reaching the phone's page (see mobile.ts in main). */
export interface TailscaleState {
  installed: boolean
  running?: boolean
  /** This computer's name in the tailnet (`name.tailnet.ts.net`). */
  host?: string
  /** The person this computer belongs to, as Tailscale names them. */
  ownerLogin?: string
  /** Whether the tailnet gives HTTPS certificates (turned on once, in Tailscale's admin console). */
  httpsReady?: boolean
  /** The page's address, while Tailscale serves it. */
  url?: string
}

/**
 * The phone's way in through a relay (see main/relay.ts): whether one is set up on this computer,
 * the connection to it, how many phones are connected through it, and what the QR code needs to
 * reach this computer there while connected.
 */
export interface RelayStatus {
  configured: boolean
  state: 'off' | 'connecting' | 'connected' | 'error'
  error?: string
  phones: number
  invite?: { relay: string; pcId: string; key: string }
}

/** A pairing code, for the QR code a phone reads (once, before it expires). */
export interface MobilePairing {
  code: string
  expiresAt: number
}

/** A phone paired with this computer. */
export interface MobileDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt?: number
  /** Its page is open and connected now. */
  connected?: boolean
}

/** What the window can ask for and is told of the phone's page, its pairing and the ways to reach it. */
export interface PhoneApi {
  /** Opens or closes the phone's page (see MobileStatus). */
  mobileOpen(open: boolean): Promise<MobileStatus>
  /**
   * What this window is to do in sessions' terminals (taken once), and each done: what a phone
   * asked, and messages from other sessions to type in (`oyakata session send`).
   */
  phoneActs(): Promise<{ n: number; sessionId: string; act: MobileAct | SessionMailAct | SessionCommandAct }[]>
  /**
   * Whether a phone's act was done; for a message from another session not typed in, why (see
   * typeMail); 'unsure' for one typed into Claude Code's input box as it works, never seen sent.
   */
  phoneActDone(n: number, ok: boolean | 'unsure', why?: MailNotNow): void
  /** The message a phone started a session with did not go: its agent ended, or was not ready in time. */
  phoneMessageNotSent(sessionId: string): void
  /** The usage limit a chat is at as this window has it, for the phones; null once it has none. */
  limitSaid(sessionId: string, limit: SessionLimit | null): void
  /** Called when a phone has asked this window for something (see phoneActs). */
  onPhoneActsWaiting(listener: () => void): () => void
  mobileStatus(): Promise<MobileStatus>
  tailscaleState(): Promise<TailscaleState>
  /** Serves the phone's page through Tailscale (in the tailnet only), or stops. */
  tailscaleServe(on: boolean): Promise<{ ok: boolean; error?: string }>
  /** A new pairing code; null while the page is closed. */
  mobilePair(): Promise<MobilePairing | null>
  mobileDevices(): Promise<MobileDevice[]>
  removeMobileDevice(id: string): Promise<void>
  renameMobileDevice(id: string, name: string): Promise<void>
  /** Called when a phone is paired or removed. */
  onMobileDevices(listener: () => void): () => void
  relayStatus(): Promise<RelayStatus>
  /** Turns the relay on or off (kept in the settings); connected while the phone's page is open. */
  relayUse(on: boolean): Promise<RelayStatus>
  /** Called when the relay connects or goes, or a phone does through it. */
  onRelayStatus(listener: (status: RelayStatus) => void): () => void
}
