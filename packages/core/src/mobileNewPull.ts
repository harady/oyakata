// Making the pull request of a session's branch from a phone: what the person is shown before they
// press, and what comes back. Which repository, branches and account it is of is the computer's to
// say; a phone sends the stamp of what it was shown, and the words.

/** A pull request that could be made. */
export interface MobileNewPull {
  /** Where: `owner/name` on GitHub. */
  to: string
  branch: string
  base: string
  /** Whom GitHub knows this computer as. */
  login: string
  /** What the title is at first, as on the computer. */
  title: string
  /** The session's agent can write the title and the description. */
  words?: true
  /** All of this, with the folder and its last commit, in a short word: sent back with the press. */
  stamp: string
}

/** One of the branch that is open already. */
export interface MobileOpenPull {
  number: number
  url: string
  title: string
}

export type MobileNewPullAnswer = { pull: MobileNewPull; open?: MobileOpenPull } | { error: string }

export interface MobileNewPullAsk {
  stamp: string
  title: string
  body: string
  draft: boolean
}

/** What is not as it was shown any more; `unread` when the computer cannot tell. */
export type MobileNewPullMoved = 'to' | 'branch' | 'commits' | 'base' | 'account' | 'unread'

/** `changed`: nothing was made. `unknown`: it may have been. */
export type MobileNewPullDone =
  | { ok: true; pull: MobileOpenPull }
  | { ok: false; why: 'changed'; moved: MobileNewPullMoved }
  | { ok: false; why: 'open'; open: MobileOpenPull }
  | { ok: false; why: 'unknown' }
  | { ok: false; why: 'refused'; error: string }

/** What an agent wrote for it: put in the boxes, posted by nobody but the person. */
export type MobileNewPullWords = { ok: true; title: string; body: string } | { ok: false; error: string }

export const PULL_TITLE_MAX = 256
export const PULL_BODY_MAX = 65_000

export const mobileNewPullPath = (sessionId: string): string => `/api/new-pull?session=${encodeURIComponent(sessionId)}`

export const parseNewPullStamp = (raw: unknown): string | null => (typeof raw === 'string' && /^[0-9a-f]{20}$/.test(raw) ? raw : null)

/** What a phone asked to be made, or null when it is nothing it can ask. */
export function parseMobileNewPull(raw: unknown): MobileNewPullAsk | null {
  const { stamp, title, body, draft } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const shown = parseNewPullStamp(stamp)
  if (!shown || typeof title !== 'string' || !title.trim() || title.length > PULL_TITLE_MAX || /[\r\n\0]/.test(title)) return null
  if (typeof body !== 'string' || body.length > PULL_BODY_MAX || body.includes('\0') || typeof draft !== 'boolean') return null
  return { stamp: shown, title: title.trim(), body, draft }
}
