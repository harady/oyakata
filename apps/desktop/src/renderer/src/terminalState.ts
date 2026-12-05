// The terminal pool's shared state: its sessions, its hidden element and the sources the app plugs in.
// Moved out of terminalPool.ts as it was; the sources are read through functions so any file can use them.
import type { AppSettings, Session } from '@oyakata/core'
import type { Entry, KnownVendorSession } from './terminalTypes'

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
