// When Enter answers "Yes" to a permission card (see approveWithEnter.ts, which reads the page and
// hears the key). Every condition is here. All those of `mayAllow` must have held together for
// STEADY_MS, with the card the same and in the same place, before a press counts; the press itself
// is judged by `plainPress`. Whatever is not known to be fine is not fine.

import type { ApprovalRequest } from '@oyakata/core'
import { shownAsked, shownWords } from '../../shared/shownText.ts'

/** How long a card stays as it is, in view and with nothing else going on, before Enter answers it. */
export const STEADY_MS = 500

/** Said where a detail is not all there (see the DETAIL_LIMITs of core). */
const CUT = /^…(?: \(\d+ more characters\))?$/m

/** A space that looks like the usual one and is not. */
const LIKE_A_SPACE = /[^\S\n\t \u3000]/

/** Whether the card's words stand on it as they were sent, no letter shown as its code. */
const readsAsSent = (request: ApprovalRequest): boolean =>
  [request.toolName, request.summary, request.detail].every((text) => shownAsked(request.toolName, text) === text && !LIKE_A_SPACE.test(text))
    && [request.subagent ?? '', request.reason ?? ''].every((text) => shownWords(text) === text)

/** All that a request answered by Enter may have. One with anything else on it asks for more, or is of a kind not looked at yet. */
const KNOWN: ReadonlySet<string> = new Set<keyof ApprovalRequest>(['id', 'sessionId', 'subagent', 'toolName', 'summary', 'file', 'inFolder', 'detail', 'reason', 'timeoutMs', 'inBackground', 'diffFrom',
  'suggestions', 'followingApprovals', 'plainYes', 'canExplainDenial', 'waitsForChat', 'viaStream', 'answerInTerminal'])

/**
 * Whether "Yes" on this card allows this one thing, once, and the card says all of it. Anything wider,
 * and anything the card does not show whole, is answered with the pointer.
 */
export function onceAndWhole(request: ApprovalRequest): boolean {
  return request.plainYes === true && !request.answerInTerminal && Object.entries(request).every(([key, value]) => value === undefined || KNOWN.has(key))
    && !CUT.test(request.detail) && readsAsSent(request)
}

/** What the page shows around a card, as it is now. */
export interface Scene {
  /** See onceAndWhole. */
  onceAndWhole: boolean
  /** The card shows its Yes: not the field for a reason, nor the list of requests. */
  offersYes: boolean
  /** An answer is on its way, or Enter has answered this card before. */
  answered: boolean
  /** The window is hidden, or the keyboard is in another one. */
  away: boolean
  /** The card and its Yes are on screen with nothing over them. */
  inView: boolean
  /** Each part of the card that scrolls has been seen from its start to its end. */
  seenToEnd: boolean
  /** A menu, a list, a dialog or a palette is open. */
  openOver: boolean
  /** Another card in the same chat asks something. */
  asksMore: boolean
  /** Nothing typed (a space counts), attached or quoted, nor a message on its way, in this chat's box or any other field under the conversation. */
  nothingWritten: boolean
  /** An input method is putting a word together. */
  composing: boolean
  /** Where the keyboard is: this chat's message box, its conversation, nowhere, or anywhere else. */
  keyboard: 'box' | 'conversation' | 'nowhere' | 'elsewhere'
  /** The box has the keyboard only on loan (see typingToComposer.ts). */
  lent: boolean
  /** What had the keyboard went away, and the person has pressed nothing since (see keysWaitForPress), wherever the keyboard is now. */
  waitsForPress: boolean
  /** Ctrl+Enter sends, so Enter in the box starts a new line. */
  enterIsNewLine: boolean
  /** The cards that ask something, on screen in this window. */
  cardsShown: number
}

export function mayAllow(s: Scene): boolean {
  if (!s.onceAndWhole || !s.offersYes || s.answered) return false
  if (s.away || !s.inView || !s.seenToEnd || s.openOver || s.asksMore) return false
  if (!s.nothingWritten || s.composing || s.waitsForPress) return false
  if (s.keyboard === 'box') return !s.lent && !s.enterIsNewLine
  if (s.keyboard === 'conversation') return true
  return s.keyboard === 'nowhere' && s.cardsShown === 1
}

/** A single press of Enter alone, made by the person. `held`: the key has not been let go since an earlier press. */
export function plainPress(e: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'isComposing' | 'keyCode' | 'defaultPrevented' | 'isTrusted'>, held: boolean): boolean {
  return e.key === 'Enter' && e.isTrusted && !held && !e.repeat && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
    && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented
}

/** Since when everything has been fine, without a break. */
export class Steady {
  #since: number | null = null
  #what = ''

  /** `what`: the card's words and place. A change of either starts the count again. */
  see(fine: boolean, what: string, now: number): void {
    if (!fine) this.#since = null
    else if (this.#since === null || what !== this.#what) this.#since = now
    this.#what = what
  }

  /** Counts from the start again. */
  again(): void {
    this.#since = null
  }

  /** How long until Enter counts: 0 once it does, null while something is not fine. */
  left(now: number): number | null {
    return this.#since === null ? null : Math.max(0, this.#since + STEADY_MS - now)
  }
}
