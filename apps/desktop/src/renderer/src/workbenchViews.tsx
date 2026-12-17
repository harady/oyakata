import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { panesOf, sessionsInLayout, type Session, type Workbench } from '@oyakata/core'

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
  const returning = prior?.bench.id === active.id
  const host = (same ? last : returning ? prior : undefined)?.host ?? document.createElement('div')
  const current = { bench: active, host, content: children }
  const other = same ? prior : last
  const views = [current]
  if (other && !elsewhere.has(other.bench.id)) {
    const shown = sessionsInLayout(active.layout)
    const stored = benches.find((b) => b.id === other.bench.id)
    if (stored && !stored.asleep && stored.layout === other.bench.layout &&
        panesOf(stored.layout).every((pane) => {
          const s = pane.sessionId && sessions.get(pane.sessionId)
          return s && !s.draft && !s.archived && !shown.includes(s.id)
        })) views.push(other)
  }
  useLayoutEffect(() => { committed.current = views })
  const mount = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return
    host.className = 'workbench-layout'
    slot.replaceChildren(host)
  }, [host])
  return <>
    <div style={{ display: 'contents' }} ref={mount} />
    {views.map((v) => createPortal(v.content, v.host, v.bench.id))}
  </>
}
