// The result CI has just reached for a session's pull request, shown as one line in its chat (see CiResultLine in
// chat.tsx). It comes from the checks the app reads anyway, so GitHub is asked nothing more, and is kept only while
// the window is open. It goes once the conversation moves on (the next message) or checks start running again.

import { useEffect, useState } from 'react'
import { ciResultAfter, failingChecks, type PullRequest, type PullRequestCheck, type Session } from '@oyakata/core'
import { createListeners } from './listeners'

export interface CiResult {
  number: number
  url: string
  passed: boolean
  /** The checks that failed (none when it passed). */
  failed: string[]
  /** The last message of the person when the line first showed; a newer one takes the line away. */
  after?: string
}

const results = new Map<string, CiResult>()
const listeners = createListeners()

/** Watches the checks of the sessions' pull requests and keeps the result a run of them comes to. */
export function useCiResultWatch(
  sessions: readonly Session[] | undefined,
  pullRequestOf: (session: Session) => PullRequest | undefined,
  checksOf: (session: Session) => readonly PullRequestCheck[] | undefined,
): void {
  const [seen] = useState(() => new Map<string, readonly PullRequestCheck[]>())
  useEffect(() => {
    let changed = false
    for (const s of sessions ?? []) {
      const pr = pullRequestOf(s)
      const now = checksOf(s)
      if (!pr || !now) continue
      const key = `${s.id}\n${pr.number}`
      const before = seen.get(key)
      seen.set(key, now)
      const result = ciResultAfter(before, now)
      if (result) {
        results.set(s.id, { number: pr.number, url: pr.url, passed: result === 'pass', failed: failingChecks(now).map((c) => c.name) })
        changed = true
      } else if (now.some((c) => c.state === 'pending') && results.delete(s.id)) changed = true
    }
    if (changed) listeners.tell()
  }, [sessions, pullRequestOf, checksOf, seen])
}

/**
 * The line to show in this session's chat, if there is one. `lastMessage` is the person's latest message once the
 * conversation is read (undefined before): when it is no longer the one the line first showed after, the line goes.
 */
export function useCiResult(sessionId: string, lastMessage: string | undefined): CiResult | undefined {
  const [result, setResult] = useState(() => results.get(sessionId))
  useEffect(() => {
    const update = () => setResult(results.get(sessionId))
    update()
    return listeners.subscribe(update)
  }, [sessionId])
  useEffect(() => {
    if (!result || lastMessage === undefined) return
    if (result.after === undefined) result.after = lastMessage
    else if (result.after !== lastMessage && results.get(sessionId) === result) {
      results.delete(sessionId)
      listeners.tell()
    }
  }, [result, lastMessage, sessionId])
  return result
}
