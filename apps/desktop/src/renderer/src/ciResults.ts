// The result CI has just reached for a session's pull request, shown as one line in its chat (see chat.tsx). It comes
// from the checks the app reads anyway, so GitHub is asked nothing more, and is kept only while the window is open.
// What makes the line and takes it away is in core/ciResult.ts.

import { useEffect, useState } from 'react'
import { watchCi, wroteSince, type ChatItem, type CiAnchor, type CiResult, type CiSeen, type PullRequest, type PullRequestCheck, type Session } from '@oyakata/core'
import { createListeners } from './listeners'

const results = new Map<string, CiResult>()
/** Where each session's conversation stood when its line was first shown. */
const anchors = new WeakMap<CiResult, CiAnchor>()
const listeners = createListeners()

/** Watches the checks of the sessions' pull requests and keeps the result a run of them comes to. */
export function useCiResultWatch(
  sessions: readonly Session[] | undefined,
  pullRequestOf: (session: Session) => PullRequest | undefined,
  checksOf: (session: Session) => readonly PullRequestCheck[] | undefined,
): void {
  const [seen] = useState(() => new Map<string, CiSeen>())
  useEffect(() => {
    let changed = false
    for (const s of sessions ?? []) {
      const line = results.get(s.id)
      const next = watchCi(seen.get(s.id), line, pullRequestOf(s), checksOf(s))
      if (next.seen) seen.set(s.id, next.seen)
      else seen.delete(s.id)
      if (next.line === line) continue
      if (next.line) results.set(s.id, next.line)
      else results.delete(s.id)
      changed = true
    }
    if (changed) listeners.tell()
  }, [sessions, pullRequestOf, checksOf, seen])
}

/**
 * The line to show in this session's chat, if there is one. `items` are the conversation's when they run to its end
 * (undefined while it is being read or an earlier part is shown instead): once the person has written since the line
 * first showed, it goes.
 */
export function useCiResult(sessionId: string, conversation: string, items: readonly ChatItem[] | undefined): CiResult | undefined {
  const [result, setResult] = useState(() => results.get(sessionId))
  useEffect(() => {
    const update = () => setResult(results.get(sessionId))
    update()
    return listeners.subscribe(update)
  }, [sessionId])
  useEffect(() => {
    if (!result || !items || results.get(sessionId) !== result) return
    const anchor = anchors.get(result)
    if (!anchor) anchors.set(result, { conversation, item: items.at(-1)?.id ?? '' })
    else if (wroteSince(items, anchor, conversation)) {
      results.delete(sessionId)
      listeners.tell()
    }
  }, [result, items, conversation, sessionId])
  return result
}
