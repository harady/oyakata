// Marks on an image the chat shows: numbered pins and boxes, each with a short note, drawn onto a copy
// of the image that goes into the chat's message box together with the notes (see imageViewer.tsx).

export interface ImageMark {
  /** Its number, as drawn and as the note is numbered. */
  n: number
  /** Where it is, in the image's own pixels. A pin has no size. */
  x: number
  y: number
  w: number
  h: number
  /** What the user wants done here. */
  body: string
}

/** The longest side of the copy that is sent; a larger image is scaled down. */
const MAX_SIDE = 4096
const COLOR = '#e5484d'

/** The notes as text for the message box, one line to a mark and numbered as the marks are. */
export function marksMessage(marks: readonly ImageMark[]): string {
  const lines = marks.map((m) => `${m.n}. ${m.body.trim() || '(no note)'}`)
  return ['Marks on the attached image (numbered as drawn on it):', ...lines].join('\n')
}

/** A copy of the image with its marks drawn on it, as a PNG file. */
export async function renderMarked(url: string, name: string, marks: readonly ImageMark[]): Promise<File> {
  // Loaded as the page loads an image (the page's rules do not let it fetch one); one from the app's own
  // address allows its pixels to be read.
  const bitmap = new Image()
  bitmap.crossOrigin = 'anonymous'
  bitmap.src = url
  await bitmap.decode()
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.naturalWidth, bitmap.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.naturalWidth * scale)
  canvas.height = Math.round(bitmap.naturalHeight * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  // Strokes and numbers scale with the picture so that they read on a large one too.
  const unit = Math.max(1, Math.max(canvas.width, canvas.height) / 900)
  ctx.lineWidth = 2.5 * unit
  ctx.strokeStyle = COLOR
  ctx.fillStyle = COLOR
  ctx.font = `600 ${13 * unit}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const radius = 10 * unit
  for (const m of marks) {
    const x = m.x * scale
    const y = m.y * scale
    let cx = x
    let cy = y
    if (m.w > 0 || m.h > 0) {
      ctx.strokeRect(x, y, m.w * scale, m.h * scale)
      cx = x
      cy = y
    }
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.fillText(String(m.n), cx, cy + unit * 0.5)
    ctx.fillStyle = COLOR
  }
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('no image')
  const base = name.replace(/\.[^.]+$/, '') || 'image'
  return new File([png], `${base}-marked.png`, { type: 'image/png' })
}
