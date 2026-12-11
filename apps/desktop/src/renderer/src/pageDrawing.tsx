// Drawing on a page of the app's browser, for an agent: "Draw on the page" in the page's options
// takes a picture of the page as it is shown and lays it over the page, to draw on with a pen, an
// arrow or a rectangle. "Add note" makes the picture with the drawing a note in the page's tray
// (see pageNotes.tsx), to say what to change and send with the other notes. The page itself is
// not touched: the drawing is on its picture.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { newId, type PageNote } from '@oyakata/core'
import { shownPageView } from './browser'
import { focusNoteWhenShown } from './pageNotes'
import { t } from './i18n'
import { createListeners } from './listeners'

type Point = { x: number; y: number }
/** A mark drawn, where it is on the page's picture as shown (CSS pixels). */
export type Mark = { kind: 'pen'; points: Point[] } | { kind: 'arrow' | 'rect'; from: Point; to: Point }
type Tool = Mark['kind']

/** A page being drawn on: its picture (saved, and to show), its address, and where it was shown. */
interface Drawing {
  /** Told apart from the drawing before it on the same page. */
  id: number
  url: string
  picture: string
  rect: { left: number; top: number; width: number; height: number }
}

const drawings = new Map<string, Drawing>()
const starting = new Set<string>()
const { subscribe, tell } = createListeners()
let version = 0
const changed = () => {
  version++
  tell()
}

/** Takes a picture of a page as shown and lays it over the page, to draw on; nothing when it is not shown. */
export async function startPageDrawing(pageId: string): Promise<void> {
  if (drawings.has(pageId) || starting.has(pageId)) return
  const view = shownPageView(pageId)
  if (!view) return
  starting.add(pageId)
  try {
    const { left, top, width, height } = view.rect
    const path = await window.oyakata.picturePagePart(view.webContentsId, { x: 0, y: 0, width, height }).catch(() => null)
    const picture = path ? await window.oyakata.imagePreview(path).catch(() => null) : null
    if (picture) drawings.set(pageId, { id: version, url: view.url, picture, rect: { left, top, width, height } })
  } finally {
    starting.delete(pageId)
    changed()
  }
}

function stopPageDrawing(pageId: string): void {
  if (drawings.delete(pageId)) changed()
}

const INK = '#ef4444'
const INK_WIDTH = 3

/** Draws marks on a canvas whose units are the page's CSS pixels. */
export function paintMarks(ctx: CanvasRenderingContext2D, marks: readonly Mark[]): void {
  ctx.strokeStyle = INK
  ctx.fillStyle = INK
  ctx.lineWidth = INK_WIDTH
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const m of marks) {
    ctx.beginPath()
    if (m.kind === 'pen') {
      const [first, ...rest] = m.points
      if (!first) continue
      if (!rest.length) {
        ctx.arc(first.x, first.y, INK_WIDTH / 2, 0, Math.PI * 2)
        ctx.fill()
        continue
      }
      ctx.moveTo(first.x, first.y)
      for (const p of rest) ctx.lineTo(p.x, p.y)
      ctx.stroke()
    } else if (m.kind === 'rect') {
      ctx.strokeRect(Math.min(m.from.x, m.to.x), Math.min(m.from.y, m.to.y), Math.abs(m.to.x - m.from.x), Math.abs(m.to.y - m.from.y))
    } else {
      const head = arrowHead(m.from, m.to)
      ctx.moveTo(m.from.x, m.from.y)
      ctx.lineTo(m.to.x, m.to.y)
      ctx.stroke()
      if (!head) continue
      ctx.beginPath()
      ctx.moveTo(m.to.x, m.to.y)
      ctx.lineTo(head[0].x, head[0].y)
      ctx.lineTo(head[1].x, head[1].y)
      ctx.closePath()
      ctx.fill()
    }
  }
}

/** The two back corners of an arrow's head at `to`; none when the arrow has no length. */
export function arrowHead(from: Point, to: Point): [Point, Point] | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (!dx && !dy) return null
  const angle = Math.atan2(dy, dx)
  const size = 14
  const corner = (turn: number): Point => ({ x: to.x - size * Math.cos(angle + turn), y: to.y - size * Math.sin(angle + turn) })
  return [corner(0.45), corner(-0.45)]
}

/** A mark too small to mean anything (a click, not a drag), left out. */
const tooSmall = (m: Mark) => (m.kind === 'pen' ? m.points.length === 0 : Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y) < 4)

/** The page's picture with the marks, saved as a PNG: where, or null. */
async function savePicture(drawing: Drawing, marks: readonly Mark[]): Promise<string | null> {
  const image = new Image()
  image.src = drawing.picture
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(image, 0, 0)
  ctx.scale(image.naturalWidth / drawing.rect.width, image.naturalHeight / drawing.rect.height)
  paintMarks(ctx, marks)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  return blob ? window.oyakata.saveAttachment(new Uint8Array(await blob.arrayBuffer()), 'image/png') : null
}

/** The page's picture to draw on, over the page, while it is being drawn on. */
export function PageDrawing(props: { pageId: string; add: (note: PageNote) => void }) {
  useSyncExternalStore(subscribe, () => version)
  const drawing = drawings.get(props.pageId)
  if (!drawing) return null
  return createPortal(<DrawingSurface key={drawing.id}pageId={props.pageId} drawing={drawing} add={props.add} />, document.body)
}

const tools = (): { tool: Tool; label: string }[] => [
  { tool: 'pen', label: t('Pen') },
  { tool: 'arrow', label: t('Arrow') },
  { tool: 'rect', label: t('Rectangle') },
]

function DrawingSurface(props: { pageId: string; drawing: Drawing; add: (note: PageNote) => void }) {
  const { drawing } = props
  const { width, height } = drawing.rect
  const [tool, setTool] = useState<Tool>('pen')
  const [marks, setMarks] = useState<Mark[]>([])
  const [live, setLive] = useState<Mark | null>(null)
  const [saving, setSaving] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const surface = useRef<HTMLDivElement>(null)

  useEffect(() => surface.current?.focus(), [])
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const scale = window.devicePixelRatio || 1
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    paintMarks(ctx, live ? [...marks, live] : marks)
  }, [marks, live, width, height])

  const at = (e: PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || saving) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = at(e)
    setLive(tool === 'pen' ? { kind: 'pen', points: [p] } : { kind: tool, from: p, to: p })
  }
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!live) return
    const p = at(e)
    setLive(live.kind === 'pen' ? { ...live, points: [...live.points, p] } : { ...live, to: p })
  }
  const up = () => {
    if (!live) return
    if (!tooSmall(live)) setMarks((all) => [...all, live])
    setLive(null)
  }
  const cancel = () => stopPageDrawing(props.pageId)
  const addNote = async () => {
    if (saving) return
    setSaving(true)
    const screenshot = await savePicture(drawing, marks).catch(() => null)
    if (!screenshot) {
      setSaving(false)
      return
    }
    const note: PageNote = { id: newId('pn'), pageId: props.pageId, url: drawing.url, selector: '', label: '', width, height, html: '', styles: [], screenshot, body: '', drawing: true }
    focusNoteWhenShown(note.id)
    props.add(note)
    stopPageDrawing(props.pageId)
  }
  const keys = (e: KeyboardEvent) => {
    // Kept from the app's shortcuts and any terminal while the page is drawn on.
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      setMarks((all) => all.slice(0, -1))
    }
  }

  const scale = window.devicePixelRatio || 1
  return (
    <div
      ref={surface}
      className="page-drawing"
      role="dialog"
      aria-label={t('Draw on the page')}
      tabIndex={-1}
      style={{ left: drawing.rect.left, top: drawing.rect.top, width, height }}
      onKeyDown={keys}
    >
      <img className="page-drawing-picture" src={drawing.picture} alt="" draggable={false} />
      <canvas ref={canvas} width={Math.round(width * scale)} height={Math.round(height * scale)} style={{ width, height }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <div className="page-drawing-bar" role="toolbar" aria-label={t('Drawing tools')}>
        {tools().map((x) => (
          <button key={x.tool} type="button" className={`mini${tool === x.tool ? ' on' : ''}`} aria-pressed={tool === x.tool} onClick={() => setTool(x.tool)}>
            {x.label}
          </button>
        ))}
        <button type="button" className="mini" disabled={!marks.length} aria-keyshortcuts="Control+Z Meta+Z" title={t('Undo')} onClick={() => setMarks((all) => all.slice(0, -1))}>
          {t('Undo')}
        </button>
        <span className="page-drawing-hint">{t('Draw on the page, then add it as a note.')}</span>
        <button type="button" className="mini" onClick={cancel} aria-keyshortcuts="Escape">
          {t('Cancel')}
        </button>
        <button type="button" className="primary" disabled={saving} onClick={() => void addNote()}>
          {t('Add note')}
        </button>
      </div>
    </div>
  )
}
