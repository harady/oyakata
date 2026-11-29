// When the app pressed Esc in an agent to send a queued message now, per session. The agent
// records that as an interruption; with these times the chat tells it from one the user
// caused, and shows the message as sent now instead (see core steeredIn). Kept in this
// window's storage, so the conversation reads the same after a restart.

import { useEffect, useState } from 'react'

const KEY = 'oyakata.steeredAt'
/** The latest times kept for each session. */
const KEEP = 50
const listeners = new Set<() => void>()

function read(): Record<string, number[]> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number[]>) : {}
  } catch {
    return {}
  }
}

/**
 * How long a time is kept. Older conversations then show the interruptions as recorded; and
 * a session that is gone takes nothing with it beyond this.
 */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000

/** Notes that the app pressed Esc in this session's agent to steer a message in, now. */
export function recordSteer(sessionId: string): void {
  const now = Date.now()
  const all = read()
  all[sessionId] = [...(all[sessionId] ?? []), now].slice(-KEEP)
  // Times past keeping, in any session, are dropped, and so are sessions left with none.
  for (const [id, times] of Object.entries(all)) {
    const kept = Array.isArray(times) ? times.filter((t) => typeof t === 'number' && now - t < KEEP_MS) : []
    if (kept.length) all[id] = kept
    else delete all[id]
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Storage can be full or unavailable: the time is then not kept, and that interruption
    // shows as recorded once the app has restarted.
  }
  for (const listener of listeners) listener()
}

function timesFor(sessionId: string): number[] {
  const times = read()[sessionId]
  return Array.isArray(times) ? times.filter((t) => typeof t === 'number') : []
}

/** The times the app steered this session's agent, kept up to date. */
export function useSteerTimes(sessionId: string): number[] {
  const [times, setTimes] = useState(() => timesFor(sessionId))
  useEffect(() => {
    setTimes(timesFor(sessionId))
    const update = () => setTimes(timesFor(sessionId))
    listeners.add(update)
    return () => {
      listeners.delete(update)
    }
  }, [sessionId])
  return times
}
