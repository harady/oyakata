// A push from a phone (see mobile.ts): what a session's folder has committed and not pushed, as the
// person is shown it before they press, and why nothing was sent. Where it goes and which branch is
// the computer's to say: a phone sends back only the stamp of what it was shown.

/** The most commits a phone lists. With more, they are pushed on the computer. */
export const PHONE_PUSH_MAX = 200

/** Why nothing is pushed, said so the page can say it in words. */
export type MobilePushWhy = 'changed' | 'diverged' | 'secret' | 'many' | 'busy' | 'git' | 'untrusted'

export interface MobilePush {
  /** Where origin is: `owner/name` on GitHub, or its address with no sign-in in it. */
  to: string
  branch: string
  /** Newest first. */
  commits: { id: string; subject: string }[]
  /** The repository's default branch: what is pushed is in it at once. */
  isDefault: boolean
  /** The folder, its branch, its last commit and origin, in a short word: sent back with the push. */
  stamp: string
  /** Submodules at a commit that, as far as the computer knows, is on no remote of theirs. */
  submodules?: string[]
  /** It cannot be pushed from a phone as it is. */
  why?: Extract<MobilePushWhy, 'diverged' | 'secret' | 'many'>
}

/** Whether what was sent is on origin's branch: 'unknown' while it is still being sent, or when origin could not be asked. */
export type MobilePushArrived = 'there' | 'missing' | 'unknown'

/** `unsure`: it was cut off, and origin did not say whether it has it. */
/** `url`: the page origin named for the branch's review, on its own host (see pushLink.ts). */
export type MobilePushResult = { ok: true; url?: string } | { ok: false; why: MobilePushWhy | 'unsure' }

export const mobilePushPath = (sessionId: string): string => `/api/git-push?session=${encodeURIComponent(sessionId)}`
export const mobilePushArrivedPath = (sessionId: string, stamp: string): string => `/api/git-push-arrived?session=${encodeURIComponent(sessionId)}&stamp=${encodeURIComponent(stamp)}`

/** The stamp as it came from a phone; null when it is not one. */
export const parsePushStamp = (raw: unknown): string | null => (typeof raw === 'string' && /^[0-9a-f]{20}$/.test(raw) ? raw : null)
