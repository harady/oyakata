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

/** Notes that the app pressed Esc in this session's agent to steer a message in, now. */
export function recordSteer(sessionId: string): void {
  const all = read()
  all[sessionId] = [...(all[sessionId] ?? []), Date.now()].slice(-KEEP)
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Storage can be full or unavailable; the time is then kept only in this list.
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
