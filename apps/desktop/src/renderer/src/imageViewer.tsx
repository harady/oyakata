// An image the chat names, shown over the app (see openFile in files.ts): fitted to the
// window at first. The wheel zooms around the pointer, a drag moves it, a double-click goes
// between fitted and zoomed, and when the chat has several images the left and right keys
// (or the arrows) step through them, sliding sideways unless the system asks for less motion.
// Esc or a click outside closes it; the image can also be opened in the program the system
// picks, or (an image of the chat) dragged by its handle to a message box, which names its path.
// The keyboard stays inside while it is open (Tab goes round its buttons) and goes back to what
// opened it when it closes. Two fingers zoom it too. On the phone's page it is only to look at, and
// the phone's "back" closes it, not the chat under it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ATTACH_EVENT, CHAT_IMAGE_TAKEN_EVENT, chatTakesFiles, dragChatImage } from './attachments'
import { addToChatDraft } from './chatDraft'
import { chatTerminal, LINK_MENU_EVENT, type TerminalLink } from './chatTerminal'
import { farFile } from './farFile'
import { SHOW_IMAGE_EVENT, type ShownImage } from './files'
import { t } from './i18n'
import { marksMessage, renderMarked, type ImageMark } from './imageMarks'
import { isUndoKey } from './markup'

interface View {
  s: number
  x: number
  y: number
}

/** How much of the view a fitted image takes at most: the dark left around it can be pressed to close it. */
const FIT = 0.92
const MAX_ZOOM_OF_FIT = 8

/** Whether the phone's "back" closes an image, and does not leave the chat under it. */
let shownOnPhone = false
export const phoneImageShown = (): boolean => shownOnPhone

export function ImageViewer(props: { phone?: boolean }) {
  const phone = !!props.phone
  /** "Back" was asked for to close it, and has not happened yet: not asked twice. */
  const goingBack = useRef(false)
  const [images, setImages] = useState<ShownImage[]>([])
  const [at, setAt] = useState(0)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [view, setViewState] = useState<View>({ s: 1, x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  /** The image just left, kept while it slides out: its address and which way. */
  const [leaving, setLeaving] = useState<{ url: string; dir: 1 | -1 } | null>(null)
  const [slide, setSlide] = useState<1 | -1 | 0>(0)
  /** The chat that had the image opened from it, which marks can be sent to (none: no marking). */
  const [chatId, setChatId] = useState<string | null>(null)
  const [marking, setMarking] = useState(false)
  const [marks, setMarks] = useState<ImageMark[]>([])
  /** The marks of the other images of what is open, by their place in it, to be there on coming back. */
  const marksLeft = useRef(new Map<number, ImageMark[]>())
  /** A mark being drawn by a drag, in the image's pixels. */
  const [drawing, setDrawing] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [sendFailed, setSendFailed] = useState(false)
  /** The image is being dragged to a message box: the viewer lets the drop through to what is under it. */
  const [handing, setHanding] = useState(false)
  /** A message box took the image being dragged: the viewer closes when the drag ends. */
  const taken = useRef(false)
  const canvas = useRef<HTMLDivElement>(null)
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
    return Math.min((b.clientWidth * FIT) / n.w, (b.clientHeight * FIT) / n.h, 1)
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
      marksLeft.current.set(at, marks)
      setMarks(marksLeft.current.get(to) ?? [])
      setAt(to)
    },
    [at, image, images.length, marks]
  )

  const close = useCallback(() => {
    // The step the phone's history took as it opened is taken back, which closes it.
    if (phone && history.state?.image) {
      if (!goingBack.current) history.back()
      goingBack.current = true
      return
    }
    setImages([])
    setLeaving(null)
  }, [phone])

  useEffect(() => {
    const onTaken = () => {
      taken.current = true
    }
    window.addEventListener(CHAT_IMAGE_TAKEN_EVENT, onTaken)
    return () => window.removeEventListener(CHAT_IMAGE_TAKEN_EVENT, onTaken)
  }, [])

  /** A press began in the viewer. The second half of a double press on the file is not one: it lands here, on what the first half opened. */
  const pressed = useRef(false)
  useEffect(() => {
    const onShow = (e: Event) => {
      pressed.current = false
      if (document.activeElement instanceof HTMLElement && !dialog.current?.contains(document.activeElement)) opener.current = document.activeElement
      const shown = (e as CustomEvent<ShownImage>).detail
      const chat = shown.sessionId ?? opener.current?.closest<HTMLElement>('.chat')?.dataset.sessionId
      setChatId(chat && chatTakesFiles(chat) ? chat : null)
      setMarking(false)
      setMarks([])
      marksLeft.current.clear()
      setSendFailed(false)
      setImages(shown.group ? shown.group.images : [shown])
      setAt(shown.group ? shown.group.at : 0)
      setNatural(null)
      setLeaving(null)
      setSlide(0)
      if (phone && !history.state?.image) history.pushState({ ...history.state, image: true }, '')
    }
    window.addEventListener(SHOW_IMAGE_EVENT, onShow)
    return () => window.removeEventListener(SHOW_IMAGE_EVENT, onShow)
  }, [phone])
  const open = image !== undefined
  useEffect(() => {
    if (!open || !phone) return
    shownOnPhone = true
    const back = () => {
      goingBack.current = false
      setImages([])
      setLeaving(null)
    }
    window.addEventListener('popstate', back)
    return () => {
      shownOnPhone = false
      window.removeEventListener('popstate', back)
    }
  }, [open, phone])
  // The keyboard goes to the viewer when it opens and back to what opened it when it closes: only
  // opening and closing, not a change of the keys below, which are set up again as their things change.
  useEffect(() => {
    if (!open) return
    closeButton.current?.focus()
    return () => {
      // Back to the link that opened it, if it is still there.
      const back = opener.current
      opener.current = null
      if (back?.isConnected) back.focus()
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    // Taken first: Esc closes the image and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      // The picture's right-click menu is open: its keys are its own (Esc closes the menu, not the picture).
      if (document.querySelector('.link-menu')) return
      // Ctrl/Cmd+W closes the image too (even from a note box), and must not close the tab behind it.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w') {
        close()
        e.preventDefault()
        e.stopPropagation()
        return
      }
      // Typing a note: its keys are its own; Esc leaves the box.
      if (e.target instanceof HTMLInputElement) {
        if (e.key === 'Escape') {
          e.target.blur()
          e.preventDefault()
          e.stopPropagation()
        }
        return
      }
      if (e.key === 'Escape') close()
      else if (isUndoKey(e) && marking) setMarks((now) => now.slice(0, -1))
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
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, marking, close, go, zoomCentre, fit, actualSize])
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

  /** On the phone, a tap beside the image closes at its click: closed as the finger lifts, the click would open what is under it. */
  const tappedBeside = useRef(false)
  const drag = useRef<{ id: number; x: number; y: number; startX: number; startY: number; moved: boolean; mark?: { x: number; y: number } } | null>(null)
  /** The fingers on the image, and what two of them began from. */
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ apart: number; s: number; x: number; y: number } | null>(null)
  /** How far apart the two fingers are, and the point between them, in the body. */
  const between = (body: HTMLElement) => {
    const [a, b] = [...fingers.current.values()]
    const rect = body.getBoundingClientRect()
    return { apart: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), x: (a!.x + b!.x) / 2 - rect.left, y: (a!.y + b!.y) / 2 - rect.top }
  }
  const lift = (id: number) => {
    fingers.current.delete(id)
    if (fingers.current.size < 2) pinch.current = null
  }
  /** The number of the mark just made, whose note box takes the keyboard when it shows. */
  const freshMark = useRef<number | null>(null)
  /** A point of the screen as a point of the image, in the image's own pixels. */
  const toImage = (cx: number, cy: number): { x: number; y: number } | null => {
    const r = canvas.current?.getBoundingClientRect()
    const n = naturalRef.current
    if (!r || !n || !r.width || !r.height) return null
    const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v))
    return { x: clamp(((cx - r.left) / r.width) * n.w, n.w), y: clamp(((cy - r.top) / r.height) * n.h, n.h) }
  }
  const boxOf = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })
  const sendMarks = async () => {
    if (!chatId || !image) return
    setSendFailed(false)
    try {
      const file = await renderMarked(image.url, image.path.split(/[\\/]/).pop() || 'image', marks)
      window.dispatchEvent(new CustomEvent(ATTACH_EVENT, { detail: { sessionId: chatId, files: [file] } }))
      addToChatDraft(chatId, marksMessage(marks, image.frame))
      close()
    } catch {
      setSendFailed(true)
    }
  }

  if (!image) return null
  const name = image.path.split(/[\\/]/).pop() || image.path
  // Tab and Shift+Tab go round the viewer's own buttons.
  const keepTabInside = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input') ?? [])]
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : at === stops.length - 1 ? 0 : at + 1
    e.preventDefault()
    stops[next]!.focus()
  }
  const percent = natural ? Math.round(view.s * 100) : 100
  const atFit = natural !== null && view.s <= fitScale() * 1.001
  return (
    <div className={`image-viewer-backdrop${handing ? ' handing' : ''}`} onPointerDownCapture={(e) => { if (e.pointerType !== 'mouse') pressed.current = true }}
      onMouseDownCapture={(e) => { if (e.detail < 2) pressed.current = true }}
      onMouseDown={(e) => pressed.current && (e.target === e.currentTarget || e.target === dialog.current) && close()}>
      <section ref={dialog} className="image-viewer" role="dialog" aria-modal="true" aria-label={name} onKeyDown={keepTabInside}>
        <button ref={closeButton} className="image-viewer-close" aria-label={t('Close')} title={t('Close')} onClick={close}>
          ×
        </button>
        <div
          ref={body}
          className={`image-viewer-body ${dragging ? 'dragging' : ''} ${marking ? 'marking' : ''}`}
          title={t('Scroll to zoom, drag to move, double-click to fit or zoom')}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            tappedBeside.current = false
            e.currentTarget.setPointerCapture(e.pointerId)
            // A first finger: none is left from a gesture that ended elsewhere.
            if (e.isPrimary) fingers.current.clear()
            fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
            // A second finger: from here on the two zoom, and neither moves, marks or closes.
            if (fingers.current.size === 2) {
              pinch.current = { ...between(e.currentTarget), s: viewRef.current.s }
              drag.current = null
              setDragging(false)
              setDrawing(null)
              return
            }
            if (fingers.current.size > 2) return
            // While marking, a press on the image makes a mark; elsewhere (and without marking) it moves the image.
            const start = marking && e.target instanceof HTMLImageElement && !e.target.classList.contains('image-viewer-leaving') ? toImage(e.clientX, e.clientY) : null
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, ...(start ? { mark: start } : {}) }
            setDragging(!start)
          }}
          onPointerMove={(e) => {
            if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
            const p = pinch.current
            if (p && fingers.current.size === 2) {
              // The point between the fingers keeps to the same place of the image.
              const now = between(e.currentTarget)
              const v = viewRef.current
              setView({ s: v.s, x: v.x + now.x - p.x, y: v.y + now.y - p.y })
              zoomAt(p.s * (now.apart / p.apart), now.x, now.y)
              p.x = now.x
              p.y = now.y
              return
            }
            const d = drag.current
            if (!d || d.id !== e.pointerId) return
            if (d.mark) {
              if (Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 4) d.moved = true
              const to = toImage(e.clientX, e.clientY)
              if (d.moved && to) setDrawing(boxOf(d.mark, to))
              return
            }
            const v = viewRef.current
            if (Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 4) d.moved = true
            setView({ s: v.s, x: v.x + e.clientX - d.x, y: v.y + e.clientY - d.y })
            d.x = e.clientX
            d.y = e.clientY
          }}
          onPointerUp={(e) => {
            lift(e.pointerId)
            const d = drag.current
            if (d?.id === e.pointerId) drag.current = null
            setDragging(false)
            setDrawing(null)
            if (d?.id === e.pointerId && d.mark) {
              const to = toImage(e.clientX, e.clientY)
              const box = d.moved && to ? boxOf(d.mark, to) : { ...d.mark, w: 0, h: 0 }
              const n = marks.reduce((top, m) => Math.max(top, m.n), 0) + 1
              freshMark.current = n
              setMarks([...marks, { n, ...box, body: '' }])
              return
            }
            // A click on the dark around the image (not a drag) closes it, as the backdrop did. The
            // pointer is captured, so what is under it is looked up rather than taken from the event.
            if (d?.id === e.pointerId && !d.moved && !marking && pressed.current && document.elementFromPoint(e.clientX, e.clientY)?.tagName !== 'IMG') {
              if (phone) tappedBeside.current = true
              else close()
            }
          }}
          onClick={() => {
            if (tappedBeside.current) close()
            tappedBeside.current = false
          }}
          onPointerCancel={(e) => {
            lift(e.pointerId)
            drag.current = null
            setDragging(false)
          }}
          onDoubleClick={(e) => {
            if (marking || !pressed.current) return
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
            <div
              ref={canvas}
              className="image-viewer-canvas"
              style={{ width: natural?.w, height: natural?.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, opacity: natural ? 1 : 0, '--mark-unit': 1 / view.s } as CSSProperties}
            >
              <img
                src={image.url}
                alt={name}
                draggable={false}
                style={natural ? { width: '100%', height: '100%' } : undefined}
                onContextMenu={(e) => {
                  // The phone's own menu for a picture is left to it.
                  if (phone) return
                  // The file's own menu (copy it, copy its path, show it in its folder), with saving a copy added.
                  // One of a remote computer has no file here to offer.
                  if (chatTerminal().remote) return
                  e.preventDefault()
                  const [x, y] = [e.clientX, e.clientY]
                  const show = (file: string | null) => {
                    if (!file) return
                    const link: TerminalLink = { kind: 'file', target: file, sessionId: image.sessionId ?? '', ...(image.cwd ? { cwd: image.cwd } : {}) }
                    const save = () => void window.oyakata.saveCopy(file, image.cwd).then((why) => why && alert(t(why)))
                    window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail: { link, x, y, fileActions: farFile(file, image.cwd) ? [] : [{ label: 'Save as…', run: save }] } }))
                  }
                  // A picture of the chat: the file it was read from while that still holds the same picture, else the app's own copy.
                  if (image.inChat) void window.oyakata.chatImagePath(image.url, image.source, image.readAt).catch(() => null).then(show)
                  else show(image.path)
                }}
                onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth || 300, h: e.currentTarget.naturalHeight || 300 })}
              />
              {[...marks, ...(drawing ? [{ n: 0, ...drawing, body: '' }] : [])].map((m) => (
                <span key={m.n} className={`image-mark${m.w || m.h ? ' box' : ''}${m.n === 0 ? ' drawing' : ''}`} style={{ left: m.x, top: m.y, width: m.w, height: m.h }}>
                  {m.n > 0 && <span className="image-mark-n">{m.n}</span>}
                </span>
              ))}
            </div>
          </div>
        </div>
        {marking && (
          <div className="image-viewer-marks" role="group" aria-label={t('Notes')}>
            {marks.length === 0 && <p className="image-viewer-marks-hint">{t('Click to pin, drag to box')}</p>}
            {marks.map((m) => (
              <div key={m.n} className="image-viewer-mark-row">
                <span className="image-mark-n">{m.n}</span>
                <input
                  ref={(el) => {
                    if (el && freshMark.current === m.n) {
                      freshMark.current = null
                      el.focus()
                    }
                  }}
                  value={m.body}
                  placeholder={t('What to change here')}
                  aria-label={t('Note {n}', { n: m.n })}
                  onChange={(e) => {
                    const body = e.target.value
                    setMarks((now) => now.map((x) => (x.n === m.n ? { ...x, body } : x)))
                  }}
                />
                <button type="button" aria-label={t('Delete mark {n}', { n: m.n })} title={t('Delete mark')} onClick={() => setMarks((now) => now.filter((x) => x.n !== m.n))}>
                  ×
                </button>
              </div>
            ))}
            {marks.length > 0 && (
              <div className="image-viewer-marks-send">
                {sendFailed && <span role="alert">{t('Could not send the marks.')}</span>}
                <button type="button" className="send" onClick={() => void sendMarks()}>
                  {t('Add to message')}
                </button>
              </div>
            )}
          </div>
        )}
        <footer className="image-viewer-foot">
          <span className="image-viewer-name" title={image.path}>
            {name}
          </span>
          <span className="image-viewer-pager">
            {images.length > 1 && (
              <>
                <button aria-label={t('Previous image')} title={t('Previous image')} disabled={at === 0} onClick={() => go(-1)}>
                  ‹
                </button>
                <span className="image-viewer-count">
                  {at + 1} / {images.length}
                </span>
                <button aria-label={t('Next image')} title={t('Next image')} disabled={at === images.length - 1} onClick={() => go(1)}>
                  ›
                </button>
              </>
            )}
          </span>
          <span className="image-viewer-tools">
            {natural && (
              <span className="image-viewer-size">
                {natural.w} × {natural.h}
              </span>
            )}
            {!phone && chatId && natural && (
              <button className={marking ? 'on' : ''} aria-pressed={marking} title={t('Annotate the image and send it to the chat')} onClick={() => setMarking(!marking)}>
                {t('Annotate')}
              </button>
            )}
            {/* The zoom, and a click on it goes between the fitted and the actual size (the wheel and + − keys zoom). */}
            <button
              className="image-viewer-percent"
              aria-label={atFit ? t('Actual size') : t('Fit to window')}
              title={atFit ? t('Actual size') : t('Fit to window')}
              onClick={atFit ? actualSize : fit}
            >
              {percent}%
            </button>
            {!phone && image.inChat && !chatTerminal().remote && (
              <button
                className="image-viewer-drag"
                draggable
                title={t('Drag into a message box: the agent gets its path, not the picture again')}
                onDragStart={(e) => {
                  taken.current = false
                  dragChatImage(e, image.source ? { image: image.url, source: image.source, ...(image.readAt !== undefined ? { readAt: image.readAt } : {}) } : { image: image.url })
                  // Changed after the drag has begun: changing the page as it begins would end it.
                  setTimeout(() => setHanding(true))
                }}
                onDragEnd={() => {
                  setHanding(false)
                  if (taken.current) close()
                }}
              >
                {t('Drag into a message')}
              </button>
            )}
            {/* A pasted image has no file of its own to open; one a tool gave has (the app keeps it). */}
            {/* Nor can a program here open a file of another machine. */}
            {!phone && (image.inChat ? image.url.startsWith('oyakata-image:') : !farFile(image.path, image.cwd)) && (
              <button
                onClick={() => {
                  void (image.inChat ? window.oyakata.openChatImage(image.url) : window.oyakata.openFile(image.path, image.cwd))
                  close()
                }}
              >
                {t('Open in another app')}
              </button>
            )}
          </span>
        </footer>
      </section>
    </div>
  )
}
