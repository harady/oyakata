// Using one of the resets of its limits a Codex account holds, when the person presses for it in the
// usage list or above a chat Codex's limit stopped (and has said yes to the question that follows).
// Only the app's own windows ask for it: no agent, command or phone can. When in doubt, nothing is
// spent.
//
// Codex's own `account/rateLimitResetCredit/consume` does it, through `codex app-server` started for a
// moment with the account's folder, as the usage is read (usage.ts). Each attempt carries a key of its
// own, which Codex uses to spend one reset however many times it is asked: pressed twice, or tried
// again after an answer that did not come, it is the same attempt, with the same key (resetAttempts.ts).
// The question names who was signed in when it opened; the same app-server reads who is signed in
// now, and the usage, and nothing is spent when that is someone else or cannot be told, or (a first
// try) it holds no reset or no limit is used up.

import { StringDecoder } from 'node:string_decoder'
import { join } from 'node:path'
import { accountEnv, accountKey, offersReset, parseCodexRateLimits, parseResetCreditOutcome, sessionEnv, vendorById } from '@oyakata/core'
import type { ResetCreditAnswer } from '../shared/api'
import { readJsonKeepingUnreadable, writeFileInPlaceSync } from './fileInPlace'
import { isTestRun, runHidden } from './hiddenRun'
import { resetAttempts, type ConsumeSaid, type KeptAttempts } from './resetAttempts'
import { codexWhoOf, codexWhoRead, keepCodexReading, usageFolder } from './usage'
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

/** Who was signed in to Codex with `account` at its last reading, for the question to hold; null when that cannot be told. */
export function codexResetWho(account?: string): string | null {
  return codexWhoRead(account || undefined) ?? null
}

/**
 * Uses one reset of `account` (unset: the usual one), started with `command`, for `who` (from when the
 * question opened). `again`: a try again, which only goes on with an attempt of `who` already asked.
 */
export function spendCodexResetCredit(command: string, account: string | undefined, who: unknown, again?: unknown): Promise<ResetCreditAnswer> {
  // A test run asks only stand-ins, never Codex itself (see isTestRun).
  if (isTestRun() && command === vendorById('codex').command) return Promise.resolve('failed')
  // Who the question was for cannot be told: nothing is spent.
  if (typeof who !== 'string' || !who) return Promise.resolve('otherAccount')
  return attempt(account || undefined, command, who, again === true)
}

/** The attempts waiting for Codex's answer, kept so that one goes on as itself after the app starts again. */
const keptFile = () => (usageFolder() ? join(usageFolder(), 'codex-reset-attempts.json') : '')

const attempt = resetAttempts(
  (key, again, account, command, who, asking) => consumeOnce(command, account, key, again, who, asking),
  undefined,
  {
    load: () => {
      const file = keptFile()
      const raw = file ? readJsonKeepingUnreadable(file) : null
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as KeptAttempts) : {}
    },
    save: (all) => {
      const file = keptFile()
      if (file) writeFileInPlaceSync(file, JSON.stringify(all), { backup: false })
    },
  },
)

/**
 * One conversation with `codex app-server`: read who is signed in and the usage, then spend one reset
 * with `key`, then read again. `again`: Codex was asked for this attempt before, and may have spent
 * it, so it is asked whatever the usage says, and says what came of that attempt. `asking` is called just
 * before Codex is asked to spend it, so the attempt is kept even if the app ends before the answer.
 */
function consumeOnce(command: string, account: string | undefined, key: string, again: boolean, who: string, asking: () => void): Promise<ConsumeSaid> {
  return new Promise((resolve) => {
    const child = runHidden(`${command} app-server`, { input: true, env: { ...sessionEnv(process.env), ...accountEnv('codex', account) } })
    let exited = false
    child.onExit(() => {
      exited = true
    })
    let done = false
    let buf = ''
    let signIn: unknown = undefined
    let limits: unknown = undefined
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
    /** Both read: spend one, if it is for the one signed in now and, on a first try, there is one to spend and a limit used up. */
    const decide = () => {
      if (signIn === undefined || limits === undefined) return
      if (signIn === null || limits === null) return finish('failed')
      keepCodexReading(limits, account, signIn)
      const now = codexWhoOf(limits, signIn)
      if (now === null || now !== who) return finish('otherAccount')
      const reading = parseCodexRateLimits(limits, signIn, Date.now())
      if (!again && !reading.resetCredits) return finish('noCredit')
      if (!again && !offersReset(reading, Date.now())) return finish('nothingToReset')
      asked = true
      asking()
      send({ id: 3, method: 'account/rateLimitResetCredit/consume', params: { idempotencyKey: key } })
    }
    const text = new StringDecoder('utf8')
    child.onData((data) => {
      buf += text.write(data)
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
          send({ id: 5, method: 'account/read', params: {} })
          send({ id: 2, method: 'account/rateLimits/read' })
        } else if (msg.id === 5 && signIn === undefined) {
          signIn = msg.error ? null : (msg.result ?? null)
          decide()
        } else if (msg.id === 2 && limits === undefined) {
          limits = msg.error ? null : (msg.result ?? null)
          decide()
        } else if (msg.id === 3) {
          const said = msg.error ? null : parseResetCreditOutcome(msg.result)
          if (!said) return finish('failed')
          outcome = said
          send({ id: 4, method: 'account/rateLimits/read' })
        } else if (msg.id === 4) {
          if (!msg.error) keepCodexReading(msg.result, account, signIn)
          return finish(outcome ?? 'failed')
        }
      }
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'oyakata', title: 'Oyakata', version: '0' } } })
  })
}
