// Using one of the resets of its limits a Codex account holds, when the person presses for it in the
// usage list or above a chat Codex's limit stopped (and has said yes to the question that follows).
// Only the app's own windows ask for it: no agent, command or phone can.
//
// Codex's own `account/rateLimitResetCredit/consume` does it, through `codex app-server` started for a
// moment with the account's folder, as the usage is read (usage.ts). Each attempt carries a key of its
// own, which Codex uses to spend one reset however many times it is asked: pressed twice, or tried
// again after an answer that did not come, it is the same attempt, with the same key. Before it
// asks, the same app-server reads the account's usage again, and nothing is spent when that is not the
// account the reading shown was of, it holds no reset, or no limit is used up.

import { accountEnv, accountKey, offersReset, parseCodexRateLimits, parseResetCreditOutcome, sessionEnv, vendorById } from '@oyakata/core'
import type { ResetCreditAnswer } from '../shared/api'
import { isTestRun, runHidden } from './hiddenRun'
import { resetAttempts } from './resetAttempts'
import { codexAccountIdOf, keepCodexReading } from './usage'
import { accountHomes } from './vendorHome'

/** How long Codex is given for all of it. */
const TIMEOUT_MS = 30_000
/** How long Codex is given to end once its input is closed, before it is stopped. */
const END_WAIT_MS = 3_000

/** Whether `account` is one of Codex's here: the usual one (unset), or a folder a setting or a session names. */
export function isCodexAccount(account: unknown): account is string | undefined {
  if (account === undefined || account === null || account === '') return true
  return typeof account === 'string' && accountHomes().codex.some((folder) => accountKey(folder) === accountKey(account))
}

/** Uses one reset of `account` (unset: the usual one), started with `command`. */
export function spendCodexResetCredit(command: string, account?: string): Promise<ResetCreditAnswer> {
  // A test run asks only stand-ins, never Codex itself (see isTestRun).
  if (isTestRun() && command === vendorById('codex').command) return Promise.resolve('failed')
  return attempt(account || undefined, command)
}

const attempt = resetAttempts((key, again, account, command) => consumeOnce(command, account, key, again))

/**
 * One conversation with `codex app-server`: read, then spend one reset with `key`, then read again.
 * `again`: the attempt is tried again after an answer that did not come. Codex may have spent it then,
 * so it is asked whatever the reading says, and says what came of that attempt.
 */
function consumeOnce(command: string, account: string | undefined, key: string, again: boolean): Promise<ResetCreditAnswer | 'notAsked'> {
  const expected = codexAccountIdOf(account)
  return new Promise((resolve) => {
    const child = runHidden(`${command} app-server`, { input: true, env: { ...sessionEnv(process.env), ...accountEnv('codex', account) } })
    let exited = false
    child.onExit(() => {
      exited = true
    })
    let done = false
    let buf = ''
    /** Codex's answer to the reset, once it has given one: what is said, even if the reading after it does not come. */
    let outcome: ResetCreditAnswer | undefined
    /** Codex was asked to spend one: from then on, an answer that does not come may mean it did. */
    let asked = false
    const finish = (answer: ResetCreditAnswer) => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.end()
      setTimeout(() => {
        if (!exited) child.kill()
      }, END_WAIT_MS).unref()
      resolve(answer === 'failed' && !asked ? 'notAsked' : answer)
    }
    const timer = setTimeout(() => finish(outcome ?? 'failed'), TIMEOUT_MS)
    const send = (m: unknown) => {
      if (!done) child.write(`${JSON.stringify(m)}\n`)
    }
    child.onExit(() => finish(outcome ?? 'failed'))
    child.onData((data) => {
      buf += data.toString('utf8')
      if (buf.length > 4_000_000) return finish(outcome ?? 'failed')
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const text = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let msg: { id?: unknown; result?: unknown; error?: unknown }
        try {
          msg = JSON.parse(text)
        } catch {
          continue
        }
        if (msg.id === 1) {
          send({ method: 'initialized' })
          send({ id: 2, method: 'account/rateLimits/read' })
        } else if (msg.id === 2) {
          if (msg.error) return finish('failed')
          keepCodexReading(msg.result, account)
          const id = (msg.result as { accountId?: unknown } | undefined)?.accountId
          // Another account is signed in than the one the reading shown was of, or none was read yet.
          if (expected === undefined || (typeof id === 'string' && id ? id : null) !== expected) return finish('otherAccount')
          const now = parseCodexRateLimits(msg.result, null, Date.now())
          if (!again && !now.resetCredits) return finish('noCredit')
          if (!again && !offersReset(now, Date.now())) return finish('nothingToReset')
          asked = true
          send({ id: 3, method: 'account/rateLimitResetCredit/consume', params: { idempotencyKey: key } })
        } else if (msg.id === 3) {
          const said = msg.error ? null : parseResetCreditOutcome(msg.result)
          if (!said) return finish('failed')
          outcome = said
          send({ id: 4, method: 'account/rateLimits/read' })
        } else if (msg.id === 4) {
          if (!msg.error) keepCodexReading(msg.result, account)
          return finish(outcome ?? 'failed')
        }
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'oyakata', title: 'Oyakata', version: '0' } } })
  })
}
