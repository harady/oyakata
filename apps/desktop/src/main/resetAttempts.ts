// The attempts at using a reset of Codex's limits, and the key Codex knows each by (see
// codexResetCredit.ts). When in doubt, nothing is spent: an attempt Codex was asked for is tried
// again only as itself, with its key, until Codex has said what came of it.

import { randomUUID } from 'node:crypto'
import { usageKey } from '@oyakata/core'
import type { ResetCreditAnswer } from '../shared/api'

/** What one conversation with Codex came to: 'notAsked' when it could not get as far as asking. */
export type ConsumeSaid = ResetCreditAnswer | 'notAsked'

/** The attempts Codex was asked for and has not answered, by account folder and account: kept on disk. */
export type KeptAttempts = Record<string, { key: string; account?: string; who: string }>

interface Attempt {
  key: string
  account?: string
  who: string
  /** Codex was asked to spend it once at least: it may have, so it stays until Codex says what came of it. */
  asked: boolean
  running?: Promise<ResetCreditAnswer>
}

/**
 * One attempt at a time for each account folder and each account Codex names in it (`who`, from
 * when the question was opened). A press while one is on its way is that one; a press for another
 * account is its own. `consume` calls `asking` just before it asks Codex to spend one: from then the
 * attempt is kept, here and in `kept`, until Codex answers it. `again`: a try again, which goes on
 * only with an attempt kept for that account, and starts none ('otherAccount' when there is none).
 */
export function resetAttempts(
  consume: (key: string, again: boolean, account: string | undefined, command: string, who: string, asking: () => void) => Promise<ConsumeSaid>,
  newKey: () => string = randomUUID,
  kept?: { load: () => KeptAttempts; save: (all: KeptAttempts) => void },
): (account: string | undefined, command: string, who: string, again?: boolean) => Promise<ResetCreditAnswer> {
  let attempts: Map<string, Attempt> | undefined
  const all = () => {
    if (!attempts) {
      attempts = new Map()
      try {
        for (const [name, a] of Object.entries(kept?.load() ?? {})) {
          if (a && typeof a.key === 'string' && typeof a.who === 'string') attempts.set(name, { key: a.key, who: a.who, asked: true, ...(typeof a.account === 'string' ? { account: a.account } : {}) })
        }
      } catch {
        // None kept.
      }
    }
    return attempts
  }
  const save = () => {
    if (!kept) return
    const out: KeptAttempts = {}
    for (const [name, a] of all()) if (a.asked) out[name] = { key: a.key, who: a.who, ...(a.account ? { account: a.account } : {}) }
    try {
      kept.save(out)
    } catch {
      // Kept in memory still.
    }
  }
  return (account, command, who, again = false) => {
    const name = `${usageKey('codex', account)}\n${who}`
    const was = all().get(name)
    if (was?.running) return was.running
    // A try again with no attempt of this account to go on with: it was another's, so none is used.
    if (again && !was?.asked) return Promise.resolve('otherAccount')
    const attempt: Attempt = was ?? { key: newKey(), who, asked: false, ...(account ? { account } : {}) }
    all().set(name, attempt)
    const asking = () => {
      if (attempt.asked) return
      attempt.asked = true
      save()
    }
    const running = consume(attempt.key, attempt.asked, account, command, who, asking)
      .catch((): ConsumeSaid => 'failed')
      .then((said): ResetCreditAnswer => {
        attempt.running = undefined
        if (said === 'failed') {
          // Not known whether it was spent: the next press for this account tries it again.
          asking()
        } else if ((said === 'notAsked' || said === 'otherAccount') && attempt.asked) {
          // Not asked this time, but before: it may still have been spent, so it stays.
        } else {
          all().delete(name)
          if (attempt.asked) save()
        }
        // Not asked this time: with an attempt asked before, it may still have been spent, so it is tried again as itself.
        return said === 'notAsked' ? (attempt.asked ? 'failed' : 'notRead') : said
      })
    attempt.running = running
    return running
  }
}
