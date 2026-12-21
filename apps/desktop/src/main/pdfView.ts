import { webContents, type WebContents } from 'electron'
import { isLocalPdfAddress, parsePdfView, type PdfView } from '@oyakata/core'

// The built-in PDF reader is the engine's own, in a frame of the page. It shows no place in the page's address, so
// it is asked here, in its own frame: nothing of the PDF is read and nothing goes to the page.
const readView = `(() => {
  const viewer = document.querySelector('pdf-viewer')
  if (viewer?.loadProgress_ !== 100) return null
  const viewport = viewer.viewport
  const index = viewport.getMostVisiblePage()
  const rect = viewport.getPageScreenRect(index)
  const zoom = viewport.getZoom()
  if (!(zoom > 0)) return null
  return { page: index + 1, zoom: zoom * 100, x: Math.max(0, -rect.x) / zoom, y: Math.max(0, -rect.y) / zoom }
})()`

/** Where the PDF in a guest of this window is being read, or null (not a local PDF, not loaded yet, or not a reader we know). */
export async function pdfReadingPlace(owner: WebContents, id: unknown): Promise<PdfView | null> {
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return null
  try {
    const guest = webContents.fromId(id)
    if (!guest || guest.isDestroyed() || guest.hostWebContents !== owner) return null
    if (!isLocalPdfAddress(guest.getURL())) return null
    const frame = guest.mainFrame.framesInSubtree.find((f) => /^chrome-extension:\/\/[^/]+\/index\.html/.test(f.url))
    if (!frame) return null
    return parsePdfView(await frame.executeJavaScript(readView))
  } catch {
    return null
  }
}
