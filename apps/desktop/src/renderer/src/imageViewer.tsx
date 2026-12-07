// An image the chat names, shown over the app (see openFile in files.ts): fitted to the
// window at first. The wheel zooms around the pointer, a drag moves it, a double-click goes
// between fitted and zoomed, and when the chat has several images the left and right keys
// (or the arrows) step through them, sliding sideways unless the system asks for less motion.
// Esc or a click outside closes it; the image can also be opened in the program the system
// picks. The keyboard stays inside while it is open (Tab goes round its buttons) and goes back
// to what opened it when it closes.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SHOW_IMAGE_EVENT, type ShownImage } from './files'
import { t } from './i18n'

interface View {
  s: number
  x: number
  y: number
}

const MARGIN = 24
const MAX_ZOOM_OF_FIT = 8

export function ImageViewer() {
  const [images, setImages] = useState<ShownImage[]>([])
  const [at, setAt] = useState(0)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [view, setViewState] = useState<View>({ s: 1, x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  /** The image just left, kept while it slides out: its address and which way. */
  const [leaving, setLeaving] = useState<{ url: string; dir: 1 | -1 } | null>(null)
  const [slide, setSlide] = useState<1 | -1 | 0>(0)
  const dialog = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  /** What had the keyboard before the image opened (the link that was clicked), to go back to. */
  const opener = useRef<HTMLElement | null>(null)
  const viewRef = useRef(view)
  const naturalRef = useRef(natural)
  naturalRef.current = natural
  const image: ShownImage | undefined = images[at]

  const fitScale = useCallback((): number => {
    const n = naturalRef.current
    const b = body.current
    if (!n || !b) return 1
    return Math.min((b.clientWidth - MARGIN) / n.w, (b.clientHeight - MARGIN) / n.h, 1)
  }, [])
  /** Keeps the image on screen: centred when smaller than the view, never past its edge when larger. */
  const setView = useCallback((next: View) => {
    const n = naturalRef.current
    const b = body.current
    if (n && b) {
      const w = n.w * next.s
      const h = n.h * next.s
      next = {
        s: next.s,
        x: w <= b.clientWidth ? (b.clientWidth - w) / 2 : Math.min(0, Math.max(b.clientWidth - w, next.x)),
        y: h <= b.clientHeight ? (b.clientHeight - h) / 2 : Math.min(0, Math.max(b.clientHeight - h, next.y))
      }
    }
    viewRef.current = next
    setViewState(next)
  }, [])
  const zoomAt = useCallback(
    (scale: number, cx: number, cy: number) => {
      const fit = fitScale()
      const s = Math.min(Math.max(4, fit * MAX_ZOOM_OF_FIT), Math.max(fit, scale))
      const v = viewRef.current
      setView({ s, x: cx - (cx - v.x) * (s / v.s), y: cy - (cy - v.y) * (s / v.s) })
    },
    [fitScale, setView]
  )
  const zoomCentre = useCallback(
    (factor: number) => {
      const b = body.current
      if (b) zoomAt(viewRef.current.s * factor, b.clientWidth / 2, b.clientHeight / 2)
    },
    [zoomAt]
  )
  const fit = useCallback(() => setView({ s: fitScale(), x: 0, y: 0 }), [fitScale, setView])
  const actualSize = useCallback(() => {
    const b = body.current
    if (b) zoomAt(1, b.clientWidth / 2, b.clientHeight / 2)
  }, [zoomAt])

  const go = useCallback(
    (delta: 1 | -1) => {
      const to = at + delta
      if (!image || to < 0 || to >= images.length) return
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      setLeaving(reduce ? null : { url: image.url, dir: delta })
      setSlide(reduce ? 0 : delta)
      setNatural(null)
      setAt(to)
    },
    [at, image, images.length]
  )

  const close = useCallback(() => {
    setImages([])
    setLeaving(null)
  }, [])

  useEffect(() => {
    const onShow = (e: Event) => {
      if (document.activeElement instanceof HTMLElement && !dialog.current?.contains(document.activeElement)) opener.current = document.activeElement
      const shown = (e as CustomEvent<ShownImage>).detail
      setImages(shown.group ? shown.group.images : [shown])
      setAt(shown.group ? shown.group.at : 0)
      setNatural(null)
      setLeaving(null)
      setSlide(0)
    }
    window.addEventListener(SHOW_IMAGE_EVENT, onShow)
    return () => window.removeEventListener(SHOW_IMAGE_EVENT, onShow)
  }, [])
  const open = image !== undefined
  useEffect(() => {
    if (!open) return
    closeButton.current?.focus()
    // Taken first: Esc closes the image and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === '+' || e.key === '=') zoomCentre(1.5)
      else if (e.key === '-') zoomCentre(1 / 1.5)
      else if (e.key === '0') fit()
      else if (e.key === '1') actualSize()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      // Back to the link that opened it, if it is still there.
      const back = opener.current
      opener.current = null
      if (back?.isConnected) back.focus()
    }
  }, [open, close, go, zoomCentre, fit, actualSize])
  // The wheel zooms around the pointer; it needs a listener that may cancel the page's own scrolling.
  useEffect(() => {
    const b = body.current
    if (!b) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = b.getBoundingClientRect()
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)
      zoomAt(viewRef.current.s * Math.exp(-d * 0.0015), e.clientX - rect.left, e.clientY - rect.top)
    }
    b.addEventListener('wheel', onWheel, { passive: false })
    return () => b.removeEventListener('wheel', onWheel)
  }, [open, zoomAt])
  // A window resized while fitted stays fitted.
  useEffect(() => {
    const b = body.current
    if (!b || !open) return
    const observer = new ResizeObserver(() => {
      const v = viewRef.current
      const atFit = v.s <= fitScale() * 1.001
      if (naturalRef.current) setView(atFit ? { s: fitScale(), x: 0, y: 0 } : { ...v, s: Math.max(v.s, fitScale()) })
    })
    observer.observe(b)
    return () => observer.disconnect()
  }, [open, fitScale, setView])
  // A new image starts fitted, as soon as its size is known.
  useLayoutEffect(() => {
    if (natural) setView({ s: fitScale(), x: 0, y: 0 })
  }, [natural, fitScale, setView])

  const drag = useRef<{ id: number; x: number; y: number } | null>(null)

  if (!image) return null
  const name = image.path.split(/[\\/]/).pop() || image.path
  // Tab and Shift+Tab go round the viewer's own buttons.
  const keepTabInside = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])]
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : at === stops.length - 1 ? 0 : at + 1
    e.preventDefault()
    stops[next]!.focus()
  }
  const percent = natural ? Math.round(view.s * 100) : 100
  const atFit = natural !== null && view.s <= fitScale() * 1.001
  return (
    <div className="image-viewer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section ref={dialog} className="image-viewer" role="dialog" aria-modal="true" aria-label={name} onKeyDown={keepTabInside}>
        <header className="image-viewer-head">
          {images.length > 1 && (
            <>
              <button className="mini" aria-label={t('Previous image')} title={t('Previous image')} disabled={at === 0} onClick={() => go(-1)}>
                ‹
              </button>
              <span className="image-viewer-size">
                {at + 1} / {images.length}
              </span>
              <button className="mini" aria-label={t('Next image')} title={t('Next image')} disabled={at === images.length - 1} onClick={() => go(1)}>
                ›
              </button>
            </>
          )}
          <span className="image-viewer-name" title={image.path}>
            {name}
          </span>
          {natural && (
            <span className="image-viewer-size">
              {natural.w} × {natural.h}
            </span>
          )}
          <button className="mini" aria-label={t('Zoom out')} title={t('Zoom out')} onClick={() => zoomCentre(1 / 1.5)}>
            −
          </button>
          <span className="image-viewer-size image-viewer-percent">{percent}%</span>
          <button className="mini" aria-label={t('Zoom in')} title={t('Zoom in')} onClick={() => zoomCentre(1.5)}>
            +
          </button>
          <button className="mini" onClick={atFit ? actualSize : fit}>
            {atFit ? t('Actual size') : t('Fit to window')}
          </button>
          {/* A pasted image has no file of its own to open; one a tool gave has (the app keeps it). */}
          {(!image.inChat || image.url.startsWith('oyakata-image:')) && (
            <button
              className="mini"
              onClick={() => {
                void (image.inChat ? window.oyakata.openChatImage(image.url) : window.oyakata.openFile(image.path, image.cwd))
                close()
              }}
            >
              {t('Open in another app')}
            </button>
          )}
          <button ref={closeButton} className="mini" aria-label={t('Close')} title={t('Close')} onClick={close}>
            ×
          </button>
        </header>
        <div
          ref={body}
          className={`image-viewer-body ${dragging ? 'dragging' : ''}`}
          title={t('Scroll to zoom, drag to move, double-click to fit or zoom')}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
            setDragging(true)
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d || d.id !== e.pointerId) return
            const v = viewRef.current
            setView({ s: v.s, x: v.x + e.clientX - d.x, y: v.y + e.clientY - d.y })
            d.x = e.clientX
            d.y = e.clientY
          }}
          onPointerUp={(e) => {
            if (drag.current?.id === e.pointerId) drag.current = null
            setDragging(false)
          }}
          onPointerCancel={() => {
            drag.current = null
            setDragging(false)
          }}
          onDoubleClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            if (atFit) zoomAt(Math.max(1, fitScale() * 2.5), e.clientX - rect.left, e.clientY - rect.top)
            else fit()
          }}
        >
          {leaving && (
            <img
              key={`out-${leaving.url}`}
              className={`image-viewer-leaving ${leaving.dir > 0 ? 'to-left' : 'to-right'}`}
              src={leaving.url}
              alt=""
              draggable={false}
              onAnimationEnd={() => setLeaving(null)}
            />
          )}
          <div key={image.url} className={`image-viewer-stage ${slide > 0 ? 'from-right' : slide < 0 ? 'from-left' : ''}`}>
            <img
              src={image.url}
              alt={name}
              draggable={false}
              style={{ width: natural?.w, height: natural?.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, opacity: natural ? 1 : 0 }}
              onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth || 300, h: e.currentTarget.naturalHeight || 300 })}
            />
          </div>
        </div>
      </section>
    </div>
  )
}
