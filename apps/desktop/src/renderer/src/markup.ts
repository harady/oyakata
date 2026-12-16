// What marking a picture has in one place, whether the picture is an image of the chat (numbered
// pins and boxes, see imageViewer.tsx) or a page of the app's browser (a pen, arrows and boxes, see
// pageDrawing.tsx): the colour of the marks, the key that takes the last one back, and the copy of
// the picture with the marks on it that is kept as a PNG.

/** The colour marks are drawn in, on the screen and on the copy that is kept. */
export const MARK_INK = '#e5484d'

// The screen's own marks take it from the style sheet, so the colour is chosen here and nowhere else.
if (typeof document !== 'undefined') document.documentElement.style.setProperty('--mark-ink', MARK_INK)

/** The key that takes back the last mark: Ctrl+Z, or Cmd+Z on a Mac. */
export const isUndoKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean =>
  (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'

/** Where a mark is drawn on the copy: its size in pixels, and how much larger than the picture as first loaded. */
export interface PictureSize {
  width: number
  height: number
  scale: number
}

/**
 * A copy of a picture with marks drawn on it, as a PNG. `draw` paints the marks on the canvas, which
 * has the picture on it already. A picture whose longest side is over `maxSide` is scaled down.
 */
export async function renderOnPicture(src: string, draw: (ctx: CanvasRenderingContext2D, size: PictureSize) => void, maxSide = Infinity): Promise<Blob> {
  // Loaded as the page loads an image (the page's rules do not let it fetch one); one from the app's own
  // address allows its pixels to be read.
  const bitmap = new Image()
  bitmap.crossOrigin = 'anonymous'
  bitmap.src = src
  await bitmap.decode()
  const scale = Math.min(1, maxSide / Math.max(bitmap.naturalWidth, bitmap.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.naturalWidth * scale)
  canvas.height = Math.round(bitmap.naturalHeight * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  draw(ctx, { width: canvas.width, height: canvas.height, scale })
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('no image')
  return png
}
