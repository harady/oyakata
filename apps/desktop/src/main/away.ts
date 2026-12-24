// Whether the person is away from the computer: then a session in front of nobody is not looked at,
// however plainly its window shows it (see viewers.ts). Asked when it matters, never watched by a clock.

/** With the mouse and the keyboard left alone this long, the person is away. A locked screen says so at once. */
export const AWAY_SECONDS = 180

export interface Presence {
  /** The system's word, for a threshold of AWAY_SECONDS. */
  state: 'active' | 'idle' | 'locked' | 'unknown'
  /** How long the system says nothing was touched, in seconds. */
  idleSeconds: number
  /** How long ago the person last used a window of the app. */
  sinceInputMs: number
}

/**
 * Where the system cannot tell (some Linux desktops: it answers `unknown`, or that something was
 * touched just now, always), it goes by the app's own windows: a phone is rather told once too often.
 */
export function isAway({ state, idleSeconds, sinceInputMs }: Presence, platform: string = process.platform): boolean {
  if (state === 'locked' || state === 'idle') return true
  if (state === 'active' && (idleSeconds > 0 || platform !== 'linux')) return false
  return sinceInputMs >= AWAY_SECONDS * 1000
}
