// A line over a session for each scheduled task whose prompt waits for it: words not sent yet are in
// its input box, or its agent is not free for another reason (see holdTaskPrompt in the main process).

import { useSyncExternalStore } from 'react'
import { t } from './i18n'

type Waiting = Awaited<ReturnType<typeof window.oyakata.waitingTaskPrompts>>
let waiting: Waiting = []
const listeners = new Set<() => void>()
let stop: (() => void) | null = null

function load(): void {
  void window.oyakata.waitingTaskPrompts().then((now) => {
    waiting = now
    for (const l of listeners) l()
  }, () => {})
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!stop) {
    stop = window.oyakata.onWaitingTaskPromptsChanged(load)
    load()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stop?.()
    stop = null
  }
}

export function WaitingTaskBar({ sessionId }: { sessionId: string }) {
  const all = useSyncExternalStore(subscribe, () => waiting)
  return all.filter((one) => one.sessionId === sessionId).map((one) => (
    <div key={one.taskId} className="sign-in-bar usage-limit waiting-task" role="status">
      <span>{t(one.draft ? 'There is unsent text in the input box, so the scheduled task “{name}” waits to be sent.' : 'The scheduled task “{name}” is sent once this session is free.', { name: one.name })}</span>
      <button className="mini" onClick={() => void window.oyakata.cancelWaitingTaskPrompt(one.taskId)}>{t('Cancel this run')}</button>
    </div>
  ))
}
