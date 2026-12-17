import { createContext, useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { panesOf, sessionsInLayout, type Session, type Workbench } from '@oyakata/core'

// A parked chat stops following its file and its terminal returns to the usual pool.
export const WorkbenchHidden = createContext(false)

interface View {
  bench: Workbench
  host: HTMLDivElement
  content: ReactNode
}

// A detached host keeps the last layout intact without making its panes available
// to focus, keyboard navigation or document queries. Only one layout can be parked.
export function WorkbenchViews({ active, benches, elsewhere, sessions, children }: {
  active: Workbench
  benches: readonly Workbench[]
  elsewhere: ReadonlySet<string>
  sessions: ReadonlyMap<string, Session>
  children: ReactNode
}) {
  const committed = useRef<View[]>([])
  const [last, prior] = committed.current
  const same = last?.bench.id === active.id
  const host = committed.current.find((v) => v.bench.id === active.id)?.host ?? document.createElement('div')
  const current = { bench: active, host, content: children }
  const other = same ? prior : last
  const views = [current]
  if (other && !elsewhere.has(other.bench.id)) {
    // A terminal can be attached in only one pane. Keep editors, browser pages and
    // new session forms on their original mount and cleanup paths.
    const shown = new Set(sessionsInLayout(active.layout))
    const stored = benches.find((b) => b.id === other.bench.id)
    if (stored && !stored.asleep && stored.layout === other.bench.layout) {
      const reusable = panesOf(stored.layout).every(({ sessionId }) => {
        const session = sessionId && sessions.get(sessionId)
        return session && !session.draft && !session.archived && !shown.has(session.id)
      })
      if (reusable) views.push(other)
    }
  }
  useLayoutEffect(() => { committed.current = views })
  // Place the host before the panes run their layout effects, so they can measure themselves.
  const mount = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return
    host.className = 'workbench-layout'
    slot.replaceChildren(host)
  }, [host])
  return <>
    <div style={{ display: 'contents' }} ref={mount} />
    {views.map((v) => createPortal(
      <WorkbenchHidden.Provider value={v !== current}>{v.content}</WorkbenchHidden.Provider>,
      v.host,
      v.bench.id,
    ))}
  </>
}
