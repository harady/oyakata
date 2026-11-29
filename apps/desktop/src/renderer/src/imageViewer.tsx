// An image the chat names, shown over the app (see openFile in files.ts): fitted to the
// window, or at its own size when clicked. Esc or a click outside closes it; the image can
// also be opened in the program the system picks. The keyboard stays inside while it is
// open (Tab goes round its buttons) and goes back to what opened it when it closes.

import { useEffect, useRef, useState } from 'react'
import { SHOW_IMAGE_EVENT, type ShownImage } from './files'
import { t } from './i18n'

export function ImageViewer() {
  const [image, setImage] = useState<ShownImage | null>(null)
  const [actual, setActual] = useState(false)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const dialog = useRef<HTMLElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  /** What had the keyboard before the image opened (the link that was clicked), to go back to. */
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const onShow = (e: Event) => {
      if (document.activeElement instanceof HTMLElement && !dialog.current?.contains(document.activeElement)) opener.current = document.activeElement
      setImage((e as CustomEvent<ShownImage>).detail)
      setActual(false)
      setSize(null)
    }
    window.addEventListener(SHOW_IMAGE_EVENT, onShow)
    return () => window.removeEventListener(SHOW_IMAGE_EVENT, onShow)
  }, [])
  useEffect(() => {
    if (!image) return
    closeButton.current?.focus()
    // Taken first: Esc closes the image and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      setImage(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      // Back to the link that opened it, if it is still there.
      const back = opener.current
      opener.current = null
      if (back?.isConnected) back.focus()
    }
  }, [image])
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
  return (
    <div className="image-viewer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setImage(null)}>
      <section ref={dialog} className="image-viewer" role="dialog" aria-modal="true" aria-label={name} onKeyDown={keepTabInside}>
        <header className="image-viewer-head">
          <span className="image-viewer-name" title={image.path}>
            {name}
          </span>
          {size && (
            <span className="image-viewer-size">
              {size.w} × {size.h}
            </span>
          )}
          <button className="mini" onClick={() => setActual((a) => !a)}>
            {actual ? t('Fit to window') : t('Actual size')}
          </button>
          {/* A pasted image has no file of its own to open; one a tool gave has (the app keeps it). */}
          {(!image.inChat || image.url.startsWith('oyakata-image:')) && (
            <button
              className="mini"
              onClick={() => {
                void (image.inChat ? window.oyakata.openChatImage(image.url) : window.oyakata.openFile(image.path, image.cwd))
                setImage(null)
              }}
            >
              {t('Open in another app')}
            </button>
          )}
          <button ref={closeButton} className="mini" aria-label={t('Close')} onClick={() => setImage(null)}>
            ×
          </button>
        </header>
        <div className={`image-viewer-body ${actual ? 'actual' : ''}`}>
          <img
            src={image.url}
            alt={name}
            title={actual ? t('Click to fit the window') : t('Click for the actual size')}
            onClick={() => setActual((a) => !a)}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          />
        </div>
      </section>
    </div>
  )
}
