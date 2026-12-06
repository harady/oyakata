// Diagrams in the chat: a ```mermaid code block in a reply is drawn as a diagram. The
// diagram library is large, so it is loaded the first time a reply has one. A diagram that
// cannot be drawn (unfinished while the reply streams in, or wrong) shows as its code.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'

type Mermaid = (typeof import('mermaid'))['default']

let library: Promise<Mermaid> | null = null
/** Draws one diagram at a time: the library keeps state while it draws. */
let queue: Promise<unknown> = Promise.resolve()
let nextId = 1
/** How long a diagram's code must stay the same before it is drawn. */
const DRAW_AFTER_STILL_MS = 250

function loadLibrary(): Promise<Mermaid> {
  library ??= import('mermaid').then((m) => m.default)
  return library
}

/**
 * The diagram as SVG markup, or null when it cannot be drawn. The library runs in its
 * strict mode: what a reply writes into a diagram is cleaned of scripts and links that run
 * code, and the markup it returns is safe to put in the page. `wanted` is asked when the
 * drawing's turn comes; a drawing no longer wanted by then is skipped.
 */
export function drawDiagram(code: string, dark: boolean, wanted: () => boolean = () => true): Promise<string | null> {
  const draw = async (): Promise<string | null> => {
    if (!wanted()) return null
    const mermaid = await loadLibrary()
    // Laid out by dagre (MIT), which ships with the app; the ELK layout does not (see elkUnavailable.ts).
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'inherit', layout: 'dagre' })
    const id = `oyakata-diagram-${nextId++}`
    try {
      if (!(await mermaid.parse(code, { suppressErrors: true }))) return null
      const { svg } = await mermaid.render(id, code)
      return svg
    } catch (e) {
      console.warn('The diagram could not be drawn:', e)
      return null
    } finally {
      // A failed drawing can leave its scratch element in the page.
      document.getElementById(id)?.remove()
      document.getElementById(`d${id}`)?.remove()
    }
  }
  const result = queue.then(draw, draw)
  queue = result.catch(() => null)
  return result
}

/** Whether the app is drawn dark now, following changes of the theme. */
export function useDarkTheme(): boolean {
  const read = () => document.documentElement.dataset.theme === 'dark'
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const watch = new MutationObserver(() => setDark(read()))
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => watch.disconnect()
  }, [])
  return dark
}

/**
 * A diagram's code drawn as a diagram, or `fallback` (the code block) while it is drawn
 * and when it cannot be.
 */
export function Diagram(props: { code: string; fallback: ReactNode; interactive?: boolean }) {
  const dark = useDarkTheme()
  const [svg, setSvg] = useState<string | null>(null)
  useEffect(() => {
    // While a reply streams in, its code grows a character at a time: it is drawn once it
    // has been still for a moment, and a drawing no longer wanted when its turn comes is skipped.
    let live = true
    const timer = setTimeout(() => {
      void drawDiagram(props.code, dark, () => live).then((drawn) => live && setSvg(drawn))
    }, DRAW_AFTER_STILL_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [props.code, dark])
  if (!svg) return <>{props.fallback}</>
  if (props.interactive) return <DiagramViewer svg={svg} />
  // The markup comes from the diagram library in its strict mode (see drawDiagram).
  return <div className="diagram" role="img" aria-label={t('Diagram')} dangerouslySetInnerHTML={{ __html: svg }} />
}

function DiagramViewer({ svg }: { svg: string }) {
  const [zoom, setZoom] = useState(100)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null)
  return (
    <>
      <div className="diagram-tools" role="group" aria-label={t('Diagram controls')}>
        <button className="mini" aria-label={t('Zoom out')} title={t('Zoom out')} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
        <button className="mini" aria-label={t('Fit diagram')} title={t('Fit diagram')} onClick={() => {
          setZoom(100)
          viewport.current?.scrollTo(0, 0)
        }}>{zoom}%</button>
        <button className="mini" aria-label={t('Zoom in')} title={t('Zoom in')} disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>+</button>
      </div>
      <div className={`diagram-viewport${zoom > 100 ? ' zoomed' : ''}`} tabIndex={0} ref={viewport}
        onPointerDown={(event) => {
          const pane = event.currentTarget
          if (event.button !== 0 || event.pointerType !== 'mouse' ||
              (pane.scrollWidth <= pane.clientWidth && pane.scrollHeight <= pane.clientHeight)) return
          event.preventDefault()
          pane.setPointerCapture(event.pointerId)
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: pane.scrollLeft, top: pane.scrollTop }
        }}
        onPointerMove={(event) => {
          const start = drag.current
          if (start?.pointer !== event.pointerId) return
          event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY)
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.pointer === event.pointerId) drag.current = null
        }}>
        <div className="diagram" role="img" aria-label={t('Diagram')} style={{ width: `${zoom}%` }} dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </>
  )
}
