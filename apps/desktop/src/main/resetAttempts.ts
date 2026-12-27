// One attempt at using a reset of Codex's limits at a time for each account, and the key Codex knows it by
// (see codexResetCredit.ts).

import { randomUUID } from 'node:crypto'
import { usageKey } from '@oyakata/core'
import type { ResetCreditAnswer } from '../shared/api'

/** How long an attempt that got no answer is tried again as the same one. Later, a press is a new attempt. */
export const ATTEMPT_KEPT_MS = 60 * 60_000

interface Attempt {
  key: string
  since: number
  running?: Promise<ResetCreditAnswer>
}

/**
 * One attempt at a time for each account: a press while one is on its way is that one. The key stays
 * for a try again until Codex has answered, or for ATTEMPT_KEPT_MS.
 */
export function resetAttempts(
  consume: (key: string, again: boolean, account: string | undefined, command: string) => Promise<ResetCreditAnswer | 'notAsked'>,
  now: () => number = Date.now,
  newKey: () => string = randomUUID,
): (account: string | undefined, command: string) => Promise<ResetCreditAnswer> {
  const attempts = new Map<string, Attempt>()
  return (account, command) => {
    const name = usageKey('codex', account)
    const was = attempts.get(name)
    if (was?.running) return was.running
    const attempt: Attempt = was && now() - was.since < ATTEMPT_KEPT_MS ? { key: was.key, since: was.since } : { key: newKey(), since: now() }
    attempts.set(name, attempt)
    const running = consume(attempt.key, attempt.key === was?.key, account, command)
      .catch((): ResetCreditAnswer => 'failed')
      .then((answer): ResetCreditAnswer => {
        // Not known whether it was spent: the next press tries the same attempt again.
        if (answer === 'failed') attempt.running = undefined
        // Codex was not asked to spend it (it could not be read first): the next press starts anew.
        else if (attempts.get(name) === attempt) attempts.delete(name)
        return answer === 'notAsked' ? 'failed' : answer
      })
    attempt.running = running
    return running
  }
}

